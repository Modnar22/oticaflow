import base64

import pytest

from conftest import add_shop_user, login

CLIENT = {"name": "Mariana Costa", "phone": "(11) 98877-1234", "city": "São Paulo, SP", "type": "Lentes de contato",
          "product": "Acuvue Oasys 6 meses", "purchaseDate": "2026-06-22", "lensEnd": "2027-01-25",
          "rxExpiry": "2027-02-11", "deliveryDate": "2026-06-29", "channel": "whatsapp", "tone": "avatar-blue",
          "returned": True}


def test_clients_crud_and_search(client):
    r = client.post("/api/clients", json={**CLIENT, "id": "c1", "ownerUserId": "hacker", "shopId": "x"})
    assert r.status_code == 201
    c = r.json()
    me = client.get("/api/auth/me").json()
    assert c["id"] != "c1" and len(c["id"]) == 36
    assert c["ownerUserId"] == me["id"]
    assert c["purchaseDate"] == "2026-06-22" and c["returned"] is True

    client.post("/api/clients", json={"name": "Rafael Mendes", "phone": "(21) 99741-8820", "channel": "whatsapp"})
    assert len(client.get("/api/clients").json()) == 2
    found = client.get("/api/clients", params={"q": "acuvue"}).json()
    assert [x["name"] for x in found] == ["Mariana Costa"]

    r = client.patch(f"/api/clients/{c['id']}", json={"city": "Campinas, SP", "ownerUserId": "outro"})
    assert r.status_code == 200 and r.json()["city"] == "Campinas, SP" and r.json()["ownerUserId"] == me["id"]
    assert r.json()["product"] == CLIENT["product"]
    assert client.get(f"/api/clients/{c['id']}").json()["city"] == "Campinas, SP"

    assert client.delete(f"/api/clients/{c['id']}").json() == {"ok": True}
    assert client.get(f"/api/clients/{c['id']}").status_code == 404


@pytest.mark.parametrize("path,body", [
    ("/api/clients", {"name": ""}),
    ("/api/clients", {"name": "X", "phone": "abc"}),
    ("/api/clients", {"name": "X", "purchaseDate": "31/12/2026"}),
    ("/api/clients", {"name": "X", "channel": "telegram"}),
    ("/api/clients", {"name": "X", "email": "nao-e-email"}),
    ("/api/products", {"name": "Lente", "price": -1}),
    ("/api/products", {"name": "Lente", "stock": -3}),
    ("/api/dispatches", {"client": "X", "amount": -10}),
    ("/api/checkins", {"sentiment": "positive"}),
    ("/api/spa", {"name": "X", "time": "25:99"}),
    ("/api/referrals", {"friend": "Y", "value": -5}),
])
def test_validation(client, path, body):
    r = client.post(path, json=body)
    assert r.status_code == 422, r.text
    assert r.json()["detail"].startswith("Dados inválidos")


def test_delete_client_cascades(client):
    cid = client.post("/api/clients", json=CLIENT).json()["id"]
    other = client.post("/api/clients", json={"name": "Outro"}).json()["id"]
    client.post("/api/alerts", json={"clientId": cid, "message": "Dor de cabeça", "priority": "alta"})
    client.post("/api/checkins", json={"clientId": cid, "sentiment": "negative", "value": 0})
    client.post("/api/referrals", json={"clientId": cid, "friend": "Amiga", "value": 100})
    client.post("/api/alerts", json={"clientId": other, "message": "Outro alerta"})
    client.delete(f"/api/clients/{cid}")
    assert len(client.get("/api/alerts").json()) == 1
    assert client.get("/api/checkins").json() == []
    assert client.get("/api/referrals").json() == []


def test_client_reference_must_belong_to_shop(client):
    r = client.post("/api/alerts", json={"clientId": "nao-existe", "message": "x"})
    assert r.status_code == 422


