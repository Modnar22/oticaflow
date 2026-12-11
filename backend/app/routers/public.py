"""Página pública da campanha (vitrine para prospecção). Não exige login: o acesso é pelo link secreto.

GET /c/{token}                  -> página com os produtos e o desconto
GET /c/{token}/quero/{produto}  -> conta o clique e abre o WhatsApp da loja ("Garanta o seu")

A página mostra só dados de catálogo (nome, descrição, preço, foto) e a marca da loja: nenhum dado de cliente.
Visual "Boutique": claro e editorial, pensado primeiro para o celular. Sem JavaScript (a CSP bloqueia scripts):
o filtro por categoria é feito só com CSS (rádios + :has).
"""
from __future__ import annotations

import html
import sqlite3
from datetime import date
from urllib.parse import quote

from fastapi import APIRouter, Depends, Request
from fastapi.responses import HTMLResponse, RedirectResponse

from .. import db
from ..providers import phone_digits
from ..security import get_db
from ..services import base_url

router = APIRouter(include_in_schema=False)

GLASSES = {"Óculos de grau", "Óculos de sol"}
HERO = "/assets/frames-rack.jpg"
CSP = ("default-src 'none'; img-src 'self' data: https:; style-src 'unsafe-inline'; "
       "base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
WA_ICON = ('<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 '
           '15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1'
           '-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6'
           '-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6a2.7 2.7 0 0 0 1.8-1.2 '
           '2.2 2.2 0 0 0 .1-1.3c0-.1-.2-.2-.5-.3Z"/></svg>')
E = html.escape


def _money(v: float) -> str:
    return "R$ " + f"{v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def _price(price: float, pct: int) -> float:
    return round(float(price or 0) * (100 - pct) / 100, 2)


def _img(src: str) -> str:
    """Só imagens do próprio sistema (assets/, /media/), data URL de imagem ou https."""
    s = str(src or "").strip()
    if s.startswith("data:image/") or s.startswith("https://"):
        return s
    if s.startswith("/media/") or s.startswith("assets/") or s.startswith("/assets/"):
        return "/" + s.lstrip("/")
    return "/assets/display.jpg"


def _br_date(iso: str) -> str:
    return "/".join(reversed(iso.split("-")))


def _load(conn: sqlite3.Connection, token: str):
    if not token or len(token) > 64:
        return None
    return conn.execute("SELECT * FROM campaigns WHERE json_extract(data, '$.token') = ?", (token,)).fetchone()


def _is_open(data: dict) -> bool:
    return bool(data.get("active", True)) and (not data.get("validUntil") or data["validUntil"] >= date.today().isoformat())


STYLE = """
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:#faf8f4;color:#1c1917;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;padding-bottom:calc(84px + env(safe-area-inset-bottom))}
.serif,h1,h2,h3{font-family:"Iowan Old Style","Palatino Linotype",Palatino,Georgia,"Times New Roman",serif;font-weight:500}
.top{position:sticky;top:0;z-index:5;display:flex;align-items:center;justify-content:center;gap:10px;padding:12px 16px;background:rgba(250,248,244,.95);backdrop-filter:blur(8px);border-bottom:1px solid #ece7dd}
.mono,.logo{width:34px;height:34px;border-radius:50%;flex:none}
.mono{background:#1c1917;color:#e9d9b4;display:grid;place-items:center;font-size:15px}
.logo{object-fit:cover;background:#fff;border:1px solid #ece7dd}
.top strong{font-size:16px;letter-spacing:.4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.hero{position:relative;min-height:400px;color:#fff;display:flex;align-items:flex-end;overflow:hidden;background:#2a241d}
.hero>img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.hero:after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.10) 0%,rgba(18,14,10,.35) 40%,rgba(18,14,10,.88))}
.hero-in{position:relative;z-index:1;width:100%;max-width:980px;margin:0 auto;padding:28px 22px 30px}
.eyebrow{font-size:11px;letter-spacing:2.5px;font-weight:600;color:#e9d9b4;text-transform:uppercase}
.hero h1{font-size:clamp(32px,9vw,52px);line-height:1.05;margin:8px 0 10px}
.hero p{margin:0 0 16px;color:#eee7da;font-size:15px;max-width:560px}
.off{display:inline-block;border:1px solid #e9d9b4;color:#e9d9b4;border-radius:999px;padding:7px 18px;font-size:15px;font-weight:600}
.strip{display:flex;justify-content:center;flex-wrap:wrap;gap:4px 18px;background:#1c1917;color:#e9d9b4;font-size:12.5px;letter-spacing:.4px;padding:11px 12px}
.wrap{max-width:980px;margin:0 auto;padding:24px 16px}
.sec-t{display:flex;justify-content:space-between;align-items:flex-end;gap:10px;margin-bottom:14px}
.sec-t h2{margin:0;font-size:24px}.sec-t small{color:#78716c;white-space:nowrap}
.filters input{position:absolute;opacity:0;pointer-events:none}
.chips{display:flex;gap:8px;overflow-x:auto;margin:0 -16px 18px;padding:2px 16px;scrollbar-width:none}
.chips::-webkit-scrollbar{display:none}
.chip{flex:none;border:1px solid #d6cfc2;background:#fff;border-radius:999px;padding:8px 16px;font-size:13.5px;color:#44403c;cursor:pointer;user-select:none}
.filters input:focus-visible+.chips{outline:none}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:22px 12px}
@media(min-width:720px){.grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:30px 20px}}
.card{display:flex;flex-direction:column;min-width:0}
.ph{position:relative;aspect-ratio:4/5;background:#efebe3;border-radius:14px;overflow:hidden}
.ph img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.tag{position:absolute;top:10px;left:10px;background:#1c1917;color:#e9d9b4;font-size:11px;font-weight:700;letter-spacing:.5px;padding:4px 8px;border-radius:6px}
.cat{margin-top:10px;font-size:10.5px;letter-spacing:1.4px;text-transform:uppercase;color:#78716c;font-weight:600}
.card h3{margin:3px 0 4px;font-size:16.5px;line-height:1.25}
.desc{margin:0 0 6px;color:#57534e;font-size:13px;line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.pr{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
.pr s{color:#8a8178;font-size:12.5px}.pr b{font-size:18.5px}
.save{align-self:flex-start;margin:4px 0 12px;font-size:11.5px;font-weight:600;color:#7c5b1f;background:#f3e9d2;border-radius:6px;padding:2px 7px}
.btn{margin-top:auto;display:flex;align-items:center;justify-content:center;gap:7px;border:1.5px solid #1c1917;color:#1c1917;background:transparent;border-radius:999px;padding:11px 8px;font-weight:600;font-size:14px;text-decoration:none;min-height:44px}
.btn:hover,.btn:active{background:#1c1917;color:#fff}
.how{margin:38px 0 6px;background:#fff;border:1px solid #ece7dd;border-radius:18px;padding:22px 18px}
.how h2{margin:0 0 16px;font-size:21px;text-align:center}
.steps{display:grid;gap:14px}@media(min-width:720px){.steps{grid-template-columns:repeat(3,1fr)}}
.step{display:flex;gap:12px;align-items:flex-start}
.step i{flex:none;width:30px;height:30px;border-radius:50%;background:#efe6d2;color:#7c5b1f;display:grid;place-items:center;font-style:normal;font-weight:700;font-size:14px}
.step p{margin:3px 0 0;color:#57534e;font-size:14px}
.empty{background:#fff;border:1px solid #ece7dd;border-radius:18px;padding:34px 20px;text-align:center;color:#57534e}
.empty .btn{display:inline-flex;margin-top:14px;padding:11px 22px}
footer{text-align:center;color:#78716c;font-size:12.5px;padding:18px 20px 26px;line-height:1.6}
footer strong{color:#1c1917;font-size:15px}
.bar{position:fixed;left:0;right:0;bottom:0;z-index:9;display:flex;align-items:center;gap:12px;padding:10px 14px calc(10px + env(safe-area-inset-bottom));background:rgba(250,248,244,.95);backdrop-filter:blur(10px);border-top:1px solid #ece7dd}
.bar span{flex:1;font-size:13px;color:#57534e;line-height:1.3}
.bar a{display:flex;align-items:center;gap:7px;background:#1fa855;color:#fff;text-decoration:none;font-weight:700;border-radius:999px;padding:11px 18px;font-size:14px;white-space:nowrap}
@media(min-width:720px){.bar{justify-content:center}.bar span{flex:none}}
"""


def _page(title: str, body: str, status: int = 200, meta: str = "") -> HTMLResponse:
    doc = (f'<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">'
           f'<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'
           f'<meta name="robots" content="noindex"><meta name="theme-color" content="#faf8f4">'
           f'<title>{E(title)}</title>{meta}<style>{STYLE}</style></head><body>{body}</body></html>')
    return HTMLResponse(doc, status_code=status, headers={"Content-Security-Policy": CSP, "Cache-Control": "no-store",
                                                           "Referrer-Policy": "no-referrer"})


def _shop(conn: sqlite3.Connection, shop_id: str) -> dict:
    row = conn.execute("SELECT name, logo, settings FROM shops WHERE id = ?", (shop_id,)).fetchone()
    if not row:
        return {"name": "", "logo": "", "address": ""}
    settings = db.loads(row["settings"])
    return {"name": row["name"] or "", "logo": row["logo"] or "", "address": settings.get("lgpdAddress") or ""}


def _top(shop: dict) -> str:
    mark = (f'<img class="logo" src="{E(_img(shop["logo"]))}" alt="">' if shop["logo"]
            else f'<span class="mono serif">{E((shop["name"] or "Ó")[:1].upper())}</span>')
    return f'<div class="top">{mark}<strong class="serif">{E(shop["name"])}</strong></div>'


def _footer(shop: dict) -> str:
    addr = f'<br>{E(shop["address"])}' if shop["address"] else ""
    return f'<footer><strong class="serif">{E(shop["name"])}</strong>{addr}</footer>'


def _bar(wa: str, title: str) -> str:
    if not wa:
        return ""
    text = quote(f'Olá! Vi a campanha "{title}" e tenho uma dúvida.')
    return (f'<div class="bar"><span>Dúvidas sobre algum modelo?</span>'
            f'<a href="https://wa.me/{wa}?text={text}" rel="noopener">{WA_ICON} Falar com a loja</a></div>')


def _ends(valid_until: str) -> str:
    if not valid_until:
        return ""
    days = (date.fromisoformat(valid_until) - date.today()).days
    if days <= 0:
        return "Último dia da campanha"
    if days == 1:
        return "Termina amanhã"
    return f"Termina em {days} dias"


def _og(request: Request, title: str, desc: str, image: str) -> str:
    """Prévia do link no WhatsApp e redes sociais (precisa de imagem com endereço completo)."""
    img = image if image.startswith("https://") else base_url(request) + image
    return (f'<meta property="og:type" content="website"><meta property="og:title" content="{E(title)}">'
            f'<meta property="og:description" content="{E(desc)}"><meta property="og:image" content="{E(img)}">'
            f'<meta name="description" content="{E(desc)}">')


def _closed(shop: dict, data: dict, status: int, title: str, msg: str) -> HTMLResponse:
    wa = phone_digits(data.get("whatsapp", "")) if data else ""
    link = (f'<a class="btn" href="https://wa.me/{wa}" rel="noopener">{WA_ICON} Falar com a loja</a>') if wa else ""
    body = (_top(shop) if shop["name"] else "") + (
        f'<section class="hero" style="min-height:300px"><img src="{HERO}" alt=""><div class="hero-in">'
        f'<div class="eyebrow">{E(shop["name"] or "Campanha")}</div><h1>{E(title)}</h1><p>{E(msg)}</p></div></section>'
        f'<main class="wrap"><div class="empty"><p>Obrigado pelo interesse!</p>{link}</div></main>') + _footer(shop)
    return _page(title, body, status)


def _card(token: str, pid: str, p: dict, pct: int, filt: str) -> str:
    price = float(p.get("price") or 0)
    new = _price(price, pct)
    desc = f'<p class="desc">{E(p["description"])}</p>' if p.get("description") else ""
    return (f'<article class="card" data-f="{filt}"><div class="ph"><img src="{E(_img(p.get("photo")))}" alt="{E(p.get("name", ""))}" loading="lazy">'
            f'<span class="tag">-{pct}%</span></div><div class="cat">{E(p.get("category", ""))}</div><h3>{E(p.get("name", ""))}</h3>{desc}'
            f'<div class="pr"><b>{_money(new)}</b><s>{_money(price)}</s></div>'
            f'<span class="save">Economize {_money(price - new)}</span>'
            f'<a class="btn" href="/c/{quote(token)}/quero/{quote(pid)}" rel="nofollow">{WA_ICON} Garanta o seu</a></article>')


@router.get("/c/{token}", response_class=HTMLResponse)
def campaign_page(token: str, request: Request, conn: sqlite3.Connection = Depends(get_db)) -> HTMLResponse:
    row = _load(conn, token)
    if not row:
        return _closed({"name": "", "logo": "", "address": ""}, {}, 404, "Campanha não encontrada", "Confira o link que você recebeu.")
    data = db.loads(row["data"])
    shop = _shop(conn, row["shop_id"])
    if not _is_open(data):
        return _closed(shop, data, 410, "Esta campanha foi encerrada", "Fale com a loja para conhecer as ofertas atuais.")
    pct = int(data.get("discountPct") or 0)
    title = data.get("title", "") or "Campanha"
    ids = data.get("productIds") or []
    rows = {r["id"]: db.loads(r["data"]) for r in conn.execute(
        f"SELECT id, data FROM products WHERE shop_id = ? AND id IN ({','.join('?' * len(ids))})", (row["shop_id"], *ids))} if ids else {}
    products = [(pid, rows[pid]) for pid in ids if pid in rows and rows[pid].get("active") is not False]

    # filtros por categoria (só aparecem com mais de uma categoria)
    cats = list(dict.fromkeys(p.get("category") or "Outros" for _, p in products))
    fid = {c: f"f{i}" for i, c in enumerate(cats, 1)}
    cards = "".join(_card(token, pid, p, pct, fid[p.get("category") or "Outros"]) for pid, p in products)
    if len(cats) > 1:
        radios = '<input type="radio" name="f" id="f0" checked>' + "".join(f'<input type="radio" name="f" id="{fid[c]}">' for c in cats)
        chips = '<label class="chip" for="f0">Todos</label>' + "".join(f'<label class="chip" for="{fid[c]}">{E(c)}</label>' for c in cats)
        rules = "".join(f'body:has(#{f}:checked) .card:not([data-f="{f}"]){{display:none}}' for f in fid.values())
        active = ",".join(f'body:has(#{f}:checked) label[for="{f}"]' for f in ["f0", *fid.values()])
        filters = (f'<style>{rules}{active}{{background:#1c1917;color:#fff;border-color:#1c1917}}</style>'
                   f'<div class="filters">{radios}<div class="chips">{chips}</div></div>')
    else:
        filters = ""

    valid = data.get("validUntil") or ""
    strip = "".join(f"<span>{E(s)}</span>" for s in [_ends(valid), f"Válido até {_br_date(valid)}" if valid else ""] if s)
    intro = f'<p>{E(data["intro"])}</p>' if data.get("intro") else ""
    count = f'{len(products)} {"modelo" if len(products) == 1 else "modelos"}'
    body = _top(shop)
    body += (f'<section class="hero"><img src="{HERO}" alt=""><div class="hero-in"><div class="eyebrow">Campanha exclusiva</div>'
             f'<h1>{E(title)}</h1>{intro}<span class="off">{pct}% de desconto</span></div></section>')
    body += f'<div class="strip">{strip}</div>' if strip else ""
    body += '<main class="wrap">'
    if products:
        body += f'<div class="sec-t"><h2>Seleção da campanha</h2><small>{count}</small></div>{filters}<div class="grid">{cards}</div>'
    else:
        body += '<div class="empty"><p>Os produtos desta campanha esgotaram. Fale com a loja para conhecer outras opções.</p></div>'
    body += ('<section class="how"><h2>Como garantir o seu</h2><div class="steps">'
             '<div class="step"><i>1</i><div><strong>Escolha o modelo</strong><p>Veja os detalhes e o preço com desconto.</p></div></div>'
             '<div class="step"><i>2</i><div><strong>Toque em “Garanta o seu”</strong><p>O WhatsApp da loja abre com o modelo escolhido.</p></div></div>'
             '<div class="step"><i>3</i><div><strong>Combine com a loja</strong><p>Reserve, tire dúvidas e agende a prova.</p></div></div>'
             '</div></section></main>')
    body += _footer(shop) + _bar(phone_digits(data.get("whatsapp", "")), title)

    og_img = next((_img(p.get("photo")) for _, p in products if not _img(p.get("photo")).startswith("data:")), HERO)
    meta = _og(request, f"{title} — {pct}% de desconto",
               f'{shop["name"]}: {count} com {pct}% de desconto{f" até {_br_date(valid)}" if valid else ""}. Toque e garanta o seu.', og_img)
    with db.tx(conn):
        data["views"] = int(data.get("views") or 0) + 1
        conn.execute("UPDATE campaigns SET data = ? WHERE id = ?", (db.dumps(data), row["id"]))
    return _page(title, body, meta=meta)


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
