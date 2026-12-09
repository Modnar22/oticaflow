"""Importação do localStorage do front. O JSON de exemplo reproduz os seeds de frontend/js/ (STATE_VERSION 2)."""
import json
from datetime import date, timedelta

TODAY = date.today()


def iso(n: int) -> str:
    return (TODAY + timedelta(days=n)).isoformat()


def seed_state() -> dict:
    rows = [
        ["Mariana Costa", "(11) 98877-1234", "São Paulo, SP", "Lentes de contato", "Acuvue Oasys 6 meses", -170, 47, 64, -163, "whatsapp"],
        ["Rafael Mendes", "(21) 99741-8820", "Rio de Janeiro, RJ", "Óculos de grau", "Titânio + progressivas", -360, None, -2, -353, "sms"],
        ["Camila Ferreira", "(11) 98120-4477", "São Paulo, SP", "Lentes de contato", "Biofinity 6 meses", -160, 52, 90, -153, "whatsapp"],
        ["João Paulo Alves", "(11) 98765-0091", "São Paulo, SP", "Óculos de sol", "Wayfarer polarizada", -45, None, 300, -38, "whatsapp"],
        ["Beatriz Lima", "(31) 99188-2043", "Belo Horizonte, MG", "Lentes de contato", "Acuvue Vita", -178, 40, 31, -171, "whatsapp"],
        ["Lucas Souza", "(11) 98444-1122", "São Paulo, SP", "Óculos de grau", "Armação nórdica + anti-reflexo", -200, None, 12, -193, "sms"],
        ["Fernanda Rocha", "(41) 99633-7710", "Curitiba, PR", "Lentes de contato", "Dailies Total 1", -25, 150, 200, -18, "whatsapp"],
        ["Gustavo Martins", "(11) 99001-3388", "São Paulo, SP", "Óculos de grau", "Metal leve + lentes digitais", -120, None, 45, -113, "whatsapp"],
    ]
    tones = ["avatar-blue", "avatar-violet", "avatar-teal", "avatar-amber", "avatar-rose"]
    clients = [{"id": f"c{i + 1}", "name": r[0], "phone": r[1], "city": r[2], "type": r[3], "product": r[4],
                "purchaseDate": iso(r[5]), "lensEnd": iso(r[6]) if r[6] is not None else "", "rxExpiry": iso(r[7]),
                "deliveryDate": iso(r[8]), "channel": r[9], "tone": tones[i % 5], "returned": i < 3, "ownerUserId": "u1"}
               for i, r in enumerate(rows)]
    dispatches = []
    names = [r[0] for r in rows]
    autos = ["Reposição de lentes", "Check-in 7 dias", "Renovação de receita", "Spa dos Óculos", "Indicação + Google"]
    for wi, total in enumerate([1450, 1820, 1680, 2150, 2340, 2680, 2990, 3630]):
        for i in range(5):
            amount = round(total / 5 / 10) * 10
            days_ago = (7 - wi) * 7 + i
            dispatches.append({"id": f"d{wi + 1}-{i + 1}", "client": names[(wi * 5 + i) % 8], "automation": autos[i],
                               "channel": "SMS" if i % 3 == 0 else "WhatsApp", "when": "08 dez", "result": "Respondido",
                               "revenue": f"R$ {amount:,}".replace(",", "."), "amount": amount, "date": iso(-days_ago),
                               "ownerUserId": "u1"})
    dispatches.append({"id": "d-new", "client": "Mariana Costa", "automation": "Lembrete manual", "channel": "WhatsApp",
                       "when": "agora", "result": "Enviado • aguardando resposta", "revenue": "R$ 142", "amount": "142",
                       "date": iso(0), "ownerUserId": "u1"})
    return {
        "version": 2,
        "clients": clients,
        "alerts": [
            {"id": "a1", "clientId": "c1", "message": "O grau novo está me incomodando um pouco — sinto dor de cabeça.", "ago": "há 18 min", "priority": "alta", "ownerUserId": "u1"},
            {"id": "a2", "clientId": "c2", "message": "A haste do meu óculos ficou torta de novo.", "ago": "há 46 min", "priority": "alta", "ownerUserId": "u1"},
            {"id": "a3", "clientId": "c5", "message": "As lentes estão secando rápido demais. Trocaram o modelo?", "ago": "há 1h 12min", "priority": "media", "ownerUserId": "u1"},
        ],
        "automations": [{"id": "repurchase", "on": True}, {"id": "rx", "on": True}, {"id": "checkin", "on": True},
                        {"id": "spa", "on": False}, {"id": "referral", "on": True}],
        "dispatches": dispatches,
        "spa": [
            {"id": "s1", "day": "07", "time": "09:00", "name": "Camila Ferreira", "detail": "Limpeza + ajuste de hastes", "status": "Confirmado"},
            {"id": "s2", "day": "08", "time": "10:30", "name": "Gustavo Martins", "detail": "Troca de plaquetas", "status": "Confirmado"},
            {"id": "s3", "day": "10", "time": "14:00", "name": "João Paulo Alves", "detail": "Limpeza ultrassônica", "status": "Confirmado"},
            {"id": "s4", "day": "12", "time": "16:30", "name": "Fernanda Rocha", "detail": "Ajuste + limpeza", "status": "A confirmar"},
        ],
        "checkins": [
            {"id": "k1", "clientId": "c8", "sentiment": "positive", "date": iso(0), "value": 142, "note": "Avaliou 5★ e gerou cupom"},
            {"id": "k2", "clientId": "c4", "sentiment": "positive", "date": iso(-1), "value": 189, "note": "Avaliou 5★ no Google"},
            {"id": "k3", "clientId": "c7", "sentiment": "positive", "date": iso(-2), "value": 96, "note": "Indicou uma amiga"},
        ],
        "referrals": [
            {"id": "r1", "clientId": "c8", "friend": "Marina Martins", "date": iso(-1), "status": "Resgatado", "value": 549},
            {"id": "r2", "clientId": "c7", "friend": "Aline Rocha", "date": iso(-3), "status": "Resgatado", "value": 469},
            {"id": "r3", "clientId": "c4", "friend": "Diego Alves", "date": iso(-6), "status": "Cupom enviado", "value": 0},
            {"id": "r4", "clientId": "c3", "friend": "Sofia Ferreira", "date": iso(-10), "status": "Resgatado", "value": 629},
        ],
        "integrations": {"whatsapp": True, "sms": True, "google": False, "payments": False},
        "sentBaseline": 302, "revenuePrevious": 15828, "sentPrevious": 305, "returnPrevious": 2, "monthlyLimit": 500,
        "products": [
            {"id": "p-lc-acuvue-oasys-6", "name": "Acuvue Oasys 6 meses", "category": "Lentes de contato", "reminders": "148",
             "conversion": "44%", "revenue": "R$ 7.420", "sku": "LC-ACUVUE-OASYS-6", "price": 189.9, "cost": 10, "stock": 112,
             "minStock": 24, "description": "Lente de contato hidrogel de silicone.", "photo": "", "active": True, "ownerUserId": "u1"},
            {"id": "p-oc-titanio-prog", "name": "Armação Titânio + progressivas", "category": "Óculos de grau", "reminders": "92",
             "conversion": "36%", "revenue": "R$ 5.180", "sku": "OC-TITANIO-PROG", "price": "R$ 1.290,00", "cost": 3, "stock": 8,
             "minStock": 6, "description": "", "photo": "", "active": True},
            {"id": "p-bad", "name": "Produto inválido", "price": -5},
        ],
        "offers": [{"id": "o1", "title": "Oferta sugerida", "description": "Óculos de sol com lente polarizada — 15% OFF para clientes do Spa.",
                    "discount": "SOL15", "image": "assets/sunglasses.jpg", "active": True}],
        "users": [{"id": "u1", "name": "Ana Prado", "role": "Gerente da ótica", "unit": "Unidade Jardins", "email": "ana@oticaflow.com.br"}],
        "currentUserId": "u1", "onboarded": True,
        "customTemplates": [{"id": "t1", "name": "Promo inverno", "automation": "spa", "body": "Oi {{nome}}, venha ao Spa!",
                             "links": [{"label": "Agendar", "url": "oticsflow.com/r/spa"}], "custom": True}],
        "brand": {"name": "Ótica Jardins", "logo": ""},
    }


