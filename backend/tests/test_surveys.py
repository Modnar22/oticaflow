"""Pesquisa pós-venda: link público de 7 dias; a resposta vira check-in e, se ruim ou neutra, alerta de atendimento."""
from datetime import date, timedelta

from fastapi.testclient import TestClient


def make_survey(client, **extra):
    c = client.post("/api/clients", json={"name": "Mariana Costa", "phone": "11988771234"}).json()
    r = client.post("/api/surveys", json={"clientId": c["id"], "product": "Armação Aviador", "token": "x", "status": "respondida", **extra})
    assert r.status_code in (200, 201), r.text
    return r.json(), c


def test_survey_negative_answer_creates_alert(client, app):
    sv, c = make_survey(client)
    assert len(sv["token"]) >= 20 and sv["status"] == "pendente"
    assert sv["expiresAt"] == (date.today() + timedelta(days=7)).isoformat()
    with TestClient(app) as anon:
        page = anon.get(f"/p/{sv['token']}")
        assert page.status_code == 200 and "Olá, Mariana!" in page.text and "Armação Aviador" in page.text
        assert "form-action 'self'" in page.headers["Content-Security-Policy"] and "<script" not in page.text
        # sem nota: volta o formulário com aviso, mantendo o que foi preenchido
        r = anon.post(f"/p/{sv['token']}", data={"vision": "nao", "comment": "Embaça"})
        assert r.status_code == 422 and "Escolha uma nota" in r.text and "Embaça" in r.text
        r = anon.post(f"/p/{sv['token']}", data={"rating": "2", "vision": "nao", "comfort": "sim", "service": "otimo",
                                                    "recommend": "talvez", "comment": "A lente <b>embaça</b>"})
        assert r.status_code == 200 and "vai entrar em contato" in r.text
        # segunda resposta não é aceita
        again = anon.post(f"/p/{sv['token']}", data={"rating": "5"})
        assert "já foi registrada" in again.text
    done = client.get(f"/api/surveys/{sv['id']}").json()
    assert done["status"] == "respondida" and done["rating"] == 2 and done["sentiment"] == "negative"
    assert done["answers"]["vision"] == "nao" and done["comment"] == "A lente <b>embaça</b>"
    checkins = client.get("/api/checkins").json()
    assert len(checkins) == 1 and checkins[0]["sentiment"] == "negative" and "Visão: não" in checkins[0]["note"]
    alerts = client.get("/api/alerts").json()
    assert len(alerts) == 1 and alerts[0]["priority"] == "alta" and alerts[0]["checkinId"] == checkins[0]["id"]
    # a loja não altera as respostas pela API
    after = client.patch(f"/api/surveys/{sv['id']}", json={"rating": 5, "status": "pendente"}).json()
    assert after["rating"] == 2 and after["status"] == "respondida"


def test_survey_positive_expired_and_unknown(client, app):
    sv, _ = make_survey(client)
    with TestClient(app) as anon:
        r = anon.post(f"/p/{sv['token']}", data={"rating": "5", "vision": "sim", "comfort": "sim"})
        assert "está tudo certo" in r.text
        assert anon.get("/p/naoexiste").status_code == 404
    assert client.get("/api/alerts").json() == []
    assert client.get("/api/checkins").json()[0]["sentiment"] == "positive"
    # link vence no instante exato: 7 dias depois do envio
    sv2, _ = make_survey(client)
    from datetime import datetime, timezone
    left = datetime.fromisoformat(sv2["expiresAtTs"]) - datetime.now(timezone.utc)
    assert timedelta(days=6, hours=23, minutes=59) < left <= timedelta(days=7)
    import sqlite3, json
    with TestClient(app) as anon:
        conn = sqlite3.connect(app.state.settings.db_path)
        row = conn.execute("SELECT data FROM surveys WHERE id = ?", (sv2["id"],)).fetchone()
        data = json.loads(row[0]); data["expiresAtTs"] = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()
        conn.execute("UPDATE surveys SET data = ? WHERE id = ?", (json.dumps(data), sv2["id"])); conn.commit(); conn.close()
        expired = anon.get(f"/p/{sv2['token']}")
        assert expired.status_code == 410 and "expirou" in expired.text and "<form" not in expired.text
        # nem enviando a resposta direto ela é aceita
        assert anon.post(f"/p/{sv2['token']}", data={"rating": "5"}).status_code == 410
    assert client.get(f"/api/surveys/{sv2['id']}").json()["status"] == "pendente"
