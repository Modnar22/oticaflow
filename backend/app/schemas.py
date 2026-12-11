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


def _channel(v: Any) -> Any:
    # "sms" vinha de dados antigos (canal removido): passa a ser WhatsApp.
    v = _lower(v)
    return "whatsapp" if v == "sms" else v


def _check_cpf(v: str) -> str:
    digits = re.sub(r"\D", "", v or "")
    if not digits:
        return ""
    if len(digits) != 11 or digits == digits[0] * 11:
        raise ValueError("CPF inválido")
    for size in (9, 10):
        total = sum(int(d) * w for d, w in zip(digits[:size], range(size + 1, 1, -1)))
        check = (total * 10) % 11 % 10
        if check != int(digits[size]):
            raise ValueError("CPF inválido")
    return digits


def _check_cep(v: str) -> str:
    digits = re.sub(r"\D", "", v or "")
    if digits and len(digits) != 8:
        raise ValueError("CEP inválido (8 dígitos)")
    return digits


def _check_birth(v: str) -> str:
    if v and not ("1900-01-01" <= v <= date.today().isoformat()):
        raise ValueError("data de nascimento fora do intervalo")
    return v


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
Channel = Annotated[Literal["whatsapp"], BeforeValidator(_channel)]
Cpf = Annotated[str, BeforeValidator(_to_str), AfterValidator(_check_cpf)]
Cep = Annotated[str, BeforeValidator(_to_str), AfterValidator(_check_cep)]
UF = Literal["", "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE",
             "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"]
# LGPD: "" = não informado (recebe lembretes até pedir para sair), granted = autorizou, denied = recusou ou pediu SAIR
Consent = Annotated[Literal["", "granted", "denied"], BeforeValidator(_lower)]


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
    # cadastro completo
    cpf: Cpf = ""
    birthDate: Annotated[str, BeforeValidator(_to_str), AfterValidator(_check_date), AfterValidator(_check_birth)] = ""
    cep: Cep = ""
    street: Text = ""
    number: Annotated[str, BeforeValidator(_to_str), Field(max_length=20)] = ""
    complement: Text = ""
    district: Text = ""
    uf: Annotated[UF, BeforeValidator(lambda v: _to_str(v).strip().upper() if v is not None else "")] = ""
    # LGPD
    consent: Consent = ""
    consentAt: Text = ""
    consentSource: Text = ""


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
    source: Text = ""  # "pesquisa" quando veio do link de pesquisa pós-venda
    surveyId: Optional[str] = None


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
    source: Annotated[Literal["repurchase", "rx", "spa", "referral", "birthday", "payment", "other"], BeforeValidator(_lower)] = "other"


OrderStatus = Literal["aguardando", "laboratorio", "montagem", "pronto", "entregue", "cancelado"]
ORDER_FLOW = ["aguardando", "laboratorio", "montagem", "pronto", "entregue"]


class OrderItem(Base):
    kind: Annotated[Literal["armacao", "lente", "tratamento", "servico", "outro"], BeforeValidator(_lower)] = "outro"
    productId: Optional[str] = None
    description: Name
    qty: Annotated[int, Field(ge=1, le=999)] = 1
    unitPrice: Money = 0


class OrderPayment(Base):
    method: Annotated[Literal["dinheiro", "pix", "credito", "debito", "boleto", "crediario", "outro"],
                      BeforeValidator(_lower)] = "dinheiro"
    amount: Annotated[float, Field(gt=0, le=1_000_000)]
    installments: Annotated[int, Field(ge=1, le=24)] = 1
    date: IsoDate = Field(default_factory=_today)
    note: Text = ""


class OrderStatusEntry(Base):
    status: OrderStatus
    at: Text = ""
    by: Text = ""


