from fastapi.testclient import TestClient

from conftest import ADMIN, CSRF


def test_setup_login_logout(anon):
    assert anon.get("/api/auth/status").json() == {"needsSetup": True, "user": None}
    assert anon.get("/api/clients").status_code == 401
    assert anon.get("/api/clients").json()["detail"]

    r = anon.post("/api/auth/setup", json=ADMIN)
    assert r.status_code == 201
    user = r.json()["user"]
    assert user["access"] == "admin" and user["shopName"] == "Ótica Flow" and user["role"] == "Gerente da ótica"
    assert "password" not in r.text
    cookie = r.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=lax" in cookie

    st = anon.get("/api/auth/status").json()
    assert st["needsSetup"] is False and st["user"]["email"] == ADMIN["email"]
    assert anon.get("/api/auth/me").json()["name"] == "Ana Prado"
    assert anon.get("/api/health").json() == {"ok": True, "version": "0.1.0", "auth": True, "demoProviders": False, "publicUrl": ""}

    # segundo setup é bloqueado
    assert anon.post("/api/auth/setup", json={**ADMIN, "email": "x@y.com"}).status_code == 409

    assert anon.post("/api/auth/logout").json() == {"ok": True}
    assert anon.get("/api/auth/me").status_code == 401
    assert anon.get("/api/health").json()["auth"] is False

    assert anon.post("/api/auth/login", json={"email": ADMIN["email"], "password": "errada!!"}).status_code == 401
    r = anon.post("/api/auth/login", json={"email": ADMIN["email"].upper(), "password": ADMIN["password"]})
    assert r.status_code == 200 and r.json()["user"]["email"] == ADMIN["email"]
    assert anon.get("/api/clients").status_code == 200


def test_setup_validation(anon):
    r = anon.post("/api/auth/setup", json={**ADMIN, "password": "curta"})
    assert r.status_code == 422 and "password" in r.json()["detail"]
    r = anon.post("/api/auth/setup", json={**ADMIN, "email": "sem-arroba"})
    assert r.status_code == 422


def test_login_rate_limit(client):
    client.post("/api/auth/logout")
    for _ in range(5):
        assert client.post("/api/auth/login", json={"email": ADMIN["email"], "password": "errada-123"}).status_code == 401
    r = client.post("/api/auth/login", json={"email": ADMIN["email"], "password": ADMIN["password"]})
    assert r.status_code == 429


def test_csrf_header_required(app, client):
    raw = TestClient(app)
    raw.cookies = client.cookies
    r = raw.post("/api/clients", json={"name": "Sem header"})
    assert r.status_code == 403 and "CSRF" in r.json()["detail"]
    assert raw.get("/api/clients").status_code == 200  # GET não exige header
    r = raw.post("/api/clients", json={"name": "Com header"}, headers=CSRF)
    assert r.status_code == 201


def test_session_cookie_is_hashed_in_db(app, client):
    from app import db
    token = client.cookies.get("oticaflow_session")
    conn = db.connect(app.state.settings.db_path)
    rows = [r[0] for r in conn.execute("SELECT token_hash FROM sessions")]
    conn.close()
    assert token and token not in rows and len(rows[0]) == 64


def test_static_frontend_served_but_not_backend(client):
    r = client.get("/")
    assert r.status_code == 200 and "<html" in r.text.lower()
    js = client.get("/js/main.js")
    # módulos ES exigem MIME de JavaScript (no Windows o registro pode mapear .js para text/plain)
    assert js.status_code == 200 and js.headers["content-type"].split(";")[0] in ("text/javascript", "application/javascript")
    for path in ("/../backend/data/oticaflow.db", "/backend/app/main.py", "/data/oticaflow.db", "/.secret_key"):
        assert client.get(path).status_code == 404
    assert client.get("/api/nao-existe").status_code == 404
