import hashlib
import hmac
import json
import time
from urllib.parse import urlencode

import httpx
from fastapi.testclient import TestClient

from conftest import ADMIN, CSRF
from test_integrations import TW_SID, TW_TOKEN, WA_APP_SECRET, WA_TOKEN, create_whatsapp

from app.routers.webhooks import twilio_signature

PHONE_ID = "123456789012345"


def connect(client, mock_http, integ_id, response=None):
    mock_http.set(lambda req: response or httpx.Response(200, json={"display_phone_number": "+55", "verified_name": "x",
                                                                   "friendly_name": "x", "status": "active"}))
    r = client.post(f"/api/integrations/{integ_id}/test").json()
    assert r["ok"], r


def wa_post(anon, payload, secret=WA_APP_SECRET):
    body = json.dumps(payload).encode()
    sig = "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return anon.post("/api/webhooks/whatsapp", content=body,
                     headers={"Content-Type": "application/json", "X-Hub-Signature-256": sig})


def wa_payload(statuses=None, messages=None):
    return {"object": "whatsapp_business_account", "entry": [{"id": "1", "changes": [{"field": "messages", "value": {
        "messaging_product": "whatsapp", "metadata": {"display_phone_number": "551140002200", "phone_number_id": PHONE_ID},
        **({"statuses": statuses} if statuses else {}), **({"messages": messages} if messages else {})}}]}]}


# ---------------------------------------------------------------- mensagens
def test_send_409_without_channel(client):
    r = client.post("/api/messages/send", json={"to": "(11) 98877-1234", "channel": "whatsapp", "body": "Olá"})
    assert r.status_code == 409 and "não está conectado" in r.json()["detail"]
    r = client.post("/api/messages/send", json={"to": "(11) 98877-1234", "channel": "sms", "body": "Olá"})
    assert r.status_code == 409 and "SMS" in r.json()["detail"]
    r = client.post("/api/payments/links", json={"amount": 100, "description": "Lentes"})
    assert r.status_code == 409


def test_send_whatsapp_real_flow_and_status_webhook(app, client, mock_http):
    integ = create_whatsapp(client)
    connect(client, mock_http, integ["id"])
    cid = client.post("/api/clients", json={"name": "Mariana Costa", "phone": "(11) 98877-1234"}).json()["id"]

    def graph(req):
        assert req.method == "POST" and req.url.path == f"/v22.0/{PHONE_ID}/messages"
        assert req.headers["authorization"] == f"Bearer {WA_TOKEN}"
        body = json.loads(req.content)
        assert body["to"] == "5511988771234" and body["text"]["body"] == "Suas lentes acabam em breve"
        return httpx.Response(200, json={"messages": [{"id": "wamid.ABC123"}]})
    mock_http.set(graph)
    r = client.post("/api/messages/send", json={"clientId": cid, "channel": "whatsapp", "body": "Suas lentes acabam em breve",
                                                "automation": "repurchase"})
    assert r.status_code == 201, r.text
    d = r.json()["dispatch"]
    assert d["client"] == "Mariana Costa" and d["channel"] == "WhatsApp" and d["externalId"] == "wamid.ABC123"
    assert d["automation"] == "Reposição de lentes" and d["amount"] == 0

    anon = TestClient(app)
    r = wa_post(anon, wa_payload(statuses=[{"id": "wamid.ABC123", "status": "delivered", "recipient_id": "5511988771234"}]))
    assert r.status_code == 200 and r.json()["statuses"] == 1
    disp = client.get(f"/api/dispatches/{d['id']}").json()
    assert disp["status"] == "delivered" and disp["result"] == "Entregue"


