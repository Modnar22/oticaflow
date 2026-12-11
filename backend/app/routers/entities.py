"""CRUD genérico das entidades do front + usuários, automações, configurações e uploads.

Obs.: este módulo não usa `from __future__ import annotations` porque os modelos de corpo são
definidos dinamicamente por entidade (closures) e o FastAPI precisa das anotações reais.
"""
import base64
import re
import secrets
from datetime import date, datetime, timedelta, timezone
import sqlite3
from typing import Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError

from .. import audit, db
from ..schemas import (ENTITY_MODELS, ENTITY_PATCH_MODELS, AutomationPatch, ClientIn, SettingsPatch, UserCreate,
                       UserUpdate)
from ..security import Ctx, admin_ctx, current_ctx, get_db, hash_password, sha256_hex
from ..services import (AUTOMATIONS, AUTOMATION_IDS, TRANSACTIONAL_AUTOMATIONS, automation_id, automation_paused, automation_title, client_opted_out, get_client, automation_states, emit_event, get_entity,
                        get_settings, insert_entity, month_dispatch_count, row_to_entity, save_settings,
                        update_entity)

router = APIRouter(prefix="/api", tags=["dados"])

CLIENT_LINKED = ("alerts", "checkins", "referrals", "purchases", "surveys")
CREATE_EVENTS = {"dispatches": "dispatch.created", "alerts": "alert.created"}


def _matches(item: dict, q: str) -> bool:
    q = q.casefold()
    return any(q in str(v).casefold() for k, v in item.items() if isinstance(v, (str, int, float)) and k != "photo")


def _sort(table: str, items: list[dict]) -> list[dict]:
    if table == "spa":
        return sorted(items, key=lambda x: (x.get("date") or "", x.get("day") or "", x.get("time") or ""))
    if table in ("dispatches", "checkins", "referrals"):
        return sorted(items, key=lambda x: (x.get("date") or "", x.get("createdAt") or ""), reverse=True)
    return sorted(items, key=lambda x: x.get("createdAt") or "", reverse=True)


def _check_client(conn: sqlite3.Connection, shop_id: str, data: dict) -> None:
    cid = data.get("clientId")
    if cid and not conn.execute("SELECT 1 FROM clients WHERE id = ? AND shop_id = ?", (cid, shop_id)).fetchone():
        raise HTTPException(422, "Cliente informado (clientId) não existe nesta loja.")
    fid = data.get("friendClientId")
    if fid and not conn.execute("SELECT 1 FROM clients WHERE id = ? AND shop_id = ?", (fid, shop_id)).fetchone():
        raise HTTPException(422, "Cliente indicado (friendClientId) não existe nesta loja.")
    pids = [data.get("productId")] + [i.get("productId") for i in data.get("items") or [] if isinstance(i, dict)]
    for pid in filter(None, pids):
        if not conn.execute("SELECT 1 FROM products WHERE id = ? AND shop_id = ?", (pid, shop_id)).fetchone():
            raise HTTPException(422, "Produto informado (productId) não existe no inventário desta loja.")


def _check_cpf_unique(conn: sqlite3.Connection, shop_id: str, cpf: str, except_id: str | None = None) -> None:
    if not cpf:
        return
    row = conn.execute("SELECT id, json_extract(data, '$.name') AS name FROM clients WHERE shop_id = ?"
                       " AND json_extract(data, '$.cpf') = ? AND id <> ?", (shop_id, cpf, except_id or "")).fetchone()
    if row:
        raise HTTPException(409, f"Este CPF já está cadastrado para {row['name']}.")


def _user_label(conn: sqlite3.Connection, user_id: str) -> str:
    row = conn.execute("SELECT name FROM users WHERE id = ?", (user_id,)).fetchone()
    return row["name"] if row else ""


