import os
import sys
import tempfile
from pathlib import Path

import httpx
import pytest

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

# Isola qualquer import de app.main (que cria o app padrão) do banco real.
_TMP = tempfile.mkdtemp(prefix="oticaflow-test-")
os.environ["OTICAFLOW_DATA_DIR"] = _TMP
os.environ["OTICAFLOW_SECRET_KEY_FILE"] = str(Path(_TMP) / ".secret_key")
os.environ.pop("OTICAFLOW_DEMO_PROVIDERS", None)
os.environ.pop("OTICAFLOW_SECRET_KEY", None)

from fastapi.testclient import TestClient  # noqa: E402

from app import db, providers, security  # noqa: E402
from app.config import load_settings  # noqa: E402
from app.main import create_app  # noqa: E402

CSRF = {"X-Requested-With": "OticaFlow"}
ADMIN = {"name": "Ana Prado", "role": "Gerente da ótica", "unit": "Unidade Jardins",
         "email": "ana@oticaflow.com.br", "password": "senha-forte-123", "shopName": "Ótica Flow"}


@pytest.fixture
def make_app(tmp_path, monkeypatch):
    def _make(demo: bool = False, public_url: str | None = None):
        monkeypatch.setenv("OTICAFLOW_DATA_DIR", str(tmp_path / "data"))
        monkeypatch.setenv("OTICAFLOW_SECRET_KEY_FILE", str(tmp_path / ".secret_key"))
        if demo:
            monkeypatch.setenv("OTICAFLOW_DEMO_PROVIDERS", "1")
        else:
            monkeypatch.delenv("OTICAFLOW_DEMO_PROVIDERS", raising=False)
        if public_url:
            monkeypatch.setenv("OTICAFLOW_PUBLIC_URL", public_url)
        else:
            monkeypatch.delenv("OTICAFLOW_PUBLIC_URL", raising=False)
        return create_app(load_settings())
    return _make


@pytest.fixture
def app(make_app):
    return make_app()


@pytest.fixture
def anon(app):
    """Cliente sem sessão, já com o header anti-CSRF."""
    with TestClient(app, headers=CSRF) as c:
        yield c


@pytest.fixture
def client(app):
    """Cliente logado como admin da primeira loja."""
    with TestClient(app, headers=CSRF) as c:
        r = c.post("/api/auth/setup", json=ADMIN)
        assert r.status_code == 201, r.text
        yield c


def add_shop_user(app, email: str, password: str = "outra-senha-123", access: str = "admin") -> None:
    """Cria outra loja + usuário direto no banco (o setup só é permitido uma vez)."""
    conn = db.connect(app.state.settings.db_path)
    try:
        now = db.now_iso()
        shop_id, user_id = db.new_id(), db.new_id()
        conn.execute("INSERT INTO shops (id, name, logo, settings, created_at) VALUES (?,?,?,?,?)",
                     (shop_id, "Outra Ótica", "", "{}", now))
        conn.execute("INSERT INTO users (id, shop_id, name, role, unit, email, access, password_hash, created_at, updated_at)"
                     " VALUES (?,?,?,?,?,?,?,?,?,?)",
                     (user_id, shop_id, "Bruno", "Dono", "Centro", email, access, security.hash_password(password), now, now))
    finally:
        conn.close()


def login(app, email: str, password: str) -> TestClient:
    c = TestClient(app, headers=CSRF)
    r = c.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return c


@pytest.fixture
def mock_http(monkeypatch):
    """Substitui as chamadas HTTP dos provedores por um MockTransport. Retorna a lista de requisições."""
    calls: list[httpx.Request] = []
    state = {"handler": lambda req: httpx.Response(200, json={})}

    def handler(req: httpx.Request) -> httpx.Response:
        calls.append(req)
        return state["handler"](req)

    def factory() -> httpx.Client:
        return httpx.Client(transport=httpx.MockTransport(handler), timeout=providers.TIMEOUT)

    monkeypatch.setattr(providers, "http_client", factory)

    class Mock:
        requests = calls

        @staticmethod
        def set(fn):
            state["handler"] = fn

    return Mock
