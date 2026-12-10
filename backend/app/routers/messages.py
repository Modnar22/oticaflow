"""Envio de mensagens (WhatsApp) e links de pagamento, usando as integrações conectadas."""
from __future__ import annotations

import sqlite3
from datetime import date
from html import escape

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse
from starlette.concurrency import run_in_threadpool

from .. import audit, db, providers
from ..schemas import PaymentLinkIn, SendIn
from ..security import Ctx, current_ctx, get_db
from ..services import (AUTOMATIONS, TRANSACTIONAL_AUTOMATIONS, automation_id, client_opted_out, automation_states, base_url, connected_integration, emit_event,
                        get_client, get_settings, insert_entity, money_label, month_dispatch_count)
from .webhooks import record_payment

router = APIRouter(tags=["mensagens e pagamentos"])

CHANNEL_LABEL = {"whatsapp": "WhatsApp"}


@router.post("/api/messages/send", status_code=201)
async def send_message(body: SendIn, request: Request, ctx: Ctx = Depends(current_ctx),
                       conn: sqlite3.Connection = Depends(get_db)) -> dict:
    client = None
    if body.clientId:
        client = get_client(conn, ctx.shop_id, body.clientId)
        if not client:
            raise HTTPException(404, "Cliente não encontrado.")
    to = body.to or (client or {}).get("phone", "")
    if not to:
        raise HTTPException(422, "Informe o telefone de destino (to) ou um cliente com telefone.")
    aid = automation_id(body.automation)
    if client_opted_out(client) and aid not in TRANSACTIONAL_AUTOMATIONS:
        raise HTTPException(409, f"{client['name']} pediu para não receber mensagens (LGPD). Só avisos de serviço,"
                                 " como óculos prontos, podem ser enviados.")
    if aid and not automation_states(conn, ctx.user_id)[aid]:
        title = next(a["title"] for a in AUTOMATIONS if a["id"] == aid)
        raise HTTPException(409, f"A automação '{title}' está pausada. Ative-a para enviar esta mensagem.")
    limit = get_settings(conn, ctx.shop_id, ctx.user_id).get("monthlyLimit") or 0
    if limit and month_dispatch_count(conn, ctx.shop_id) >= limit:
        raise HTTPException(409, f"Limite mensal de {limit} disparos atingido. Aumente o limite em Configurações.")
    found = connected_integration(request, conn, ctx.shop_id, providers.CHANNEL_PROVIDERS[body.channel])
    label = CHANNEL_LABEL[body.channel]
    if not found:
        raise HTTPException(409, f"O canal {label} não está conectado. Configure e teste a integração em Integrações.")
    row, config, secrets = found
    demo = request.app.state.settings.demo_providers
    try:
        ext = await run_in_threadpool(providers.send_whatsapp, config, secrets, to, body.body, body.templateName, demo)
    except providers.ProviderError as exc:
        db.log_event(conn, ctx.shop_id, row["provider"], row["id"], "error", "error", f"Falha ao enviar para {to}: {exc}")
        raise HTTPException(502, f"Falha ao enviar pelo {label}: {exc}")
    automation_name = body.automation or body.templateName or "Mensagem manual"
    if aid:
        automation_name = next(a["title"] for a in AUTOMATIONS if a["id"] == aid)
    dispatch = insert_entity(conn, "dispatches", ctx.shop_id, ctx.user_id, {
        "client": client["name"] if client else to, "clientId": client["id"] if client else None,
        "automation": automation_name, "channel": label, "when": "agora", "result": "Enviado • aguardando resposta",
        "revenue": "—", "amount": 0, "date": date.today().isoformat(),
        "to": to, "body": body.body, "status": "sent", "externalId": ext, "provider": row["provider"],
    })
    who = client["name"] if client else to
    db.log_event(conn, ctx.shop_id, row["provider"], row["id"], "send", "ok",
                 f"Mensagem enviada para {who}" + (" (simulada, modo demo)." if demo else "."))
    audit.record(conn, ctx.shop_id, ctx.user_id, "create", "dispatches", dispatch["id"],
                 f'Mensagem "{automation_name}" enviada para {who} pelo {label}')
    emit_event(request, ctx.shop_id, "dispatch.created", dispatch)
    return {"ok": True, "demo": demo, "externalId": ext, "dispatch": dispatch}