def _prepare_order(conn: sqlite3.Connection, ctx: Ctx, data: dict, before: dict | None) -> None:
    """Número sequencial, nome do cliente e histórico de etapas (sempre definidos pelo servidor)."""
    client = conn.execute("SELECT json_extract(data, '$.name') AS name FROM clients WHERE id = ? AND shop_id = ?",
                          (data["clientId"], ctx.shop_id)).fetchone()
    data["clientName"] = client["name"] if client else data.get("clientName", "")
    if before is None:
        last = conn.execute("SELECT MAX(CAST(json_extract(data, '$.number') AS INTEGER)) FROM orders WHERE shop_id = ?",
                            (ctx.shop_id,)).fetchone()[0]
        data["number"] = (last or 0) + 1
        data["purchaseId"] = None
        data["statusHistory"] = [{"status": data["status"], "at": db.now_iso(), "by": _user_label(conn, ctx.user_id)}]
        return
    if before.get("status") == "cancelado":
        raise HTTPException(409, "Venda cancelada não pode ser alterada.")
    if data["clientId"] != before.get("clientId"):
        raise HTTPException(409, "O cliente de uma venda não pode ser trocado. Cancele e lance uma nova venda.")
    old_pays = before.get("payments") or []
    if [_pay_key(p) for p in data["payments"][:len(old_pays)]] != [_pay_key(p) for p in old_pays]:
        raise HTTPException(409, "Pagamentos já lançados não podem ser alterados ou removidos (eles entram no caixa).")
    data["number"] = before.get("number", 0)
    data["purchaseId"] = before.get("purchaseId")
    history = list(before.get("statusHistory") or [])
    if data["status"] != before.get("status"):
        history.append({"status": data["status"], "at": db.now_iso(), "by": _user_label(conn, ctx.user_id)})
    data["statusHistory"] = history


def _pay_key(p: dict) -> tuple:
    return (p.get("method"), round(float(p.get("amount") or 0), 2), p.get("date"), int(p.get("installments") or 1))


def _qty_by_product(order: dict | None) -> dict[str, int]:
    """Quantidade reservada do estoque por produto (venda cancelada não reserva nada)."""
    out: dict[str, int] = {}
    if not order or order.get("status") == "cancelado":
        return out
    for item in order.get("items") or []:
        if item.get("productId"):
            out[item["productId"]] = out.get(item["productId"], 0) + int(item.get("qty") or 1)
    return out


def _apply_order_effects(conn: sqlite3.Connection, ctx: Ctx, data: dict, before: dict | None) -> None:
    """Tudo o que a venda movimenta, na mesma transação: estoque, compra (receita) e cadastro do cliente.
    Se qualquer passo falhar, nada é gravado."""
    today = db.now_iso()[:10]
    who = data.get("clientName", "")
    old_q, new_q = _qty_by_product(before), _qty_by_product(data)
    if before is None:
        reason = f"Venda OS #{data['number']}"
    elif data["status"] == "cancelado":
        reason = f"Cancelamento OS #{data['number']}"
    else:
        reason = f"Ajuste da OS #{data['number']}"
    for pid in sorted(set(old_q) | set(new_q)):
        delta = new_q.get(pid, 0) - old_q.get(pid, 0)
        if not delta:
            continue
        row = conn.execute("SELECT * FROM products WHERE id = ? AND shop_id = ?", (pid, ctx.shop_id)).fetchone()
        if not row:
            continue
        prod = db.loads(row["data"])
        stock = max(0, int(prod.get("stock") or 0) - delta)
        movement = {"id": "m" + db.new_id()[:12], "type": "saida" if delta > 0 else "entrada", "qty": abs(delta),
                    "date": today, "reason": reason, "clientId": data["clientId"], "clientName": who}
        after = update_entity(conn, "products", row, {"stock": stock, "movements": [movement, *(prod.get("movements") or [])]})
        audit.record_entity(conn, ctx.shop_id, ctx.user_id, "update", "products", pid, before=prod, after=after,
                            summary=f'Estoque de "{prod.get("name", "")}": {prod.get("stock", 0)} → {stock} ({reason})')

    # compra vinculada: é ela que alimenta receita, relatórios e "receita recuperada"
    pid_main = next((i.get("productId") for i in data["items"] if i.get("productId")), None)
    desc = f"OS #{data['number']} — " + ", ".join(i["description"] for i in data["items"])
    purchase = {"clientId": data["clientId"], "productId": pid_main, "amount": data["total"], "date": data["date"],
                "description": desc[:80], "source": data.get("source") or "other"}
    prow = conn.execute("SELECT * FROM purchases WHERE id = ? AND shop_id = ?",
                        (data.get("purchaseId") or "", ctx.shop_id)).fetchone()
    if data["status"] == "cancelado":
        if prow:
            conn.execute("DELETE FROM purchases WHERE id = ?", (prow["id"],))
        data["purchaseId"] = None
    elif prow:
        update_entity(conn, "purchases", prow, purchase)
    else:
        data["purchaseId"] = insert_entity(conn, "purchases", ctx.shop_id, ctx.user_id, purchase)["id"]

    # cadastro do cliente: última compra (alimenta as automações) e data de entrega
    crow = conn.execute("SELECT * FROM clients WHERE id = ? AND shop_id = ?", (data["clientId"], ctx.shop_id)).fetchone()
    if not crow:
        return
    client = db.loads(crow["data"])
    patch: dict = {}
    if before is None:
        main = next((i for i in data["items"] if i.get("kind") == "armacao" and i.get("productId")), None) \
            or next((i for i in data["items"] if i.get("productId")), None) or data["items"][0]
        prow2 = conn.execute("SELECT data FROM products WHERE id = ? AND shop_id = ?",
                             (main.get("productId") or "", ctx.shop_id)).fetchone()
        prod = db.loads(prow2["data"]) if prow2 else {}
        patch = {"product": prod.get("name") or main["description"], "productId": main.get("productId") or client.get("productId"),
                 "purchaseDate": data["date"], "returned": True}
        if prod.get("category") in ("Lentes de contato", "Óculos de grau", "Óculos de sol"):
            patch["type"] = prod["category"]
    elif data["status"] == "entregue" and before.get("status") != "entregue":
        patch = {"deliveryDate": today}
    if patch:
        after = update_entity(conn, "clients", crow, patch)
        audit.record_entity(conn, ctx.shop_id, ctx.user_id, "update", "clients", crow["id"], before=client, after=after)


