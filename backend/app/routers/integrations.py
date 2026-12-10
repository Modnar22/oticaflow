"""Integrações (contrato CONTRATO-INTEGRACOES.md): provedores, CRUD, teste real, eventos e OAuth do Google."""
from __future__ import annotations

import sqlite3
import time
from typing import Optional
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from starlette.concurrency import run_in_threadpool

from .. import audit, db, providers
from ..schemas import IntegrationCreate, IntegrationUpdate
from ..security import Ctx, current_ctx, encrypt_json, get_db, manager_ctx, new_token
from ..services import base_url, integration_secrets, serialize_integration

router = APIRouter(prefix="/api", tags=["integrações"])


@router.get("/providers")
def list_providers() -> list:
    return providers.public_providers()


def _get(conn: sqlite3.Connection, shop_id: str, iid: str) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM integrations WHERE id = ? AND shop_id = ?", (iid, shop_id)).fetchone()
    if not row:
        raise HTTPException(404, "Integração não encontrada.")
    return row


@router.get("/integrations")
def list_integrations(request: Request, ctx: Ctx = Depends(current_ctx), conn: sqlite3.Connection = Depends(get_db)) -> list:
    rows = conn.execute("SELECT * FROM integrations WHERE shop_id = ? ORDER BY created_at", (ctx.shop_id,)).fetchall()
    return [serialize_integration(request, r) for r in rows]


@router.get("/integrations/{iid}")
def get_integration(iid: str, request: Request, ctx: Ctx = Depends(current_ctx),
                    conn: sqlite3.Connection = Depends(get_db)) -> dict:
    return serialize_integration(request, _get(conn, ctx.shop_id, iid))


@router.post("/integrations", status_code=201)
def create_integration(body: IntegrationCreate, request: Request, ctx: Ctx = Depends(manager_ctx),
                       conn: sqlite3.Connection = Depends(get_db)) -> dict:
    spec = providers.PROVIDER_MAP.get(body.provider)
    if not spec:
        raise HTTPException(422, f"Provedor desconhecido: {body.provider}")
    try:
        config, secrets, generated = providers.validate_payload(body.provider, body.config, body.secrets)
    except ValueError as exc:
        raise HTTPException(422, str(exc))
    now, iid = db.now_iso(), db.new_id()
    conn.execute(
        "INSERT INTO integrations (id, shop_id, provider, name, status, config, secrets_enc, created_at, updated_at)"
        " VALUES (?,?,?,?,?,?,?,?,?)",
        (iid, ctx.shop_id, body.provider, (body.name or spec["name"]).strip(), "pending", db.dumps(config),
         encrypt_json(request.app.state.fernet, secrets), now, now))
    db.log_event(conn, ctx.shop_id, body.provider, iid, "config", "ok", f"Integração '{body.name or spec['name']}' criada.")
    audit.record(conn, ctx.shop_id, ctx.user_id, "create", "integrations", iid, f'Integração "{body.name or spec["name"]}" criada')
    out = serialize_integration(request, _get(conn, ctx.shop_id, iid))
    if generated:
        out["generatedSecrets"] = generated  # mostrado só nesta resposta
    return out


@router.patch("/integrations/{iid}")
def update_integration(iid: str, body: IntegrationUpdate, request: Request, ctx: Ctx = Depends(manager_ctx),
                       conn: sqlite3.Connection = Depends(get_db)) -> dict:
    row = _get(conn, ctx.shop_id, iid)
    old_config = db.loads(row["config"])
    old_secrets = integration_secrets(request, row)
    changed = body.config is not None or bool(body.secrets and any(v not in (None, "") for v in body.secrets.values()))
    try:
        config, secrets, _ = providers.validate_payload(
            row["provider"], body.config if body.config is not None else old_config, body.secrets or {},
            old_config, old_secrets)
    except ValueError as exc:
        raise HTTPException(422, str(exc))
    status = "pending" if changed and (config != old_config or secrets != old_secrets) else row["status"]
    conn.execute("UPDATE integrations SET name = ?, config = ?, secrets_enc = ?, status = ?, updated_at = ? WHERE id = ?",
                 (body.name or row["name"], db.dumps(config), encrypt_json(request.app.state.fernet, secrets), status,
                  db.now_iso(), iid))
    db.log_event(conn, ctx.shop_id, row["provider"], iid, "config", "ok", "Configuração atualizada.")
    audit.record(conn, ctx.shop_id, ctx.user_id, "update", "integrations", iid,
                 f'Integração "{row["name"]}" alterada' + (" (credenciais trocadas)" if body.secrets else ""))
    return serialize_integration(request, _get(conn, ctx.shop_id, iid))


@router.delete("/integrations/{iid}")
def delete_integration(iid: str, ctx: Ctx = Depends(manager_ctx), conn: sqlite3.Connection = Depends(get_db)) -> dict:
    row = _get(conn, ctx.shop_id, iid)
    conn.execute("DELETE FROM integrations WHERE id = ?", (iid,))
    db.log_event(conn, ctx.shop_id, row["provider"], iid, "config", "ok", f"Integração '{row['name']}' removida.")
    audit.record(conn, ctx.shop_id, ctx.user_id, "delete", "integrations", iid, f'Integração "{row["name"]}" removida')
    return {"ok": True}


