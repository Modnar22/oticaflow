"""Listas seletoras (productId / clientId / friendClientId) e envio manual pelo WhatsApp (wa.me)."""
from datetime import date


def _product(client, name="Acuvue Oasys 6 meses", category="Lentes de contato"):
    r = client.post("/api/products", json={"name": name, "category": category, "price": 189.9})
    assert r.status_code == 201, r.text
    return r.json()


def _client(client, **extra):
    r = client.post("/api/clients", json={"name": "Mariana Costa", "phone": "(11) 98877-1234", **extra})
    assert r.status_code == 201, r.text
    return r.json()


def test_client_product_id_is_saved_and_validated(client):
    p = _product(client)
    c = _client(client, product=p["name"], productId=p["id"])
    assert c["productId"] == p["id"] and c["product"] == p["name"]
    # registro antigo (só o nome) continua válido; "(não cadastrado)" envia productId vazio
    legacy = _client(client, product="Titânio + progressivas")
    assert legacy["product"] == "Titânio + progressivas" and not legacy.get("productId")
    r = client.patch(f"/api/clients/{legacy['id']}", json={"productId": "", "product": "Titânio + progressivas"})
    assert r.status_code == 200 and r.json()["product"] == "Titânio + progressivas"
    # produto inexistente na loja é recusado
    assert client.post("/api/clients", json={"name": "X", "productId": "nao-existe"}).status_code == 422
    assert client.patch(f"/api/clients/{c['id']}", json={"productId": "nao-existe"}).status_code == 422


def test_spa_referral_purchase_offer_links(client):
    p = _product(client)
    a = _client(client)
    b = client.post("/api/clients", json={"name": "Beatriz Lima"}).json()
    spa = client.post("/api/spa", json={"date": date.today().isoformat(), "time": "10:00", "name": a["name"], "clientId": a["id"]})
    assert spa.status_code == 201 and spa.json()["clientId"] == a["id"] and spa.json()["name"] == a["name"]
    ref = client.post("/api/referrals", json={"clientId": a["id"], "friend": b["name"], "friendClientId": b["id"]})
    assert ref.status_code == 201 and ref.json()["friendClientId"] == b["id"]
    assert client.post("/api/referrals", json={"clientId": a["id"], "friend": "Z", "friendClientId": "x"}).status_code == 422
    # amigo novo (ainda não é cliente): só o nome
    assert client.post("/api/referrals", json={"clientId": a["id"], "friend": "Pessoa Nova"}).status_code == 201
    pur = client.post("/api/purchases", json={"clientId": a["id"], "productId": p["id"], "amount": 189.9, "description": p["name"]})
    assert pur.status_code == 201 and pur.json()["productId"] == p["id"]
    off = client.post("/api/offers", json={"title": "Promo", "productId": p["id"]})
    assert off.status_code == 201 and off.json()["productId"] == p["id"]


def _manual(client, cid, automation="Reposição de lentes"):
    return client.post("/api/dispatches", json={
        "clientId": cid, "client": "Mariana Costa", "automation": automation, "channel": "WhatsApp",
        "result": "Enviado manualmente (wa.me)", "status": "enviado manualmente", "amount": 0,
        "to": "5511988771234", "body": "Olá, Mariana!", "provider": "wa.me"})


def test_manual_whatsapp_dispatch_without_integration(client):
    c = _client(client)
    # nenhuma integração conectada: /api/messages/send recusa, o registro manual é aceito
    assert client.post("/api/messages/send", json={"clientId": c["id"], "channel": "whatsapp", "body": "Oi"}).status_code == 409
    r = _manual(client, c["id"])
    assert r.status_code == 201, r.text
    d = r.json()
    assert d["provider"] == "wa.me" and d["status"] == "enviado manualmente" and d["amount"] == 0 and d["clientId"] == c["id"]
    assert [x["id"] for x in client.get("/api/dispatches").json()] == [d["id"]]


def test_manual_whatsapp_respects_paused_automation_and_limit(client):
    c = _client(client)
    assert client.patch("/api/automations/repurchase", json={"on": False}).status_code == 200
    r = _manual(client, c["id"])
    assert r.status_code == 409 and "pausada" in r.json()["detail"]
    # outra automação (ativa) passa
    assert _manual(client, c["id"], "Renovação de receita").status_code == 201
    assert client.patch("/api/settings", json={"monthlyLimit": 1}).status_code == 200
    r = _manual(client, c["id"], "Renovação de receita")
    assert r.status_code == 409 and "Limite" in r.json()["detail"]


def test_import_remaps_product_friend_and_spa_by_name(client):
    state = {
        "version": 3,
        "products": [{"id": "p-1", "name": "Biofinity 6 meses", "category": "Lentes de contato", "price": 169.9}],
        "clients": [{"id": "c1", "name": "Camila Ferreira", "product": "Biofinity 6 meses", "productId": "p-1"},
                    {"id": "c2", "name": "Sofia Ferreira", "product": "Sem cadastro", "productId": "p-apagado"}],
        "spa": [{"id": "s1", "name": "Camila Ferreira", "date": date.today().isoformat(), "time": "09:00"},
                {"id": "s2", "name": "Visitante", "date": date.today().isoformat(), "time": "11:00"}],
        "referrals": [{"id": "r1", "clientId": "c1", "friend": "Sofia Ferreira", "friendClientId": "c2"}],
        "purchases": [{"id": "b1", "clientId": "c1", "productId": "p-1", "amount": 169.9}],
    }
    r = client.post("/api/import/localstorage", json=state)
    assert r.status_code == 200, r.text
    assert r.json()["imported"]["clients"] == 2 and r.json()["imported"]["products"] == 1
    prod = client.get("/api/products").json()[0]
    clients = {c["name"]: c for c in client.get("/api/clients").json()}
    assert clients["Camila Ferreira"]["productId"] == prod["id"]
    assert clients["Sofia Ferreira"]["productId"] is None and clients["Sofia Ferreira"]["product"] == "Sem cadastro"
    spa = {s["name"]: s for s in client.get("/api/spa").json()}
    assert spa["Camila Ferreira"]["clientId"] == clients["Camila Ferreira"]["id"] and spa["Visitante"]["clientId"] is None
    ref = client.get("/api/referrals").json()[0]
    assert ref["friendClientId"] == clients["Sofia Ferreira"]["id"]
    assert client.get("/api/purchases").json()[0]["productId"] == prod["id"]