# ---------------------------------------------------------------- caixa do dia
def _cash_summary(conn: sqlite3.Connection, shop_id: str, day: str) -> tuple[dict[str, float], int]:
    """Recebimentos do dia por forma de pagamento (vendas canceladas não contam)."""
    summary: dict[str, float] = {}
    orders = set()
    for row in conn.execute("SELECT id, data FROM orders WHERE shop_id = ?", (shop_id,)):
        order = db.loads(row["data"])
        if order.get("status") == "cancelado":
            continue
        for p in order.get("payments") or []:
            if p.get("date") == day:
                summary[p["method"]] = round(summary.get(p["method"], 0) + float(p["amount"]), 2)
                orders.add(row["id"])
    return summary, len(orders)


def _prepare_cash(conn: sqlite3.Connection, ctx: Ctx, data: dict, before: dict | None) -> None:
    who, now = _user_label(conn, ctx.user_id), db.now_iso()
    if before is None:
        other = conn.execute("SELECT json_extract(data, '$.date') AS d FROM cash WHERE shop_id = ? AND"
                             " (json_extract(data, '$.status') = 'aberto' OR json_extract(data, '$.date') = ?)",
                             (ctx.shop_id, data["date"])).fetchone()
        if other:
            raise HTTPException(409, f"Já existe um caixa para {other['d']}. Feche o caixa aberto antes de abrir outro"
                                     " (um caixa por dia).")
        data.update(status="aberto", openedAt=now, openedBy=who, movements=[], countedCash=None, closedAt="", closedBy="")
    else:
        if before.get("status") == "fechado":
            raise HTTPException(409, "Caixa fechado não pode ser alterado.")
        data["date"], data["openedAt"], data["openedBy"] = before["date"], before["openedAt"], before["openedBy"]
        old = before.get("movements") or []
        key = lambda m: (m.get("type"), round(float(m.get("amount") or 0), 2), m.get("note") or "")  # noqa: E731
        if [key(m) for m in data["movements"][:len(old)]] != [key(m) for m in old]:
            raise HTTPException(409, "Sangrias e suprimentos já lançados não podem ser alterados.")
        data["movements"] = old + [{**m, "at": now, "by": who} for m in data["movements"][len(old):]]
    summary, count = _cash_summary(conn, ctx.shop_id, data["date"])
    moves = data["movements"]
    sangria = sum(float(m["amount"]) for m in moves if m["type"] == "sangria")
    suprimento = sum(float(m["amount"]) for m in moves if m["type"] == "suprimento")
    data["summary"], data["salesCount"] = summary, count
    data["expectedCash"] = round(float(data["openingAmount"]) + summary.get("dinheiro", 0) + suprimento - sangria, 2)
    if data["status"] == "fechado":
        if data.get("countedCash") is None:
            raise HTTPException(422, "Informe o dinheiro contado na gaveta para fechar o caixa.")
        data.update(closedAt=now, closedBy=who, difference=round(float(data["countedCash"]) - data["expectedCash"], 2))
    else:
        data.update(countedCash=None, difference=0, closedAt="", closedBy="")


MANUAL_PROVIDER = "wa.me"


