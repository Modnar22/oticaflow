# ÓticaFlow - servidor local (FastAPI + SQLite)

Servidor Python que guarda os dados da ótica em SQLite, serve o front (`frontend/`) na mesma origem e
conecta as integrações reais (WhatsApp Cloud API, Twilio SMS, Google, Mercado Pago, Stripe, Asaas e webhooks).

- Interface: <http://localhost:8765>
- Documentação interativa da API: <http://localhost:8765/docs> (OpenAPI em `/openapi.json`)

## Como rodar

### Windows

Requisito: Python 3.10 ou superior ([python.org](https://www.python.org/downloads/), marque *Add python.exe to PATH*).

```powershell
# na pasta do projeto
powershell -ExecutionPolicy Bypass -File scripts\run.ps1
# opções: -Demo (integrações simuladas)  -Port 8800  -Lan (acesso pela rede)  -NoBrowser
```

Na primeira vez o script cria `backend\.venv` e instala `backend\requirements.txt`. Depois só reinstala
se o arquivo de requisitos mudar. Ele inicia `python -m uvicorn app.main:app --port 8765` a partir de
`backend\` e abre o navegador.

### Linux / macOS

```bash
scripts/run.sh            # --demo  --port 8800  --lan  --no-browser
```

Manual (qualquer sistema):

```bash
cd backend
python -m venv .venv && .venv/bin/pip install -r requirements.txt   # Windows: .venv\Scripts\pip
.venv/bin/python -m uvicorn app.main:app --port 8765
```

### Primeiro acesso

Sem nenhum usuário, `GET /api/auth/status` responde `{needsSetup: true}` e o front mostra o onboarding,
que chama `POST /api/auth/setup` (nome, cargo, unidade, e-mail, senha e nome da loja). Esse usuário vira
**admin** da loja. Depois disso o front mostra a tela de login quando não há sessão. Se o navegador tiver
dados do modo demo, o front oferece uma vez importá-los com `POST /api/import/localstorage` (o JSON de
`localStorage['oticaflow_state_v1']`).

## Variáveis de ambiente

| Variável | Padrão | Uso |
|---|---|---|
| `OTICAFLOW_DEMO_PROVIDERS` | desligado | `1` simula testes, envios e links de pagamento (sem internet). Links viram `/pay/demo/{id}`. |
| `OTICAFLOW_PUBLIC_URL` | - | URL pública do túnel (ex.: `https://abc.trycloudflare.com`). Usada para montar as URLs de webhook, o callback do Twilio, a notificação do Mercado Pago, o redirect do OAuth do Google e para validar a assinatura do Twilio. |
| `OTICAFLOW_SECRET_KEY` | - | Chave Fernet (base64) que criptografa os segredos das integrações. Sem ela, é usada/gerada `backend/.secret_key`. |
| `OTICAFLOW_SECRET_KEY_FILE` | `backend/.secret_key` | Caminho alternativo da chave. |
| `OTICAFLOW_DATA_DIR` | `backend/data` | Pasta do banco (`oticaflow.db`) e dos uploads (`uploads/`, servidos em `/media`). |
| `OTICAFLOW_FRONTEND_DIR` | `frontend/` | Pasta do front estático. |

> Faça backup de `backend/data/` **e** de `backend/.secret_key`. Sem a chave, os segredos das integrações
> ficam ilegíveis (será preciso digitá-los de novo). Ambos estão no `.gitignore`.

## Expor webhooks na demonstração (cloudflared / ngrok)

Meta, Twilio e os meios de pagamento precisam de uma URL HTTPS pública para chamar o servidor local.

```bash
# Cloudflare Tunnel (gratuito, sem conta para túnel rápido)
cloudflared tunnel --url http://localhost:8765
# ou ngrok
ngrok http 8765
```

Copie a URL gerada, reinicie o servidor com `OTICAFLOW_PUBLIC_URL=<url>` e use as URLs abaixo (a tela de
Integrações também mostra `webhookUrl` de cada integração):

| Provedor | URL de webhook | Observações |
|---|---|---|
| WhatsApp (Meta) | `<url>/api/webhooks/whatsapp` | Em *Webhooks*, use o **Verify token** gerado pela integração e assine o campo `messages`. O **App Secret** é necessário para validar `X-Hub-Signature-256`. |
| Twilio SMS | `<url>/api/webhooks/twilio` | Configure em *A message comes in* do número. Os envios já pedem `StatusCallback` quando há URL pública. Assinatura `X-Twilio-Signature` validada com o Auth Token. |
| Mercado Pago | `<url>/api/webhooks/payments/mercadopago?i=<id da integração>` | O pagamento é confirmado consultando `GET /v1/payments/{id}` com o token da loja. |
| Stripe | `<url>/api/webhooks/payments/stripe` | Eventos `checkout.session.completed`; informe o *Signing secret* (`whsec_...`). |
| Asaas | `<url>/api/webhooks/payments/asaas?i=<id da integração>` | Eventos `PAYMENT_RECEIVED`/`PAYMENT_CONFIRMED`; confirmação consultando `GET /v3/payments/{id}`. |

O que acontece: status de mensagem (WhatsApp/Twilio) atualiza o disparo correspondente; resposta de
cliente com palavras negativas ("dor", "incomodando", "quebrou", 😕 ...) cria um **alerta**; pagamento
confirmado cria um disparo com `amount`/`revenue` (receita) e marca o cliente como `returned`.
Tudo fica registrado em `GET /api/integration-events`.

## Segurança

- Senhas com bcrypt; sessão em cookie `HttpOnly; SameSite=Lax` (7 dias), token guardado só como hash.
- **CSRF:** todo `POST/PATCH/PUT/DELETE` em `/api/*` autenticado por cookie precisa do header
  `X-Requested-With: OticaFlow` (inclusive login/setup). Webhooks e chamadas com Bearer são isentos.
- Rate limit de login: 5 falhas em 5 min por IP e por e-mail -> HTTP 429.
- Isolamento por loja: `shop_id` vem sempre da sessão; `ownerUserId` é preenchido pelo servidor.
- Segredos das integrações criptografados com Fernet; a API só devolve `secretsMasked` (`EAAG••••3f`).
  Segredos gerados (ex.: HMAC do webhook de saída) aparecem inteiros apenas em `generatedSecrets` na criação.
- Chaves de API `ofk_...`: só o SHA-256 e o prefixo ficam no banco; aceitas como
  `Authorization: Bearer ofk_...` nas rotas de dados (escopos `read`/`write`). Gestão de usuários,
  integrações e chaves exige login.
- Somente `frontend/` e `/media` (uploads validados por assinatura de bytes, até 2 MB) são servidos.

## Endpoints

Lista completa e testável em **`/docs`**. Resumo (JSON em camelCase, mesmos nomes de campo do front em `frontend/js/`):

| Área | Rotas |
|---|---|
| Sistema | `GET /api/health`, `GET /api/providers` (públicas) |
| Auth | `GET /api/auth/status`, `POST /api/auth/setup`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` |
| Entidades | `/api/clients`, `/api/products`, `/api/dispatches`, `/api/alerts`, `/api/checkins`, `/api/referrals`, `/api/offers`, `/api/spa`, `/api/templates`, `/api/purchases`: `GET` (`?q=`, `?clientId=`, `?mine=true`), `POST`, `GET/PATCH/DELETE /{id}`; `POST /api/alerts/{id}/resolve`. Excluir um cliente apaga alertas, check-ins, indicações e compras dele. `productId` (clientes, compras, ofertas) e `friendClientId` (indicações) precisam existir na loja (422). Disparo manual pelo WhatsApp: `POST /api/dispatches` com `provider: "wa.me"` não exige integração, mas responde 409 se a automação estiver pausada ou o limite mensal tiver sido atingido. |
| Usuários (admin) | `GET/POST /api/users`, `GET/PATCH/DELETE /api/users/{id}` |
| Automações | `GET /api/automations`, `PATCH /api/automations/{id}` `{on}` (por usuário) |
| Configurações | `GET/PATCH /api/settings` (`brand`, `monthlyLimit` por loja; `sentBaseline`, `revenuePrevious`, `sentPrevious`, `returnPrevious`, `chartRange`, `notifReadSig` por usuário) |
| Uploads | `POST /api/uploads` (corpo binário `image/*` ou `{dataUrl}`) -> `{url:"/media/..."}` |
| Integrações | `GET/POST /api/integrations`, `GET/PATCH/DELETE /api/integrations/{id}`, `POST /api/integrations/{id}/test`, `GET /api/integration-events`, `GET /api/oauth/google/start?integrationId=` |
| Chaves de API | `GET/POST /api/apikeys`, `DELETE /api/apikeys/{id}` |
| Mensagens | `POST /api/messages/send` `{clientId?, to, channel, body, templateName?, automation?}` |
| Pagamentos | `POST /api/payments/links` `{amount, description, clientId?, provider?}` -> `{url}` |
| Webhooks | `GET/POST /api/webhooks/whatsapp`, `POST /api/webhooks/twilio`, `POST /api/webhooks/payments/{provider}` |
| Relatórios | `GET /api/reports/kpis` |
| Importação | `POST /api/import/localstorage` (`?replace=true` apaga os dados da loja antes) |

Notas para a camada `frontend/js/data/store.http.js` (já implementada):

- Usuário: `role` é o **cargo** exibido no front ("Gerente da ótica"); a permissão fica em
  `access` (`admin` | `gerente` | `atendente`).
- Ids são UUID gerados pelo servidor (a importação remapeia `c1`, `k1`... e os `clientId`).
- Dinheiro em reais (número), como no front. `spa` aceita `day`/`time` (formato atual) e `date` ISO opcional.
- Erros: `{detail: "mensagem em pt-BR"}`; validação devolve 422 com `detail` legível + `errors`.
- `409` com `detail` quando o canal não está conectado, a automação está pausada ou o limite mensal acabou.
- `purchases` (compras registradas: `clientId`, `amount`, `date`, `description`, `source` = `repurchase|rx|spa|referral|payment|other`)
  é a fonte da receita no front. Pagamento confirmado (webhook ou `/pay/demo`) cria uma compra `source: "payment"`,
  além do registro em `dispatches` (`automation: "Pagamento"`, que não conta no limite mensal de disparos).
- Campos aceitos para o front: `spa.saleValue`, `offers.validUntil`, `alerts.checkinId`.
- A importação aceita o estado v3 do front (`userSettings[currentUserId]` com automações, marca e parâmetros,
  `purchases`, vínculo alerta → check-in).
- O servidor força o MIME `text/javascript` para `.js` (o front usa módulos ES; no Windows o registro pode
  mapear `.js` para `text/plain`).

## Testes

```bash
cd backend
.venv/bin/python -m pytest -q
```

Os testes usam banco temporário e `httpx.MockTransport` (nenhuma chamada externa).
