"""Regras compartilhadas entre routers: entidades, integrações, disparos, alertas e webhooks de saída."""
from __future__ import annotations

import re
import sqlite3
import threading
import unicodedata
from datetime import date
from typing import Any

from fastapi import HTTPException, Request

from . import audit, db, providers
from .security import decrypt_json, mask_secret

# ---------------------------------------------------------------- automações (iguais ao seed do front)
AUTOMATIONS: list[dict] = [
    {"id": "repurchase", "title": "Reposição de lentes", "desc": "Avisa 30 dias antes de o ciclo acabar e oferece a reposição com um clique.", "icon": "i-refresh", "tone": "blue", "trigger": "30 dias antes do fim", "steps": ["Ciclo terminando", "WhatsApp", "Link 1 clique", "Nova compra"], "result": ""},
    {"id": "rx", "title": "Renovação de receita", "desc": "Lembra o cliente 30 dias antes do vencimento e agenda o novo exame.", "icon": "i-calendar", "tone": "cyan", "trigger": "30 dias antes do vencimento", "steps": ["Receita vencendo", "Mensagem", "Agendamento", "Exame feito"], "result": ""},
    {"id": "checkin", "title": "Check-in de adaptação", "desc": "Pergunta como foi a adaptação ao novo grau 7 dias após a entrega.", "icon": "i-alert", "tone": "red", "trigger": "7 dias após a entrega", "steps": ["Entrega", "Pergunta", "Resposta", "Alerta ou indicação"], "result": ""},
    {"id": "spa", "title": "Spa dos Óculos", "desc": "Convida para limpeza ultrassônica, ajuste e troca de plaquetas grátis.", "icon": "i-sparkles", "tone": "green", "trigger": "A cada 4 ou 6 meses", "steps": ["4–6 meses", "Convite", "Visita à loja", "Oportunidade de venda"], "result": ""},
    {"id": "referral", "title": "Gatilho de indicação", "desc": "Após elogio, dispara avaliação no Google e cupom para indicar alguém.", "icon": "i-gift", "tone": "violet", "trigger": "Após resposta positiva", "steps": ["Check-in positivo", "Google Review", "Cupom", "Novo cliente"], "result": ""},
    {"id": "ready", "title": "Óculos prontos", "desc": "Avisa o cliente pelo WhatsApp assim que a ordem de serviço fica pronta para retirada.", "icon": "i-check-circle", "tone": "green", "trigger": "Venda muda para \"pronto\"", "steps": ["Laboratório", "Montagem", "Pronto", "Aviso no WhatsApp"], "result": "", "transactional": True},
    {"id": "birthday", "title": "Aniversário", "desc": "Manda os parabéns no dia do aniversário, com um mimo para usar na ótica.", "icon": "i-gift", "tone": "violet", "trigger": "No dia do aniversário", "steps": ["Aniversário", "Parabéns no WhatsApp", "Cupom", "Visita à loja"], "result": ""},
]
AUTOMATION_IDS = {a["id"] for a in AUTOMATIONS}
# Mensagens de serviço avulsas (não são automações que se ligam/desligam).
SERVICE_MESSAGES = {"receipt": "Recibo e garantia"}
# aliases usados pelos templates/disparos do front
AUTOMATION_ALIASES = {
    "reposicao": "repurchase", "renovacao": "rx", "indicacao": "referral",
    "reposição de lentes": "repurchase", "renovação de receita": "rx", "check-in 7 dias": "checkin",
    "check-in de adaptação": "checkin", "spa dos óculos": "spa", "indicação + google": "referral",
    "gatilho de indicação": "referral", "óculos prontos": "ready", "aviso de óculos pronto": "ready",
    "aniversário": "birthday", "aniversario": "birthday", "feliz aniversário": "birthday",
    "recibo": "receipt", "recibo e garantia": "receipt",
}
# Mensagens de serviço (ex.: óculos prontos) não são marketing: saem mesmo para quem pediu SAIR.
TRANSACTIONAL_AUTOMATIONS = {a["id"] for a in AUTOMATIONS if a.get("transactional")} | set(SERVICE_MESSAGES)