def _prepare_campaign(conn: sqlite3.Connection, ctx: Ctx, data: dict, before: dict | None) -> None:
    """Link secreto gerado pelo servidor; visitas e cliques só mudam pela página pública."""
    ids = list(dict.fromkeys(data.get("productIds") or []))
    found = {r["id"] for r in conn.execute(
        f"SELECT id FROM products WHERE shop_id = ? AND id IN ({','.join('?' * len(ids))})", (ctx.shop_id, *ids))}
    missing = [i for i in ids if i not in found]
    if missing:
        raise HTTPException(422, "Produto da campanha não existe nesta loja.")
    data["productIds"] = ids
    if before is None:
        data.update(token=secrets.token_urlsafe(12), views=0, clicks={}, sent=0)
    else:
        data.update(token=before.get("token") or secrets.token_urlsafe(12), views=before.get("views", 0),
                    clicks=before.get("clicks") or {})
        data["sent"] = max(int(before.get("sent") or 0), int(data.get("sent") or 0))


SURVEY_DAYS = 7
SURVEY_SERVER_FIELDS = ("token", "expiresAt", "expiresAtTs", "status", "rating", "answers", "comment", "sentiment", "answeredAt", "checkinId")


def _prepare_survey(conn: sqlite3.Connection, ctx: Ctx, data: dict, before: dict | None) -> None:
    """Link secreto válido por 7 dias; respostas só chegam pela página pública."""
    if data.get("orderId") and not conn.execute("SELECT 1 FROM orders WHERE id = ? AND shop_id = ?",
                                                (data["orderId"], ctx.shop_id)).fetchone():
        raise HTTPException(422, "Venda informada (orderId) não existe nesta loja.")
    if before is None:
        until = datetime.now(timezone.utc) + timedelta(days=SURVEY_DAYS)
        data.update(token=secrets.token_urlsafe(16), expiresAt=until.astimezone().date().isoformat(),
                    expiresAtTs=until.isoformat(timespec="seconds"),
                    status="pendente", rating=0, answers={}, comment="", sentiment="", answeredAt="", checkinId=None)
    else:
        for k in SURVEY_SERVER_FIELDS:
            data[k] = before.get(k, data.get(k))


def _check_manual_dispatch(conn: sqlite3.Connection, ctx: Ctx, data: dict) -> None:
    """Envio manual pelo WhatsApp (wa.me): não exige integração, mas respeita automação pausada e limite mensal."""
    aid = automation_id(data.get("automation"))
    client = get_client(conn, ctx.shop_id, data.get("clientId"))
    if client_opted_out(client) and aid not in TRANSACTIONAL_AUTOMATIONS:
        raise HTTPException(409, f"{client['name']} pediu para não receber mensagens (LGPD). Só avisos de serviço,"
                                 " como óculos prontos, podem ser enviados.")
    if automation_paused(conn, ctx.user_id, aid):
        raise HTTPException(409, f"A automação '{automation_title(aid)}' está pausada. Ative-a para enviar esta mensagem.")
    limit = get_settings(conn, ctx.shop_id, ctx.user_id).get("monthlyLimit") or 0
    if limit and month_dispatch_count(conn, ctx.shop_id) >= limit:
        raise HTTPException(409, f"Limite mensal de {limit} disparos atingido. Aumente o limite em Configurações.")


