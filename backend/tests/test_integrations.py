import httpx

from fastapi.testclient import TestClient

from app import db

WA_TOKEN = "EAAGsuperSecretAccessToken1234567890"
WA_APP_SECRET = "app-secret-abcdef123456"
TW_SID = "AC" + "a1" * 16
TW_TOKEN = "twilio-auth-token-0123456789abcdef"


def create_whatsapp(client, **extra):
    r = client.post("/api/integrations", json={
        "provider": "whatsapp", "name": "WhatsApp da loja",
        "config": {"phoneNumberId": "123456789012345", "wabaId": "1029384756", "graphVersion": "v22.0"},
        "secrets": {"accessToken": WA_TOKEN, "appSecret": WA_APP_SECRET}, **extra})
    assert r.status_code == 201, r.text
    return r.json()


def all_db_text(app) -> str:
    conn = db.connect(app.state.settings.db_path)
    try:
        conn.execute("PRAGMA wal_checkpoint(FULL)")
        out = []
        for (t,) in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall():
            for row in conn.execute(f"SELECT * FROM {t}"):
                out.append(" ".join(str(v) for v in tuple(row)))
        return "\n".join(out)
    finally:
        conn.close()


def test_providers_public_schema(anon):
    provs = {p["key"]: p for p in anon.get("/api/providers").json()}
    assert set(provs) == {"whatsapp", "twilio_sms", "google_business", "mercadopago", "stripe", "asaas", "webhook"}
    wa = {f["name"]: f for f in provs["whatsapp"]["fields"]}
    assert wa["accessToken"]["type"] == "secret" and wa["appSecret"]["type"] == "secret"
    assert wa["graphVersion"]["type"] == "select" and wa["graphVersion"]["options"]
    tw = {f["name"]: f for f in provs["twilio_sms"]["fields"]}
    assert tw["accountSid"]["pattern"] == r"^AC[0-9a-fA-F]{32}$"
    assert {f["name"] for f in provs["asaas"]["fields"]} == {"apiKey", "environment"}
    for p in provs.values():
        assert {"key", "name", "category", "description", "docsUrl", "fields"} <= set(p)


def test_integrations_require_session(anon):
    assert anon.get("/api/integrations").status_code == 401


def test_secrets_masked_and_encrypted(app, client):
    integ = create_whatsapp(client)
    assert integ["status"] == "pending"
    assert integ["config"]["verifyToken"]  # gerado
    assert "accessToken" not in integ["config"]
    assert set(integ["secretsMasked"]) == {"accessToken", "appSecret"}
    assert WA_TOKEN not in str(integ) and integ["secretsMasked"]["accessToken"].startswith("EAAG")
    assert "••••" in integ["secretsMasked"]["accessToken"]
    listed = client.get("/api/integrations").text
    assert WA_TOKEN not in listed and WA_APP_SECRET not in listed
    dump = all_db_text(app)
    assert WA_TOKEN not in dump and WA_APP_SECRET not in dump
    raw = app.state.settings.db_path.read_bytes()
    assert WA_TOKEN.encode() not in raw

    # PATCH com segredo vazio mantém o atual; config alterada volta a pending
    r = client.patch(f"/api/integrations/{integ['id']}", json={"name": "WA 2", "secrets": {"accessToken": ""}})
    assert r.status_code == 200 and r.json()["name"] == "WA 2"
    assert r.json()["secretsMasked"]["accessToken"] == integ["secretsMasked"]["accessToken"]
    r = client.patch(f"/api/integrations/{integ['id']}", json={"secrets": {"accessToken": "EAAGnovoToken99999999"}})
    assert r.json()["secretsMasked"]["accessToken"] != integ["secretsMasked"]["accessToken"]
    assert r.json()["config"]["verifyToken"] == integ["config"]["verifyToken"]

    assert client.delete(f"/api/integrations/{integ['id']}").json() == {"ok": True}
    assert client.get("/api/integrations").json() == []