def automation_id(value: str | None) -> str | None:
    if not value:
        return None
    v = value.strip()
    if v in AUTOMATION_IDS or v in SERVICE_MESSAGES:
        return v
    return AUTOMATION_ALIASES.get(v.lower())


def automation_title(aid: str) -> str:
    if aid in SERVICE_MESSAGES:
        return SERVICE_MESSAGES[aid]
    return next((a["title"] for a in AUTOMATIONS if a["id"] == aid), aid)


def automation_paused(conn: sqlite3.Connection, user_id: str, aid: str | None) -> bool:
    """Só automações de verdade podem estar pausadas (mensagens de serviço sempre saem)."""
    return bool(aid) and aid in AUTOMATION_IDS and not automation_states(conn, user_id)[aid]


def automation_states(conn: sqlite3.Connection, user_id: str) -> dict[str, bool]:
    rows = conn.execute("SELECT automation_id, is_on FROM user_automations WHERE user_id = ?", (user_id,)).fetchall()
    states = {a["id"]: True for a in AUTOMATIONS}
    states.update({r["automation_id"]: bool(r["is_on"]) for r in rows})
    return states


# ---------------------------------------------------------------- configurações
DEFAULT_WARRANTY_TERMS = (
    "A garantia cobre defeitos de fabricação da armação e das lentes nos prazos acima, contados da entrega. "
    "Não cobre quebra, riscos, mau uso, quedas, contato com produtos químicos ou calor, nem ajustes feitos fora da ótica. "
    "Para usar a garantia, apresente este recibo. Adaptação ao grau: procure a ótica em até 30 dias após a entrega."
)
SHOP_DEFAULTS = {"monthlyLimit": 500, "lgpdCnpj": "", "lgpdContact": "", "lgpdAddress": "",
                 "warrantyFrameMonths": 12, "warrantyLensMonths": 3, "warrantyTerms": DEFAULT_WARRANTY_TERMS,
                 "shopWhatsapp": ""}
USER_DEFAULTS = {"sentBaseline": 0, "revenuePrevious": 0, "sentPrevious": 0, "returnPrevious": 0, "chartRange": "8 semanas", "notifReadSig": "", "theme": "azul", "lang": "pt"}


def get_settings(conn: sqlite3.Connection, shop_id: str, user_id: str) -> dict:
    shop = conn.execute("SELECT name, logo, settings FROM shops WHERE id = ?", (shop_id,)).fetchone()
    urow = conn.execute("SELECT data FROM user_settings WHERE user_id = ?", (user_id,)).fetchone()
    out: dict[str, Any] = {"brand": {"name": shop["name"], "logo": shop["logo"]}}
    out.update(SHOP_DEFAULTS)
    out.update({k: v for k, v in db.loads(shop["settings"]).items() if k in SHOP_DEFAULTS})
    out.update(USER_DEFAULTS)
    out.update({k: v for k, v in db.loads(urow["data"] if urow else None).items() if k in USER_DEFAULTS})
    out["onboarded"] = True
    return out


def save_settings(conn: sqlite3.Connection, shop_id: str, user_id: str, patch: dict) -> None:
    brand = patch.pop("brand", None) or {}
    if brand.get("name") is not None:
        conn.execute("UPDATE shops SET name = ? WHERE id = ?", (brand["name"], shop_id))
    if brand.get("logo") is not None:
        conn.execute("UPDATE shops SET logo = ? WHERE id = ?", (brand["logo"], shop_id))
    shop_patch = {k: v for k, v in patch.items() if k in SHOP_DEFAULTS and v is not None}
    user_patch = {k: v for k, v in patch.items() if k in USER_DEFAULTS and v is not None}
    if shop_patch:
        cur = db.loads(conn.execute("SELECT settings FROM shops WHERE id = ?", (shop_id,)).fetchone()["settings"])
        cur.update(shop_patch)
        conn.execute("UPDATE shops SET settings = ? WHERE id = ?", (db.dumps(cur), shop_id))
    if user_patch:
        row = conn.execute("SELECT data FROM user_settings WHERE user_id = ?", (user_id,)).fetchone()
        cur = db.loads(row["data"] if row else None)
        cur.update(user_patch)
        conn.execute("INSERT INTO user_settings (user_id, data) VALUES (?, ?)"
                     " ON CONFLICT(user_id) DO UPDATE SET data = excluded.data", (user_id, db.dumps(cur)))