def test_shop_isolation(app, client):
    cid = client.post("/api/clients", json=CLIENT).json()["id"]
    client.post("/api/products", json={"name": "Biofinity", "price": 169.9, "stock": 18})
    add_shop_user(app, "bruno@outra.com")
    other = login(app, "bruno@outra.com", "outra-senha-123")
    assert other.get("/api/clients").json() == []
    assert other.get("/api/products").json() == []
    assert other.get(f"/api/clients/{cid}").status_code == 404
    assert other.patch(f"/api/clients/{cid}", json={"name": "Invadido"}).status_code == 404
    assert other.delete(f"/api/clients/{cid}").status_code == 404
    assert other.post("/api/alerts", json={"clientId": cid, "message": "x"}).status_code == 422
    own = other.post("/api/clients", json={"name": "Cliente da outra loja"}).json()
    assert [c["name"] for c in client.get("/api/clients").json()] == ["Mariana Costa"]
    assert client.get(f"/api/clients/{own['id']}").status_code == 404
    assert other.get("/api/users").json()[0]["email"] == "bruno@outra.com"
    assert len(client.get("/api/users").json()) == 1


def test_all_entities_roundtrip(client):
    cid = client.post("/api/clients", json=CLIENT).json()["id"]
    bodies = {
        "products": {"name": "Acuvue Oasys 6 meses", "category": "Lentes de contato", "sku": "LC-1", "price": 189.9,
                     "cost": 10, "stock": 112, "minStock": 24, "reminders": 148, "conversion": "44%"},
        "dispatches": {"client": "Mariana Costa", "clientId": cid, "automation": "Reposição de lentes",
                       "channel": "WhatsApp", "result": "Respondido", "revenue": "R$ 142", "amount": 142, "date": "2026-12-01"},
        "alerts": {"clientId": cid, "message": "As lentes estão secando", "ago": "há 1h", "priority": "media"},
        "checkins": {"clientId": cid, "sentiment": "positive", "date": "2026-12-08", "value": 142, "note": "5★"},
        "referrals": {"clientId": cid, "friend": "Marina", "date": "2026-12-08", "status": "Resgatado", "value": 549},
        "offers": {"title": "Oferta", "description": "15% OFF", "discount": "SOL15", "image": "assets/sunglasses.jpg"},
        "spa": {"day": "7", "time": "09:00", "name": "Camila", "detail": "Limpeza", "status": "Confirmado"},
        "templates": {"name": "Meu template", "automation": "reposicao", "body": "Olá, {{nome}}!",
                      "links": [{"label": "Pedir", "url": "https://x.com/r"}]},
    }
    for table, body in bodies.items():
        r = client.post(f"/api/{table}", json=body)
        assert r.status_code == 201, (table, r.text)
        item = r.json()
        for k, v in body.items():
            if k not in ("reminders", "day"):
                assert item[k] == v, (table, k)
        assert client.get(f"/api/{table}").json()[0]["id"] == item["id"]
    assert client.get("/api/spa").json()[0]["day"] == "07"
    assert client.get("/api/products").json()[0]["reminders"] == "148"
    alert = client.get("/api/alerts").json()[0]
    assert client.post(f"/api/alerts/{alert['id']}/resolve").json() == {"ok": True}
    assert client.get("/api/alerts").json() == []


def test_users_admin_only_and_no_hash(app, client):
    r = client.post("/api/users", json={"name": "Carla", "role": "Atendente", "unit": "Jardins",
                                        "email": "carla@otica.com", "password": "senha-123456", "access": "atendente"})
    assert r.status_code == 201
    assert "password" not in r.text and "hash" not in r.text
    assert client.post("/api/users", json={"name": "Dup", "email": "CARLA@otica.com", "password": "senha-123456"}).status_code == 409
    users = client.get("/api/users").json()
    assert len(users) == 2 and all("password_hash" not in u for u in users)
    carla = login(app, "carla@otica.com", "senha-123456")
    assert carla.get("/api/users").status_code == 403
    assert carla.get("/api/clients").status_code == 200
    me = client.get("/api/auth/me").json()
    assert client.delete(f"/api/users/{me['id']}").status_code == 409
    assert client.patch(f"/api/users/{me['id']}", json={"access": "atendente"}).status_code == 409
    assert client.patch(f"/api/users/{r.json()['id']}", json={"access": "gerente"}).json()["access"] == "gerente"
    assert client.delete(f"/api/users/{r.json()['id']}").json() == {"ok": True}


