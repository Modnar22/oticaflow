"""Provedores de integração: esquema de campos, validação e chamadas HTTP reais (httpx).

Todas as chamadas passam por `http_client()`, que os testes substituem por um MockTransport.
Com OTICAFLOW_DEMO_PROVIDERS=1 nenhuma chamada externa é feita (tudo simulado).
"""
from __future__ import annotations

import re
import secrets as _secrets
import time
import uuid
from typing import Any
from urllib.parse import urlparse

import httpx

from .config import VERSION
from .security import hmac_sha256_hex

TIMEOUT = 10.0
USER_AGENT = f"OticaFlow/{VERSION}"
GRAPH_VERSIONS = ["v23.0", "v22.0", "v21.0"]
ASAAS_URLS = {"sandbox": "https://api-sandbox.asaas.com", "production": "https://api.asaas.com"}
WEBHOOK_EVENTS = ["dispatch.created", "alert.created", "payment.received", "message.status"]


def _f(name: str, label: str, type_: str = "text", required: bool = False, **extra: Any) -> dict:
    out = {"name": name, "label": label, "type": type_, "required": required}
    out.update({k: v for k, v in extra.items() if v is not None})
    return out


PROVIDERS: list[dict] = [
    {
        "key": "whatsapp", "name": "WhatsApp Business (Cloud API)", "category": "messaging", "channel": "whatsapp",
        "description": "Envio de lembretes e recebimento de respostas pelo WhatsApp oficial da Meta.",
        "docsUrl": "https://developers.facebook.com/docs/whatsapp/cloud-api/get-started",
        "fields": [
            _f("phoneNumberId", "Phone Number ID", required=True, placeholder="123456789012345", pattern=r"^\d{6,20}$",
               help="Em Meta for Developers > WhatsApp > Configuração da API."),
            _f("wabaId", "WhatsApp Business Account ID", placeholder="102938475610293", pattern=r"^\d{6,20}$"),
            _f("accessToken", "Token de acesso permanente", "secret", True, placeholder="EAAG...",
               help="Gere um token de usuário do sistema com a permissão whatsapp_business_messaging."),
            _f("appSecret", "App Secret", "secret", placeholder="a1b2c3...",
               help="Usado para validar a assinatura X-Hub-Signature-256 dos webhooks."),
            _f("verifyToken", "Verify Token do webhook", generated=True, readonly=True,
               help="Gerado automaticamente. Cole no campo 'Verify token' do webhook na Meta."),
            _f("graphVersion", "Versão da Graph API", "select", True, options=GRAPH_VERSIONS, default="v22.0"),
        ],
    },
    {
        "key": "twilio_sms", "name": "Twilio SMS", "category": "messaging", "channel": "sms",
        "description": "Envio de SMS pela Twilio (número próprio ou Messaging Service).",
        "docsUrl": "https://www.twilio.com/docs/sms/quickstart",
        "fields": [
            _f("accountSid", "Account SID", required=True, placeholder="AC...", pattern=r"^AC[0-9a-fA-F]{32}$"),
            _f("authToken", "Auth Token", "secret", True, placeholder="32 caracteres"),
            _f("fromNumber", "Número remetente (E.164)", placeholder="+5511999990000", pattern=r"^\+\d{8,15}$",
               help="Informe o número OU o Messaging Service SID."),
            _f("messagingServiceSid", "Messaging Service SID", placeholder="MG...", pattern=r"^MG[0-9a-fA-F]{32}$"),
        ],
    },
    {
        "key": "google_business", "name": "Google Perfil da Empresa", "category": "reviews", "channel": "google",
        "description": "Link de avaliação no Google e (opcional) leitura das avaliações via OAuth.",
        "docsUrl": "https://developers.google.com/my-business",
        "fields": [
            _f("placeId", "Place ID", required=True, placeholder="ChIJN1t_tDeuEmsRUsoyG83frY4",
               pattern=r"^[A-Za-z0-9_-]{20,}$",
               help="Encontre em developers.google.com/maps/documentation/places/web-service/place-id"),
            _f("clientId", "OAuth Client ID (opcional)", placeholder="xxxx.apps.googleusercontent.com"),
            _f("clientSecret", "OAuth Client Secret (opcional)", "secret"),
        ],
    },
    {
        "key": "mercadopago", "name": "Mercado Pago", "category": "payments", "channel": "payments",
        "description": "Links de pagamento (Checkout Pro) e confirmação automática por webhook.",
        "docsUrl": "https://www.mercadopago.com.br/developers/pt/docs",
        "fields": [
            _f("accessToken", "Access Token", "secret", True, placeholder="APP_USR-...", pattern=r"^(APP_USR|TEST)-"),
            _f("publicKey", "Public Key", placeholder="APP_USR-..."),
        ],
    },
    {
        "key": "stripe", "name": "Stripe", "category": "payments", "channel": "payments",
        "description": "Payment Links da Stripe e confirmação por webhook assinado.",
        "docsUrl": "https://docs.stripe.com/payment-links/api",
        "fields": [
            _f("secretKey", "Secret Key", "secret", True, placeholder="sk_live_... ou rk_live_...",
               pattern=r"^(sk|rk)_(test|live)_"),
            _f("webhookSecret", "Webhook Signing Secret", "secret", placeholder="whsec_...", pattern=r"^whsec_"),
        ],
    },
    {
        "key": "asaas", "name": "Asaas", "category": "payments", "channel": "payments",
        "description": "Links de pagamento (Pix, boleto, cartão) pela Asaas.",
        "docsUrl": "https://docs.asaas.com/",
        "fields": [
            _f("apiKey", "Chave de API", "secret", True, placeholder="$aact_..."),
            _f("environment", "Ambiente", "select", True, options=["sandbox", "production"], default="sandbox"),
        ],
    },
    {
        "key": "webhook", "name": "Webhook de saída", "category": "developer", "channel": None,
        "description": "Envia eventos do ÓticaFlow (disparos, alertas, pagamentos) para outro sistema, assinados com HMAC-SHA256.",
        "docsUrl": "/docs",
        "fields": [
            _f("url", "URL de destino", "url", True, placeholder="https://exemplo.com/oticaflow"),
            _f("events", "Eventos (separados por vírgula)", placeholder=",".join(WEBHOOK_EVENTS),
               default=",".join(WEBHOOK_EVENTS), help="Disponíveis: " + ", ".join(WEBHOOK_EVENTS)),
            _f("hmacSecret", "Segredo HMAC", "secret", generated=True,
               help="Gerado automaticamente; mostrado inteiro apenas na criação. Header X-OticaFlow-Signature: sha256=<hex>."),
        ],
    },
]
PROVIDER_MAP = {p["key"]: p for p in PROVIDERS}
CHANNEL_PROVIDERS = {"whatsapp": ["whatsapp"], "sms": ["twilio_sms"], "google": ["google_business"],
                     "payments": ["mercadopago", "stripe", "asaas"]}


