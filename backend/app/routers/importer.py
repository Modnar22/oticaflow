"""Importa o estado salvo pelo front em localStorage['oticaflow_state_v1'] (v1/v2/v3, tolerante)."""
from __future__ import annotations

import json
import re
import sqlite3
from typing import Any

from fastapi import APIRouter, Body, Depends, HTTPException
from pydantic import ValidationError

from .. import audit, db
from ..schemas import ENTITY_MODELS, SettingsPatch
from ..security import Ctx, get_db, session_ctx
from ..services import AUTOMATION_IDS, insert_entity, save_settings

router = APIRouter(prefix="/api/import", tags=["importação"])

ORDER = ["products", "clients", "offers", "spa", "templates", "checkins", "alerts", "referrals", "purchases", "dispatches"]
SOURCE_KEYS = {"templates": ("customTemplates", "templates")}
MONEY_FIELDS = ("amount", "price", "cost", "value")


def to_number(v: Any) -> Any:
    """'R$ 1.234,56' -> 1234.56 ; '—' -> 0."""
    if isinstance(v, (int, float)) or v is None:
        return v or 0
    s = str(v).strip()
    if not s or not re.search(r"\d", s):
        return 0
    s = re.sub(r"[^\d,.-]", "", s)
    if "," in s:
        s = s.replace(".", "").replace(",", ".")
    try:
        return float(s)
    except ValueError:
        return 0


def normalize(entity: str, rec: dict) -> dict:
    rec = dict(rec)
    for f in MONEY_FIELDS:
        cents = rec.get(f + "Cents")
        if isinstance(cents, (int, float)):
            rec[f] = cents / 100
        elif f in rec:
            rec[f] = to_number(rec[f])
    if entity == "spa":
        when = rec.get("datetime") or rec.get("at") or rec.get("startsAt")
        if isinstance(when, str) and "T" in when:
            rec.setdefault("date", when[:10])
            rec.setdefault("time", when[11:16])
        if isinstance(rec.get("date"), str) and "T" in rec["date"]:
            rec["date"] = rec["date"][:10]
    if entity == "products":
        for f in ("stock", "minStock"):
            if f in rec:
                rec[f] = max(0, int(to_number(rec[f]) or 0))
    if entity == "dispatches" and not rec.get("date"):
        rec.pop("date", None)
    return rec


def _source(state: dict, entity: str) -> list:
    for key in SOURCE_KEYS.get(entity, (entity,)):
        val = state.get(key)
        if isinstance(val, dict):  # v3 pode guardar como {id: registro}
            val = list(val.values())
        if isinstance(val, list):
            return val
    return []


def _active_user_settings(state: Any) -> dict:
    """v3 guarda marca, automações e parâmetros em userSettings[currentUserId]."""
    if not isinstance(state, dict) or not isinstance(state.get("userSettings"), dict):
        return {}
    us = state["userSettings"]
    cur = us.get(str(state.get("currentUserId"))) or next((v for v in us.values() if isinstance(v, dict)), None)
    return cur if isinstance(cur, dict) else {}