@router.post("/api/payments/links", status_code=201)
async def create_payment_link(body: PaymentLinkIn, request: Request, ctx: Ctx = Depends(current_ctx),
                              conn: sqlite3.Connection = Depends(get_db)) -> dict:
    if body.clientId and not get_client(conn, ctx.shop_id, body.clientId):
        raise HTTPException(404, "Cliente não encontrado.")
    keys = [body.provider] if body.provider else providers.CHANNEL_PROVIDERS["payments"]
    found = connected_integration(request, conn, ctx.shop_id, keys)
    if not found:
        raise HTTPException(409, "Nenhum meio de pagamento conectado. Configure Mercado Pago ou Asaas em Integrações.")
    row, config, secrets = found
    demo = request.app.state.settings.demo_providers
    link_id = db.new_id()
    base = base_url(request)
    if demo:
        url, ref = f"{base}/pay/demo/{link_id}", None
    else:
        notify = None
        if request.app.state.settings.public_url and row["provider"] == "mercadopago":
            notify = f"{base}/api/webhooks/payments/mercadopago?i={row['id']}"
        try:
            url, ref = await run_in_threadpool(providers.create_payment_link, row["provider"], config, secrets,
                                               body.amount, body.description, link_id, notify)
        except providers.ProviderError as exc:
            db.log_event(conn, ctx.shop_id, row["provider"], row["id"], "error", "error", f"Link de pagamento: {exc}")
            raise HTTPException(502, f"Falha ao criar link de pagamento: {exc}")
        if not url:
            raise HTTPException(502, "O provedor não retornou a URL do link de pagamento.")
    conn.execute("INSERT INTO payment_links (id, shop_id, owner_user_id, client_id, provider, integration_id, amount,"
                 " description, url, provider_ref, status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                 (link_id, ctx.shop_id, ctx.user_id, body.clientId, "demo" if demo else row["provider"], row["id"],
                  body.amount, body.description, url, ref, "open", db.now_iso()))
    db.log_event(conn, ctx.shop_id, row["provider"], row["id"], "send", "ok",
                 f"Link de pagamento de {money_label(body.amount)} criado" + (" (demo)." if demo else "."))
    audit.record(conn, ctx.shop_id, ctx.user_id, "create", "payment_links", link_id,
                 f"Link de pagamento de {money_label(body.amount)} criado: {body.description}")
    return {"id": link_id, "url": url, "provider": row["provider"], "demo": demo, "amount": body.amount}


# ---------------------------------------------------------------- página de pagamento simulado (modo demo)
@router.get("/pay/demo/{link_id}", include_in_schema=False)
def demo_pay_page(link_id: str, conn: sqlite3.Connection = Depends(get_db)) -> HTMLResponse:
    link = conn.execute("SELECT * FROM payment_links WHERE id = ? AND provider = 'demo'", (link_id,)).fetchone()
    if not link:
        raise HTTPException(404, "Link de pagamento não encontrado.")
    paid = link["status"] == "paid"
    html = f"""<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Pagamento (demonstração)</title>
<body style="font-family:system-ui;max-width:420px;margin:60px auto;padding:24px;border:1px solid #ddd;border-radius:16px">
<p style="color:#b45309;font-weight:600">Pagamento simulado (modo demonstração) - nenhuma cobrança real.</p>
<h2>{escape(link['description'])}</h2><p style="font-size:28px;font-weight:700">{escape(money_label(link['amount']))}</p>
<button id="pay" style="width:100%;padding:14px;font-size:16px;border-radius:10px;border:0;background:#2563eb;color:#fff" {'disabled' if paid else ''}>
{'Pago' if paid else 'Simular pagamento'}</button><p id="msg"></p>
<script>document.getElementById('pay').onclick=async()=>{{const r=await fetch('/api/pay/demo/{escape(link_id)}/confirm',{{method:'POST',headers:{{'X-Requested-With':'OticaFlow'}}}});
const b=document.getElementById('pay');document.getElementById('msg').textContent=r.ok?'Pagamento confirmado. Obrigado!':'Não foi possível confirmar.';if(r.ok){{b.disabled=true;b.textContent='Pago';}}}};</script></body></html>"""
    return HTMLResponse(html)


@router.post("/api/pay/demo/{link_id}/confirm", include_in_schema=False)
def demo_pay_confirm(link_id: str, request: Request, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    link = conn.execute("SELECT * FROM payment_links WHERE id = ? AND provider = 'demo'", (link_id,)).fetchone()
    if not link:
        raise HTTPException(404, "Link de pagamento não encontrado.")
    d = record_payment(request, conn, link["shop_id"], "demo", link["integration_id"], link["amount"], "demo-" + link_id, link)
    return {"ok": True, "recorded": bool(d)}