def public_providers() -> list[dict]:
    return [{k: v for k, v in p.items() if k != "channel"} for p in PROVIDERS]


class ProviderError(Exception):
    """Erro com mensagem legível em pt-BR."""


# ---------------------------------------------------------------- validação
def _generate(field: str) -> str:
    return _secrets.token_urlsafe(24)


def validate_payload(provider: str, config: dict, secrets: dict, old_config: dict | None = None,
                     old_secrets: dict | None = None) -> tuple[dict, dict, dict]:
    """Normaliza/valida config+segredos. Retorna (config, secrets, gerados_agora).

    Segredo vazio/ausente mantém o atual. Campos secretos enviados em `config` são movidos para `secrets`.
    """
    spec = PROVIDER_MAP.get(provider)
    if not spec:
        raise ValueError(f"Provedor desconhecido: {provider}")
    old_config = dict(old_config or {})
    old_secrets = dict(old_secrets or {})
    new_config: dict[str, Any] = {}
    new_secrets: dict[str, str] = {}
    generated: dict[str, str] = {}
    errors: list[str] = []
    for fld in spec["fields"]:
        name, ftype = fld["name"], fld["type"]
        if ftype == "secret":
            raw = secrets.get(name, config.get(name))
            val = str(raw).strip() if raw not in (None, "") else old_secrets.get(name, "")
            if not val and fld.get("generated"):
                val = generated[name] = _generate(name)
            if val:
                new_secrets[name] = val
        else:
            raw = config.get(name)
            if fld.get("generated"):
                val = old_config.get(name) or (str(raw).strip() if raw else "") or _generate(name)
            elif raw is None:
                val = old_config.get(name, fld.get("default", ""))
            else:
                val = str(raw).strip()
            if val != "":
                new_config[name] = val
        if not val:
            if fld["required"]:
                errors.append(f"{fld['label']}: obrigatório")
            continue
        if fld.get("pattern") and not re.search(fld["pattern"], val):
            errors.append(f"{fld['label']}: formato inválido")
        if ftype == "select" and val not in fld.get("options", []):
            errors.append(f"{fld['label']}: opção inválida")
        if ftype == "url":
            u = urlparse(val)
            if u.scheme not in ("http", "https") or not u.netloc:
                errors.append(f"{fld['label']}: URL inválida (use http:// ou https://)")
    # segredos internos (ex.: refreshToken do Google) são preservados
    known = {f["name"] for f in spec["fields"]}
    for k, v in old_secrets.items():
        if k not in known:
            new_secrets[k] = v
    if provider == "twilio_sms" and not (new_config.get("fromNumber") or new_config.get("messagingServiceSid")):
        errors.append("Informe o número remetente ou o Messaging Service SID")
    if errors:
        raise ValueError("; ".join(errors))
    return new_config, new_secrets, generated