def test_import_localstorage_v2(client):
    state = seed_state()
    r = client.post("/api/import/localstorage", json=state)
    assert r.status_code == 200, r.text
    res = r.json()
    assert res["imported"] == {"clients": 8, "products": 2, "offers": 1, "spa": 4, "templates": 1, "alerts": 3,
                               "checkins": 3, "referrals": 4, "purchases": 0, "dispatches": 41}
    assert res["skipped"]["products"] == 1 and res["errors"][0]["entity"] == "products"
    assert res["automations"] == 5 and res["usersSkipped"] == 1

    clients = {c["name"]: c for c in client.get("/api/clients").json()}
    assert len(clients) == 8 and all(len(c["id"]) == 36 for c in clients.values())
    me = client.get("/api/auth/me").json()
    assert all(c["ownerUserId"] == me["id"] for c in clients.values())
    alerts = client.get("/api/alerts").json()
    assert {a["clientId"] for a in alerts} == {clients["Mariana Costa"]["id"], clients["Rafael Mendes"]["id"],
                                               clients["Beatriz Lima"]["id"]}
    refs = client.get("/api/referrals", params={"clientId": clients["Gustavo Martins"]["id"]}).json()
    assert [x["friend"] for x in refs] == ["Marina Martins"]
    products = {p["sku"]: p for p in client.get("/api/products").json()}
    assert products["OC-TITANIO-PROG"]["price"] == 1290.0
    d = [x for x in client.get("/api/dispatches").json() if x["automation"] == "Lembrete manual"][0]
    assert d["amount"] == 142 and d["clientId"] == clients["Mariana Costa"]["id"]

    s = client.get("/api/settings").json()
    assert s["brand"]["name"] == "Ótica Jardins" and s["revenuePrevious"] == 15828 and s["sentBaseline"] == 302
    assert {a["id"]: a["on"] for a in client.get("/api/automations").json()}["spa"] is False
    assert client.get("/api/templates").json()[0]["name"] == "Promo inverno"

    kpis = client.get("/api/reports/kpis").json()
    assert kpis["clients"] == 8 and kpis["returnedClients"] == 3 and kpis["returnRate"] == 37.5
    assert kpis["clientsAttention"] == 3
    assert kpis["revenueTotal"] == sum(float(x["amount"]) for x in state["dispatches"])

    # excluir cliente importado apaga alertas/check-ins/indicações dele
    client.delete(f"/api/clients/{clients['Gustavo Martins']['id']}")
    assert client.get("/api/referrals", params={"clientId": clients["Gustavo Martins"]["id"]}).json() == []

    # replace=1 substitui em vez de duplicar
    r = client.post("/api/import/localstorage?replace=true", json=state)
    assert r.json()["imported"]["clients"] == 8 and len(client.get("/api/clients").json()) == 8


