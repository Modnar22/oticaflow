"""Campanha de vitrine: link público com desconto e "Garanta o seu" abrindo o WhatsApp da loja."""
from datetime import date, timedelta
from urllib.parse import unquote

from fastapi.testclient import TestClient


def make_campaign(client, **extra):
    frame = client.post("/api/products", json={"name": "Armação Aviador", "category": "Óculos de grau", "price": 500,
                                               "description": "Metal <b>leve</b>", "photo": "assets/frame-silver.jpg"}).json()
    case = client.post("/api/products", json={"name": "Estojo", "category": "Acessórios", "price": 40}).json()
    body = {"title": "Black Friday", "discountPct": 20, "productIds": [frame["id"], case["id"]], "whatsapp": "11 98765-4321", **extra}
    r = client.post("/api/campaigns", json=body)
    assert r.status_code == 201 or r.status_code == 200, r.text
    return r.json(), frame, case


def test_campaign_public_page_and_click(client, app):
    camp, frame, case = make_campaign(client, token="forjado", views=99)
    assert len(camp["token"]) >= 16 and camp["token"] != "forjado" and camp["views"] == 0
    with TestClient(app) as anon:  # visitante sem login
        page = anon.get(f"/c/{camp['token']}")
        assert page.status_code == 200 and "Black Friday" in page.text
        assert "R$ 400,00" in page.text and "R$ 500,00" in page.text and "20% de desconto" in page.text
        assert "Metal &lt;b&gt;leve&lt;/b&gt;" in page.text  # texto escapado
        assert "Content-Security-Policy" in page.headers and "<script" not in page.text
        assert "Economize R$ 100,00" in page.text and "Seleção da campanha" in page.text and "2 modelos" in page.text
        assert 'property="og:title" content="Black Friday — 20% de desconto"' in page.text
        assert 'og:image" content="http://testserver/assets/frame-silver.jpg"' in page.text
        assert '<label class="chip" for="f1">Óculos de grau</label>' in page.text  # filtro por categoria
        assert "https://wa.me/5511987654321?text=" in page.text  # barra "Falar com a loja"
        r = anon.get(f"/c/{camp['token']}/quero/{frame['id']}", follow_redirects=False)
        assert r.status_code == 303
        loc = unquote(r.headers["location"])
        assert loc.startswith("https://wa.me/5511987654321?text=") and "Tenho interesse nessa armação: Armação Aviador" in loc
        r = anon.get(f"/c/{camp['token']}/quero/{case['id']}", follow_redirects=False)
        assert "neste produto" in unquote(r.headers["location"])
        # produto fora da campanha não gera link
        assert anon.get(f"/c/{camp['token']}/quero/outro", follow_redirects=False).headers["location"] == f"/c/{camp['token']}"
        assert anon.get("/c/naoexiste").status_code == 404
    after = client.get(f"/api/campaigns/{camp['id']}").json()
    assert after["views"] == 1 and after["clicks"] == {frame["id"]: 1, case["id"]: 1}
    # edição não reinicia o link nem as contagens
    after = client.patch(f"/api/campaigns/{camp['id']}", json={"discountPct": 30, "views": 0, "token": "x"}).json()
    assert after["token"] == camp["token"] and after["views"] == 1 and after["discountPct"] == 30


def test_campaign_closed_and_validation(client, app):
    camp, frame, _ = make_campaign(client, validUntil=(date.today() - timedelta(days=1)).isoformat())
    with TestClient(app) as anon:
        closed = anon.get(f"/c/{camp['token']}")
        assert closed.status_code == 410 and "Esta campanha foi encerrada" in closed.text and "Falar com a loja" in closed.text
    assert client.post("/api/campaigns", json={"title": "X", "discountPct": 95, "productIds": [frame["id"]], "whatsapp": "11987654321"}).status_code == 422
    assert client.post("/api/campaigns", json={"title": "X", "discountPct": 10, "productIds": ["nao-existe"], "whatsapp": "11987654321"}).status_code == 422
    assert client.post("/api/campaigns", json={"title": "X", "discountPct": 10, "productIds": [frame["id"]], "whatsapp": ""}).status_code == 422
    # WhatsApp da loja fica nas configurações
    assert client.patch("/api/settings", json={"shopWhatsapp": "11987654321"}).json()["shopWhatsapp"] == "11987654321"
