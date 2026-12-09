"""Indicadores calculados a partir do banco."""
from __future__ import annotations

import sqlite3
from datetime import date

from fastapi import APIRouter, Depends

from ..security import Ctx, current_ctx, get_db
from ..services import get_settings, row_to_entity

router = APIRouter(prefix="/api/reports", tags=["relatórios"])


@router.get("/kpis")
def kpis(mine: bool = False, ctx: Ctx = Depends(current_ctx), conn: sqlite3.Connection = Depends(get_db)) -> dict:
    def load(table: str) -> list[dict]:
        sql, args = f"SELECT * FROM {table} WHERE shop_id = ?", [ctx.shop_id]
        if mine:
            sql += " AND owner_user_id = ?"
            args.append(ctx.user_id)
        return [row_to_entity(r) for r in conn.execute(sql, args)]

    clients, dispatches, alerts = load("clients"), load("dispatches"), load("alerts")
    today = date.today()
    month = today.strftime("%Y-%m")
    month_d = [d for d in dispatches if str(d.get("date", "")).startswith(month)]
    amount = lambda d: float(d.get("amount") or 0)  # noqa: E731
    returned = sum(1 for c in clients if c.get("returned"))
    attention_ids = {a.get("clientId") for a in alerts if a.get("clientId")}
    wa = sum(1 for d in month_d if str(d.get("channel", "")).lower() == "whatsapp")
    sms = sum(1 for d in month_d if str(d.get("channel", "")).lower() == "sms")
    weekly = [0.0] * 8
    for d in dispatches:
        try:
            age = (today - date.fromisoformat(str(d.get("date", ""))[:10])).days
        except ValueError:
            continue
        idx = 7 - age // 7
        if 0 <= idx < 8 and age >= 0:
            weekly[idx] += amount(d)
    limit = get_settings(conn, ctx.shop_id, ctx.user_id).get("monthlyLimit") or 0
    month_sent = sum(1 for d in month_d if str(d.get("channel", "")).lower() in ("whatsapp", "sms"))
    return {
        "month": month,
        "revenueMonth": round(sum(amount(d) for d in month_d), 2),
        "revenueTotal": round(sum(amount(d) for d in dispatches), 2),
        "dispatchesMonth": len(month_d),
        "messagesMonth": month_sent,
        "dispatchesTotal": len(dispatches),
        "channelSplit": {"whatsapp": wa, "sms": sms},
        "clients": len(clients),
        "returnedClients": returned,
        "returnRate": round(returned / len(clients) * 100, 1) if clients else 0.0,
        "clientsAttention": len(attention_ids),
        "alerts": len(alerts),
        "monthlyLimit": limit,
        "monthlyRemaining": max(0, limit - len(month_d)) if limit else None,
        "revenueWeekly": [round(v, 2) for v in weekly],
    }
