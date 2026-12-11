"""Registro de ações (auditoria): quem fez o quê, quando e o que mudou.

O registro é só de inclusão: não há rota para alterar ou apagar entradas.
Valores sensíveis (CPF, senhas, segredos) nunca são gravados: aparecem como "alterado".
"""
from __future__ import annotations

import sqlite3
from typing import Any

from . import db

SYSTEM_USER = "Sistema"

ENTITY_LABELS = {
    "clients": "Cliente", "products": "Produto", "dispatches": "Disparo", "alerts": "Alerta", "checkins": "Check-in",
    "referrals": "Indicação", "offers": "Oferta", "spa": "Agendamento do Spa", "templates": "Template",
    "purchases": "Compra", "orders": "Venda", "campaigns": "Campanha", "surveys": "Pesquisa", "users": "Usuário", "settings": "Configurações",
    "automations": "Automação", "integrations": "Integração", "api_keys": "Chave de API", "auth": "Acesso",
    "payment_links": "Link de pagamento", "import": "Importação", "cash": "Caixa",
}
ACTION_LABELS = {"create": "criado(a)", "update": "alterado(a)", "delete": "excluído(a)"}

# campos cujo valor nunca vai para o registro
SENSITIVE_FIELDS = {"cpf", "password", "password_hash", "secrets", "apiKey", "token"}
# campos grandes ou derivados: só registra que mudaram
OPAQUE_FIELDS = {"clicks", "productIds", "answers", "token", "photo", "image", "logo", "movements", "statusHistory", "items", "payments", "links", "summary"}
IGNORED_FIELDS = {"id", "ownerUserId", "createdAt", "updatedAt", "shopId", "productId", "purchaseId", "clientId", "tone"}
# nomes dos campos em português, para o resumo e a tela do registro
FIELD_LABELS = {
    "name": "nome", "phone": "telefone", "email": "e-mail", "city": "cidade", "cpf": "CPF", "birthDate": "nascimento",
    "cep": "CEP", "street": "rua", "number": "número", "complement": "complemento", "district": "bairro", "uf": "UF",
    "consent": "autorização de mensagens", "consentAt": "data da autorização", "consentSource": "origem da autorização",
    "channel": "canal", "type": "tipo de compra", "product": "produto", "purchaseDate": "data da compra",
    "rxExpiry": "validade da receita", "lensEnd": "fim do ciclo das lentes", "deliveryDate": "entrega", "returned": "retorno",
    "notes": "observações", "status": "etapa", "statusHistory": "histórico de etapas", "items": "itens", "payments": "pagamentos",
    "discount": "desconto", "subtotal": "subtotal", "total": "total", "paid": "pago", "balance": "saldo",
    "expectedDate": "previsão de entrega", "lab": "laboratório", "readyNotifiedAt": "aviso de pronto", "source": "origem",
    "date": "data", "amount": "valor", "description": "descrição", "stock": "estoque", "minStock": "estoque mínimo",
    "price": "preço", "cost": "custo", "movements": "movimentações", "category": "categoria", "active": "ativo",
    "photo": "foto", "monthlyLimit": "limite mensal", "lgpdCnpj": "CNPJ", "lgpdContact": "contato do encarregado",
    "lgpdAddress": "endereço da ótica", "brand": "marca", "openingAmount": "troco inicial",
    "countedCash": "dinheiro contado", "expectedCash": "dinheiro esperado", "difference": "diferença", "summary": "resumo",
    "salesCount": "vendas", "closedAt": "fechamento", "closedBy": "fechado por", "warrantyFrameMonths": "garantia da armação",
    "warrantyLensMonths": "garantia das lentes", "warrantyTerms": "termo de garantia", "access": "nível de acesso", "role": "cargo", "unit": "unidade",
}
MAX_VALUE = 200


def display_name(entity: str, data: dict | None) -> str:
    d = data or {}
    if entity == "cash" and d.get("date"):
        return "de " + "/".join(reversed(str(d["date"]).split("-")))
    if entity == "orders" and d.get("number"):
        return f"#{d['number']}" + (f" ({d['clientName']})" if d.get("clientName") else "")
    for key in ("name", "title", "client", "friend", "description", "message"):
        if d.get(key):
            return str(d[key])[:80]
    return ""


def _short(v: Any) -> Any:
    if isinstance(v, str) and len(v) > MAX_VALUE:
        return v[:MAX_VALUE] + "…"
    if isinstance(v, (dict, list)):
        return "(alterado)"
    return v


def diff(old: dict | None, new: dict | None) -> dict:
    """{campo: [antes, depois]} só com o que mudou."""
    old, new = old or {}, new or {}
    out: dict[str, list] = {}
    for key in sorted(set(old) | set(new)):
        if key in IGNORED_FIELDS:
            continue
        a, b = old.get(key), new.get(key)
        if a == b or (a in (None, "") and b in (None, "")):
            continue
        if key in SENSITIVE_FIELDS:
            out[key] = ["(protegido)", "(protegido)"]
        elif key in OPAQUE_FIELDS:
            out[key] = ["", "(alterado)"]
        else:
            out[key] = [_short(a), _short(b)]
    return out


def _user_name(conn: sqlite3.Connection, user_id: str | None) -> str:
    if not user_id:
        return SYSTEM_USER
    row = conn.execute("SELECT name FROM users WHERE id = ?", (user_id,)).fetchone()
    return row["name"] if row else "(usuário removido)"


def record(conn: sqlite3.Connection, shop_id: str | None, user_id: str | None, action: str, entity: str,
           entity_id: str | None = None, summary: str = "", changes: dict | None = None, user_name: str | None = None,
           ip: str = "") -> None:
    if not shop_id:
        return
    conn.execute(
        "INSERT INTO audit_log (id, shop_id, at, user_id, user_name, action, entity, entity_id, summary, changes, ip)"
        " VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        (db.new_id(), shop_id, db.now_iso(), user_id, user_name or _user_name(conn, user_id), action, entity,
         entity_id, summary[:500], db.dumps(changes or {}), ip[:64]),
    )


def record_entity(conn: sqlite3.Connection, shop_id: str, user_id: str | None, action: str, entity: str,
                  entity_id: str, before: dict | None = None, after: dict | None = None,
                  summary: str | None = None, user_name: str | None = None) -> None:
    """Criação/alteração/exclusão de um registro, com o resumo e as diferenças."""
    changes = diff(before, after) if action == "update" else {}
    if action == "update" and not changes:
        return
    label = ENTITY_LABELS.get(entity, entity)
    name = display_name(entity, after or before)
    if summary is None:
        name_part = f' "{name}"' if name else ""
        summary = f"{label}{name_part} {ACTION_LABELS.get(action, action)}"
        if action == "update":
            summary += ": " + ", ".join(FIELD_LABELS.get(k, k) for k in changes)[:300]
    record(conn, shop_id, user_id, action, entity, entity_id, summary, changes, user_name=user_name)


def row_out(row: sqlite3.Row) -> dict:
    return {"id": row["id"], "at": row["at"], "userId": row["user_id"], "userName": row["user_name"],
            "action": row["action"], "entity": row["entity"], "entityLabel": ENTITY_LABELS.get(row["entity"], row["entity"]),
            "entityId": row["entity_id"], "summary": row["summary"], "changes": db.loads(row["changes"]), "ip": row["ip"]}
