"""Webhooks de entrada (públicos, autenticados por assinatura): WhatsApp e pagamentos."""
from __future__ import annotations

import json
import sqlite3
import time
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import PlainTextResponse
from starlette.concurrency import run_in_threadpool

from .. import db, providers
from ..security import get_db, hmac_sha256_hex, safe_eq
from ..services import (base_url, emit_event, get_client, handle_inbound_reply, insert_entity, integration_secrets,
                        money_label, update_dispatch_status, update_entity)

router = APIRouter(prefix="/api/webhooks", tags=["webhooks"])


def _integrations(conn: sqlite3.Connection, provider: str, config_key: str | None = None, value: str | None = None):
    if config_key:
        return conn.execute(f"SELECT * FROM integrations WHERE provider = ? AND json_extract(config, '$.{config_key}') = ?",
                            (provider, value)).fetchall()
    return conn.execute("SELECT * FROM integrations WHERE provider = ?", (provider,)).fetchall()


# ---------------------------------------------------------------- WhatsApp (Meta)
@router.get("/whatsapp")
def whatsapp_verify(request: Request, conn: sqlite3.Connection = Depends(get_db)):
    q = request.query_params
    token, challenge = q.get("hub.verify_token", ""), q.get("hub.challenge", "")
    if q.get("hub.mode") != "subscribe" or not token:
        raise HTTPException(403, "Verificação inválida.")
    rows = _integrations(conn, "whatsapp", "verifyToken", token)
    if not rows:
        raise HTTPException(403, "Verify token não confere com nenhuma integração WhatsApp.")
    row = rows[0]
    db.log_event(conn, row["shop_id"], "whatsapp", row["id"], "webhook", "ok", "Webhook verificado pela Meta (hub.challenge).")
    return PlainTextResponse(challenge)