def test_import_tolerates_wrapped_string_and_v3(client):
    v3 = {"version": 3, "clients": {"x1": {"id": "x1", "name": "Cliente V3", "phone": "+55 11 90000-0000", "channel": "WhatsApp"}},
          "dispatches": [{"id": "d1", "clientId": "x1", "client": "Cliente V3", "amountCents": 12345, "date": iso(0) + "T10:00:00Z",
                          "channel": "WhatsApp"}],
          "spa": [{"id": "s1", "name": "Cliente V3", "datetime": iso(3) + "T15:30:00", "status": "Confirmado"}],
          "templates": [{"id": "t1", "name": "T", "body": "Oi"}]}
    r = client.post("/api/import/localstorage", json={"oticaflow_state_v1": json.dumps(v3)})
    assert r.status_code == 200, r.text
    assert r.json()["imported"]["clients"] == 1 and r.json()["imported"]["dispatches"] == 1
    d = client.get("/api/dispatches").json()[0]
    assert d["amount"] == 123.45 and d["clientId"] == client.get("/api/clients").json()[0]["id"]
    spa = client.get("/api/spa").json()[0]
    assert spa["time"] == "15:30" and spa["day"] == iso(3)[8:10]
    assert client.post("/api/import/localstorage", json=[1, 2]).status_code == 422
