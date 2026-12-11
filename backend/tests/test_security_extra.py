"""Proteções extras: documentação da API só para admin, limite de acessos nos links públicos,
sessão que expira por inatividade e troca de senha que encerra as outras sessões."""
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app import db
from conftest import ADMIN, CSRF, login
from test_campaigns import make_campaign

BROWSER = {"User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Mobile Safari/604.1"}


def test_api_docs_only_for_admin(client, anon):
    assert anon.get("/docs").status_code == 404
    assert anon.get("/openapi.json").status_code == 404
    assert client.get("/docs").status_code == 200
    assert client.get("/openapi.json").json()["info"]["title"] == "ÓticaFlow API"
    assert client.get("/redoc").status_code == 404


def test_campaign_views_count_once_per_visitor_and_ignore_bots(client, app):
    camp, frame, _ = make_campaign(client)
    with TestClient(app) as visitor:
        for _ in range(5):  # recarregar a página não infla o contador
            assert visitor.get(f"/c/{camp['token']}", headers=BROWSER).status_code == 200
        visitor.get(f"/c/{camp['token']}", headers={"User-Agent": "WhatsApp/2.23 A"})  # prévia do link
        visitor.get(f"/c/{camp['token']}", headers={"User-Agent": "Googlebot/2.1"})
        for _ in range(3):
            visitor.get(f"/c/{camp['token']}/quero/{frame['id']}", headers=BROWSER, follow_redirects=False)
    after = client.get(f"/api/campaigns/{camp['id']}").json()
    assert after["views"] == 1 and after["clicks"] == {frame["id"]: 1}


def test_public_links_rate_limited(client, app):
    camp, _, _ = make_campaign(client)
    with TestClient(app) as visitor:
        codes = [visitor.get(f"/c/{camp['token']}", headers=BROWSER).status_code for _ in range(61)]
        assert codes[:60] == [200] * 60 and codes[60] == 429
        assert "Muitos acessos" in visitor.get(f"/c/{camp['token']}", headers=BROWSER).text
        sends = [visitor.post("/p/nao-existe", content="rating=5", headers=BROWSER).status_code for _ in range(11)]
        assert sends[-1] == 429 and 429 not in sends[:10]


def _age_sessions(app, hours: float) -> None:
    conn = db.connect(app.state.settings.db_path)
    try:
        old = (datetime.now(timezone.utc) - timedelta(hours=hours)).replace(microsecond=0).isoformat()
        conn.execute("UPDATE sessions SET last_seen_at = ?", (old,))
    finally:
        conn.close()


def test_session_expires_after_inactivity(client, app):
    _age_sessions(app, 2)
    assert client.get("/api/auth/me").status_code == 200  # 2 h parado: continua
    _age_sessions(app, app.state.settings.session_idle_hours + 1)
    assert client.get("/api/auth/me").status_code == 401  # passou do limite: pede login de novo


def test_own_password_change_logs_out_other_devices(client, app):
    other = login(app, ADMIN["email"], ADMIN["password"])
    assert other.get("/api/auth/me").status_code == 200
    me = client.get("/api/auth/me").json()
    uid = me.get("id") or me["user"]["id"]
    r = client.patch(f"/api/users/{uid}", json={"password": "nova-senha-forte-456"})
    assert r.status_code == 200, r.text
    assert client.get("/api/auth/me").status_code == 200  # este navegador continua
    assert other.get("/api/auth/me").status_code == 401  # o outro aparelho sai
    assert login(app, ADMIN["email"], "nova-senha-forte-456").get("/api/auth/me").status_code == 200
