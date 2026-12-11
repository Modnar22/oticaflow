"""ÓticaFlow - servidor local (FastAPI + SQLite). Rode a partir de backend/:

    python -m uvicorn app.main:app --port 8765
"""
from __future__ import annotations

import mimetypes

from fastapi import FastAPI, Request
from fastapi.openapi.docs import get_swagger_ui_html
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from . import db
from .config import VERSION, Settings, load_settings
from .routers import apikeys, auth, entities, importer, integrations, messages, privacy, public, reports, webhooks
from .security import HitLimiter, LoginRateLimiter, csrf_violation, get_db, load_fernet, resolve_ctx

FIELD_LABELS = {"body": "corpo", "query": "parâmetro"}

# O front usa módulos ES (<script type="module">), que o navegador só executa com MIME de JavaScript.
# No Windows, o mimetypes lê o registro, que às vezes mapeia .js para text/plain: fixamos aqui.
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/css", ".css")


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or load_settings()
    db.init_db(settings.db_path)
    settings.uploads_dir.mkdir(parents=True, exist_ok=True)

    # A documentação da API não fica pública: /docs e /openapi.json só abrem para um administrador logado.
    app = FastAPI(title="ÓticaFlow API", version=VERSION, docs_url=None, redoc_url=None, openapi_url=None,
                  description="Servidor local do ÓticaFlow. Todas as rotas de dados exigem sessão (cookie) "
                              "ou `Authorization: Bearer ofk_...`. Métodos não-GET com cookie exigem o header "
                              "`X-Requested-With: OticaFlow`.")
    app.state.settings = settings
    app.state.fernet = load_fernet(settings)
    app.state.login_limiter = LoginRateLimiter(settings.login_max_failures, settings.login_window_seconds)
    app.state.public_limiter = HitLimiter()

    @app.middleware("http")
    async def guard(request: Request, call_next):
        if csrf_violation(request):
            return JSONResponse({"detail": "Requisição bloqueada (proteção CSRF): envie o header X-Requested-With: OticaFlow."},
                                status_code=403)
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "same-origin")
        response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        if request.url.path.startswith("/api/"):
            response.headers.setdefault("Cache-Control", "no-store")
        elif not request.url.path.startswith("/media/"):
            # Telas do sistema: o navegador sempre confere se há versão nova (ETag), para não misturar
            # arquivos antigos e novos depois de uma atualização.
            response.headers.setdefault("Cache-Control", "no-cache")
        return response

    @app.exception_handler(RequestValidationError)
    async def validation_handler(request: Request, exc: RequestValidationError):
        errs = exc.errors()
        parts = []
        for e in errs[:5]:
            loc = [str(p) for p in e.get("loc", []) if p not in ("body", "query", "path")]
            parts.append(f"{'.'.join(loc) or 'dados'}: {e.get('msg', 'inválido')}")
        return JSONResponse({"detail": "Dados inválidos - " + "; ".join(parts),
                             "errors": jsonable_encoder(errs, custom_encoder={Exception: str})}, status_code=422)

    @app.get("/api/health", tags=["sistema"])
    def health(request: Request) -> dict:
        gen = get_db(request)
        conn = next(gen)
        try:
            authed = resolve_ctx(request, conn) is not None
        finally:
            gen.close()
        return {"ok": True, "version": VERSION, "auth": authed, "demoProviders": settings.demo_providers,
                "publicUrl": settings.public_url or ""}

    def _admin_session(request: Request) -> bool:
        gen = get_db(request)
        conn = next(gen)
        try:
            ctx = resolve_ctx(request, conn)
        finally:
            gen.close()
        return bool(ctx and ctx.is_admin)

    @app.get("/openapi.json", include_in_schema=False)
    def openapi_doc(request: Request):
        if not _admin_session(request):
            return JSONResponse({"detail": "Não encontrado."}, status_code=404)
        return JSONResponse(app.openapi())

    @app.get("/docs", include_in_schema=False)
    def api_docs(request: Request):
        if not _admin_session(request):
            return JSONResponse({"detail": "Não encontrado."}, status_code=404)
        return get_swagger_ui_html(openapi_url="/openapi.json", title="ÓticaFlow API")

    for r in (auth.router, entities.router, integrations.router, apikeys.router, webhooks.router,
              messages.router, reports.router, importer.router, privacy.router, public.router):
        app.include_router(r)

    @app.api_route("/api/{rest:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"], include_in_schema=False)
    def api_not_found(rest: str):
        return JSONResponse({"detail": "Rota da API não encontrada."}, status_code=404)

    app.mount("/media", StaticFiles(directory=settings.uploads_dir), name="media")
    if settings.frontend_dir.is_dir():
        # montado por último: as rotas /api têm prioridade
        app.mount("/", StaticFiles(directory=settings.frontend_dir, html=True), name="frontend")
    return app


app = create_app()