# ---------------------------------------------------------------- entidades
def row_to_entity(row: sqlite3.Row) -> dict:
    out = db.loads(row["data"])
    out.update(id=row["id"], ownerUserId=row["owner_user_id"], createdAt=row["created_at"], updatedAt=row["updated_at"])
    return out


def insert_entity(conn: sqlite3.Connection, table: str, shop_id: str, owner_user_id: str | None, data: dict,
                  id_: str | None = None) -> dict:
    now = db.now_iso()
    eid = id_ or db.new_id()
    conn.execute(
        f"INSERT INTO {table} (id, shop_id, owner_user_id, client_id, data, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
        (eid, shop_id, owner_user_id, data.get("clientId") or None, db.dumps(data), now, now),
    )
    return {**data, "id": eid, "ownerUserId": owner_user_id, "createdAt": now, "updatedAt": now}


def get_entity(conn: sqlite3.Connection, table: str, shop_id: str, eid: str) -> sqlite3.Row:
    row = conn.execute(f"SELECT * FROM {table} WHERE id = ? AND shop_id = ?", (eid, shop_id)).fetchone()
    if not row:
        raise HTTPException(404, "Registro não encontrado.")
    return row


def update_entity(conn: sqlite3.Connection, table: str, row: sqlite3.Row, patch: dict) -> dict:
    data = db.loads(row["data"])
    data.update(patch)
    now = db.now_iso()
    conn.execute(f"UPDATE {table} SET data = ?, client_id = ?, updated_at = ? WHERE id = ?",
                 (db.dumps(data), data.get("clientId") or None, now, row["id"]))
    return {**data, "id": row["id"], "ownerUserId": row["owner_user_id"], "createdAt": row["created_at"], "updatedAt": now}


def get_client(conn: sqlite3.Connection, shop_id: str, client_id: str | None) -> dict | None:
    if not client_id:
        return None
    row = conn.execute("SELECT * FROM clients WHERE id = ? AND shop_id = ?", (client_id, shop_id)).fetchone()
    return row_to_entity(row) if row else None


def find_client_by_phone(conn: sqlite3.Connection, shop_id: str, phone: str) -> dict | None:
    tail = providers.phone_digits(phone)[-8:]
    if len(tail) < 8:
        return None
    for row in conn.execute("SELECT * FROM clients WHERE shop_id = ?", (shop_id,)):
        c = row_to_entity(row)
        if providers.phone_digits(c.get("phone", ""))[-8:] == tail:
            return c
    return None


def money_label(v: float) -> str:
    if not v:
        return "—"
    s = f"{v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    if s.endswith(",00"):
        s = s[:-3]
    return "R$ " + s


def month_dispatch_count(conn: sqlite3.Connection, shop_id: str) -> int:
    prefix = date.today().strftime("%Y-%m")
    # pagamentos confirmados também viram registros em dispatches, mas não são disparos de mensagem
    return conn.execute("SELECT COUNT(*) FROM dispatches WHERE shop_id = ? AND json_extract(data, '$.date') LIKE ?"
                        " AND COALESCE(json_extract(data, '$.automation'), '') <> 'Pagamento'",
                        (shop_id, prefix + "%")).fetchone()[0]


# ---------------------------------------------------------------- alertas por resposta negativa
NEGATIVE_PATTERNS = [
    r"\bdor(es)?\b", r"incomod", r"\bruim\b", r"problema", r"\btort[oa]s?\b", r"quebr", r"emba[çc]", r"tont",
    r"reclam", r"p[ée]ssim", r"n[ãa]o gostei", r"arranh", r"secand", r"ressecad", r"irrit", r"vermelh",
    r"devolv", r"estorn", r"cancel", r"horr[íi]vel", r"insatisfeit", "😕", "😞", "☹", "😡", "😠", "👎",
]
_NEG_RE = re.compile("|".join(NEGATIVE_PATTERNS), re.IGNORECASE)