def test_send_respects_paused_automation_and_monthly_limit(client, mock_http):
    integ = create_whatsapp(client)
    connect(client, mock_http, integ["id"])
    mock_http.set(lambda req: httpx.Response(200, json={"messages": [{"id": "wamid.X"}]}))
    client.patch("/api/automations/spa", json={"on": False})
    r = client.post("/api/messages/send", json={"to": "+5511999990000", "channel": "whatsapp", "body": "Spa!",
                                                "automation": "Spa dos Óculos"})
    assert r.status_code == 409 and "pausada" in r.json()["detail"]
    client.patch("/api/settings", json={"monthlyLimit": 2})
    for _ in range(2):
        assert client.post("/api/messages/send", json={"to": "+5511999990000", "channel": "whatsapp", "body": "x"}).status_code == 201
    r = client.post("/api/messages/send", json={"to": "+5511999990000", "channel": "whatsapp", "body": "x"})
    assert r.status_code == 409 and "Limite mensal" in r.json()["detail"]
    kpis = client.get("/api/reports/kpis").json()
    assert kpis["dispatchesMonth"] == 2 and kpis["channelSplit"]["whatsapp"] == 2 and kpis["monthlyRemaining"] == 0


def test_send_provider_error_is_502(client, mock_http):
    integ = create_whatsapp(client)
    connect(client, mock_http, integ["id"])
    mock_http.set(lambda req: httpx.Response(400, json={"error": {"message": "Recipient phone number not in allowed list"}}))
    r = client.post("/api/messages/send", json={"to": "+5511999990000", "channel": "whatsapp", "body": "x"})
    assert r.status_code == 502 and "allowed list" in r.json()["detail"]
    assert client.get("/api/dispatches").json() == []


# ---------------------------------------------------------------- webhook WhatsApp
def test_whatsapp_verify_challenge(app, client):
    integ = create_whatsapp(client)
    anon = TestClient(app)
    q = {"hub.mode": "subscribe", "hub.verify_token": integ["config"]["verifyToken"], "hub.challenge": "1158201444"}
    r = anon.get("/api/webhooks/whatsapp?" + urlencode(q))
    assert r.status_code == 200 and r.text == "1158201444"
    q["hub.verify_token"] = "errado"
    assert anon.get("/api/webhooks/whatsapp?" + urlencode(q)).status_code == 403


def test_whatsapp_signature_and_negative_reply_alert(app, client):
    create_whatsapp(client)
    cid = client.post("/api/clients", json={"name": "Rafael Mendes", "phone": "(21) 99741-8820"}).json()["id"]
    anon = TestClient(app)
    neg = wa_payload(messages=[{"from": "5521997418820", "id": "wamid.IN1", "type": "text",
                                "text": {"body": "O grau novo está me incomodando, sinto dor de cabeça 😕"}}])
    assert wa_post(anon, neg, secret="assinatura-errada").status_code == 401
    r = anon.post("/api/webhooks/whatsapp", json=neg)  # sem assinatura
    assert r.status_code == 401
    assert client.get("/api/alerts").json() == []

    r = wa_post(anon, neg)
    assert r.status_code == 200 and r.json()["alerts"] == 1
    alerts = client.get("/api/alerts").json()
    assert len(alerts) == 1 and alerts[0]["clientId"] == cid and alerts[0]["priority"] == "alta"

    pos = wa_payload(messages=[{"from": "5521997418820", "type": "text", "text": {"body": "Adorei, tudo ótimo 😊"}}])
    assert wa_post(anon, pos).json()["alerts"] == 0
    events = client.get("/api/integration-events", params={"provider": "whatsapp"}).json()
    assert any(e["status"] == "error" and "Assinatura" in e["summary"] for e in events)
    assert any("alerta criado" in e["summary"] for e in events)


# ---------------------------------------------------------------- webhook Twilio
def test_twilio_signature(make_app, mock_http):
    app = make_app(public_url="https://demo.trycloudflare.com")
    with TestClient(app, headers=CSRF) as client:
        client.post("/api/auth/setup", json=ADMIN)
        integ = client.post("/api/integrations", json={"provider": "twilio_sms", "config": {"accountSid": TW_SID,
                            "fromNumber": "+15550001111"}, "secrets": {"authToken": TW_TOKEN}}).json()
        connect(client, mock_http, integ["id"])
        client.post("/api/clients", json={"name": "Lucas Souza", "phone": "(11) 98444-1122", "channel": "sms"})
        params = [("AccountSid", TW_SID), ("From", "+5511984441122"), ("To", "+15550001111"),
                  ("Body", "A armação quebrou"), ("MessageSid", "SM" + "0" * 32)]
        url = "https://demo.trycloudflare.com/api/webhooks/twilio"
        sig = twilio_signature(TW_TOKEN, url, params)
        anon = TestClient(app)
        h = {"Content-Type": "application/x-www-form-urlencoded"}
        r = anon.post("/api/webhooks/twilio", content=urlencode(params), headers={**h, "X-Twilio-Signature": "invalida"})
        assert r.status_code == 401
        r = anon.post("/api/webhooks/twilio", content=urlencode(params), headers={**h, "X-Twilio-Signature": sig})
        assert r.status_code == 200 and "<Response>" in r.text
        assert len(client.get("/api/alerts").json()) == 1


