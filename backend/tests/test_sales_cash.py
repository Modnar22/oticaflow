"""Venda gravada de uma vez (estoque, compra, cliente), edição de itens, caixa do dia e mensagens de serviço."""
from datetime import date

import httpx
from fastapi.testclient import TestClient

from test_integrations import create_whatsapp
from test_webhooks_messages import connect

TODAY = date.today().isoformat()


def setup_shop(client):
    frame = client.post("/api/products", json={"name": "Armação Ray-Ban", "category": "Óculos de grau", "price": 600, "stock": 5}).json()
    lens = client.post("/api/products", json={"name": "Lente multifocal", "category": "Acessórios", "price": 450, "stock": 10}).json()
    cid = client.post("/api/clients", json={"name": "João Lima", "phone": "11912345678"}).json()["id"]
    return frame, lens, cid


def sale(cid, frame, lens, **extra):
    return {"clientId": cid, "items": [
        {"kind": "armacao", "productId": frame["id"], "description": "Armação Ray-Ban", "qty": 1, "unitPrice": 600},
        {"kind": "lente", "productId": lens["id"], "description": "Lente multifocal", "qty": 2, "unitPrice": 450}],
        "payments": [{"method": "pix", "amount": 500, "date": TODAY}], **extra}


def stock(client, p):
    return client.get(f"/api/products/{p['id']}").json()["stock"]


def test_sale_moves_stock_purchase_and_client_in_one_go(client):
    frame, lens, cid = setup_shop(client)
    o = client.post("/api/orders", json=sale(cid, frame, lens, purchaseId="forjado")).json()
    assert (stock(client, frame), stock(client, lens)) == (4, 8)
    assert client.get(f"/api/products/{frame['id']}").json()["movements"][0]["reason"] == "Venda OS #1"
    purchases = client.get("/api/purchases").json()
    assert len(purchases) == 1 and o["purchaseId"] == purchases[0]["id"] and purchases[0]["amount"] == 1500
    c = client.get(f"/api/clients/{cid}").json()
    assert c["product"] == "Armação Ray-Ban" and c["purchaseDate"] == o["date"] and c["returned"] is True
    # compra de uma venda não se apaga por fora
    assert client.delete(f"/api/purchases/{o['purchaseId']}").status_code == 409

    client.patch(f"/api/orders/{o['id']}", json={"status": "entregue"})
    assert client.get(f"/api/clients/{cid}").json()["deliveryDate"] == TODAY

    client.patch(f"/api/orders/{o['id']}", json={"status": "cancelado"})
    assert (stock(client, frame), stock(client, lens)) == (5, 10)
    assert client.get("/api/purchases").json() == []


def test_failed_sale_changes_nothing(client):
    frame, lens, cid = setup_shop(client)
    bad = sale(cid, frame, lens)
    bad["items"].append({"kind": "outro", "productId": "nao-existe", "description": "X", "qty": 1, "unitPrice": 1})
    assert client.post("/api/orders", json=bad).status_code == 422
    assert (stock(client, frame), stock(client, lens)) == (5, 10) and client.get("/api/purchases").json() == []


def test_edit_items_adjusts_stock_and_revenue(client):
    frame, lens, cid = setup_shop(client)
    o = client.post("/api/orders", json=sale(cid, frame, lens)).json()
    items = [{"kind": "lente", "productId": lens["id"], "description": "Lente multifocal", "qty": 1, "unitPrice": 450},
             {"kind": "tratamento", "description": "Antirreflexo", "qty": 1, "unitPrice": 150}]
    r = client.patch(f"/api/orders/{o['id']}", json={"items": items, "discount": 0})
    assert r.status_code == 200, r.text
    o2 = r.json()
    assert o2["total"] == 600 and o2["balance"] == 100
    assert (stock(client, frame), stock(client, lens)) == (5, 9)
    assert client.get(f"/api/products/{lens['id']}").json()["movements"][0]["reason"] == "Ajuste da OS #1"
    assert client.get("/api/purchases").json()[0]["amount"] == 600
    # não dá para baixar o total abaixo do que já foi pago, apagar pagamentos ou trocar o cliente
    cheap = [{"kind": "servico", "description": "Ajuste", "qty": 1, "unitPrice": 100}]
    assert client.patch(f"/api/orders/{o['id']}", json={"items": cheap}).status_code == 422
    assert client.patch(f"/api/orders/{o['id']}", json={"payments": []}).status_code == 409
    other = client.post("/api/clients", json={"name": "Outra"}).json()["id"]
    assert client.patch(f"/api/orders/{o['id']}", json={"clientId": other}).status_code == 409


