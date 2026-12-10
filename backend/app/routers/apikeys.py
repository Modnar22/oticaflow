"""Chaves de API próprias (`ofk_...`): só o hash SHA-256 e o prefixo ficam no banco."""
from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends, HTTPException

from .. import audit, db
from ..schemas import ApiKeyCreate
from ..security import Ctx, get_db, manager_ctx, new_api_key, sha256_hex

router = APIRouter(prefix="/api/apikeys", tags=["chaves de API"])


def _out(r: sqlite3.Row) -> dict:
    return {"id": r["id"], "name": r["name"], "prefix": r["prefix"], "scopes": db.loads(r["scopes"], []),
            "createdAt": r["created_at"], "lastUsedAt": r["last_used_at"]}


@router.get("")
def list_keys(ctx: Ctx = Depends(manager_ctx), conn: sqlite3.Connection = Depends(get_db)) -> list:
    return [_out(r) for r in conn.execute("SELECT * FROM api_keys WHERE shop_id = ? ORDER BY created_at DESC", (ctx.shop_id,))]


@router.post("", status_code=201)
def create_key(body: ApiKeyCreate, ctx: Ctx = Depends(manager_ctx), conn: sqlite3.Connection = Depends(get_db)) -> dict:
    key = new_api_key()
    kid = db.new_id()
    scopes = sorted(set(body.scopes))
    conn.execute("INSERT INTO api_keys (id, shop_id, user_id, name, prefix, key_hash, scopes, created_at) VALUES (?,?,?,?,?,?,?,?)",
                 (kid, ctx.shop_id, ctx.user_id, body.name, key[:12], sha256_hex(key), db.dumps(scopes), db.now_iso()))
    db.log_event(conn, ctx.shop_id, "api", None, "config", "ok", f"Chave de API '{body.name}' criada ({key[:12]}…).")
    audit.record(conn, ctx.shop_id, ctx.user_id, "create", "api_keys", kid,
                 f'Chave de API "{body.name}" criada ({key[:12]}…, escopos: {", ".join(scopes)})')
    row = conn.execute("SELECT * FROM api_keys WHERE id = ?", (kid,)).fetchone()
    return {**_out(row), "key": key}


@router.delete("/{kid}")
def delete_key(kid: str, ctx: Ctx = Depends(manager_ctx), conn: sqlite3.Connection = Depends(get_db)) -> dict:
    row = conn.execute("SELECT * FROM api_keys WHERE id = ? AND shop_id = ?", (kid, ctx.shop_id)).fetchone()
    if not row:
        raise HTTPException(404, "Chave não encontrada.")
    conn.execute("DELETE FROM api_keys WHERE id = ?", (kid,))
    db.log_event(conn, ctx.shop_id, "api", None, "config", "ok", f"Chave de API '{row['name']}' revogada.")
    audit.record(conn, ctx.shop_id, ctx.user_id, "delete", "api_keys", kid, f'Chave de API "{row["name"]}" revogada')
    return {"ok": True}