def is_negative(text: str) -> bool:
    return bool(_NEG_RE.search(text or ""))


# ---------------------------------------------------------------- LGPD: pedir para sair / voltar a receber
OPT_OUT_WORDS = {"sair", "parar", "pare", "stop", "cancelar", "descadastrar", "remover", "nao quero mais",
                 "nao quero receber", "nao quero mais receber", "nao enviar", "nao me envie mais"}
OPT_IN_WORDS = {"voltar", "aceito", "quero receber", "pode enviar"}


def _plain(text: str) -> str:
    t = unicodedata.normalize("NFD", text or "").encode("ascii", "ignore").decode("ascii").lower()
    return re.sub(r"\s+", " ", re.sub(r"[^a-z ]", " ", t)).strip()


def consent_command(text: str) -> str | None:
    """'denied' para SAIR e equivalentes, 'granted' para VOLTAR; None para qualquer outra mensagem."""
    t = _plain(text)
    if t in OPT_OUT_WORDS:
        return "denied"
    if t in OPT_IN_WORDS:
        return "granted"
    return None


def client_opted_out(client: dict | None) -> bool:
    return bool(client) and client.get("consent") == "denied"


def set_consent(conn: sqlite3.Connection, shop_id: str, client: dict, value: str, source: str) -> dict:
    row = conn.execute("SELECT * FROM clients WHERE id = ? AND shop_id = ?", (client["id"], shop_id)).fetchone()
    item = update_entity(conn, "clients", row, {"consent": value, "consentAt": db.now_iso(), "consentSource": source})
    verb = "pediu para não receber mais mensagens" if value == "denied" else "voltou a aceitar mensagens"
    audit.record(conn, shop_id, None, "update", "clients", client["id"], f'Cliente "{client.get("name", "")}" {verb} ({source})',
                 {"consent": [client.get("consent", ""), value]}, user_name="Sistema (WhatsApp)")
    return item


def handle_inbound_reply(request: Request, conn: sqlite3.Connection, shop_id: str, provider: str,
                         integration_id: str | None, from_phone: str, text: str) -> dict | None:
    client = find_client_by_phone(conn, shop_id, from_phone)
    who = client["name"] if client else from_phone
    command = consent_command(text)
    if command and client:
        set_consent(conn, shop_id, client, command, "Respondeu " + text.strip()[:30] + " no WhatsApp")
        db.log_event(conn, shop_id, provider, integration_id, "webhook", "ok",
                     f"{who} " + ("pediu para sair: mensagens de marketing bloqueadas." if command == "denied"
                                  else "voltou a aceitar mensagens."))
        return None
    if not is_negative(text):
        db.log_event(conn, shop_id, provider, integration_id, "webhook", "ok", f"Resposta de {who} recebida.")
        return None
    alert = insert_entity(conn, "alerts", shop_id, client.get("ownerUserId") if client else None, {
        "clientId": client["id"] if client else None, "message": text[:1000], "ago": "agora", "priority": "alta",
        "source": provider, "from": from_phone,
    })
    db.log_event(conn, shop_id, provider, integration_id, "webhook", "ok", f"Resposta negativa de {who}: alerta criado.")
    emit_event(request, shop_id, "alert.created", alert)
    return alert


STATUS_LABELS = {"sent": "Enviado", "delivered": "Entregue", "read": "Lido", "failed": "Falhou", "undelivered": "Falhou",
                 "queued": "Na fila", "accepted": "Na fila", "sending": "Enviando", "received": "Recebido"}


def update_dispatch_status(conn: sqlite3.Connection, external_id: str, status: str, shop_ids: list[str]) -> dict | None:
    if not external_id or not shop_ids:
        return None
    marks = ",".join("?" * len(shop_ids))
    row = conn.execute(f"SELECT * FROM dispatches WHERE shop_id IN ({marks}) AND json_extract(data, '$.externalId') = ?",
                       (*shop_ids, external_id)).fetchone()
    if not row:
        return None
    return update_entity(conn, "dispatches", row, {"status": status, "result": STATUS_LABELS.get(status, status)})