def make_entity_routes(table: str) -> None:
    Model = ENTITY_MODELS[table]
    Patch = ENTITY_PATCH_MODELS[table]

    def list_items(q: Optional[str] = None, clientId: Optional[str] = None, mine: bool = False,
                   limit: int = Query(1000, ge=1, le=5000), offset: int = Query(0, ge=0),
                   ctx: Ctx = Depends(current_ctx), conn: sqlite3.Connection = Depends(get_db)) -> list:
        sql, args = f"SELECT * FROM {table} WHERE shop_id = ?", [ctx.shop_id]
        if clientId:
            sql += " AND client_id = ?"
            args.append(clientId)
        if mine:
            sql += " AND owner_user_id = ?"
            args.append(ctx.user_id)
        items = [row_to_entity(r) for r in conn.execute(sql, args)]
        if q:
            items = [i for i in items if _matches(i, q)]
        return _sort(table, items)[offset:offset + limit]

    def create_item(body: Model, request: Request, ctx: Ctx = Depends(current_ctx),
                    conn: sqlite3.Connection = Depends(get_db)) -> dict:
        data = body.model_dump()
        _check_client(conn, ctx.shop_id, data)
        if table == "dispatches" and data.get("provider") == MANUAL_PROVIDER:
            _check_manual_dispatch(conn, ctx, data)
            data["status"] = data.get("status") or "enviado manualmente"
        if table == "clients":
            _check_cpf_unique(conn, ctx.shop_id, data.get("cpf", ""))
        with db.tx(conn):
            if table == "orders":
                _prepare_order(conn, ctx, data, None)
                _apply_order_effects(conn, ctx, data, None)
            if table == "cash":
                _prepare_cash(conn, ctx, data, None)
            if table == "campaigns":
                _prepare_campaign(conn, ctx, data, None)
            if table == "surveys":
                _prepare_survey(conn, ctx, data, None)
            item = insert_entity(conn, table, ctx.shop_id, ctx.user_id, data)
            audit.record_entity(conn, ctx.shop_id, ctx.user_id, "create", table, item["id"], after=item)
        if table in CREATE_EVENTS:
            emit_event(request, ctx.shop_id, CREATE_EVENTS[table], item)
        return item

    def get_item(item_id: str, ctx: Ctx = Depends(current_ctx), conn: sqlite3.Connection = Depends(get_db)) -> dict:
        return row_to_entity(get_entity(conn, table, ctx.shop_id, item_id))

    def patch_item(item_id: str, body: Patch, ctx: Ctx = Depends(current_ctx),
                   conn: sqlite3.Connection = Depends(get_db)) -> dict:
        row = get_entity(conn, table, ctx.shop_id, item_id)
        patch = body.model_dump(exclude_unset=True, exclude_none=True)
        _check_client(conn, ctx.shop_id, patch)
        before = db.loads(row["data"])
        # revalida o registro completo (regras entre campos, ex.: spa.date -> day)
        try:
            merged = Model.model_validate({**before, **patch}).model_dump()
        except ValidationError as exc:
            raise RequestValidationError(exc.errors()) from None
        if table == "clients":
            _check_cpf_unique(conn, ctx.shop_id, merged.get("cpf", ""), item_id)
        with db.tx(conn):
            if table == "orders":
                _prepare_order(conn, ctx, merged, before)
                _apply_order_effects(conn, ctx, merged, before)
            if table == "cash":
                _prepare_cash(conn, ctx, merged, before)
            if table == "campaigns":
                _prepare_campaign(conn, ctx, merged, before)
            if table == "surveys":
                _prepare_survey(conn, ctx, merged, before)
            item = update_entity(conn, table, row, merged)
            audit.record_entity(conn, ctx.shop_id, ctx.user_id, "update", table, item_id, before=before, after=item)
        return item

    def delete_item(item_id: str, ctx: Ctx = Depends(current_ctx), conn: sqlite3.Connection = Depends(get_db)) -> dict:
        row = get_entity(conn, table, ctx.shop_id, item_id)
        if table == "orders":
            raise HTTPException(409, "Vendas não são excluídas: use \"Cancelar venda\" para manter o histórico.")
        if table == "cash":
            raise HTTPException(409, "O caixa não é excluído: ele fica no histórico.")
        if table == "purchases" and conn.execute(
                "SELECT 1 FROM orders WHERE shop_id = ? AND json_extract(data, '$.purchaseId') = ?",
                (ctx.shop_id, item_id)).fetchone():
            raise HTTPException(409, "Esta compra pertence a uma venda: cancele a venda em Vendas.")
        if table == "clients" and conn.execute("SELECT 1 FROM orders WHERE shop_id = ? AND client_id = ?",
                                               (ctx.shop_id, item_id)).fetchone():
            raise HTTPException(409, "Este cliente tem vendas registradas e não pode ser excluído.")
        with db.tx(conn):
            if table == "clients":
                for t in CLIENT_LINKED:
                    conn.execute(f"DELETE FROM {t} WHERE shop_id = ? AND client_id = ?", (ctx.shop_id, item_id))
            conn.execute(f"DELETE FROM {table} WHERE id = ? AND shop_id = ?", (item_id, ctx.shop_id))
            audit.record_entity(conn, ctx.shop_id, ctx.user_id, "delete", table, item_id, before=db.loads(row["data"]))
        return {"ok": True}

    path = f"/{table}"
    tags = [table]
    router.add_api_route(path, list_items, methods=["GET"], tags=tags, name=f"list_{table}")
    router.add_api_route(path, create_item, methods=["POST"], status_code=201, tags=tags, name=f"create_{table}")
    router.add_api_route(path + "/{item_id}", get_item, methods=["GET"], tags=tags, name=f"get_{table}")
    router.add_api_route(path + "/{item_id}", patch_item, methods=["PATCH"], tags=tags, name=f"patch_{table}")
    router.add_api_route(path + "/{item_id}", delete_item, methods=["DELETE"], tags=tags, name=f"delete_{table}")