class OrderIn(Base):
    """Venda + ordem de serviço. Totais são sempre recalculados aqui (o valor enviado é ignorado)."""
    number: Annotated[int, Field(ge=0)] = 0  # atribuído pelo servidor
    clientId: str = Field(min_length=1)
    clientName: Text = ""
    date: IsoDate = Field(default_factory=_today)
    expectedDate: IsoDate = ""
    lab: Text = ""
    source: Annotated[Literal["repurchase", "rx", "spa", "referral", "birthday", "payment", "other"], BeforeValidator(_lower)] = "other"
    items: list[OrderItem] = Field(min_length=1, max_length=50)
    discount: Money = 0
    subtotal: Money = 0
    total: Money = 0
    payments: list[OrderPayment] = Field(default_factory=list, max_length=60)
    paid: Money = 0
    balance: Money = 0
    status: Annotated[OrderStatus, BeforeValidator(_lower)] = "aguardando"
    statusHistory: list[OrderStatusEntry] = Field(default_factory=list, max_length=100)
    notes: Text = ""
    purchaseId: Optional[str] = None
    readyNotifiedAt: Text = ""

    @model_validator(mode="after")
    def _totals(self):
        self.subtotal = round(sum(i.qty * i.unitPrice for i in self.items), 2)
        if self.discount > self.subtotal:
            raise ValueError("o desconto não pode ser maior que o valor dos itens")
        self.total = round(self.subtotal - self.discount, 2)
        self.paid = round(sum(p.amount for p in self.payments), 2)
        if self.paid > self.total + 0.005:
            raise ValueError("os pagamentos somam mais que o total da venda")
        self.balance = round(self.total - self.paid, 2)
        return self


class CashMovement(Base):
    type: Annotated[Literal["sangria", "suprimento"], BeforeValidator(_lower)]
    amount: Annotated[float, Field(gt=0, le=10_000_000)]
    note: Text = ""
    at: Text = ""
    by: Text = ""


class SurveyIn(Base):
    """Pesquisa pós-venda: link público (7 dias) que o cliente responde; a resposta vira check-in e, se ruim, alerta."""
    clientId: str = Field(min_length=1)
    orderId: Optional[str] = None
    product: Text = ""
    # definidos pelo servidor
    token: Text = ""
    expiresAt: IsoDate = ""
    expiresAtTs: Text = ""  # instante exato (UTC) em que o link deixa de funcionar
    status: Literal["pendente", "respondida"] = "pendente"
    rating: Annotated[int, Field(ge=0, le=5)] = 0
    answers: dict[str, str] = Field(default_factory=dict)
    comment: Text = ""
    sentiment: Text = ""
    answeredAt: Text = ""
    checkinId: Optional[str] = None


class CampaignIn(Base):
    """Campanha de vitrine: produtos com desconto num link público ("Garanta o seu" abre o WhatsApp da loja)."""
    title: Name
    discountPct: Annotated[int, Field(ge=1, le=90)] = 10
    productIds: list[Annotated[str, Field(min_length=1, max_length=80)]] = Field(min_length=1, max_length=60)
    whatsapp: Annotated[str, BeforeValidator(_to_str), AfterValidator(_check_phone), Field(min_length=10)]
    intro: Text = ""
    validUntil: IsoDate = ""
    active: bool = True
    # definidos pelo servidor
    token: Text = ""
    views: Count = 0
    clicks: dict[str, int] = Field(default_factory=dict)
    sent: Count = 0


class CashIn(Base):
    """Caixa do dia. Resumo, saldo esperado e diferença são sempre calculados pelo servidor."""
    date: IsoDate = Field(default_factory=_today)
    status: Annotated[Literal["aberto", "fechado"], BeforeValidator(_lower)] = "aberto"
    openingAmount: Money = 0
    openedAt: Text = ""
    openedBy: Text = ""
    movements: list[CashMovement] = Field(default_factory=list, max_length=500)
    countedCash: Optional[Money] = None
    expectedCash: float = 0
    difference: float = 0
    summary: dict[str, float] = Field(default_factory=dict)
    salesCount: int = 0
    closedAt: Text = ""
    closedBy: Text = ""
    notes: Text = ""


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
    "orders": OrderIn,
    "cash": CashIn,
    "campaigns": CampaignIn,
    "surveys": SurveyIn,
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
    # dados da ótica para a política de privacidade (LGPD)
    lgpdCnpj: Optional[Annotated[str, Field(max_length=20)]] = None
    lgpdContact: Optional[Annotated[str, Field(max_length=200)]] = None
    lgpdAddress: Optional[Annotated[str, Field(max_length=300)]] = None
    # recibo e termo de garantia
    warrantyFrameMonths: Optional[Annotated[int, Field(ge=0, le=120)]] = None
    warrantyLensMonths: Optional[Annotated[int, Field(ge=0, le=120)]] = None
    warrantyTerms: Optional[Annotated[str, Field(max_length=3000)]] = None
    # WhatsApp da loja (usado no "Garanta o seu" das campanhas)
    shopWhatsapp: Optional[Annotated[str, BeforeValidator(_to_str), AfterValidator(_check_phone)]] = None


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
    provider: Optional[Literal["mercadopago", "asaas"]] = None