@router.post("/integrations/{iid}/test")
async def test_integration(iid: str, request: Request, ctx: Ctx = Depends(manager_ctx),
                           conn: sqlite3.Connection = Depends(get_db)) -> dict:
    row = _get(conn, ctx.shop_id, iid)
    config, secrets = db.loads(row["config"]), integration_secrets(request, row)
    demo = request.app.state.settings.demo_providers
    started = time.perf_counter()
    try:
        detail = await run_in_threadpool(providers.run_test, row["provider"], config, secrets, demo)
        ok, status, error = True, "connected", None
    except providers.ProviderError as exc:
        detail, ok, status, error = str(exc), False, "error", str(exc)
    except KeyError as exc:
        detail = f"Campo obrigatório ausente: {exc.args[0]}"
        ok, status, error = False, "error", detail
    latency = int((time.perf_counter() - started) * 1000)
    now = db.now_iso()
    conn.execute("UPDATE integrations SET status = ?, last_test_at = ?, last_error = ?, updated_at = ? WHERE id = ?",
                 (status, now, error, now, iid))
    db.log_event(conn, ctx.shop_id, row["provider"], iid, "test", "ok" if ok else "error", detail)
    return {"ok": ok, "latencyMs": latency, "detail": detail, "integration": serialize_integration(request, _get(conn, ctx.shop_id, iid))}


@router.get("/integration-events")
def list_events(provider: Optional[str] = None, integrationId: Optional[str] = None,
                limit: int = Query(50, ge=1, le=500), ctx: Ctx = Depends(current_ctx),
                conn: sqlite3.Connection = Depends(get_db)) -> list:
    sql, args = "SELECT * FROM integration_events WHERE shop_id = ?", [ctx.shop_id]
    if provider:
        sql += " AND provider = ?"
        args.append(provider)
    if integrationId:
        sql += " AND integration_id = ?"
        args.append(integrationId)
    sql += " ORDER BY at DESC, rowid DESC LIMIT ?"
    args.append(limit)
    return [{"id": r["id"], "at": r["at"], "provider": r["provider"], "integrationId": r["integration_id"],
             "type": r["type"], "status": r["status"], "summary": r["summary"]} for r in conn.execute(sql, args)]


# ---------------------------------------------------------------- OAuth Google (opcional)
@router.get("/oauth/google/start")
def google_start(integrationId: str, request: Request, ctx: Ctx = Depends(manager_ctx),
                 conn: sqlite3.Connection = Depends(get_db)):
    row = _get(conn, ctx.shop_id, integrationId)
    config = db.loads(row["config"])
    if row["provider"] != "google_business" or not config.get("clientId"):
        raise HTTPException(409, "Informe o OAuth Client ID da integração Google antes de conectar.")
    state = new_token(24)
    redirect_uri = base_url(request) + "/api/oauth/google/callback"
    conn.execute("INSERT INTO oauth_states (state, shop_id, integration_id, redirect_uri, created_at) VALUES (?,?,?,?,?)",
                 (state, ctx.shop_id, integrationId, redirect_uri, db.now_iso()))
    params = {"client_id": config["clientId"], "redirect_uri": redirect_uri, "response_type": "code",
              "scope": providers.GOOGLE_SCOPE, "access_type": "offline", "prompt": "consent", "state": state}
    return RedirectResponse(f"{providers.GOOGLE_AUTH_URL}?{urlencode(params)}", status_code=302)


def _page(title: str, msg: str) -> HTMLResponse:
    from html import escape
    return HTMLResponse(f"<!doctype html><meta charset='utf-8'><title>{escape(title)}</title>"
                        f"<body style='font-family:system-ui;padding:40px'><h2>{escape(title)}</h2><p>{escape(msg)}</p>"
                        "<p><a href='/#settings'>Voltar ao ÓticaFlow</a></p></body>")


@router.get("/oauth/google/callback", include_in_schema=False)
async def google_callback(request: Request, state: str = "", code: str = "", error: str = "",
                          ctx: Ctx = Depends(manager_ctx), conn: sqlite3.Connection = Depends(get_db)):
    st = conn.execute("SELECT * FROM oauth_states WHERE state = ? AND shop_id = ?", (state, ctx.shop_id)).fetchone()
    if not st:
        return _page("Autorização inválida", "O estado OAuth não confere ou expirou. Tente conectar novamente.")
    conn.execute("DELETE FROM oauth_states WHERE state = ?", (state,))
    row = _get(conn, ctx.shop_id, st["integration_id"])
    if error or not code:
        db.log_event(conn, ctx.shop_id, "google_business", row["id"], "error", "error", f"OAuth negado: {error or 'sem código'}")
        return _page("Autorização cancelada", "O Google não autorizou o acesso.")
    config, secrets = db.loads(row["config"]), integration_secrets(request, row)
    try:
        tokens = await run_in_threadpool(providers.google_exchange_code, config, secrets, code, st["redirect_uri"])
    except providers.ProviderError as exc:
        db.log_event(conn, ctx.shop_id, "google_business", row["id"], "error", "error", str(exc))
        return _page("Falha na autorização", str(exc))
    if tokens.get("refresh_token"):
        secrets["refreshToken"] = tokens["refresh_token"]
    now = db.now_iso()
    conn.execute("UPDATE integrations SET secrets_enc = ?, status = 'connected', last_test_at = ?, last_error = NULL,"
                 " updated_at = ? WHERE id = ?", (encrypt_json(request.app.state.fernet, secrets), now, now, row["id"]))
    db.log_event(conn, ctx.shop_id, "google_business", row["id"], "config", "ok", "Conta Google autorizada via OAuth.")
    return _page("Google conectado", "A conta do Google Perfil da Empresa foi autorizada.")
