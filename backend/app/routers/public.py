"""Página pública da campanha (vitrine para prospecção). Não exige login: o acesso é pelo link secreto.

GET /c/{token}                  -> página com os produtos e o desconto
GET /c/{token}/quero/{produto}  -> conta o clique e abre o WhatsApp da loja ("Garanta o seu")

A página mostra só dados de catálogo (nome, descrição, preço, foto) e a marca da loja: nenhum dado de cliente.
"""
from __future__ import annotations

import html
import sqlite3
from datetime import date
from urllib.parse import quote

from fastapi import APIRouter, Depends
from fastapi.responses import HTMLResponse, RedirectResponse

from .. import db
from ..providers import phone_digits
from ..security import get_db

router = APIRouter(include_in_schema=False)

GLASSES = {"Óculos de grau", "Óculos de sol"}
CSP = ("default-src 'none'; img-src 'self' data: https:; style-src 'unsafe-inline'; "
       "base-uri 'none'; form-action 'none'; frame-ancestors 'none'")


def _money(v: float) -> str:
    return "R$ " + f"{v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def _price(price: float, pct: int) -> float:
    return round(float(price or 0) * (100 - pct) / 100, 2)


def _img(src: str) -> str:
    """Só imagens do próprio sistema (assets/, /media/), data URL de imagem ou https."""
    s = str(src or "").strip()
    if s.startswith("data:image/") or s.startswith("https://"):
        return s
    if s.startswith("/media/") or s.startswith("assets/"):
        return "/" + s.lstrip("/")
    return "/assets/display.jpg"


def _load(conn: sqlite3.Connection, token: str):
    if not token or len(token) > 64:
        return None
    return conn.execute("SELECT * FROM campaigns WHERE json_extract(data, '$.token') = ?", (token,)).fetchone()


def _is_open(data: dict) -> bool:
    return bool(data.get("active", True)) and (not data.get("validUntil") or data["validUntil"] >= date.today().isoformat())


def _page(title: str, body: str, status: int = 200) -> HTMLResponse:
    doc = f"""<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>{html.escape(title)}</title><style>
*{{box-sizing:border-box}}body{{margin:0;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#0f172a;background:#f4f6fb}}
header{{background:linear-gradient(135deg,#0f2a5f,#2563eb);color:#fff;padding:28px 20px 70px;text-align:center}}
.logo{{width:64px;height:64px;border-radius:16px;object-fit:cover;background:#fff;margin-bottom:10px}}
.shop{{font-weight:700;letter-spacing:.3px;opacity:.95}}h1{{margin:6px 0 6px;font-size:26px;line-height:1.2}}
.intro{{max-width:560px;margin:0 auto;color:#dbe6ff}}.badge{{display:inline-block;margin-top:12px;background:#facc15;color:#1f2937;font-weight:800;border-radius:30px;padding:6px 14px}}
.valid{{display:block;margin-top:8px;font-size:13px;color:#c7d7f5}}
main{{max-width:1080px;margin:-48px auto 40px;padding:0 16px;display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:16px}}
.card{{background:#fff;border-radius:18px;overflow:hidden;box-shadow:0 8px 24px rgba(15,23,42,.08);display:flex;flex-direction:column}}
.ph{{position:relative;aspect-ratio:4/3;background:#eef2f8}}.ph img{{width:100%;height:100%;object-fit:cover;display:block}}
.off{{position:absolute;top:10px;left:10px;background:#dc2626;color:#fff;font-weight:800;font-size:13px;border-radius:8px;padding:3px 8px}}
.info{{padding:14px 16px 16px;display:flex;flex-direction:column;gap:6px;flex:1}}.cat{{font-size:12px;color:#475569;font-weight:600;text-transform:uppercase;letter-spacing:.4px}}
h2{{margin:0;font-size:17px}}.desc{{margin:0;color:#334155;font-size:14px}}.old{{color:#64748b;text-decoration:line-through;font-size:14px}}
.new{{font-size:22px;font-weight:800;color:#0f172a}}.btn{{margin-top:auto;display:block;text-align:center;background:#16a34a;color:#fff;text-decoration:none;font-weight:800;border-radius:12px;padding:12px}}
.btn:hover{{background:#15803d}}.empty{{grid-column:1/-1;text-align:center;background:#fff;border-radius:18px;padding:40px 20px}}
footer{{text-align:center;color:#475569;font-size:13px;padding:0 16px 30px}}
</style></head><body>{body}</body></html>"""
    return HTMLResponse(doc, status_code=status, headers={"Content-Security-Policy": CSP, "Cache-Control": "no-store",
                                                           "Referrer-Policy": "no-referrer"})