# ---------------------------------------------------------------- HTTP
def http_client() -> httpx.Client:
    """Fábrica do cliente HTTP (substituída nos testes)."""
    return httpx.Client(timeout=TIMEOUT, headers={"User-Agent": USER_AGENT}, follow_redirects=False)


def _error_message(resp: httpx.Response) -> str:
    try:
        data = resp.json()
    except ValueError:
        return resp.text[:200].strip()
    if isinstance(data, dict):
        err = data.get("error")
        if isinstance(err, dict) and err.get("message"):
            return str(err["message"])
        if isinstance(err, str) and data.get("error_description"):
            return f"{err}: {data['error_description']}"
        if data.get("message"):
            return str(data["message"])
        errs = data.get("errors")
        if isinstance(errs, list) and errs and isinstance(errs[0], dict):
            return str(errs[0].get("description") or errs[0].get("message") or errs[0])
        if isinstance(err, str):
            return err
    return str(data)[:200]


def request(provider_name: str, method: str, url: str, *, ok_statuses: tuple[int, ...] = (), **kw: Any) -> httpx.Response:
    host = urlparse(url).netloc or url
    try:
        with http_client() as client:
            resp = client.request(method, url, **kw)
    except httpx.TimeoutException:
        raise ProviderError(f"Tempo esgotado ({int(TIMEOUT)}s) ao contatar {host}.")
    except httpx.ConnectError:
        raise ProviderError(f"Não foi possível conectar a {host}. Verifique a conexão com a internet.")
    except httpx.HTTPError as exc:
        raise ProviderError(f"Falha de rede ao contatar {host}: {exc.__class__.__name__}.")
    if resp.status_code >= 400 and resp.status_code not in ok_statuses:
        msg = _error_message(resp)
        if resp.status_code in (401, 403):
            raise ProviderError(f"{provider_name} recusou as credenciais (HTTP {resp.status_code}): {msg}")
        if resp.status_code == 404:
            raise ProviderError(f"{provider_name} não encontrou o recurso (HTTP 404): {msg}")
        raise ProviderError(f"{provider_name} respondeu HTTP {resp.status_code}: {msg}")
    return resp


def _json(resp: httpx.Response) -> dict:
    try:
        data = resp.json()
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