# ---------------------------------------------------------------- integrações
def base_url(request: Request) -> str:
    return request.app.state.settings.public_url or str(request.base_url).rstrip("/")


def serialize_integration(request: Request, row: sqlite3.Row) -> dict:
    secrets = decrypt_json(request.app.state.fernet, row["secrets_enc"])
    spec = providers.PROVIDER_MAP.get(row["provider"], {"fields": []})
    secret_fields = [f["name"] for f in spec["fields"] if f["type"] == "secret"]
    out = {
        "id": row["id"], "provider": row["provider"], "name": row["name"], "status": row["status"],
        "config": db.loads(row["config"]),
        "secretsMasked": {k: mask_secret(secrets[k]) for k in secret_fields if secrets.get(k)},
        "lastTestAt": row["last_test_at"], "lastError": row["last_error"],
        "createdAt": row["created_at"], "updatedAt": row["updated_at"],
    }
    base = base_url(request)
    hooks = {"whatsapp": "/api/webhooks/whatsapp",
             "mercadopago": f"/api/webhooks/payments/mercadopago?i={row['id']}",
             "asaas": f"/api/webhooks/payments/asaas?i={row['id']}"}
    if row["provider"] in hooks:
        out["webhookUrl"] = base + hooks[row["provider"]]
    if row["provider"] == "google_business":
        out["oauthConnected"] = bool(secrets.get("refreshToken"))
        if out["config"].get("clientId"):
            out["oauthStartUrl"] = f"{base}/api/oauth/google/start?integrationId={row['id']}"
        if out["config"].get("placeId"):
            out["reviewUrl"] = f"https://search.google.com/local/writereview?placeid={out['config']['placeId']}"
    return out


def connected_integration(request: Request, conn: sqlite3.Connection, shop_id: str, provider_keys: list[str]):
    """Primeira integração conectada entre os provedores informados -> (row, config, secrets) ou None."""
    marks = ",".join("?" * len(provider_keys))
    rows = conn.execute(f"SELECT * FROM integrations WHERE shop_id = ? AND status = 'connected' AND provider IN ({marks})"
                        " ORDER BY created_at", (shop_id, *provider_keys)).fetchall()
    rows.sort(key=lambda r: provider_keys.index(r["provider"]))
    if not rows:
        return None
    row = rows[0]
    return row, db.loads(row["config"]), decrypt_json(request.app.state.fernet, row["secrets_enc"])


def integration_secrets(request: Request, row: sqlite3.Row) -> dict:
    return decrypt_json(request.app.state.fernet, row["secrets_enc"])


# ---------------------------------------------------------------- webhooks de saída
def emit_event(request: Request, shop_id: str, event: str, data: dict) -> None:
    """Entrega o evento (em segundo plano) para webhooks de saída conectados que o assinam."""
    settings = request.app.state.settings
    fernet = request.app.state.fernet
    conn = db.connect(settings.db_path)
    try:
        rows = conn.execute("SELECT * FROM integrations WHERE shop_id = ? AND provider = 'webhook' AND status = 'connected'",
                            (shop_id,)).fetchall()
    finally:
        conn.close()
    targets = []
    for row in rows:
        cfg = db.loads(row["config"])
        events = [e.strip() for e in str(cfg.get("events") or "").split(",") if e.strip()]
        if events and event not in events and "*" not in events:
            continue
        targets.append((row["id"], cfg.get("url"), decrypt_json(fernet, row["secrets_enc"]).get("hmacSecret", "")))
    if not targets:
        return

    def worker() -> None:
        c = db.connect(settings.db_path)
        try:
            for iid, url, secret in targets:
                if settings.demo_providers:
                    db.log_event(c, shop_id, "webhook", iid, "send", "ok", f"Evento {event} (simulado, modo demo).")
                    continue
                try:
                    code = providers.deliver_webhook(url, secret, event, data)
                    db.log_event(c, shop_id, "webhook", iid, "send", "ok", f"Evento {event} entregue (HTTP {code}).")
                except providers.ProviderError as exc:
                    db.log_event(c, shop_id, "webhook", iid, "error", "error", f"Evento {event}: {exc}")
        finally:
            c.close()

    threading.Thread(target=worker, daemon=True).start()