# ---------------------------------------------------------------- pagamentos
def test_stripe_payment_webhook_records_revenue(app, client, mock_http):
    integ = client.post("/api/integrations", json={"provider": "stripe", "secrets": {"secretKey": "sk_test_1",
                                                                                     "webhookSecret": "whsec_test"}}).json()
    connect(client, mock_http, integ["id"], httpx.Response(200, json={"livemode": False}))
    cid = client.post("/api/clients", json={"name": "Camila Ferreira", "phone": "(11) 98120-4477"}).json()["id"]

    def stripe(req):
        if req.url.path == "/v1/prices":
            return httpx.Response(200, json={"id": "price_1"})
        assert req.url.path == "/v1/payment_links"
        return httpx.Response(200, json={"id": "plink_1", "url": "https://buy.stripe.com/test_123"})
    mock_http.set(stripe)
    link = client.post("/api/payments/links", json={"amount": 189.9, "description": "Biofinity 6 meses", "clientId": cid}).json()
    assert link["url"] == "https://buy.stripe.com/test_123"

    event = {"type": "checkout.session.completed", "data": {"object": {
        "id": "cs_1", "payment_status": "paid", "amount_total": 18990, "payment_link": "plink_1",
        "payment_intent": "pi_1", "metadata": {}}}}
    body = json.dumps(event).encode()
    ts = str(int(time.time()))
    sig = hmac.new(b"whsec_test", ts.encode() + b"." + body, hashlib.sha256).hexdigest()
    anon = TestClient(app)
    bad = anon.post("/api/webhooks/payments/stripe", content=body, headers={"Stripe-Signature": f"t={ts},v1=00"})
    assert bad.status_code == 401
    r = anon.post("/api/webhooks/payments/stripe", content=body, headers={"Stripe-Signature": f"t={ts},v1={sig}"})
    assert r.status_code == 200 and r.json()["recorded"] is True
    r = anon.post("/api/webhooks/payments/stripe", content=body, headers={"Stripe-Signature": f"t={ts},v1={sig}"})
    assert r.json()["recorded"] is False  # idempotente
    paid = [d for d in client.get("/api/dispatches").json() if d["automation"] == "Pagamento"]
    assert len(paid) == 1 and paid[0]["amount"] == 189.9 and paid[0]["clientId"] == cid and paid[0]["revenue"] == "R$ 189,90"
    assert client.get(f"/api/clients/{cid}").json()["returned"] is True
    assert client.get("/api/reports/kpis").json()["revenueMonth"] == 189.9


def test_demo_mode_send_and_payment_link(make_app, mock_http):
    app = make_app(demo=True)
    with TestClient(app, headers=CSRF) as c:
        c.post("/api/auth/setup", json=ADMIN)
        wa = create_whatsapp(c)
        c.post(f"/api/integrations/{wa['id']}/test")
        r = c.post("/api/messages/send", json={"to": "(11) 98877-1234", "channel": "whatsapp", "body": "Oi"})
        assert r.status_code == 201 and r.json()["demo"] is True
        mp = c.post("/api/integrations", json={"provider": "mercadopago", "secrets": {"accessToken": "APP_USR-1"}}).json()
        c.post(f"/api/integrations/{mp['id']}/test")
        link = c.post("/api/payments/links", json={"amount": 99.5, "description": "Kit solução"}).json()
        assert "/pay/demo/" in link["url"]
        path = "/pay/demo/" + link["id"]
        assert "Simular pagamento" in c.get(path).text
        assert c.post(f"/api/pay/demo/{link['id']}/confirm").json()["recorded"] is True
        assert c.get("/api/reports/kpis").json()["revenueMonth"] == 99.5
    assert mock_http.requests == []