# ---------------------------------------------------------------- testes de conexão
def run_test(provider: str, config: dict, secrets: dict, demo: bool) -> str:
    """Executa um teste real e inofensivo. Retorna detalhe legível ou lança ProviderError."""
    if demo:
        time.sleep(0.05)
        return "Modo demonstração: teste simulado, nenhuma chamada externa foi feita."
    if provider == "whatsapp":
        ver = config.get("graphVersion") or "v22.0"
        resp = request("WhatsApp/Meta", "GET", f"https://graph.facebook.com/{ver}/{config['phoneNumberId']}",
                       params={"fields": "display_phone_number,verified_name"},
                       headers={"Authorization": f"Bearer {secrets['accessToken']}"})
        d = _json(resp)
        return f"Número {d.get('display_phone_number', '?')} ({d.get('verified_name', 'sem nome verificado')}) acessível."
    if provider == "twilio_sms":
        sid = config["accountSid"]
        resp = request("Twilio", "GET", f"https://api.twilio.com/2010-04-01/Accounts/{sid}.json",
                       auth=(sid, secrets["authToken"]))
        d = _json(resp)
        return f"Conta Twilio '{d.get('friendly_name', sid)}' ({d.get('status', 'ativa')})."
    if provider == "google_business":
        if not re.match(r"^[A-Za-z0-9_-]{20,}$", config.get("placeId", "")):
            raise ProviderError("Place ID com formato inválido.")
        if secrets.get("refreshToken") and config.get("clientId") and secrets.get("clientSecret"):
            google_refresh(config, secrets)
            return "Place ID válido e autorização OAuth do Google ativa."
        if config.get("clientId"):
            return "Place ID válido. Para ler avaliações, conclua a autorização OAuth (botão 'Conectar com Google')."
        return "Place ID com formato válido. Link de avaliação pronto para uso."
    if provider == "mercadopago":
        resp = request("Mercado Pago", "GET", "https://api.mercadopago.com/users/me",
                       headers={"Authorization": f"Bearer {secrets['accessToken']}"})
        d = _json(resp)
        return f"Conta Mercado Pago {d.get('nickname', '')} ({d.get('site_id', 'MLB')}) acessível.".replace("  ", " ")
    if provider == "stripe":
        resp = request("Stripe", "GET", "https://api.stripe.com/v1/balance", auth=(secrets["secretKey"], ""))
        d = _json(resp)
        mode = "produção" if d.get("livemode") else "teste"
        return f"Saldo da Stripe consultado com sucesso (modo {mode})."
    if provider == "asaas":
        base = ASAAS_URLS.get(config.get("environment", "sandbox"), ASAAS_URLS["sandbox"])
        resp = request("Asaas", "GET", f"{base}/v3/myAccount", headers={"access_token": secrets["apiKey"]})
        d = _json(resp)
        return f"Conta Asaas {d.get('name') or d.get('email') or ''} acessível ({config.get('environment', 'sandbox')})."
    if provider == "webhook":
        code = deliver_webhook(config["url"], secrets.get("hmacSecret", ""), "ping",
                               {"message": "Teste de conexão do ÓticaFlow"})
        return f"Ping entregue em {urlparse(config['url']).netloc} (HTTP {code})."
    raise ProviderError("Provedor sem teste disponível.")


# ---------------------------------------------------------------- webhooks de saída
def sign_payload(secret: str, body: bytes) -> str:
    return "sha256=" + hmac_sha256_hex(secret, body)


def deliver_webhook(url: str, secret: str, event: str, data: dict) -> int:
    import json
    body = json.dumps({"event": event, "at": int(time.time()), "data": data}, ensure_ascii=False).encode("utf-8")
    headers = {"Content-Type": "application/json", "X-OticaFlow-Event": event,
               "X-OticaFlow-Signature": sign_payload(secret, body)}
    resp = request("Webhook", "POST", url, content=body, headers=headers)
    return resp.status_code


# ---------------------------------------------------------------- envio de mensagens
def phone_digits(phone: str) -> str:
    """Normaliza para dígitos com DDI (assume Brasil +55 para números de 10/11 dígitos)."""
    raw = str(phone or "").strip()
    digits = re.sub(r"\D", "", raw)
    if not raw.startswith("+") and len(digits) in (10, 11):
        digits = "55" + digits
    return digits


def send_whatsapp(config: dict, secrets: dict, to: str, body: str, template_name: str | None, demo: bool) -> str:
    if demo:
        return "demo-wamid-" + uuid.uuid4().hex[:16]
    ver = config.get("graphVersion") or "v22.0"
    payload: dict[str, Any] = {"messaging_product": "whatsapp", "recipient_type": "individual", "to": phone_digits(to)}
    if template_name:
        payload.update(type="template", template={"name": template_name, "language": {"code": "pt_BR"}})
    else:
        payload.update(type="text", text={"preview_url": True, "body": body})
    resp = request("WhatsApp/Meta", "POST", f"https://graph.facebook.com/{ver}/{config['phoneNumberId']}/messages",
                   json=payload, headers={"Authorization": f"Bearer {secrets['accessToken']}"})
    msgs = _json(resp).get("messages") or [{}]
    return str(msgs[0].get("id") or "")


def send_sms(config: dict, secrets: dict, to: str, body: str, demo: bool, status_callback: str | None = None) -> str:
    if demo:
        return "demo-SM" + uuid.uuid4().hex[:30]
    sid = config["accountSid"]
    data = {"To": "+" + phone_digits(to), "Body": body}
    if config.get("messagingServiceSid"):
        data["MessagingServiceSid"] = config["messagingServiceSid"]
    else:
        data["From"] = config["fromNumber"]
    if status_callback:
        data["StatusCallback"] = status_callback
    resp = request("Twilio", "POST", f"https://api.twilio.com/2010-04-01/Accounts/{sid}/Messages.json",
                   data=data, auth=(sid, secrets["authToken"]))
    return str(_json(resp).get("sid") or "")


