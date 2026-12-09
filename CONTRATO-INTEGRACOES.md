# Contrato compartilhado entre frontend e backend (integrações)

Chaves de provedor: `whatsapp` (WhatsApp Business Cloud API), `twilio_sms`, `google_business`, `mercadopago`, `stripe`, `asaas`, `webhook` (webhook de saída).
Canais lógicos usados pelo app (`window.OticaIntegrations.isConnected(canal)`):
- `whatsapp` -> algum `whatsapp` com status connected
- `sms` -> algum `twilio_sms` connected
- `google` -> algum `google_business` connected
- `payments` -> algum `mercadopago` | `stripe` | `asaas` connected

Evento global disparado em qualquer mudança: `window.dispatchEvent(new CustomEvent('oticaflow:integrations-changed'))`.

## API (FastAPI, mesma origem, prefixo /api, JSON camelCase)
- `GET /api/health` -> `{ok:true, version:"x", auth:boolean(se há sessão)}` (público)
- `GET /api/providers` -> `[{key,name,category,description,docsUrl,fields:[{name,label,type:"text"|"secret"|"select"|"url",required,placeholder?,options?,pattern?,help?}]}]` (público)
- `GET /api/integrations` -> `[Integration]`
- `POST /api/integrations` `{provider,name,config:{...},secrets:{...}}` -> `Integration` (status "pending")
- `PATCH /api/integrations/{id}` `{name?,config?,secrets?}` (segredo vazio "" ou ausente mantém o atual) -> `Integration`
- `DELETE /api/integrations/{id}` -> `{ok:true}`
- `POST /api/integrations/{id}/test` -> `{ok,latencyMs,detail,integration:Integration}`
- `GET /api/integration-events?provider=&limit=50` -> `[{id,at,provider,integrationId,type:"test"|"send"|"webhook"|"error"|"config",status:"ok"|"error",summary}]`
- `GET /api/apikeys` -> `[{id,name,prefix,scopes,createdAt,lastUsedAt}]`; `POST /api/apikeys {name,scopes}` -> mesmo + `key` (só nesta resposta); `DELETE /api/apikeys/{id}`
- `Integration` = `{id,provider,name,status:"connected"|"error"|"pending",config:{...não secretos},secretsMasked:{campo:"EAAG••••3fQ"},lastTestAt,lastError,createdAt,updatedAt}`
- Segredos nunca voltam inteiros. Rotas de dados exigem sessão (cookie); sem sessão -> 401 `{detail}`.
