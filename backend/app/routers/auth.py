"""Autenticação: setup inicial, login/logout, sessão em cookie HttpOnly."""
from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends, HTTPException, Request, Response

from .. import audit, db
from ..schemas import LoginIn, SetupIn
from ..security import (Ctx, create_session, dummy_verify, get_db, hash_password, resolve_ctx, session_ctx,
                        sha256_hex, verify_password)

router = APIRouter(prefix="/api/auth", tags=["auth"])


def user_public(conn: sqlite3.Connection, user_id: str) -> dict | None:
    row = conn.execute(
        "SELECT u.*, s.name AS shop_name FROM users u JOIN shops s ON s.id = u.shop_id WHERE u.id = ?", (user_id,)
    ).fetchone()
    if not row:
        return None
    return {"id": row["id"], "name": row["name"], "role": row["role"], "unit": row["unit"], "email": row["email"],
            "access": row["access"], "shopId": row["shop_id"], "shopName": row["shop_name"],
            "createdAt": row["created_at"], "updatedAt": row["updated_at"]}


def _set_cookie(request: Request, response: Response, token: str) -> None:
    s = request.app.state.settings
    response.set_cookie(s.cookie_name, token, max_age=s.session_days * 86400, httponly=True, samesite="lax",
                        secure=request.url.scheme == "https", path="/")


def _ip(request: Request) -> str:
    return request.client.host if request.client else ""


@router.get("/status")
def status(request: Request, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    needs = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 0
    ctx = resolve_ctx(request, conn)
    return {"needsSetup": needs, "user": user_public(conn, ctx.user_id) if ctx else None}


@router.post("/setup", status_code=201)
def setup(body: SetupIn, request: Request, response: Response, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    with db.tx(conn):
        if conn.execute("SELECT COUNT(*) FROM users").fetchone()[0] > 0:
            raise HTTPException(409, "A configuração inicial já foi feita. Faça login.")
        now = db.now_iso()
        shop_id, user_id = db.new_id(), db.new_id()
        conn.execute("INSERT INTO shops (id, name, logo, settings, created_at) VALUES (?,?,?,?,?)",
                     (shop_id, body.shopName, "", "{}", now))
        conn.execute(
            "INSERT INTO users (id, shop_id, name, role, unit, email, access, password_hash, created_at, updated_at)"
            " VALUES (?,?,?,?,?,?,?,?,?,?)",
            (user_id, shop_id, body.name, body.role, body.unit, body.email, "admin", hash_password(body.password), now, now),
        )
        token, _ = create_session(conn, user_id, request.app.state.settings.session_days)
        audit.record(conn, shop_id, user_id, "create", "auth", user_id, "Loja criada no primeiro acesso", ip=_ip(request))
    _set_cookie(request, response, token)
    return {"user": user_public(conn, user_id)}


@router.post("/login")
def login(body: LoginIn, request: Request, response: Response, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    limiter = request.app.state.login_limiter
    ip = request.client.host if request.client else "?"
    keys = (f"ip:{ip}", f"email:{body.email.lower()}")
    if limiter.blocked(*keys):
        raise HTTPException(429, "Muitas tentativas de login. Aguarde alguns minutos e tente novamente.")
    row = conn.execute("SELECT id, shop_id, password_hash FROM users WHERE email = ?", (body.email,)).fetchone()
    if not row:
        dummy_verify()
    if not row or not verify_password(body.password, row["password_hash"]):
        limiter.fail(*keys)
        if row:  # e-mail existe: a tentativa fica no registro da loja dele
            audit.record(conn, row["shop_id"], row["id"], "login_failed", "auth", row["id"],
                         f"Tentativa de login com senha incorreta (IP {ip})", ip=ip)
        raise HTTPException(401, "E-mail ou senha incorretos.")
    limiter.reset(*keys)
    audit.record(conn, row["shop_id"], row["id"], "login", "auth", row["id"], f"Login (IP {ip})", ip=ip)
    conn.execute("DELETE FROM sessions WHERE expires_at < ?", (db.now_iso(),))
    token, _ = create_session(conn, row["id"], request.app.state.settings.session_days)
    _set_cookie(request, response, token)
    return {"user": user_public(conn, row["id"])}


@router.post("/logout")
def logout(request: Request, response: Response, conn: sqlite3.Connection = Depends(get_db)) -> dict:
    name = request.app.state.settings.cookie_name
    token = request.cookies.get(name)
    if token:
        ctx = resolve_ctx(request, conn)
        if ctx:
            audit.record(conn, ctx.shop_id, ctx.user_id, "logout", "auth", ctx.user_id, "Logout", ip=_ip(request))
        conn.execute("DELETE FROM sessions WHERE token_hash = ?", (sha256_hex(token),))
    response.delete_cookie(name, path="/")
    return {"ok": True}


@router.get("/me")
def me(ctx: Ctx = Depends(session_ctx), conn: sqlite3.Connection = Depends(get_db)) -> dict:
    return user_public(conn, ctx.user_id)