# ---------------------------------------------------------------- pagamentos
def create_payment_link(provider: str, config: dict, secrets: dict, amount: float, description: str,
                        link_id: str, notify_url: str | None) -> tuple[str, str]:
    """Cria link de pagamento real. Retorna (url, referência no provedor)."""
    if provider == "mercadopago":
        payload: dict[str, Any] = {
            "items": [{"title": description[:250], "quantity": 1, "unit_price": round(amount, 2), "currency_id": "BRL"}],
            "external_reference": link_id,
        }
        if notify_url:
            payload["notification_url"] = notify_url
        d = _json(request("Mercado Pago", "POST", "https://api.mercadopago.com/checkout/preferences", json=payload,
                          headers={"Authorization": f"Bearer {secrets['accessToken']}"}))
        return str(d.get("init_point") or d.get("sandbox_init_point") or ""), str(d.get("id") or "")
    if provider == "stripe":
        auth = (secrets["secretKey"], "")
        price = _json(request("Stripe", "POST", "https://api.stripe.com/v1/prices", auth=auth, data={
            "currency": "brl", "unit_amount": str(int(round(amount * 100))), "product_data[name]": description[:250]}))
        d = _json(request("Stripe", "POST", "https://api.stripe.com/v1/payment_links", auth=auth, data={
            "line_items[0][price]": price.get("id", ""), "line_items[0][quantity]": "1",
            "metadata[linkId]": link_id, "payment_intent_data[metadata][linkId]": link_id}))
        return str(d.get("url") or ""), str(d.get("id") or "")
    if provider == "asaas":
        base = ASAAS_URLS.get(config.get("environment", "sandbox"), ASAAS_URLS["sandbox"])
        d = _json(request("Asaas", "POST", f"{base}/v3/paymentLinks", headers={"access_token": secrets["apiKey"]}, json={
            "name": description[:100], "description": description[:500], "value": round(amount, 2),
            "billingType": "UNDEFINED", "chargeType": "DETACHED", "dueDateLimitDays": 7, "externalReference": link_id}))
        return str(d.get("url") or ""), str(d.get("id") or "")
    raise ProviderError("Provedor de pagamento não suportado.")


def fetch_payment(provider: str, config: dict, secrets: dict, payment_id: str) -> dict:
    """Confirma um pagamento consultando o provedor (autenticidade do webhook)."""
    if provider == "mercadopago":
        d = _json(request("Mercado Pago", "GET", f"https://api.mercadopago.com/v1/payments/{payment_id}",
                          headers={"Authorization": f"Bearer {secrets['accessToken']}"}))
        return {"paid": d.get("status") == "approved", "amount": float(d.get("transaction_amount") or 0),
                "reference": d.get("external_reference") or "", "id": str(d.get("id") or payment_id)}
    if provider == "asaas":
        base = ASAAS_URLS.get(config.get("environment", "sandbox"), ASAAS_URLS["sandbox"])
        d = _json(request("Asaas", "GET", f"{base}/v3/payments/{payment_id}", headers={"access_token": secrets["apiKey"]}))
        return {"paid": d.get("status") in ("RECEIVED", "CONFIRMED", "RECEIVED_IN_CASH"),
                "amount": float(d.get("value") or 0), "reference": d.get("externalReference") or "",
                "paymentLink": d.get("paymentLink") or "", "id": str(d.get("id") or payment_id)}
    raise ProviderError("Provedor de pagamento não suportado.")


# ---------------------------------------------------------------- Google OAuth
GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_SCOPE = "https://www.googleapis.com/auth/business.manage"


def google_exchange_code(config: dict, secrets: dict, code: str, redirect_uri: str) -> dict:
    return _json(request("Google", "POST", GOOGLE_TOKEN_URL, data={
        "code": code, "client_id": config["clientId"], "client_secret": secrets.get("clientSecret", ""),
        "redirect_uri": redirect_uri, "grant_type": "authorization_code"}))


def google_refresh(config: dict, secrets: dict) -> dict:
    return _json(request("Google", "POST", GOOGLE_TOKEN_URL, data={
        "client_id": config["clientId"], "client_secret": secrets.get("clientSecret", ""),
        "refresh_token": secrets["refreshToken"], "grant_type": "refresh_token"}))
