"""Campos usados pelo front modular (store.http.js): compras, venda do Spa, validade de oferta,
vínculo alerta/check-in, notificações lidas e importação do estado v3 (userSettings por usuário)."""
from fastapi.testclient import TestClient


from conftest import ADMIN, CSRF


def _client(c, name="Mariana Costa"):
    r = c.post("/api/clients", json={"name": name, "phone": "(11) 98877-1234"})
    assert r.status_code == 201, r.text
    return r.json()


def test_purchases_crud_and_cascade(client):
    cli = _client(client)
    r = client.post("/api/purchases", json={"clientId": cli["id"], "amount": 379.8, "date": "2026-01-10",
                                            "description": "Reposição", "source": "repurchase"})
    assert r.status_code == 201, r.text
    p = r.json()
    assert p["amount"] == 379.8 and p["source"] == "repurchase" and p["clientId"] == cli["id"]
    assert client.patch(f"/api/purchases/{p['id']}", json={"amount": 400}).json()["amount"] == 400
    assert client.post("/api/purchases", json={"amount": 10, "source": "xpto"}).status_code == 422
    assert len(client.get("/api/purchases").json()) == 1
    client.delete(f"/api/clients/{cli['id']}")
    assert client.get("/api/purchases").json() == []


def test_extra_fields_persist(client):
    cli = _client(client)
    spa = client.post("/api/spa", json={"name": "Mariana", "date": "2026-02-03", "time": "09:30", "saleValue": 459.9}).json()
    assert spa["saleValue"] == 459.9
    offer = client.post("/api/offers", json={"title": "Sol", "validUntil": "2026-03-01"}).json()
    assert offer["validUntil"] == "2026-03-01"
    k = client.post("/api/checkins", json={"clientId": cli["id"], "sentiment": "negative", "note": "Dor"}).json()
    a = client.post("/api/alerts", json={"clientId": cli["id"], "checkinId": k["id"], "message": "Dor", "priority": "alta"}).json()
    assert a["checkinId"] == k["id"]
    s = client.patch("/api/settings", json={"notifReadSig": "a|b"}).json()
    assert s["notifReadSig"] == "a|b"


def test_import_v3_user_settings_and_purchases(client):
    state = {
        "version": 3, "currentUserId": "u9",
        "users": [{"id": "u9", "name": "Ana"}],
        "clients": [{"id": "c1", "name": "Mariana Costa", "phone": "(11) 98877-1234", "ownerUserId": "u9"}],
        "checkins": [{"id": "k1", "clientId": "c1", "sentiment": "negative", "note": "Dor de cabeça"}],
        "alerts": [{"id": "a1", "clientId": "c1", "checkinId": "k1", "message": "Dor de cabeça", "createdAt": 1700000000000}],
        "purchases": [{"id": "b1", "clientId": "c1", "amount": 189.9, "date": "2026-01-02", "source": "repurchase"}],
        "spa": [{"id": "s1", "name": "Mariana Costa", "date": "2026-01-05", "time": "10:00", "saleValue": 50}],
        "customTemplates": [],
        "userSettings": {"u9": {"automations": {"spa": False, "rx": True}, "brand": {"name": "Ótica Sol", "logo": ""},
                                "monthlyLimit": 300, "chartRange": "30 dias", "revenuePrevious": 1000}},
    }
    r = client.post("/api/import/localstorage", json=state)
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["imported"]["purchases"] == 1 and out["imported"]["alerts"] == 1
    cid = client.get("/api/clients").json()[0]["id"]
    assert client.get("/api/purchases").json()[0]["clientId"] == cid
    k = client.get("/api/checkins").json()[0]
    assert client.get("/api/alerts").json()[0]["checkinId"] == k["id"]
    assert client.get("/api/spa").json()[0]["saleValue"] == 50
    autos = {a["id"]: a["on"] for a in client.get("/api/automations").json()}
    assert autos["spa"] is False and autos["rx"] is True
    st = client.get("/api/settings").json()
    assert st["brand"]["name"] == "Ótica Sol" and st["monthlyLimit"] == 300 and st["chartRange"] == "30 dias"


def test_demo_payment_creates_purchase(make_app):
    app = make_app(demo=True)
    with TestClient(app, headers=CSRF) as c:
        c.post("/api/auth/setup", json=ADMIN)
        cli = _client(c)
        mp = c.post("/api/integrations", json={"provider": "mercadopago", "secrets": {"accessToken": "APP_USR-1"}}).json()
        c.post(f"/api/integrations/{mp['id']}/test")
        link = c.post("/api/payments/links", json={"amount": 99.5, "description": "Kit", "clientId": cli["id"]}).json()
        assert c.post(f"/api/pay/demo/{link['id']}/confirm").json()["recorded"] is True
        purchases = c.get("/api/purchases").json()
        assert len(purchases) == 1 and purchases[0]["amount"] == 99.5 and purchases[0]["clientId"] == cli["id"]
        assert c.get(f"/api/clients/{cli['id']}").json()["returned"] is True