def _header(shop: sqlite3.Row, title: str, intro: str, extra: str = "") -> str:
    logo = f'<img class="logo" src="{html.escape(_img(shop["logo"]))}" alt="">' if shop and shop["logo"] else ""
    return (f'<header>{logo}<div class="shop">{html.escape(shop["name"] if shop else "")}</div><h1>{html.escape(title)}</h1>'
            f'{f"<p class=intro>{html.escape(intro)}</p>" if intro else ""}{extra}</header>')


@router.get("/c/{token}", response_class=HTMLResponse)
def campaign_page(token: str, conn: sqlite3.Connection = Depends(get_db)) -> HTMLResponse:
    row = _load(conn, token)
    if not row:
        return _page("Campanha não encontrada", '<main><div class="empty"><h2>Campanha não encontrada</h2>'
                     '<p class="desc">Confira o link recebido.</p></div></main>', 404)
    data = db.loads(row["data"])
    shop = conn.execute("SELECT name, logo, settings FROM shops WHERE id = ?", (row["shop_id"],)).fetchone()
    if not _is_open(data):
        wa = phone_digits(data.get("whatsapp", ""))
        link = f'<a class="btn" href="https://wa.me/{wa}">Falar com a loja</a>' if wa else ""
        return _page("Campanha encerrada", _header(shop, "Esta campanha foi encerrada", "Fale com a loja para conhecer as ofertas atuais.")
                     + f'<main><div class="empty"><p class="desc">Obrigado pelo interesse!</p>{link}</div></main>', 410)
    pct = int(data.get("discountPct") or 0)
    ids = data.get("productIds") or []
    rows = {r["id"]: db.loads(r["data"]) for r in conn.execute(
        f"SELECT id, data FROM products WHERE shop_id = ? AND id IN ({','.join('?' * len(ids))})", (row["shop_id"], *ids))} if ids else {}
    cards = []
    for pid in ids:
        p = rows.get(pid)
        if not p or p.get("active") is False:
            continue
        price = float(p.get("price") or 0)
        cards.append(f"""<article class="card"><div class="ph"><img src="{html.escape(_img(p.get('photo')))}" alt="{html.escape(p.get('name', ''))}" loading="lazy">
<span class="off">-{pct}%</span></div><div class="info"><span class="cat">{html.escape(p.get('category', ''))}</span><h2>{html.escape(p.get('name', ''))}</h2>
{f'<p class="desc">{html.escape(p["description"])}</p>' if p.get('description') else ''}
<div><span class="old">{_money(price)}</span><br><span class="new">{_money(_price(price, pct))}</span></div>
<a class="btn" href="/c/{quote(token)}/quero/{quote(pid)}" rel="nofollow">Garanta o seu</a></div></article>""")
    valid = f'<span class="valid">Válido até {"/".join(reversed(data["validUntil"].split("-")))}</span>' if data.get("validUntil") else ""
    body = _header(shop, data.get("title", ""), data.get("intro", ""), f'<span class="badge">{pct}% de desconto</span>{valid}')
    body += "<main>" + ("".join(cards) or '<div class="empty"><p class="desc">Os produtos desta campanha esgotaram.</p></div>') + "</main>"
    body += "<footer>Preços com desconto válidos para esta campanha. Ao tocar em “Garanta o seu”, você conversa com a loja pelo WhatsApp.</footer>"
    with db.tx(conn):
        data["views"] = int(data.get("views") or 0) + 1
        conn.execute("UPDATE campaigns SET data = ? WHERE id = ?", (db.dumps(data), row["id"]))
    return _page(data.get("title") or "Campanha", body)


@router.get("/c/{token}/quero/{product_id}")
def campaign_click(token: str, product_id: str, conn: sqlite3.Connection = Depends(get_db)):
    row = _load(conn, token)
    if not row:
        return RedirectResponse("/", status_code=303)
    data = db.loads(row["data"])
    wa = phone_digits(data.get("whatsapp", ""))
    if not _is_open(data) or product_id not in (data.get("productIds") or []):
        return RedirectResponse(f"/c/{quote(token)}", status_code=303)
    prow = conn.execute("SELECT data FROM products WHERE id = ? AND shop_id = ?", (product_id, row["shop_id"])).fetchone()
    p = db.loads(prow["data"]) if prow else {}
    pct = int(data.get("discountPct") or 0)
    thing = "nessa armação" if p.get("category") in GLASSES else "neste produto"
    text = (f"Olá! Tenho interesse {thing}: {p.get('name', '')} — {_money(_price(p.get('price') or 0, pct))} "
            f"({pct}% off na campanha \"{data.get('title', '')}\").")
    with db.tx(conn):
        clicks = dict(data.get("clicks") or {})
        clicks[product_id] = int(clicks.get(product_id) or 0) + 1
        data["clicks"] = clicks
        conn.execute("UPDATE campaigns SET data = ? WHERE id = ?", (db.dumps(data), row["id"]))
    return RedirectResponse(f"https://wa.me/{wa}?text={quote(text)}", status_code=303)