def test_validation_errors(client):
    r = client.post("/api/integrations", json={"provider": "twilio_sms", "config": {"accountSid": "XX123"},
                                               "secrets": {"authToken": "x"}})
    assert r.status_code == 422 and "Account SID" in r.json()["detail"]
    r = client.post("/api/integrations", json={"provider": "twilio_sms", "config": {"accountSid": TW_SID},
                                               "secrets": {"authToken": TW_TOKEN}})
    assert r.status_code == 422 and "remetente" in r.json()["detail"]
    r = client.post("/api/integrations", json={"provider": "whatsapp", "config": {}, "secrets": {}})
    assert r.status_code == 422 and "obrigatório" in r.json()["detail"]
    r = client.post("/api/integrations", json={"provider": "nada"})
    assert r.status_code == 422
    r = client.post("/api/integrations", json={"provider": "webhook", "config": {"url": "ftp://x"}})
    assert r.status_code == 422


def test_whatsapp_test_success_with_mocked_http(client, mock_http):
    integ = create_whatsapp(client)

    def handler(req: httpx.Request):
        assert req.url.host == "graph.facebook.com"
        assert req.url.path == "/v22.0/123456789012345"
        assert req.headers["authorization"] == f"Bearer {WA_TOKEN}"
        return httpx.Response(200, json={"display_phone_number": "+55 11 4000-2200", "verified_name": "Ótica Flow"})
    mock_http.set(handler)
    r = client.post(f"/api/integrations/{integ['id']}/test").json()
    assert r["ok"] is True and "+55 11 4000-2200" in r["detail"] and r["latencyMs"] >= 0
    assert r["integration"]["status"] == "connected" and r["integration"]["lastTestAt"]
    events = client.get("/api/integration-events", params={"provider": "whatsapp"}).json()
    assert events[0]["type"] == "test" and events[0]["status"] == "ok"
    assert {"id", "at", "provider", "integrationId", "type", "status", "summary"} <= set(events[0])


def test_twilio_test_failure_and_network_error(client, mock_http):
    r = client.post("/api/integrations", json={"provider": "twilio_sms", "config": {"accountSid": TW_SID, "fromNumber": "+15550001111"},
                                               "secrets": {"authToken": TW_TOKEN}})
    iid = r.json()["id"]

    def unauthorized(req):
        assert req.url.path == f"/2010-04-01/Accounts/{TW_SID}.json"
        assert req.headers["authorization"].startswith("Basic ")
        return httpx.Response(401, json={"code": 20003, "message": "Authenticate"})
    mock_http.set(unauthorized)
    r = client.post(f"/api/integrations/{iid}/test").json()
    assert r["ok"] is False and "recusou as credenciais" in r["detail"]
    assert r["integration"]["status"] == "error" and r["integration"]["lastError"]

    def offline(req):
        raise httpx.ConnectError("dns failure", request=req)
    mock_http.set(offline)
    r = client.post(f"/api/integrations/{iid}/test").json()
    assert r["ok"] is False and "Não foi possível conectar a api.twilio.com" in r["detail"]

    def timeout(req):
        raise httpx.ReadTimeout("slow", request=req)
    mock_http.set(timeout)
    assert "Tempo esgotado" in client.post(f"/api/integrations/{iid}/test").json()["detail"]
    errs = client.get("/api/integration-events").json()
    assert sum(1 for e in errs if e["type"] == "test" and e["status"] == "error") == 3