def test_cash_day_open_movements_and_close(client):
    frame, lens, cid = setup_shop(client)
    cash = client.post("/api/cash", json={"openingAmount": 100, "movements": [{"type": "sangria", "amount": 999}]}).json()
    assert cash["status"] == "aberto" and cash["movements"] == [] and cash["openedBy"]
    assert client.post("/api/cash", json={"openingAmount": 50}).status_code == 409  # um caixa por vez
    o = client.post("/api/orders", json=sale(cid, frame, lens, payments=[
        {"method": "dinheiro", "amount": 300, "date": TODAY}, {"method": "pix", "amount": 200, "date": TODAY}])).json()
    client.patch(f"/api/orders/{o['id']}", json={"payments": o["payments"] + [{"method": "credito", "amount": 400, "installments": 3, "date": TODAY}]})
    cancelled = client.post("/api/orders", json=sale(cid, frame, lens, payments=[{"method": "dinheiro", "amount": 50, "date": TODAY}])).json()
    client.patch(f"/api/orders/{cancelled['id']}", json={"status": "cancelado"})

    r = client.patch(f"/api/cash/{cash['id']}", json={"movements": [{"type": "sangria", "amount": 150, "note": "Depósito"},
                                                                      {"type": "suprimento", "amount": 20, "note": "Troco"}]})
    cash = r.json()
    assert cash["summary"] == {"dinheiro": 300, "pix": 200, "credito": 400} and cash["salesCount"] == 1
    assert cash["expectedCash"] == 100 + 300 + 20 - 150 and cash["movements"][0]["by"]
    assert client.patch(f"/api/cash/{cash['id']}", json={"movements": []}).status_code == 409
    assert client.patch(f"/api/cash/{cash['id']}", json={"status": "fechado"}).status_code == 422
    closed = client.patch(f"/api/cash/{cash['id']}", json={"status": "fechado", "countedCash": 265}).json()
    assert closed["status"] == "fechado" and closed["difference"] == -5 and closed["closedBy"]
    assert client.patch(f"/api/cash/{cash['id']}", json={"notes": "x"}).status_code == 409
    assert client.delete(f"/api/cash/{cash['id']}").status_code == 409


def test_receipt_is_a_service_message_and_birthday_is_marketing(app, client, mock_http):
    integ = create_whatsapp(client)
    connect(client, mock_http, integ["id"])
    cid = client.post("/api/clients", json={"name": "Lia", "phone": "11988771234", "consent": "denied"}).json()["id"]
    mock_http.set(lambda req: httpx.Response(200, json={"messages": [{"id": "wamid.X"}]}))
    r = client.post("/api/messages/send", json={"clientId": cid, "channel": "whatsapp", "body": "Recibo", "automation": "receipt"})
    assert r.status_code == 201 and r.json()["dispatch"]["automation"] == "Recibo e garantia"
    r = client.post("/api/messages/send", json={"clientId": cid, "channel": "whatsapp", "body": "Parabéns", "automation": "birthday"})
    assert r.status_code == 409
    client.patch(f"/api/clients/{cid}", json={"consent": "granted"})
    client.patch("/api/automations/birthday", json={"on": False})
    r = client.post("/api/messages/send", json={"clientId": cid, "channel": "whatsapp", "body": "Parabéns", "automation": "birthday"})
    assert r.status_code == 409 and "pausada" in r.json()["detail"]


def test_warranty_settings(client):
    s = client.get("/api/settings").json()
    assert s["warrantyFrameMonths"] == 12 and "garantia" in s["warrantyTerms"]
    assert client.patch("/api/settings", json={"warrantyLensMonths": 6}).json()["warrantyLensMonths"] == 6
