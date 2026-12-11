"""Senhas, sessões, chaves de API, criptografia de segredos, CSRF e rate limit."""
from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import sqlite3
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Iterator

import bcrypt
from cryptography.fernet import Fernet, InvalidToken
from fastapi import Depends, HTTPException, Request

from . import db
from .config import Settings

API_KEY_PREFIX = "ofk_"
CSRF_HEADER = "x-requested-with"
CSRF_VALUE = "OticaFlow"


# ---------------------------------------------------------------- senhas
def _prehash(password: str) -> bytes:
    # bcrypt só considera 72 bytes; pré-hash evita truncamento silencioso.
    return base64.b64encode(hashlib.sha256(password.encode("utf-8")).digest())


def hash_password(password: str) -> str:
    return bcrypt.hashpw(_prehash(password), bcrypt.gensalt(rounds=12)).decode("ascii")


def verify_password(password: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(_prehash(password), hashed.encode("ascii"))
    except (ValueError, TypeError):
        return False


_DUMMY_HASH = bcrypt.hashpw(b"dummy", bcrypt.gensalt(rounds=12)).decode("ascii")


def dummy_verify() -> None:
    """Gasta o mesmo tempo de um login real quando o e-mail não existe."""
    verify_password("x", _DUMMY_HASH)


# ---------------------------------------------------------------- tokens
def sha256_hex(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def new_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


def new_api_key() -> str:
    return API_KEY_PREFIX + secrets.token_urlsafe(32)


# ---------------------------------------------------------------- Fernet
def load_fernet(settings: Settings) -> Fernet:
    key = settings.secret_key
    if not key:
        path = settings.secret_key_file
        if path.exists():
            key = path.read_text(encoding="ascii").strip()
        else:
            key = Fernet.generate_key().decode("ascii")
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(key, encoding="ascii")
            try:
                path.chmod(0o600)
            except OSError:
                pass
    return Fernet(key.encode("ascii") if isinstance(key, str) else key)


def encrypt_json(fernet: Fernet, data: dict) -> str:
    if not data:
        return ""
    return fernet.encrypt(db.dumps(data).encode("utf-8")).decode("ascii")


def decrypt_json(fernet: Fernet, token: str) -> dict:
    if not token:
        return {}
    try:
        return db.loads(fernet.decrypt(token.encode("ascii")).decode("utf-8"))
    except InvalidToken:
        return {}


def mask_secret(value: str) -> str:
    value = str(value or "")
    if not value:
        return ""
    if len(value) <= 8:
        return "••••"
    return f"{value[:4]}••••{value[-2:]}"


# ---------------------------------------------------------------- rate limit
class LoginRateLimiter:
    def __init__(self, max_failures: int, window: int) -> None:
        self.max_failures = max_failures
        self.window = window
        self._hits: dict[str, list[float]] = {}
        self._lock = threading.Lock()

    def _recent(self, key: str, now: float) -> list[float]:
        hits = [t for t in self._hits.get(key, []) if now - t < self.window]
        self._hits[key] = hits
        return hits

    def blocked(self, *keys: str) -> bool:
        now = time.monotonic()
        with self._lock:
            return any(len(self._recent(k, now)) >= self.max_failures for k in keys)

    def fail(self, *keys: str) -> None:
        now = time.monotonic()
        with self._lock:
            for k in keys:
                self._recent(k, now).append(now)

    def reset(self, *keys: str) -> None:
        with self._lock:
            for k in keys:
                self._hits.pop(k, None)


def client_ip(request: Request) -> str:
    """IP do visitante. O X-Forwarded-For só vale com OTICAFLOW_TRUST_PROXY (senão qualquer um o falsificaria)."""
    settings = getattr(request.app.state, "settings", None)
    if settings is not None and settings.trust_proxy:
        fwd = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
        if fwd:
            return fwd[:64]
    return request.client.host if request.client else "?"


class HitLimiter:
    """Limite de acessos em memória para as páginas públicas (campanha e pesquisa).
    allow(): no máximo `limit` acessos por chave dentro da janela. first(): True só no primeiro acesso
    da chave dentro do prazo (usado para contar uma visita por pessoa, não cada recarga)."""

    MAX_KEYS = 20_000

    def __init__(self) -> None:
        self._hits: dict[str, list[float]] = {}
        self._seen: dict[str, float] = {}
        self._lock = threading.Lock()

    def _prune(self, now: float) -> None:
        if len(self._hits) > self.MAX_KEYS:
            self._hits = {k: v for k, v in self._hits.items() if v and now - v[-1] < 3600}
        if len(self._seen) > self.MAX_KEYS:
            self._seen = {k: t for k, t in self._seen.items() if t > now}

    def allow(self, key: str, limit: int, window: int) -> bool:
        now = time.monotonic()
        with self._lock:
            self._prune(now)
            hits = [t for t in self._hits.get(key, []) if now - t < window]
            if len(hits) >= limit:
                self._hits[key] = hits
                return False
            hits.append(now)
            self._hits[key] = hits
            return True

    def first(self, key: str, ttl: int) -> bool:
        now = time.monotonic()
        with self._lock:
            self._prune(now)
            if self._seen.get(key, 0) > now:
                return False
            self._seen[key] = now + ttl
            return True


# ---------------------------------------------------------------- contexto
@dataclass
class Ctx:
    user_id: str
    shop_id: str
    access: str
    via: str  # "session" | "apikey"
    scopes: list[str] = field(default_factory=list)

    @property
    def is_admin(self) -> bool:
        return self.access == "admin"


def get_db(request: Request) -> Iterator[sqlite3.Connection]:
    conn = db.connect(request.app.state.settings.db_path)
    try:
        yield conn
    finally:
        conn.close()


def create_session(conn: sqlite3.Connection, user_id: str, days: int) -> tuple[str, datetime]:
    token = new_token()
    expires = datetime.now(timezone.utc) + timedelta(days=days)
    conn.execute(
        "INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at) VALUES (?,?,?,?,?)",
        (sha256_hex(token), user_id, db.now_iso(), expires.replace(microsecond=0).isoformat(), db.now_iso()),
    )
    return token, expires


SEEN_EVERY = timedelta(minutes=5)  # grava o "último uso" no máximo a cada 5 min


def _session_user(conn: sqlite3.Connection, token: str, idle_hours: int = 0) -> sqlite3.Row | None:
    th = sha256_hex(token)
    row = conn.execute(
        "SELECT u.id, u.shop_id, u.access, s.expires_at, s.last_seen_at FROM sessions s JOIN users u ON u.id = s.user_id"
        " WHERE s.token_hash = ?",
        (th,),
    ).fetchone()
    if not row:
        return None
    now = datetime.now(timezone.utc)
    seen = datetime.fromisoformat(row["last_seen_at"]) if row["last_seen_at"] else None
    if datetime.fromisoformat(row["expires_at"]) < now or (idle_hours and seen and now - seen > timedelta(hours=idle_hours)):
        conn.execute("DELETE FROM sessions WHERE token_hash = ?", (th,))
        return None
    if not seen or now - seen > SEEN_EVERY:
        conn.execute("UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?", (db.now_iso(), th))
    return row


def resolve_ctx(request: Request, conn: sqlite3.Connection) -> Ctx | None:
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        key = auth[7:].strip()
        if not key.startswith(API_KEY_PREFIX):
            return None
        row = conn.execute(
            "SELECT k.id, k.shop_id, k.user_id, k.scopes, u.access FROM api_keys k"
            " JOIN users u ON u.id = k.user_id WHERE k.key_hash = ?",
            (sha256_hex(key),),
        ).fetchone()
        if not row:
            return None
        conn.execute("UPDATE api_keys SET last_used_at = ? WHERE id = ?", (db.now_iso(), row["id"]))
        return Ctx(row["user_id"], row["shop_id"], row["access"], "apikey", db.loads(row["scopes"], []))
    token = request.cookies.get(request.app.state.settings.cookie_name)
    if not token:
        return None
    row = _session_user(conn, token, request.app.state.settings.session_idle_hours)
    if not row:
        return None
    return Ctx(row["id"], row["shop_id"], row["access"], "session")


def current_ctx(request: Request, conn: sqlite3.Connection = Depends(get_db)) -> Ctx:
    """Sessão por cookie ou `Authorization: Bearer ofk_...` (rotas de dados)."""
    ctx = resolve_ctx(request, conn)
    if not ctx:
        raise HTTPException(401, "Não autenticado. Faça login para continuar.")
    if ctx.via == "apikey":
        needed = "read" if request.method in ("GET", "HEAD") else "write"
        if needed not in ctx.scopes and "*" not in ctx.scopes:
            raise HTTPException(403, f"Chave de API sem o escopo '{needed}'.")
    return ctx


def session_ctx(ctx: Ctx = Depends(current_ctx)) -> Ctx:
    """Apenas sessão de usuário (não aceita chave de API)."""
    if ctx.via != "session":
        raise HTTPException(403, "Esta rota exige login com usuário e senha.")
    return ctx


def admin_ctx(ctx: Ctx = Depends(session_ctx)) -> Ctx:
    if not ctx.is_admin:
        raise HTTPException(403, "Apenas administradores podem fazer isso.")
    return ctx


def manager_ctx(ctx: Ctx = Depends(session_ctx)) -> Ctx:
    if ctx.access not in ("admin", "gerente"):
        raise HTTPException(403, "Apenas administradores ou gerentes podem fazer isso.")
    return ctx


# ---------------------------------------------------------------- assinaturas
def hmac_sha256_hex(secret: str, body: bytes) -> str:
    return hmac.new(secret.encode("utf-8"), body, hashlib.sha256).hexdigest()


def safe_eq(a: str, b: str) -> bool:
    return hmac.compare_digest(str(a).encode("utf-8"), str(b).encode("utf-8"))


CSRF_EXEMPT_PREFIXES = ("/api/webhooks/",)
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


def csrf_violation(request: Request) -> bool:
    """Métodos não-GET sem Bearer precisam do header X-Requested-With: OticaFlow."""
    if request.method in SAFE_METHODS:
        return False
    path = request.url.path
    if not path.startswith("/api/") or path.startswith(CSRF_EXEMPT_PREFIXES):
        return False
    if request.headers.get("authorization", "").lower().startswith("bearer "):
        return False
    return request.headers.get(CSRF_HEADER) != CSRF_VALUE
