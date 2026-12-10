"""Registro de ações, cadastro completo do cliente, LGPD (SAIR) e vendas/ordens de serviço."""
import httpx
import pytest
from fastapi.testclient import TestClient

from conftest import ADMIN, CSRF
from test_webhooks_messages import connect, wa_payload, wa_post
from test_integrations import create_whatsapp

VALID_CPF = "529.982.247-25"


def audit(client, **params):
    r = client.get("/api/audit", params=params)
    assert r.status_code == 200, r.text
    return r.json()["items"]


# ---------------------------------------------------------------- registro de ações
def test_audit_records_who_changed_what(client):
    c = client.post("/api/clients", json={"name": "Mariana Costa", "phone": "11988771234", "city": "São Paulo"}).json()
    client.patch(f"/api/clients/{c['id']}", json={"city": "Campinas", "cpf": VALID_CPF})
    client.delete(f"/api/clients/{c['id']}")
    items = audit(client, entity="clients")
    assert [i["action"] for i in items] == ["delete", "update", "create"]
    upd = items[1]
    assert upd["userName"] == ADMIN["name"] and upd["entityId"] == c["id"]
    assert upd["changes"]["city"] == ["São Paulo", "Campinas"]
    assert upd["changes"]["cpf"] == ["(protegido)", "(protegido)"]  # CPF nunca vai em claro para o registro
    assert 'Cliente "Mariana Costa" excluído' in items[0]["summary"]


def test_audit_login_failures_settings_and_users(app, client):
    client.post("/api/users", json={"name": "Bia", "email": "bia@otica.com", "password": "senha-da-bia-1", "access": "atendente"})
    client.patch("/api/settings", json={"monthlyLimit": 900, "theme": "verde"})
    with TestClient(app, headers=CSRF) as other:
        assert other.post("/api/auth/login", json={"email": "bia@otica.com", "password": "errada"}).status_code == 401
        assert other.post("/api/auth/login", json={"email": "bia@otica.com", "password": "senha-da-bia-1"}).status_code == 200
        # atendente não consulta o registro nem exporta dados de cliente
        assert other.get("/api/audit").status_code == 403
    actions = [(i["action"], i["entity"]) for i in audit(client)]
    assert ("login_failed", "auth") in actions and ("login", "auth") in actions and ("create", "users") in actions
    settings_entry = audit(client, entity="settings")[0]
    assert "monthlyLimit" in settings_entry["changes"] and "theme" not in settings_entry["changes"]


def test_audit_is_append_only_and_filters(client):
    client.post("/api/clients", json={"name": "Ana Souza"})
    entry = audit(client)[0]
    assert client.delete(f"/api/audit/{entry['id']}").status_code in (404, 405)
    assert client.patch(f"/api/audit/{entry['id']}", json={}).status_code in (404, 405)
    assert audit(client, q="Ana Souza")[0]["id"] == entry["id"]
    assert client.post("/api/audit/events", json={"action": "export", "entity": "clients", "summary": "Base exportada em CSV"}).status_code == 201
    assert audit(client, action="export")[0]["summary"] == "Base exportada em CSV"


# ---------------------------------------------------------------- cadastro completo
def test_client_full_registration_and_cpf_rules(client):
    r = client.post("/api/clients", json={
        "name": "João da Silva", "phone": "11912345678", "cpf": VALID_CPF, "birthDate": "1985-04-12",
        "cep": "01310-100", "street": "Av. Paulista", "number": "1000", "district": "Bela Vista", "uf": "sp",
        "consent": "granted"})
    assert r.status_code == 201, r.text
    c = r.json()
    assert c["cpf"] == "52998224725" and c["cep"] == "01310100" and c["uf"] == "SP"
    assert client.post("/api/clients", json={"name": "Outro", "cpf": "52998224725"}).status_code == 409
    for bad in ({"cpf": "111.111.111-11"}, {"cpf": "529.982.247-26"}, {"birthDate": "2999-01-01"}, {"cep": "123"}, {"uf": "XX"}):
        assert client.post("/api/clients", json={"name": "X", **bad}).status_code == 422, bad
    # o próprio cliente pode manter o CPF ao ser editado
    assert client.patch(f"/api/clients/{c['id']}", json={"cpf": VALID_CPF, "city": "SP"}).status_code == 200


def test_client_data_export_is_restricted_and_logged(client):
    c = client.post("/api/clients", json={"name": "Lúcia", "phone": "11933334444"}).json()
    client.post("/api/purchases", json={"clientId": c["id"], "amount": 100})
    data = client.get(f"/api/clients/{c['id']}/data-export").json()
    assert data["client"]["name"] == "Lúcia" and len(data["purchases"]) == 1 and "orders" in data
    assert audit(client, action="export")[0]["entityId"] == c["id"]


