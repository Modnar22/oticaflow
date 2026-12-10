"""Registro de ações (consulta) e LGPD: exportação dos dados de um cliente e eventos informados pela tela."""
from __future__ import annotations

import sqlite3
from typing import Literal, Optional

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field

from .. import audit, db
from ..security import Ctx, current_ctx, get_db, manager_ctx
from ..services import get_entity, row_to_entity

router = APIRouter(prefix="/api", tags=["auditoria e LGPD"])

CLIENT_DATA_TABLES = ("orders", "purchases", "dispatches", "alerts", "checkins", "referrals", "spa")


@router.get("/audit")
def list_audit(entity: Optional[str] = None, entityId: Optional[str] = None, userId: Optional[str] = None,
               action: Optional[str] = None, q: Optional[str] = None, since: Optional[str] = None,
               until: Optional[str] = None, limit: int = Query(200, ge=1, le=1000), offset: int = Query(0, ge=0),
               ctx: Ctx = Depends(manager_ctx), conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """Registro de ações da loja, mais recentes primeiro (administradores e gerentes)."""
    where, args = ["shop_id = ?"], [ctx.shop_id]
    for col, val in (("entity", entity), ("entity_id", entityId), ("user_id", userId), ("action", action)):
        if val:
            where.append(f"{col} = ?")
            args.append(val)
    if since:
        where.append("at >= ?")
        args.append(since)
    if until:
        where.append("at <= ?")
        args.append(until + ("T23:59:59Z" if len(until) == 10 else ""))
    if q:
        where.append("(summary LIKE ? OR user_name LIKE ?)")
        args += [f"%{q}%", f"%{q}%"]
    cond = " AND ".join(where)
    total = conn.execute(f"SELECT COUNT(*) FROM audit_log WHERE {cond}", args).fetchone()[0]
    rows = conn.execute(f"SELECT * FROM audit_log WHERE {cond} ORDER BY at DESC, rowid DESC LIMIT ? OFFSET ?",
                        (*args, limit, offset)).fetchall()
    return {"total": total, "items": [audit.row_out(r) for r in rows], "fieldLabels": audit.FIELD_LABELS}


class AuditEventIn(BaseModel):
    """Ações que acontecem só na tela (ex.: exportar a base em CSV, imprimir uma OS)."""
    action: Literal["export", "print", "view"]
    entity: Literal["clients", "orders", "products", "reports"]
    entityId: Optional[str] = None
    summary: str = Field(min_length=1, max_length=300)


@router.post("/audit/events", status_code=201)
def add_audit_event(body: AuditEventIn, request: Request, ctx: Ctx = Depends(current_ctx),
                    conn: sqlite3.Connection = Depends(get_db)) -> dict:
    audit.record(conn, ctx.shop_id, ctx.user_id, body.action, body.entity, body.entityId, body.summary,
                 ip=request.client.host if request.client else "")
    return {"ok": True}


@router.get("/clients/{client_id}/data-export")
def export_client_data(client_id: str, request: Request, ctx: Ctx = Depends(manager_ctx),
                       conn: sqlite3.Connection = Depends(get_db)) -> dict:
    """LGPD (direito de acesso/portabilidade): todos os dados da loja sobre um cliente, num só JSON.
    Restrito a administradores e gerentes, e registrado na auditoria."""
    client = row_to_entity(get_entity(conn, "clients", ctx.shop_id, client_id))
    out: dict = {"exportedAt": db.now_iso(), "client": client}
    for table in CLIENT_DATA_TABLES:
        out[table] = [row_to_entity(r) for r in conn.execute(
            f"SELECT * FROM {table} WHERE shop_id = ? AND client_id = ? ORDER BY created_at", (ctx.shop_id, client_id))]
    audit.record(conn, ctx.shop_id, ctx.user_id, "export", "clients", client_id,
                 f'Dados do cliente "{client.get("name", "")}" exportados (LGPD)',
                 ip=request.client.host if request.client else "")
    return out