def test_payment_providers_and_webhook_ping(client, mock_http):
    seen = []

    def handler(req):
        seen.append((req.method, str(req.url)))
        if req.url.host == "api.mercadopago.com":
            return httpx.Response(200, json={"nickname": "OTICA", "site_id": "MLB"})
        if req.url.host == "api.stripe.com":
            return httpx.Response(200, json={"livemode": False, "available": []})
        if "asaas" in req.url.host:
            assert req.headers["access_token"] == "$aact_test"
            return httpx.Response(200, json={"name": "Ótica", "email": "a@b.com"})
        if req.url.host == "hooks.exemplo.com":
            assert req.headers["x-oticaflow-signature"].startswith("sha256=")
            return httpx.Response(204)
        return httpx.Response(500)
    mock_http.set(handler)
    specs = [
        ("mercadopago", {}, {"accessToken": "APP_USR-123"}),
        ("stripe", {}, {"secretKey": "sk_test_123", "webhookSecret": "whsec_abc"}),
        ("asaas", {"environment": "sandbox"}, {"apiKey": "$aact_test"}),
        ("webhook", {"url": "https://hooks.exemplo.com/in"}, {}),
    ]
    for provider, config, secrets in specs:
        integ = client.post("/api/integrations", json={"provider": provider, "config": config, "secrets": secrets}).json()
        if provider == "webhook":
            assert integ["generatedSecrets"]["hmacSecret"]
            assert "hmacSecret" in integ["secretsMasked"]
        r = client.post(f"/api/integrations/{integ['id']}/test").json()
        assert r["ok"], (provider, r)
    urls = [u for _, u in seen]
    assert "https://api.mercadopago.com/users/me" in urls
    assert "https://api.stripe.com/v1/balance" in urls
    assert "https://api-sandbox.asaas.com/v3/myAccount" in urls


def test_google_place_id(client):
    r = client.post("/api/integrations", json={"provider": "google_business", "config": {"placeId": "curto"}})
    assert r.status_code == 422
    integ = client.post("/api/integrations", json={"provider": "google_business",
                                                   "config": {"placeId": "ChIJN1t_tDeuEmsRUsoyG83frY4"}}).json()
    assert integ["reviewUrl"].endswith("ChIJN1t_tDeuEmsRUsoyG83frY4")
    r = client.post(f"/api/integrations/{integ['id']}/test").json()
    assert r["ok"] and r["integration"]["status"] == "connected"


def test_demo_mode_test_is_simulated(make_app, mock_http):
    from conftest import ADMIN, CSRF
    app = make_app(demo=True)
    with TestClient(app, headers=CSRF) as c:
        c.post("/api/auth/setup", json=ADMIN)
        integ = create_whatsapp(c)
        r = c.post(f"/api/integrations/{integ['id']}/test").json()
        assert r["ok"] and "demonstração" in r["detail"]
    assert mock_http.requests == []


def test_api_keys(app, client):
    r = client.post("/api/apikeys", json={"name": "ERP", "scopes": ["read"]})
    assert r.status_code == 201
    key = r.json()["key"]
    assert key.startswith("ofk_") and r.json()["prefix"] == key[:12]
    listed = client.get("/api/apikeys").json()
    assert "key" not in listed[0] and listed[0]["scopes"] == ["read"]
    assert key not in all_db_text(app)

    bearer = TestClient(app)
    h = {"Authorization": f"Bearer {key}"}
    assert bearer.get("/api/clients", headers=h).status_code == 200
    assert bearer.post("/api/clients", json={"name": "X"}, headers=h).status_code == 403  # sem escopo write
    assert bearer.get("/api/apikeys", headers=h).status_code == 403  # gestão só com sessão
    assert client.get("/api/apikeys").json()[0]["lastUsedAt"]

    rw = client.post("/api/apikeys", json={"name": "Zapier"}).json()
    r = bearer.post("/api/clients", json={"name": "Via API"}, headers={"Authorization": f"Bearer {rw['key']}"})
    assert r.status_code == 201  # Bearer dispensa o header CSRF
    assert bearer.get("/api/clients", headers={"Authorization": "Bearer ofk_invalida"}).status_code == 401

    assert client.delete(f"/api/apikeys/{rw['id']}").json() == {"ok": True}
    assert bearer.get("/api/clients", headers={"Authorization": f"Bearer {rw['key']}"}).status_code == 401