# ---------------------------------------------------------------- LGPD: SAIR pelo WhatsApp
def test_whatsapp_sair_blocks_marketing_but_not_service_messages(app, client, mock_http):
    integ = create_whatsapp(client)
    connect(client, mock_http, integ["id"])
    cid = client.post("/api/clients", json={"name": "Mariana Costa", "phone": "(11) 98877-1234"}).json()["id"]
    anon = TestClient(app)
    msg = {"from": "5511988771234", "id": "wamid.IN1", "type": "text", "text": {"body": "  Sair! "}}
    assert wa_post(anon, wa_payload(messages=[msg])).status_code == 200
    c = client.get(f"/api/clients/{cid}").json()
    assert c["consent"] == "denied" and c["consentAt"] and "Sair" in c["consentSource"]
    assert client.get("/api/alerts").json() == []  # pedir para sair não vira alerta
    assert audit(client, entity="clients")[0]["userName"] == "Sistema (WhatsApp)"

    mock_http.set(lambda req: httpx.Response(200, json={"messages": [{"id": "wamid.OUT"}]}))
    r = client.post("/api/messages/send", json={"clientId": cid, "channel": "whatsapp", "body": "Promo", "automation": "spa"})
    assert r.status_code == 409 and "LGPD" in r.json()["detail"]
    r = client.post("/api/dispatches", json={"clientId": cid, "provider": "wa.me", "automation": "repurchase"})
    assert r.status_code == 409
    r = client.post("/api/messages/send", json={"clientId": cid, "channel": "whatsapp", "body": "Óculos prontos!", "automation": "ready"})
    assert r.status_code == 201, r.text

    msg = {"from": "5511988771234", "id": "wamid.IN2", "type": "text", "text": {"body": "VOLTAR"}}
    wa_post(anon, wa_payload(messages=[msg]))
    assert client.get(f"/api/clients/{cid}").json()["consent"] == "granted"


def test_sair_inside_a_sentence_is_not_an_opt_out(app, client, mock_http):
    integ = create_whatsapp(client)
    connect(client, mock_http, integ["id"])
    cid = client.post("/api/clients", json={"name": "Rafa", "phone": "(11) 98877-1234"}).json()["id"]
    msg = {"from": "5511988771234", "id": "wamid.IN3", "type": "text", "text": {"body": "vou sair mais cedo hoje"}}
    wa_post(TestClient(app), wa_payload(messages=[msg]))
    assert client.get(f"/api/clients/{cid}").json()["consent"] == ""


# ---------------------------------------------------------------- vendas / ordens de serviço
def order_body(cid, **extra):
    return {"clientId": cid, "items": [
        {"kind": "armacao", "description": "Armação Ray-Ban", "qty": 1, "unitPrice": 600},
        {"kind": "lente", "description": "Lentes multifocais", "qty": 2, "unitPrice": 450}],
        "discount": 100, "payments": [{"method": "pix", "amount": 500}], **extra}


def test_order_totals_number_and_status_history(client):
    cid = client.post("/api/clients", json={"name": "João"}).json()["id"]
    o = client.post("/api/orders", json=order_body(cid, total=1, number=99, statusHistory=[])).json()
    assert o["number"] == 1 and o["clientName"] == "João"
    assert (o["subtotal"], o["total"], o["paid"], o["balance"]) == (1500, 1400, 500, 900)
    assert [h["status"] for h in o["statusHistory"]] == ["aguardando"] and o["statusHistory"][0]["by"] == ADMIN["name"]
    assert client.post("/api/orders", json=order_body(cid)).json()["number"] == 2

    o = client.patch(f"/api/orders/{o['id']}", json={"status": "laboratorio", "number": 50}).json()
    o = client.patch(f"/api/orders/{o['id']}", json={"status": "pronto"}).json()
    assert o["number"] == 1 and [h["status"] for h in o["statusHistory"]] == ["aguardando", "laboratorio", "pronto"]
    pays = o["payments"] + [{"method": "dinheiro", "amount": 900}]
    o = client.patch(f"/api/orders/{o['id']}", json={"payments": pays, "status": "entregue"}).json()
    assert o["balance"] == 0 and o["status"] == "entregue"
    assert audit(client, entity="orders", entityId=o["id"])[0]["action"] == "update"


@pytest.mark.parametrize("extra,reason", [
    ({"discount": 2000}, "desconto"),
    ({"payments": [{"method": "pix", "amount": 5000}]}, "pagamentos"),
    ({"items": []}, "items"),
    ({"status": "voando"}, "status"),
])
def test_order_validation(client, extra, reason):
    cid = client.post("/api/clients", json={"name": "João"}).json()["id"]
    r = client.post("/api/orders", json=order_body(cid, **extra))
    assert r.status_code == 422 and reason in r.text


def test_cancelled_order_is_locked_and_orders_are_never_deleted(client):
    cid = client.post("/api/clients", json={"name": "João"}).json()["id"]
    o = client.post("/api/orders", json=order_body(cid)).json()
    assert client.delete(f"/api/orders/{o['id']}").status_code == 409
    assert client.delete(f"/api/clients/{cid}").status_code == 409  # cliente com venda não some
    assert client.patch(f"/api/orders/{o['id']}", json={"status": "cancelado"}).status_code == 200
    r = client.patch(f"/api/orders/{o['id']}", json={"status": "aguardando"})
    assert r.status_code == 409 and "cancelada" in r.json()["detail"]
    assert client.post("/api/orders", json={**order_body("inexistente")}).status_code == 422


def test_lgpd_shop_settings_round_trip(client):
    r = client.patch("/api/settings", json={"lgpdCnpj": "12.345.678/0001-90", "lgpdContact": "Ana — dpo@otica.com"})
    assert r.status_code == 200, r.text
    s = client.get("/api/settings").json()
    assert s["lgpdCnpj"] == "12.345.678/0001-90" and s["lgpdContact"].startswith("Ana")
    assert "lgpdCnpj" in audit(client, entity="settings")[0]["changes"]