@router.post("/localstorage")
def import_localstorage(payload: Any = Body(...), replace: bool = False, ctx: Ctx = Depends(session_ctx),
                        conn: sqlite3.Connection = Depends(get_db)) -> dict:
    state = payload
    if isinstance(state, str):
        try:
            state = json.loads(state)
        except ValueError:
            raise HTTPException(422, "Conteúdo não é um JSON válido.")
    if isinstance(state, dict):
        for wrapper in ("state", "data", "oticaflow_state_v1"):
            inner = state.get(wrapper)
            if isinstance(inner, str):
                try:
                    inner = json.loads(inner)
                except ValueError:
                    inner = None
            if isinstance(inner, dict) and ("clients" in inner or "version" in inner):
                state = inner
                break
    if not isinstance(state, dict):
        raise HTTPException(422, "Formato não reconhecido: envie o objeto salvo em localStorage['oticaflow_state_v1'].")

    imported = {e: 0 for e in ORDER}
    skipped = {e: 0 for e in ORDER}
    errors: list[dict] = []
    id_map: dict[str, str] = {}
    name_map: dict[str, str] = {}
    checkin_map: dict[str, str] = {}
    product_map: dict[str, str] = {}
    user_settings = _active_user_settings(state)

    with db.tx(conn):
        if replace:
            for t in ORDER:
                conn.execute(f"DELETE FROM {t} WHERE shop_id = ?", (ctx.shop_id,))
        for entity in ORDER:
            Model = ENTITY_MODELS[entity]
            for i, raw in enumerate(_source(state, entity)):
                if not isinstance(raw, dict):
                    skipped[entity] += 1
                    continue
                rec = normalize(entity, raw)
                if "clientId" in Model.model_fields:
                    old = rec.get("clientId")
                    new = id_map.get(str(old)) if old else None
                    if not new and entity == "dispatches":
                        new = name_map.get(str(rec.get("client", "")).casefold())
                    if not new and entity == "spa":  # Spa antigo guardava só o nome do cliente
                        new = name_map.get(str(rec.get("name", "")).strip().casefold())
                    rec["clientId"] = new
                    if entity == "checkins" and not new:
                        skipped[entity] += 1
                        errors.append({"entity": entity, "index": i, "error": "cliente do check-in não encontrado"})
                        continue
                try:
                    data = Model.model_validate(rec).model_dump()
                except ValidationError as exc:
                    skipped[entity] += 1
                    first = exc.errors()[0]
                    errors.append({"entity": entity, "index": i,
                                   "error": f"{'.'.join(map(str, first['loc']))}: {first['msg']}"})
                    continue
                if "productId" in Model.model_fields:
                    data["productId"] = product_map.get(str(data["productId"])) if data.get("productId") else None
                if "friendClientId" in Model.model_fields:
                    data["friendClientId"] = id_map.get(str(data["friendClientId"])) if data.get("friendClientId") else None
                if entity == "templates":
                    data["custom"] = True
                if entity == "alerts" and data.get("checkinId"):
                    data["checkinId"] = checkin_map.get(str(data["checkinId"]))
                item = insert_entity(conn, entity, ctx.shop_id, ctx.user_id, data)
                if entity == "products" and raw.get("id") is not None:
                    product_map[str(raw["id"])] = item["id"]
                if entity == "checkins" and raw.get("id") is not None:
                    checkin_map[str(raw["id"])] = item["id"]
                if entity == "clients":
                    if raw.get("id") is not None:
                        id_map[str(raw["id"])] = item["id"]
                    name_map.setdefault(data["name"].casefold(), item["id"])
                imported[entity] += 1

        automations = 0
        legacy = state.get("automations") or []
        if isinstance(user_settings.get("automations"), dict):  # v3: {id: bool} por usuário
            legacy = [{"id": k, "on": v} for k, v in user_settings["automations"].items()]
        for a in legacy:
            if isinstance(a, dict) and a.get("id") in AUTOMATION_IDS and isinstance(a.get("on"), bool):
                conn.execute("INSERT INTO user_automations (user_id, automation_id, is_on) VALUES (?,?,?)"
                             " ON CONFLICT(user_id, automation_id) DO UPDATE SET is_on = excluded.is_on",
                             (ctx.user_id, a["id"], int(a["on"])))
                automations += 1

        settings_raw = {k: state.get(k) for k in ("sentBaseline", "revenuePrevious", "sentPrevious", "returnPrevious",
                                                  "monthlyLimit", "chartRange") if state.get(k) is not None}
        if isinstance(state.get("settings"), dict):
            settings_raw.update(state["settings"])
        settings_raw.update({k: v for k, v in user_settings.items() if k in (
            "revenuePrevious", "sentPrevious", "returnPrevious", "monthlyLimit", "chartRange") and v is not None})
        brand = user_settings.get("brand") if isinstance(user_settings.get("brand"), dict) else state.get("brand")
        if isinstance(brand, dict) and ctx.access in ("admin", "gerente"):
            settings_raw["brand"] = {k: v for k, v in brand.items() if k in ("name", "logo") and v not in (None, "")}
        if ctx.access not in ("admin", "gerente"):
            settings_raw.pop("monthlyLimit", None)
        try:
            patch = SettingsPatch.model_validate(settings_raw).model_dump(exclude_none=True)
        except ValidationError:
            patch = {}
        if patch:
            save_settings(conn, ctx.shop_id, ctx.user_id, patch)

        db.log_event(conn, ctx.shop_id, "import", None, "config", "ok",
                     "Importação do navegador: " + ", ".join(f"{k}={v}" for k, v in imported.items() if v))
        audit.record(conn, ctx.shop_id, ctx.user_id, "create", "import", None,
                     ("Importação dos dados do navegador" + (" (substituindo os dados da loja)" if replace else "") + ": "
                      + ", ".join(f"{k}={v}" for k, v in imported.items() if v))[:500])

    users = state.get("users") if isinstance(state.get("users"), list) else []
    return {
        "ok": True,
        "version": state.get("version", 1),
        "imported": imported,
        "skipped": skipped,
        "automations": automations,
        "settings": sorted(patch.keys()),
        "usersSkipped": len(users),
        "errors": errors[:50],
    }