@router.post("/whatsapp")
async def whatsapp_receive(request: Request, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    raw = await request.body()
    signature = request.headers.get("x-hub-signature-256", "")
    try:
        payload = json.loads(raw or b"{}")
    except ValueError:
        raise HTTPException(400, "JSON inválido.")
    values: list[dict] = []
    for entry in payload.get("entry") or []:
        for change in entry.get("changes") or []:
            if isinstance(change.get("value"), dict):
                values.append(change["value"])
    phone_ids = {str((v.get("metadata") or {}).get("phone_number_id", "")) for v in values} - {""}
    authed: dict[str, sqlite3.Row] = {}
    candidates = [r for pid in phone_ids for r in _integrations(conn, "whatsapp", "phoneNumberId", pid)]
    for row in candidates:
        secret = integration_secrets(request, row).get("appSecret", "")
        if secret and signature.startswith("sha256=") and safe_eq(signature[7:], hmac_sha256_hex(secret, raw)):
            authed[db.loads(row["config"]).get("phoneNumberId")] = row
    if not authed:
        for row in candidates:
            db.log_event(conn, row["shop_id"], "whatsapp", row["id"], "webhook", "error", "Assinatura X-Hub-Signature-256 inválida.")
        raise HTTPException(401, "Assinatura inválida.")
    processed = {"statuses": 0, "messages": 0, "alerts": 0}
    for v in values:
        row = authed.get(str((v.get("metadata") or {}).get("phone_number_id", "")))
        if not row:
            continue
        shop_id = row["shop_id"]
        for st in v.get("statuses") or []:
            d = update_dispatch_status(conn, str(st.get("id", "")), str(st.get("status", "")), [shop_id])
            processed["statuses"] += 1
            db.log_event(conn, shop_id, "whatsapp", row["id"], "webhook", "ok" if st.get("status") != "failed" else "error",
                         f"Status '{st.get('status')}' da mensagem {str(st.get('id', ''))[:24]}" + (" (disparo atualizado)." if d else "."))
        for m in v.get("messages") or []:
            text = ((m.get("text") or {}).get("body") or (m.get("button") or {}).get("text")
                    or ((m.get("interactive") or {}).get("button_reply") or {}).get("title") or "")
            processed["messages"] += 1
            if handle_inbound_reply(request, conn, shop_id, "whatsapp", row["id"], str(m.get("from", "")), text):
                processed["alerts"] += 1
    return {"ok": True, **processed}


# ---------------------------------------------------------------- pagamentos
def record_payment(request: Request, conn: sqlite3.Connection, shop_id: str, provider: str, integration_id: str | None,
                   amount: float, payment_id: str, link: sqlite3.Row | None) -> dict | None:
    """Registra pagamento confirmado como disparo com receita (idempotente por payment_id)."""
    dup = conn.execute("SELECT 1 FROM dispatches WHERE shop_id = ? AND json_extract(data, '$.externalId') = ?"
                       " AND json_extract(data, '$.automation') = 'Pagamento'", (shop_id, payment_id)).fetchone()
    if dup or (link is not None and link["status"] == "paid"):
        return None
    client = get_client(conn, shop_id, link["client_id"] if link is not None else None)
    with db.tx(conn):
        dispatch = insert_entity(conn, "dispatches", shop_id, link["owner_user_id"] if link is not None else None, {
            "client": client["name"] if client else "Cliente", "clientId": client["id"] if client else None,
            "automation": "Pagamento", "channel": "Pagamento", "when": "agora", "result": "Pago",
            "revenue": money_label(amount), "amount": round(float(amount), 2), "date": time.strftime("%Y-%m-%d"),
            "status": "paid", "externalId": payment_id, "provider": provider,
            "description": link["description"] if link is not None else "",
        })
        # a receita do front vem de compras registradas: o pagamento confirmado vira uma compra
        insert_entity(conn, "purchases", shop_id, link["owner_user_id"] if link is not None else None, {
            "clientId": client["id"] if client else None, "amount": round(float(amount), 2),
            "date": time.strftime("%Y-%m-%d"), "source": "payment",
            "description": (link["description"] if link is not None else "") or f"Pagamento online ({provider})",
        })
        if link is not None:
            conn.execute("UPDATE payment_links SET status = 'paid', paid_at = ? WHERE id = ?", (db.now_iso(), link["id"]))
        if client:
            row = conn.execute("SELECT * FROM clients WHERE id = ?", (client["id"],)).fetchone()
            update_entity(conn, "clients", row, {"returned": True})
        db.log_event(conn, shop_id, provider, integration_id, "webhook", "ok",
                     f"Pagamento de {money_label(amount)} confirmado" + (f" ({client['name']})." if client else "."))
    emit_event(request, shop_id, "payment.received", dispatch)
    return dispatch


def _link(conn: sqlite3.Connection, shop_id: str, link_id: str = "", provider_ref: str = "") -> sqlite3.Row | None:
    if link_id:
        row = conn.execute("SELECT * FROM payment_links WHERE id = ? AND shop_id = ?", (link_id, shop_id)).fetchone()
        if row:
            return row
    if provider_ref:
        return conn.execute("SELECT * FROM payment_links WHERE provider_ref = ? AND shop_id = ?", (provider_ref, shop_id)).fetchone()
    return None


@router.post("/payments/{provider}")
async def payment_webhook(provider: str, request: Request, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    raw = await request.body()
    try:
        payload: Any = json.loads(raw or b"{}")
    except ValueError:
        payload = {}
    if not isinstance(payload, dict):
        payload = {}
    demo = request.app.state.settings.demo_providers

    if provider in ("mercadopago", "asaas"):
        iid = request.query_params.get("i", "")
        row = conn.execute("SELECT * FROM integrations WHERE id = ? AND provider = ?", (iid, provider)).fetchone()
        if not row:
            raise HTTPException(404, "Integração não encontrada (use a URL de webhook mostrada na tela de Integrações).")
        config, secrets = db.loads(row["config"]), integration_secrets(request, row)
        if provider == "mercadopago":
            pid = str((payload.get("data") or {}).get("id") or request.query_params.get("data.id")
                      or request.query_params.get("id") or "")
            kind = payload.get("type") or payload.get("topic") or request.query_params.get("type") or request.query_params.get("topic")
            if kind != "payment" or not pid:
                return {"ok": True, "recorded": False}
        else:
            pay = payload.get("payment") or {}
            pid = str(pay.get("id") or "")
            if payload.get("event") not in ("PAYMENT_RECEIVED", "PAYMENT_CONFIRMED") or not pid:
                return {"ok": True, "recorded": False}
        if demo:
            if provider == "mercadopago":
                info = {"paid": payload.get("status", "approved") == "approved",
                        "amount": float(payload.get("transaction_amount") or payload.get("amount") or 0),
                        "reference": payload.get("external_reference") or ""}
            else:
                info = {"paid": True, "amount": float(pay.get("value") or 0), "reference": pay.get("externalReference") or "",
                        "paymentLink": pay.get("paymentLink") or ""}
        else:
            try:
                info = await run_in_threadpool(providers.fetch_payment, provider, config, secrets, pid)
            except providers.ProviderError as exc:
                db.log_event(conn, row["shop_id"], provider, row["id"], "error", "error", f"Webhook de pagamento: {exc}")
                raise HTTPException(502, str(exc))
        if not info.get("paid"):
            db.log_event(conn, row["shop_id"], provider, row["id"], "webhook", "ok", f"Pagamento {pid} ainda não aprovado.")
            return {"ok": True, "recorded": False}
        link = _link(conn, row["shop_id"], info.get("reference", ""), info.get("paymentLink", ""))
        d = record_payment(request, conn, row["shop_id"], provider, row["id"], info["amount"], pid, link)
        return {"ok": True, "recorded": bool(d)}

    raise HTTPException(404, "Provedor de pagamento desconhecido.")
