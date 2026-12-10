"""Modelos Pydantic v2. Nomes de campo em camelCase, iguais aos do front (frontend/js/)."""
from __future__ import annotations

import re
from datetime import date, datetime
from typing import Annotated, Any, Literal, Optional

from pydantic import (AfterValidator, BaseModel, BeforeValidator, ConfigDict, Field, create_model,
                      model_validator)


# ---------------------------------------------------------------- tipos base
def _to_str(v: Any) -> Any:
    if v is None:
        return ""
    if isinstance(v, bool):
        return "sim" if v else "não"
    if isinstance(v, (int, float)):
        return str(v)
    return v


def _check_date(v: str) -> str:
    v = v.strip()
    if not v:
        return ""
    try:
        if len(v) == 10:
            date.fromisoformat(v)
        else:
            datetime.fromisoformat(v.replace("Z", "+00:00"))
    except ValueError:
        raise ValueError("data inválida (use o formato ISO AAAA-MM-DD)")
    return v


_PHONE_RE = re.compile(r"^[+\d\s().-]{8,25}$")
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _check_phone(v: str) -> str:
    v = v.strip()
    if not v:
        return ""
    digits = re.sub(r"\D", "", v)
    if not _PHONE_RE.match(v) or not 8 <= len(digits) <= 15:
        raise ValueError("telefone inválido")
    return v


def _check_email(v: str) -> str:
    v = v.strip()
    if not v:
        return ""
    if len(v) > 254 or not _EMAIL_RE.match(v):
        raise ValueError("e-mail inválido")
    return v.lower()


def _lower(v: Any) -> Any:
    return v.strip().lower() if isinstance(v, str) else v


def _today() -> str:
    return date.today().isoformat()


Text = Annotated[str, BeforeValidator(_to_str), Field(max_length=2000)]
LongText = Annotated[str, BeforeValidator(_to_str), Field(max_length=3_000_000)]  # fotos em data URL
Name = Annotated[str, BeforeValidator(_to_str), Field(min_length=1, max_length=160)]
IsoDate = Annotated[str, BeforeValidator(_to_str), AfterValidator(_check_date)]
Phone = Annotated[str, BeforeValidator(_to_str), AfterValidator(_check_phone)]
Email = Annotated[str, BeforeValidator(_to_str), AfterValidator(_check_email)]
Money = Annotated[float, Field(ge=0, le=100_000_000)]
Count = Annotated[int, Field(ge=0, le=10_000_000)]
Channel = Annotated[Literal["whatsapp", "sms"], BeforeValidator(_lower)]


class Base(BaseModel):
    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)


# ---------------------------------------------------------------- entidades
class ClientIn(Base):
    name: Name
    phone: Phone = ""
    email: Email = ""
    city: Text = "Não informado"
    type: Text = "Óculos de grau"
    product: Text = ""  # nome do produto (exibição/compatibilidade)
    productId: Optional[str] = None  # produto do inventário escolhido na lista
    purchaseDate: IsoDate = ""
    lensEnd: IsoDate = ""
    rxExpiry: IsoDate = ""
    deliveryDate: IsoDate = ""
    channel: Channel = "whatsapp"
    tone: Text = ""
    returned: bool = False
    notes: Text = ""


class StockMovement(Base):
    """Entrada/saída de estoque registrada no histórico do produto."""
    id: Text = ""
    type: Annotated[Literal["entrada", "saida"], BeforeValidator(_lower)] = "entrada"
    qty: Count = 1
    date: IsoDate = Field(default_factory=_today)
    reason: Text = ""
    clientId: Optional[str] = None
    clientName: Text = ""


class ProductIn(Base):
    name: Name
    sku: Text = ""
    category: Text = "Acessórios"
    description: Text = ""
    photo: LongText = ""
    price: Money = 0
    cost: Money = 0
    stock: Count = 0
    minStock: Count = 0
    movements: list[StockMovement] = Field(default_factory=list, max_length=5000)
    reminders: Text = "0"
    conversion: Text = "—"
    revenue: Text = "—"
    active: bool = True