@router.post("/alerts/{item_id}/resolve", tags=["alerts"])
def resolve_alert(item_id: str, ctx: Ctx = Depends(current_ctx), conn: sqlite3.Connection = Depends(get_db)) -> dict:
    row = get_entity(conn, "alerts", ctx.shop_id, item_id)
    conn.execute("DELETE FROM alerts WHERE id = ? AND shop_id = ?", (item_id, ctx.shop_id))
    audit.record_entity(conn, ctx.shop_id, ctx.user_id, "delete", "alerts", item_id, before=db.loads(row["data"]),
                        summary="Alerta resolvido: " + str(db.loads(row["data"]).get("message", ""))[:120])
    return {"ok": True}


IMPORT_MAX_ROWS = 5000


def _phone_key(phone: str) -> str:
    """Telefone só com dígitos e sem o DDI 55, para achar duplicados escritos de jeitos diferentes."""
    digits = re.sub(r"\D", "", phone or "")
    return digits[2:] if len(digits) > 11 and digits.startswith("55") else digits


@router.post("/clients/import", tags=["clients"])
def import_clients(body: dict = Body(...), ctx: Ctx = Depends(current_ctx),
                   conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """Cadastro em lote (planilha da base antiga). Corpo: `{"clients": [{...}, ...]}`, mesmos campos de POST /clients.

    Cada linha é validada sozinha: as inválidas voltam em `errors` (com o índice) e não impedem as demais.
    Telefones já cadastrados na loja (ou repetidos na própria planilha) são ignorados e contados em `duplicates`.
    """
    rows = body.get("clients")
    if not isinstance(rows, list) or not rows:
        raise HTTPException(422, "Envie a lista de clientes em \"clients\".")
    if len(rows) > IMPORT_MAX_ROWS:
        raise HTTPException(413, f"Máximo de {IMPORT_MAX_ROWS} clientes por importação.")
    known = {_phone_key(row_to_entity(r).get("phone", "")) for r in conn.execute(
        "SELECT * FROM clients WHERE shop_id = ?", (ctx.shop_id,))}
    known.discard("")
    known_cpfs = {r[0] for r in conn.execute("SELECT json_extract(data, '$.cpf') FROM clients WHERE shop_id = ?",
                                              (ctx.shop_id,)) if r[0]}
    products = {}
    for r in conn.execute("SELECT * FROM products WHERE shop_id = ?", (ctx.shop_id,)):
        p = row_to_entity(r)
        products.setdefault(str(p.get("name", "")).casefold().strip(), p["id"])
    created, errors, duplicates = [], [], 0
    with db.tx(conn):
        for i, raw in enumerate(rows):
            if not isinstance(raw, dict):
                errors.append({"index": i, "message": "linha inválida"})
                continue
            try:
                data = ClientIn.model_validate(raw).model_dump()
            except ValidationError as exc:
                e = exc.errors()[0]
                field = ".".join(str(x) for x in e.get("loc", ()))
                errors.append({"index": i, "message": f"{field}: {e.get('msg', 'inválido')}".removeprefix(": ")})
                continue
            key = _phone_key(data.get("phone", ""))
            if key and key in known:
                duplicates += 1
                continue
            pid = data.get("productId")
            if pid and pid not in products.values():
                data["productId"] = None
            if not data.get("productId") and data.get("product"):
                data["productId"] = products.get(data["product"].casefold().strip())
            if data.get("cpf"):
                if data["cpf"] in known_cpfs:
                    duplicates += 1
                    continue
                known_cpfs.add(data["cpf"])
            if data.get("consent") and not data.get("consentAt"):
                data["consentAt"], data["consentSource"] = db.now_iso(), data.get("consentSource") or "Importação de planilha"
            created.append(insert_entity(conn, "clients", ctx.shop_id, ctx.user_id, data))
            if key:
                known.add(key)
        if created:
            audit.record(conn, ctx.shop_id, ctx.user_id, "create", "import", None,
                         f"Importação de planilha: {len(created)} cliente(s) cadastrado(s), {duplicates} já existente(s),"
                         f" {len(errors)} com erro")
    return {"created": created, "errors": errors, "duplicates": duplicates}


for _t in ENTITY_MODELS:
    make_entity_routes(_t)


# ---------------------------------------------------------------- usuários (só admin)
def _user_out(row: sqlite3.Row) -> dict:
    return {"id": row["id"], "name": row["name"], "role": row["role"], "unit": row["unit"], "email": row["email"],
            "access": row["access"], "createdAt": row["created_at"], "updatedAt": row["updated_at"]}


def _get_user(conn: sqlite3.Connection, shop_id: str, user_id: str) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM users WHERE id = ? AND shop_id = ?", (user_id, shop_id)).fetchone()
    if not row:
        raise HTTPException(404, "Usuário não encontrado.")
    return row


@router.get("/users", tags=["users"])
def list_users(ctx: Ctx = Depends(admin_ctx), conn: sqlite3.Connection = Depends(get_db)) -> list:
    return [_user_out(r) for r in conn.execute("SELECT * FROM users WHERE shop_id = ? ORDER BY created_at", (ctx.shop_id,))]


@router.post("/users", status_code=201, tags=["users"])
def create_user(body: UserCreate, ctx: Ctx = Depends(admin_ctx), conn: sqlite3.Connection = Depends(get_db)) -> dict:
    now, uid = db.now_iso(), db.new_id()
    try:
        conn.execute(
            "INSERT INTO users (id, shop_id, name, role, unit, email, access, password_hash, created_at, updated_at)"
            " VALUES (?,?,?,?,?,?,?,?,?,?)",
            (uid, ctx.shop_id, body.name, body.role, body.unit, body.email, body.access, hash_password(body.password), now, now))
    except sqlite3.IntegrityError:
        raise HTTPException(409, "Já existe um usuário com este e-mail.")
    audit.record(conn, ctx.shop_id, ctx.user_id, "create", "users", uid,
                 f'Usuário "{body.name}" criado ({body.email}, acesso {body.access})')
    return _user_out(_get_user(conn, ctx.shop_id, uid))


@router.get("/users/{user_id}", tags=["users"])
def get_user(user_id: str, ctx: Ctx = Depends(admin_ctx), conn: sqlite3.Connection = Depends(get_db)) -> dict:
    return _user_out(_get_user(conn, ctx.shop_id, user_id))


@router.patch("/users/{user_id}", tags=["users"])
def patch_user(user_id: str, body: UserUpdate, request: Request, ctx: Ctx = Depends(admin_ctx),
               conn: sqlite3.Connection = Depends(get_db)) -> dict:
    old = _user_out(_get_user(conn, ctx.shop_id, user_id))
    patch = body.model_dump(exclude_unset=True, exclude_none=True)
    changes = audit.diff({k: old.get(k) for k in patch}, patch)
    if user_id == ctx.user_id and patch.get("access", "admin") != "admin":
        raise HTTPException(409, "Você não pode remover o seu próprio acesso de administrador.")
    if "password" in patch:
        patch["password_hash"] = hash_password(patch.pop("password"))
        # Senha nova derruba as sessões abertas desse usuário em outros aparelhos.
        # Se a pessoa trocou a própria senha, só a sessão atual (deste navegador) continua.
        keep = request.cookies.get(request.app.state.settings.cookie_name) if user_id == ctx.user_id else None
        conn.execute("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?", (user_id, sha256_hex(keep) if keep else ""))
    if patch:
        sets = ", ".join(f"{k} = ?" for k in patch)
        try:
            conn.execute(f"UPDATE users SET {sets}, updated_at = ? WHERE id = ?", (*patch.values(), db.now_iso(), user_id))
        except sqlite3.IntegrityError:
            raise HTTPException(409, "Já existe um usuário com este e-mail.")
    if changes:
        audit.record(conn, ctx.shop_id, ctx.user_id, "update", "users", user_id,
                     f'Usuário "{old["name"]}" alterado: {", ".join(changes)}', changes)
    return _user_out(_get_user(conn, ctx.shop_id, user_id))


@router.delete("/users/{user_id}", tags=["users"])
def delete_user(user_id: str, ctx: Ctx = Depends(admin_ctx), conn: sqlite3.Connection = Depends(get_db)) -> dict:
    old = _get_user(conn, ctx.shop_id, user_id)
    if user_id == ctx.user_id:
        raise HTTPException(409, "Você não pode excluir o próprio usuário.")
    conn.execute("DELETE FROM users WHERE id = ? AND shop_id = ?", (user_id, ctx.shop_id))
    audit.record(conn, ctx.shop_id, ctx.user_id, "delete", "users", user_id, f'Usuário "{old["name"]}" excluído ({old["email"]})')
    return {"ok": True}


# ---------------------------------------------------------------- automações (on/off por usuário)
@router.get("/automations", tags=["automations"])
def list_automations(ctx: Ctx = Depends(current_ctx), conn: sqlite3.Connection = Depends(get_db)) -> list:
    states = automation_states(conn, ctx.user_id)
    return [{**a, "on": states[a["id"]]} for a in AUTOMATIONS]


@router.patch("/automations/{automation_id}", tags=["automations"])
def patch_automation(automation_id: str, body: AutomationPatch, ctx: Ctx = Depends(current_ctx),
                     conn: sqlite3.Connection = Depends(get_db)) -> dict:
    if automation_id not in AUTOMATION_IDS:
        raise HTTPException(404, "Automação não encontrada.")
    conn.execute("INSERT INTO user_automations (user_id, automation_id, is_on) VALUES (?,?,?)"
                 " ON CONFLICT(user_id, automation_id) DO UPDATE SET is_on = excluded.is_on",
                 (ctx.user_id, automation_id, int(body.on)))
    a = next(x for x in AUTOMATIONS if x["id"] == automation_id)
    audit.record(conn, ctx.shop_id, ctx.user_id, "update", "automations", automation_id,
                 f'Automação "{a["title"]}" {"ligada" if body.on else "pausada"}')
    return {**a, "on": body.on}


# ---------------------------------------------------------------- configurações
@router.get("/settings", tags=["settings"])
def read_settings(ctx: Ctx = Depends(current_ctx), conn: sqlite3.Connection = Depends(get_db)) -> dict:
    return get_settings(conn, ctx.shop_id, ctx.user_id)


@router.patch("/settings", tags=["settings"])
def patch_settings(body: SettingsPatch, ctx: Ctx = Depends(current_ctx), conn: sqlite3.Connection = Depends(get_db)) -> dict:
    patch = body.model_dump(exclude_unset=True, exclude_none=True)
    shop_keys = {"monthlyLimit", "lgpdCnpj", "lgpdContact", "lgpdAddress", "warrantyFrameMonths", "warrantyLensMonths",
                 "warrantyTerms", "shopWhatsapp"}
    if (patch.get("brand") or shop_keys & set(patch)) and ctx.access not in ("admin", "gerente"):
        raise HTTPException(403, "Apenas administradores ou gerentes alteram marca, limite mensal e dados da LGPD.")
    before = get_settings(conn, ctx.shop_id, ctx.user_id)
    with db.tx(conn):
        save_settings(conn, ctx.shop_id, ctx.user_id, patch)
        after = get_settings(conn, ctx.shop_id, ctx.user_id)
        # preferências pessoais (tema, idioma, gráfico, notificações) não poluem o registro
        personal = {"theme", "lang", "chartRange", "notifReadSig"}
        changes = audit.diff({k: v for k, v in before.items() if k not in personal},
                             {k: v for k, v in after.items() if k not in personal})
        if changes:
            audit.record(conn, ctx.shop_id, ctx.user_id, "update", "settings", None,
                         "Configurações alteradas: " + ", ".join(changes), changes)
    return after


# ---------------------------------------------------------------- uploads de imagem
IMAGE_TYPES = {b"\x89PNG\r\n\x1a\n": "png", b"\xff\xd8\xff": "jpg", b"GIF87a": "gif", b"GIF89a": "gif"}


def _image_ext(data: bytes) -> str | None:
    for magic, ext in IMAGE_TYPES.items():
        if data.startswith(magic):
            return ext
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return None


@router.post("/uploads", status_code=201, tags=["uploads"])
async def upload(request: Request, ctx: Ctx = Depends(current_ctx)) -> dict:
    """Envie a imagem como corpo binário (Content-Type image/*) ou JSON `{dataUrl: "data:image/png;base64,..."}`."""
    limit = request.app.state.settings.max_upload_bytes
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > limit * 1.4 + 1024:
        raise HTTPException(413, "Imagem maior que 2 MB.")
    raw = await request.body()
    ctype = request.headers.get("content-type", "")
    if ctype.startswith("application/json"):
        try:
            import json
            data_url = str(json.loads(raw or b"{}").get("dataUrl", ""))
        except ValueError:
            raise HTTPException(422, "JSON inválido.")
        m = re.match(r"^data:image/[a-zA-Z0-9.+-]+;base64,(.+)$", data_url, re.S)
        if not m:
            raise HTTPException(422, "Envie dataUrl no formato data:image/...;base64,...")
        try:
            raw = base64.b64decode(m.group(1), validate=False)
        except ValueError:
            raise HTTPException(422, "Base64 inválido.")
    if len(raw) > limit:
        raise HTTPException(413, "Imagem maior que 2 MB.")
    ext = _image_ext(raw)
    if not ext:
        raise HTTPException(415, "Formato não suportado. Use PNG, JPG, GIF ou WEBP.")
    folder = request.app.state.settings.uploads_dir
    folder.mkdir(parents=True, exist_ok=True)
    name = f"{db.new_id()}.{ext}"
    (folder / name).write_bytes(raw)
    return {"url": f"/media/{name}", "size": len(raw)}