def test_automations_and_settings(app, client):
    autos = client.get("/api/automations").json()
    assert [a["id"] for a in autos] == ["repurchase", "rx", "checkin", "spa", "referral", "ready", "birthday"]
    assert all(a["on"] for a in autos)
    assert client.patch("/api/automations/spa", json={"on": False}).json()["on"] is False
    assert {a["id"]: a["on"] for a in client.get("/api/automations").json()}["spa"] is False
    assert client.patch("/api/automations/nope", json={"on": False}).status_code == 404

    s = client.get("/api/settings").json()
    assert s["brand"]["name"] == "Ótica Flow" and s["monthlyLimit"] == 500 and s["chartRange"] == "8 semanas"
    s = client.patch("/api/settings", json={"brand": {"name": "Ótica Nova"}, "monthlyLimit": 50,
                                            "chartRange": "30 dias", "revenuePrevious": 1000}).json()
    assert s["brand"]["name"] == "Ótica Nova" and s["monthlyLimit"] == 50 and s["chartRange"] == "30 dias"
    assert client.patch("/api/settings", json={"monthlyLimit": -1}).status_code == 422

    # configurações por usuário: outro usuário da mesma loja não herda chartRange/automações
    client.post("/api/users", json={"name": "Carla", "email": "carla@otica.com", "password": "senha-123456"})
    carla = login(app, "carla@otica.com", "senha-123456")
    cs = carla.get("/api/settings").json()
    assert cs["chartRange"] == "8 semanas" and cs["brand"]["name"] == "Ótica Nova" and cs["monthlyLimit"] == 50
    assert all(a["on"] for a in carla.get("/api/automations").json())
    assert carla.patch("/api/settings", json={"monthlyLimit": 9999}).status_code == 403


PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==")


def test_uploads(client):
    r = client.post("/api/uploads", content=PNG, headers={"Content-Type": "image/png"})
    assert r.status_code == 201
    url = r.json()["url"]
    assert url.startswith("/media/") and url.endswith(".png")
    assert client.get(url).content == PNG
    r = client.post("/api/uploads", json={"dataUrl": "data:image/png;base64," + base64.b64encode(PNG).decode()})
    assert r.status_code == 201
    assert client.post("/api/uploads", content=b"<script>alert(1)</script>", headers={"Content-Type": "image/png"}).status_code == 415
    big = PNG + b"0" * (2 * 1024 * 1024)
    assert client.post("/api/uploads", content=big, headers={"Content-Type": "image/png"}).status_code == 413


def test_clients_bulk_import(client):
    client.post("/api/clients", json={"name": "Já Existe", "phone": "(11) 98877-1234"})
    prod = client.post("/api/products", json={"name": "Acuvue Oasys 6 meses", "category": "Lentes de contato"}).json()
    r = client.post("/api/clients/import", json={"clients": [
        {"name": "Ana Souza", "phone": "11 91234-5678", "product": "acuvue oasys 6 meses", "purchaseDate": "2026-05-10"},
        {"name": "Duplicada", "phone": "+55 (11) 98877-1234"},          # já cadastrada (mesmos dígitos)
        {"name": "Ana Repetida", "phone": "(11) 91234-5678"},            # repetida na própria planilha
        {"name": "", "phone": "11 90000-0000"},                           # sem nome
        {"name": "Data Ruim", "purchaseDate": "31/12/2026"},
        {"name": "Canal Antigo", "phone": "21 99999-0000", "channel": "SMS"},
    ]})
    assert r.status_code == 200
    out = r.json()
    assert [c["name"] for c in out["created"]] == ["Ana Souza", "Canal Antigo"]
    assert out["created"][0]["productId"] == prod["id"]
    assert out["created"][1]["channel"] == "whatsapp"
    assert out["duplicates"] == 2
    assert [e["index"] for e in out["errors"]] == [3, 4]
    assert len(client.get("/api/clients").json()) == 3


@pytest.mark.parametrize("body,status", [({}, 422), ({"clients": []}, 422), ({"clients": [{"name": "X"}] * 5001}, 413)])
def test_clients_bulk_import_limits(client, body, status):
    assert client.post("/api/clients/import", json=body).status_code == status