class DispatchIn(Base):
    client: Text = ""
    clientId: Optional[str] = None
    automation: Text = ""
    channel: Text = "WhatsApp"
    when: Text = "agora"
    result: Text = ""
    revenue: Text = "—"
    amount: Money = 0
    date: IsoDate = Field(default_factory=_today)
    to: Text = ""
    body: Text = ""
    status: Text = ""
    externalId: Text = ""
    provider: Text = ""


class AlertIn(Base):
    clientId: Optional[str] = None
    checkinId: Optional[str] = None
    message: Name
    ago: Text = "agora"
    priority: Annotated[Literal["alta", "media", "baixa"], BeforeValidator(_lower)] = "media"
    source: Text = ""


class CheckinIn(Base):
    clientId: str = Field(min_length=1)
    sentiment: Annotated[Literal["positive", "negative", "neutral"], BeforeValidator(_lower)] = "positive"
    date: IsoDate = Field(default_factory=_today)
    value: Money = 0
    note: Text = ""


class ReferralIn(Base):
    clientId: Optional[str] = None
    friend: Name
    friendClientId: Optional[str] = None  # quando o amigo indicado já é cliente
    date: IsoDate = Field(default_factory=_today)
    status: Text = "Cupom enviado"
    value: Money = 0


class OfferIn(Base):
    title: Name
    productId: Optional[str] = None
    description: Text = ""
    discount: Text = ""
    image: LongText = ""
    validUntil: IsoDate = ""
    active: bool = True


def _check_time(v: str) -> str:
    v = v.strip()
    if v and not re.match(r"^([01]\d|2[0-3]):[0-5]\d$", v):
        raise ValueError("horário inválido (use HH:MM)")
    return v


def _pad_day(v: Any) -> Any:
    v = _to_str(v)
    if isinstance(v, str) and v.strip().isdigit():
        n = int(v)
        if not 1 <= n <= 31:
            raise ValueError("dia inválido")
        return f"{n:02d}"
    return v


class SpaIn(Base):
    name: Name
    day: Annotated[str, BeforeValidator(_pad_day)] = ""
    time: Annotated[str, BeforeValidator(_to_str), AfterValidator(_check_time)] = "10:00"
    date: IsoDate = ""
    detail: Text = ""
    status: Text = "A confirmar"
    clientId: Optional[str] = None
    saleValue: Money = 0

    @model_validator(mode="after")
    def _derive_day(self):
        if self.date and not self.day:
            self.day = self.date[8:10]
        return self


class PurchaseIn(Base):
    """Compra registrada (conversão). É a fonte da "receita recuperada" no front."""
    clientId: Optional[str] = None
    productId: Optional[str] = None
    amount: Money = 0
    date: IsoDate = Field(default_factory=_today)
    description: Text = ""
    source: Annotated[Literal["repurchase", "rx", "spa", "referral", "payment", "other"], BeforeValidator(_lower)] = "other"


class TemplateLink(Base):
    label: Text
    url: Text


class TemplateIn(Base):
    name: Name
    automation: Text = ""
    channel: Channel = "whatsapp"
    body: Annotated[str, BeforeValidator(_to_str), Field(min_length=1, max_length=4096)]
    links: list[TemplateLink] = Field(default_factory=list, max_length=5)
    custom: bool = True


ENTITY_MODELS: dict[str, type[Base]] = {
    "clients": ClientIn,
    "products": ProductIn,
    "dispatches": DispatchIn,
    "alerts": AlertIn,
    "checkins": CheckinIn,
    "referrals": ReferralIn,
    "offers": OfferIn,
    "spa": SpaIn,
    "templates": TemplateIn,
    "purchases": PurchaseIn,
}


