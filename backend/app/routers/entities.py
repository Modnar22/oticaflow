"""CRUD genérico das entidades do front + usuários, automações, configurações e uploads.

Obs.: este módulo não usa `from __future__ import annotations` porque os modelos de corpo são
definidos dinamicamente por entidade (closures) e o FastAPI precisa das anotações reais.
"""
import base64
import re
import sqlite3
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from .. import db
from ..schemas import (ENTITY_MODELS, ENTITY_PATCH_MODELS, AutomationPatch, SettingsPatch, UserCreate,
                       UserUpdate)
from ..security import Ctx, admin_ctx, current_ctx, get_db, hash_password
from ..services import (AUTOMATIONS, AUTOMATION_IDS, automation_id, automation_states, emit_event, get_entity,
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
    pid = data.get("productId")
    if pid and not conn.execute("SELECT 1 FROM products WHERE id = ? AND shop_id = ?", (pid, shop_id)).fetchone():
        raise HTTPException(422, "Produto informado (productId) não existe no inventário desta loja.")


MANUAL_PROVIDER = "wa.me"


def _check_manual_dispatch(conn: sqlite3.Connection, ctx: Ctx, data: dict) -> None:
    """Envio manual pelo WhatsApp (wa.me): não exige integração, mas respeita automação pausada e limite mensal."""
    aid = automation_id(data.get("automation"))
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
        item = insert_entity(conn, table, ctx.shop_id, ctx.user_id, data)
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
        # revalida o registro completo (regras entre campos, ex.: spa.date -> day)
        merged = Model.model_validate({**db.loads(row["data"]), **patch}).model_dump()
        return update_entity(conn, table, row, merged)

    def delete_item(item_id: str, ctx: Ctx = Depends(current_ctx), conn: sqlite3.Connection = Depends(get_db)) -> dict:
        get_entity(conn, table, ctx.shop_id, item_id)
        with db.tx(conn):
            if table == "clients":
                for t in CLIENT_LINKED:
                    conn.execute(f"DELETE FROM {t} WHERE shop_id = ? AND client_id = ?", (ctx.shop_id, item_id))
            conn.execute(f"DELETE FROM {table} WHERE id = ? AND shop_id = ?", (item_id, ctx.shop_id))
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
    get_entity(conn, "alerts", ctx.shop_id, item_id)
    conn.execute("DELETE FROM alerts WHERE id = ? AND shop_id = ?", (item_id, ctx.shop_id))
    return {"ok": True}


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
    return _user_out(_get_user(conn, ctx.shop_id, uid))


@router.get("/users/{user_id}", tags=["users"])
def get_user(user_id: str, ctx: Ctx = Depends(admin_ctx), conn: sqlite3.Connection = Depends(get_db)) -> dict:
    return _user_out(_get_user(conn, ctx.shop_id, user_id))


@router.patch("/users/{user_id}", tags=["users"])
def patch_user(user_id: str, body: UserUpdate, ctx: Ctx = Depends(admin_ctx),
               conn: sqlite3.Connection = Depends(get_db)) -> dict:
    _get_user(conn, ctx.shop_id, user_id)
    patch = body.model_dump(exclude_unset=True, exclude_none=True)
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
    return _user_out(_get_user(conn, ctx.shop_id, user_id))


@router.delete("/users/{user_id}", tags=["users"])
def delete_user(user_id: str, ctx: Ctx = Depends(admin_ctx), conn: sqlite3.Connection = Depends(get_db)) -> dict:
    _get_user(conn, ctx.shop_id, user_id)
    if user_id == ctx.user_id:
        raise HTTPException(409, "Você não pode excluir o próprio usuário.")
    conn.execute("DELETE FROM users WHERE id = ? AND shop_id = ?", (user_id, ctx.shop_id))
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
    return {**a, "on": body.on}


# ---------------------------------------------------------------- configurações
@router.get("/settings", tags=["settings"])
def read_settings(ctx: Ctx = Depends(current_ctx), conn: sqlite3.Connection = Depends(get_db)) -> dict:
    return get_settings(conn, ctx.shop_id, ctx.user_id)


@router.patch("/settings", tags=["settings"])
def patch_settings(body: SettingsPatch, ctx: Ctx = Depends(current_ctx), conn: sqlite3.Connection = Depends(get_db)) -> dict:
    patch = body.model_dump(exclude_unset=True, exclude_none=True)
    if (patch.get("brand") or "monthlyLimit" in patch) and ctx.access not in ("admin", "gerente"):
        raise HTTPException(403, "Apenas administradores ou gerentes alteram marca e limite mensal.")
    with db.tx(conn):
        save_settings(conn, ctx.shop_id, ctx.user_id, patch)
    return get_settings(conn, ctx.shop_id, ctx.user_id)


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
