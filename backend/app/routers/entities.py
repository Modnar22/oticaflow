"""CRUD genérico das entidades do front + usuários, automações, configurações e uploads.

Obs.: este módulo não usa `from __future__ import annotations` porque os modelos de corpo são
definidos dinamicamente por entidade (closures) e o FastAPI precisa das anotações reais.
"""
import base64
import re
import sqlite3
from typing import Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request
from pydantic import ValidationError

from .. import audit, db
from ..schemas import (ENTITY_MODELS, ENTITY_PATCH_MODELS, AutomationPatch, ClientIn, SettingsPatch, UserCreate,
                       UserUpdate)
from ..security import Ctx, admin_ctx, current_ctx, get_db, hash_password
from ..services import (AUTOMATIONS, AUTOMATION_IDS, TRANSACTIONAL_AUTOMATIONS, automation_id, client_opted_out, get_client, automation_states, emit_event, get_entity,
                        get_settings, insert_entity, month_dispatch_count, row_to_entity, save_settings,
                        update_entity)

router = APIRouter(prefix="/api", tags=["dados"])

CLIENT_LINKED = ("alerts", "checkins", "referrals", "purchases")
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
        data["statusHistory"] = [{"status": data["status"], "at": db.now_iso(), "by": _user_label(conn, ctx.user_id)}]
        return
    if before.get("status") == "cancelado":
        raise HTTPException(409, "Venda cancelada não pode ser alterada.")
    data["number"] = before.get("number", 0)
    history = list(before.get("statusHistory") or [])
    if data["status"] != before.get("status"):
        history.append({"status": data["status"], "at": db.now_iso(), "by": _user_label(conn, ctx.user_id)})
    data["statusHistory"] = history


MANUAL_PROVIDER = "wa.me"


def _check_manual_dispatch(conn: sqlite3.Connection, ctx: Ctx, data: dict) -> None:
    """Envio manual pelo WhatsApp (wa.me): não exige integração, mas respeita automação pausada e limite mensal."""
    aid = automation_id(data.get("automation"))
    client = get_client(conn, ctx.shop_id, data.get("clientId"))
    if client_opted_out(client) and aid not in TRANSACTIONAL_AUTOMATIONS:
        raise HTTPException(409, f"{client['name']} pediu para não receber mensagens (LGPD). Só avisos de serviço,"
                                 " como óculos prontos, podem ser enviados.")
    if aid and not automation_states(conn, ctx.user_id)[aid]:
        title = next(a["title"] for a in AUTOMATIONS if a["id"] == aid)
        raise HTTPException(409, f"A automação '{title}' está pausada. Ative-a para enviar esta mensagem.")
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
        merged = Model.model_validate({**before, **patch}).model_dump()
        if table == "clients":
            _check_cpf_unique(conn, ctx.shop_id, merged.get("cpf", ""), item_id)
        with db.tx(conn):
            if table == "orders":
                _prepare_order(conn, ctx, merged, before)
            item = update_entity(conn, table, row, merged)
            audit.record_entity(conn, ctx.shop_id, ctx.user_id, "update", table, item_id, before=before, after=item)
        return item

    def delete_item(item_id: str, ctx: Ctx = Depends(current_ctx), conn: sqlite3.Connection = Depends(get_db)) -> dict:
        row = get_entity(conn, table, ctx.shop_id, item_id)
        if table == "orders":
            raise HTTPException(409, "Vendas não são excluídas: use \"Cancelar venda\" para manter o histórico.")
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
def patch_user(user_id: str, body: UserUpdate, ctx: Ctx = Depends(admin_ctx),
               conn: sqlite3.Connection = Depends(get_db)) -> dict:
    old = _user_out(_get_user(conn, ctx.shop_id, user_id))
    patch = body.model_dump(exclude_unset=True, exclude_none=True)
    changes = audit.diff({k: old.get(k) for k in patch}, patch)
    if user_id == ctx.user_id and patch.get("access", "admin") != "admin":
        raise HTTPException(409, "Você não pode remover o seu próprio acesso de administrador.")
    if "password" in patch:
        patch["password_hash"] = hash_password(patch.pop("password"))
        if user_id != ctx.user_id:  # senha trocada pelo admin: derruba as sessões abertas desse usuário
            conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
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
    shop_keys = {"monthlyLimit", "lgpdCnpj", "lgpdContact", "lgpdAddress"}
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