def partial_model(model: type[BaseModel]) -> type[BaseModel]:
    """Versão do modelo com todos os campos opcionais (para PATCH)."""
    fields: dict[str, Any] = {}
    for name, f in model.model_fields.items():
        ann = f.annotation
        if f.metadata:
            ann = Annotated[(ann, *f.metadata)]  # type: ignore[misc]
        fields[name] = (Optional[ann], None)
    return create_model(f"{model.__name__}Patch", __base__=Base, **fields)


ENTITY_PATCH_MODELS = {k: partial_model(m) for k, m in ENTITY_MODELS.items()}


# ---------------------------------------------------------------- auth / usuários
Access = Literal["admin", "gerente", "atendente"]
Password = Annotated[str, Field(min_length=8, max_length=256)]


class SetupIn(Base):
    name: Name
    role: Text = "Gerente da ótica"
    unit: Name
    email: Annotated[str, BeforeValidator(_to_str), AfterValidator(_check_email), Field(min_length=3)]
    password: Password
    shopName: Name = "ÓticaFlow"


class LoginIn(Base):
    email: Annotated[str, BeforeValidator(_to_str), Field(min_length=1, max_length=254)]
    password: Annotated[str, Field(min_length=1, max_length=256)]


class UserCreate(Base):
    name: Name
    role: Text = ""
    unit: Text = ""
    email: Annotated[str, BeforeValidator(_to_str), AfterValidator(_check_email), Field(min_length=3)]
    password: Password
    access: Access = "atendente"


class UserUpdate(Base):
    name: Optional[Name] = None
    role: Optional[Text] = None
    unit: Optional[Text] = None
    email: Optional[Annotated[str, BeforeValidator(_to_str), AfterValidator(_check_email), Field(min_length=3)]] = None
    password: Optional[Password] = None
    access: Optional[Access] = None


# ---------------------------------------------------------------- configurações
class BrandIn(Base):
    name: Optional[Annotated[str, Field(min_length=1, max_length=80)]] = None
    logo: Optional[LongText] = None


class SettingsPatch(Base):
    brand: Optional[BrandIn] = None
    monthlyLimit: Optional[Count] = None
    sentBaseline: Optional[Count] = None
    revenuePrevious: Optional[Money] = None
    sentPrevious: Optional[Count] = None
    returnPrevious: Optional[Annotated[float, Field(ge=0, le=100)]] = None
    chartRange: Optional[Literal["8 semanas", "30 dias"]] = None
    notifReadSig: Optional[Annotated[str, Field(max_length=4000)]] = None
    theme: Optional[Literal["azul", "verde", "vinho", "ambar", "roxo", "grafite"]] = None
    lang: Optional[Literal["pt", "en", "es"]] = None


class AutomationPatch(Base):
    on: bool


# ---------------------------------------------------------------- integrações
class IntegrationCreate(Base):
    provider: str
    name: Optional[Annotated[str, Field(max_length=80)]] = None
    config: dict[str, Any] = Field(default_factory=dict)
    secrets: dict[str, Any] = Field(default_factory=dict)


class IntegrationUpdate(Base):
    name: Optional[Annotated[str, Field(min_length=1, max_length=80)]] = None
    config: Optional[dict[str, Any]] = None
    secrets: Optional[dict[str, Any]] = None


class ApiKeyCreate(Base):
    name: Name
    scopes: list[Literal["read", "write"]] = Field(default_factory=lambda: ["read", "write"], min_length=1)


# ---------------------------------------------------------------- mensagens / pagamentos
class SendIn(Base):
    clientId: Optional[str] = None
    to: Phone = ""
    channel: Channel
    body: Annotated[str, BeforeValidator(_to_str), Field(min_length=1, max_length=4096)]
    templateName: Optional[Annotated[str, Field(max_length=120)]] = None
    automation: Optional[Annotated[str, Field(max_length=120)]] = None


class PaymentLinkIn(Base):
    amount: Annotated[float, Field(gt=0, le=1_000_000)]
    description: Name
    clientId: Optional[str] = None
    provider: Optional[Literal["mercadopago", "stripe", "asaas"]] = None
