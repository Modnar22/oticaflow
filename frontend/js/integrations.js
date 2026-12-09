/* =========================================================
 ÓticaFlow — Integrações (WhatsApp, SMS, Google, pagamentos,
 webhooks e chaves de API).
 Módulo ES autocontido (sem imports), carregado antes de js/main.js:
   <link rel="stylesheet" href="css/integrations.css">
   <script type="module" src="js/integrations.js"></script>
   <script type="module" src="js/main.js"></script>
 API pública: window.OticaIntegrations (isConnected, googleStats, open, refresh...).
 O main.js chama OticaIntegrations.setHooks({toast, switchView}) e start(healthPromise);
 sem ele, o módulo se inicializa sozinho no evento load.
 Contrato: CONTRATO-INTEGRACOES.md
 ========================================================= */

var LS_KEY = 'oticaflow_integrations_v1';
var VIEW = 'integrations';
var CHANGED_EVENT = 'oticaflow:integrations-changed';
var HEALTH_TIMEOUT = 1500;
var DEMO_TEST_DELAY = 800;

/* ---------------------------------------------------------
   Helpers
   --------------------------------------------------------- */
function q(sel, root) { return (root || document).querySelector(sel); }
function qa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"'`]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' }[c];
  });
}
function nowIso() { return new Date().toISOString(); }
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
function randomHex(bytes) {
  var a = new Uint8Array(bytes);
  (window.crypto || window.msCrypto).getRandomValues(a);
  return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
}
function randomToken(len) {
  var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  var a = new Uint8Array(len);
  window.crypto.getRandomValues(a);
  var out = '';
  for (var i = 0; i < len; i++) out += chars[a[i] % chars.length];
  return out;
}
function uid(prefix) { return (prefix || 'id') + '_' + Date.now().toString(36) + randomHex(4); }
function maskSecret(v) {
  v = String(v || '');
  if (!v) return '';
  if (v.length < 10) return '••••';
  return v.slice(0, 4) + '••••' + v.slice(-3);
}
function fmtDateTime(isoStr) {
  if (!isoStr) return '—';
  var d = new Date(isoStr);
  if (isNaN(d)) return '—';
  return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d).replace('.', '');
}
function fmtRelative(isoStr) {
  if (!isoStr) return 'nunca';
  var d = new Date(isoStr);
  if (isNaN(d)) return 'nunca';
  var s = Math.round((Date.now() - d.getTime()) / 1000);
  if (s < 45) return 'agora há pouco';
  if (s < 3600) return 'há ' + Math.round(s / 60) + ' min';
  if (s < 86400) return 'há ' + Math.round(s / 3600) + ' h';
  return fmtDateTime(isoStr);
}
function icon(id, cls) { return '<svg class="icon' + (cls ? ' ' + cls : '') + '" aria-hidden="true"><use href="#i-' + id + '"></use></svg>'; }
var hooks = { toast: null, switchView: null };
function notify(msg, type) {
  if (typeof hooks.toast === 'function') { try { hooks.toast(msg, type || 'success'); return; } catch (e) { /* fallback abaixo */ } }
  if (typeof window.toast === 'function') { try { window.toast(msg, type || 'success'); return; } catch (e) { /* fallback abaixo */ } }
  var stack = q('#toasts');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'toasts'; stack.className = 'toast-stack';
    stack.setAttribute('aria-live', 'polite');
    document.body.appendChild(stack);
  }
  var el = document.createElement('div');
  el.className = 'toast ' + (type || 'success');
  el.innerHTML = '<span class="toast-icon">' + icon(type === 'error' ? 'x' : type === 'info' ? 'info' : 'check') + '</span><span>' + esc(msg) + '</span>';
  stack.appendChild(el);
  setTimeout(function () { el.remove(); }, 3800);
}
function copyToClipboard(text, okMsg) {
  function fallback() {
    var ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    notify(ok ? (okMsg || 'Copiado para a área de transferência') : 'Não foi possível copiar automaticamente — selecione e copie manualmente.', ok ? 'success' : 'error');
  }
  if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
    navigator.clipboard.writeText(text).then(function () { notify(okMsg || 'Copiado para a área de transferência'); }, fallback);
  } else fallback();
}

/* ---------------------------------------------------------
   Esquema de provedores (mesmo formato de GET /api/providers).
   Campos extras opcionais usados só pela interface:
     generate: 'token' | 'hmac'  -> valor gerado automaticamente
     readonly, multiple, patternMessage, prefixHint
   Provedor: oauth: { label, start }
   --------------------------------------------------------- */
var EMBEDDED_PROVIDERS = [
  {
    key: 'whatsapp', name: 'WhatsApp Business Cloud API', category: 'messaging',
    description: 'Lembretes, check-ins e respostas pelo WhatsApp oficial da Meta.',
    docsUrl: 'https://developers.facebook.com/docs/whatsapp/cloud-api/get-started',
    fields: [
      { name: 'phoneNumberId', label: 'Phone Number ID', type: 'text', required: true, placeholder: '106540352242922', pattern: '^[0-9]{8,20}$', patternMessage: 'O Phone Number ID tem apenas números (8 a 20 dígitos).', help: 'Meta for Developers › WhatsApp › Configuração da API.' },
      { name: 'wabaId', label: 'WhatsApp Business Account ID', type: 'text', required: true, placeholder: '102290129340398', pattern: '^[0-9]{8,20}$', patternMessage: 'O ID da conta (WABA) tem apenas números (8 a 20 dígitos).' },
      { name: 'accessToken', label: 'Access Token', type: 'secret', required: true, placeholder: 'EAAG…', pattern: '^EA[A-Za-z0-9]{20,}$', patternMessage: 'O Access Token começa com "EA" e tem pelo menos 22 caracteres alfanuméricos.', help: 'Use um token permanente de usuário do sistema.' },
      { name: 'appSecret', label: 'App Secret', type: 'secret', required: true, placeholder: '32 caracteres hexadecimais', pattern: '^[0-9a-fA-F]{32}$', patternMessage: 'O App Secret tem 32 caracteres hexadecimais (0-9, a-f).', help: 'Usado para validar a assinatura X-Hub-Signature-256 dos webhooks.' },
      { name: 'verifyToken', label: 'Verify Token do webhook', type: 'text', required: true, generate: 'token', readonly: true, pattern: '^[A-Za-z0-9_-]{16,}$', patternMessage: 'O Verify Token deve ter pelo menos 16 caracteres (letras, números, _ ou -).', help: 'Gerado automaticamente. Cole no painel da Meta ao cadastrar o webhook.' },
      { name: 'graphVersion', label: 'Versão da Graph API', type: 'select', required: true, options: [{ value: 'v22.0', label: 'v22.0 (recomendada)' }, { value: 'v21.0', label: 'v21.0' }] }
    ]
  },
  {
    key: 'twilio_sms', name: 'Twilio SMS', category: 'messaging',
    description: 'SMS com link curto para clientes fora do WhatsApp (ex.: EUA).',
    docsUrl: 'https://www.twilio.com/docs/sms',
    fields: [
      { name: 'accountSid', label: 'Account SID', type: 'text', required: true, placeholder: 'AC + 32 caracteres hexadecimais', pattern: '^AC[0-9a-fA-F]{32}$', patternMessage: 'O Account SID começa com "AC" seguido de 32 caracteres hexadecimais.' },
      { name: 'authToken', label: 'Auth Token', type: 'secret', required: true, placeholder: '32 caracteres hexadecimais', pattern: '^[0-9a-fA-F]{32}$', patternMessage: 'O Auth Token tem 32 caracteres hexadecimais.' },
      { name: 'from', label: 'Número de origem (E.164) ou Messaging Service SID', type: 'text', required: true, placeholder: '+15551234567 ou MG…', pattern: '^(\\+[1-9][0-9]{7,14}|MG[0-9a-fA-F]{32})$', patternMessage: 'Informe um número no formato E.164 (ex.: +5511988771234) ou um Messaging Service SID (MG + 32 hexadecimais).' }
    ]
  },
  {
    key: 'google_business', name: 'Google Business Profile', category: 'reviews',
    description: 'Nota, avaliações e link direto de avaliação da loja.',
    docsUrl: 'https://developers.google.com/my-business',
    oauth: { label: 'Conectar com Google', start: '/api/oauth/google/start' },
    fields: [
      { name: 'placeId', label: 'Place ID', type: 'text', required: true, placeholder: 'ChIJN1t_tDeuEmsRUsoyG83frY4', pattern: '^[A-Za-z0-9_-]{10,}$', patternMessage: 'O Place ID tem pelo menos 10 caracteres (letras, números, _ ou -).', help: 'Encontre no Place ID Finder do Google Maps.' }
    ]
  },
  {
    key: 'mercadopago', name: 'Mercado Pago', category: 'payments',
    description: 'Link de pagamento de 1 clique para reposição de lentes (Pix e cartão).',
    docsUrl: 'https://www.mercadopago.com.br/developers/pt/docs',
    fields: [
      { name: 'accessToken', label: 'Access Token', type: 'secret', required: true, placeholder: 'APP_USR-… ou TEST-…', pattern: '^(APP_USR|TEST)-[A-Za-z0-9-]{20,}$', patternMessage: 'O Access Token começa com "APP_USR-" (produção) ou "TEST-" (teste).' },
      { name: 'publicKey', label: 'Public Key', type: 'text', required: true, placeholder: 'APP_USR-… ou TEST-…', pattern: '^(APP_USR|TEST)-[A-Za-z0-9-]{20,}$', patternMessage: 'A Public Key começa com "APP_USR-" ou "TEST-".' }
    ]
  },
  {
    key: 'stripe', name: 'Stripe', category: 'payments',
    description: 'Checkout e links de pagamento com cartão internacional.',
    docsUrl: 'https://docs.stripe.com/keys',
    fields: [
      { name: 'secretKey', label: 'Secret Key', type: 'secret', required: true, placeholder: 'sk_test_… ou sk_live_…', pattern: '^sk_(test|live)_[A-Za-z0-9]{10,}$', patternMessage: 'A Secret Key começa com "sk_test_" ou "sk_live_".' },
      { name: 'webhookSecret', label: 'Webhook Signing Secret', type: 'secret', required: true, placeholder: 'whsec_…', pattern: '^whsec_[A-Za-z0-9]{10,}$', patternMessage: 'O Signing Secret começa com "whsec_".' }
    ]
  },
  {
    key: 'asaas', name: 'Asaas', category: 'payments',
    description: 'Boleto, Pix e cartão com cobrança recorrente.',
    docsUrl: 'https://docs.asaas.com/',
    fields: [
      { name: 'apiKey', label: 'API Key', type: 'secret', required: true, placeholder: '$aact_…', pattern: '^\\$?aact_[A-Za-z0-9_$=:.-]{10,}$', patternMessage: 'A API Key do Asaas começa com "$aact_".' },
      { name: 'environment', label: 'Ambiente', type: 'select', required: true, options: [{ value: 'sandbox', label: 'Sandbox (testes)' }, { value: 'production', label: 'Produção' }] }
    ]
  },
  {
    key: 'webhook', name: 'Webhook de saída', category: 'automation',
    description: 'Envie eventos do ÓticaFlow para outro sistema (ERP, Zapier, n8n).',
    docsUrl: '',
    fields: [
      { name: 'url', label: 'URL de destino', type: 'url', required: true, placeholder: 'https://exemplo.com.br/webhooks/oticaflow', pattern: '^https://[^\\s/$.?#][^\\s]*$', patternMessage: 'Informe uma URL válida começando com https://.' },
      { name: 'events', label: 'Eventos', type: 'select', multiple: true, required: true, options: [{ value: 'dispatch.sent', label: 'dispatch.sent — lembrete enviado' }, { value: 'client.replied', label: 'client.replied — cliente respondeu' }, { value: 'payment.paid', label: 'payment.paid — pagamento confirmado' }, { value: 'checkin.negative', label: 'checkin.negative — check-in negativo' }] },
      { name: 'hmacSecret', label: 'Segredo HMAC (assinatura)', type: 'secret', required: true, generate: 'hmac', pattern: '^[A-Za-z0-9_-]{32,}$', patternMessage: 'O segredo HMAC deve ter pelo menos 32 caracteres (letras, números, _ ou -).', help: 'Gerado automaticamente. Enviamos X-OticaFlow-Signature: sha256=HMAC(corpo).' }
    ]
  }
];

var CATEGORY_LABELS = { messaging: 'Mensagens', reviews: 'Reputação', payments: 'Pagamentos', automation: 'Automação' };
var PROVIDER_STYLE = {
  whatsapp: { icon: 'message', tone: 'wa' },
  twilio_sms: { icon: 'phone', tone: 'sms' },
  google_business: { icon: 'star', tone: 'google' },
  mercadopago: { icon: 'zap', tone: 'pay' },
  stripe: { icon: 'zap', tone: 'pay' },
  asaas: { icon: 'zap', tone: 'pay' },
  webhook: { icon: 'link', tone: 'hook' }
};
var CHANNELS = {
  whatsapp: ['whatsapp'],
  sms: ['twilio_sms'],
  google: ['google_business'],
  payments: ['mercadopago', 'stripe', 'asaas']
};
var STATUS_INFO = {
  connected: { label: 'Conectado', badge: 'badge-success', icon: 'check-circle' },
  error: { label: 'Erro', badge: 'badge-danger', icon: 'alert' },
  pending: { label: 'Pendente', badge: 'badge-warn', icon: 'clock' },
  none: { label: 'Não configurado', badge: 'badge-neutral', icon: 'info' }
};
var EVENT_TYPES = { test: 'Teste', send: 'Envio', webhook: 'Webhook', error: 'Erro', config: 'Configuração' };
var API_SCOPES = [
  { value: 'clients:read', label: 'Ler clientes' },
  { value: 'dispatches:write', label: 'Criar disparos' },
  { value: 'integrations:read', label: 'Ler integrações' }
];
var DEMO_ERRORS = {
  whatsapp: '(#190) Invalid OAuth access token — o token foi recusado pela Graph API.',
  twilio_sms: '20003 Authenticate — Account SID ou Auth Token incorretos.',
  google_business: 'PERMISSION_DENIED — a conta Google não gerencia este Place ID.',
  mercadopago: '401 invalid_token — Access Token inválido ou expirado.',
  stripe: 'authentication_error — Invalid API Key provided.',
  asaas: '401 — API Key inválida para o ambiente selecionado.',
  webhook: 'O destino respondeu 401 ao validar a assinatura HMAC.'
};
var DEMO_OK = {
  whatsapp: 'Número verificado na Graph API. Qualidade: ALTA.',
  twilio_sms: 'Conta Twilio ativa. Remetente validado.',
  google_business: 'Perfil encontrado: nota 4,8 com 327 avaliações.',
  mercadopago: 'Credenciais válidas. Conta habilitada para Pix e cartão.',
  stripe: 'Chave válida. Conta com pagamentos habilitados.',
  asaas: 'API Key válida. Conta aprovada.',
  webhook: 'Destino respondeu 200 OK ao evento de teste (ping).'
};

/* ---------------------------------------------------------
   Estado em memória
   --------------------------------------------------------- */
var S = {
  mode: 'demo',             // 'server' | 'demo'
  reason: 'offline',        // 'offline' | 'unauth' | 'ok'
  providers: EMBEDDED_PROVIDERS.slice(),
  integrations: [],
  events: [],
  apiKeys: [],
  eventFilter: '',
  canManage: true,          // servidor: admin/gerente alteram integrações e chaves
  ready: false,
  busy: {}                  // id -> true durante testes
};

function providerByKey(key) {
  for (var i = 0; i < S.providers.length; i++) if (S.providers[i].key === key) return S.providers[i];
  return null;
}
function providerName(key) { var p = providerByKey(key); return p ? p.name : key; }

/* Mescla o esquema vindo do servidor com as dicas de interface embutidas. */
function mergeProviders(server) {
  if (!Array.isArray(server) || !server.length) return EMBEDDED_PROVIDERS.slice();
  return server.map(function (sp) {
    var local = null;
    EMBEDDED_PROVIDERS.forEach(function (lp) { if (lp.key === sp.key) local = lp; });
    var merged = Object.assign({}, local || {}, sp);
    merged.fields = (Array.isArray(sp.fields) ? sp.fields : (local ? local.fields : [])).map(function (f) {
      var lf = null;
      if (local) local.fields.forEach(function (x) { if (x.name === f.name) lf = x; });
      return Object.assign({}, lf || {}, f);
    });
    if (local && local.oauth && !merged.oauth) merged.oauth = local.oauth;
    return merged;
  });
}

/* ---------------------------------------------------------
   Validação
   --------------------------------------------------------- */
function validateField(field, value, opts) {
  opts = opts || {};
  var isEmpty = Array.isArray(value) ? value.length === 0 : String(value == null ? '' : value).trim() === '';
  if (isEmpty) {
    if (field.type === 'secret' && opts.editing) return '';          // vazio = manter atual
    if (field.required) return field.type === 'select' && field.multiple ? 'Selecione pelo menos uma opção em "' + field.label + '".' : 'Preencha o campo "' + field.label + '".';
    return '';
  }
  if (field.type === 'url') {
    var u;
    try { u = new URL(String(value).trim()); } catch (e) { return field.patternMessage || 'Informe uma URL válida.'; }
    if (u.protocol !== 'https:') return 'A URL precisa usar https://.';
  }
  if (field.type === 'select' && field.options && field.options.length) {
    var allowed = field.options.map(function (o) { return typeof o === 'string' ? o : o.value; });
    var vals = Array.isArray(value) ? value : [value];
    for (var i = 0; i < vals.length; i++) if (allowed.indexOf(vals[i]) < 0) return 'Opção inválida em "' + field.label + '".';
  }
  if (field.pattern && !Array.isArray(value)) {
    var re;
    try { re = new RegExp(field.pattern); } catch (e) { re = null; }
    if (re && !re.test(String(value).trim())) return field.patternMessage || 'Formato inválido em "' + field.label + '".';
  }
  return '';
}

/* ---------------------------------------------------------
   Backend de dados: servidor (fetch) e demo (localStorage)
   Mesma interface; todos os métodos retornam Promise.
   --------------------------------------------------------- */
function AuthError(msg) { var e = new Error(msg || 'Não autenticado'); e.name = 'AuthError'; return e; }

function apiFetch(path, opts) {
  opts = opts || {};
  var init = { method: opts.method || 'GET', credentials: 'include', headers: { 'Accept': 'application/json' } };
  // Proteção CSRF do servidor: toda escrita precisa deste header.
  if (init.method !== 'GET') init.headers['X-Requested-With'] = 'OticaFlow';
  if (opts.body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
  return fetch(path, init).then(function (res) {
    if (res.status === 401) throw AuthError();
    return res.text().then(function (txt) {
      var data = null;
      try { data = txt ? JSON.parse(txt) : null; } catch (e) { data = null; }
      if (!res.ok) {
        var d = data && data.detail;
        var msg = typeof d === 'string' ? d : (Array.isArray(d) && d[0] && d[0].msg) ? d[0].msg : 'Erro ' + res.status + ' no servidor';
        var err = new Error(msg); err.status = res.status; throw err;
      }
      return data;
    });
  });
}

var serverBackend = {
  providers: function () { return apiFetch('/api/providers'); },
  me: function () { return apiFetch('/api/auth/me'); },
  list: function () { return apiFetch('/api/integrations'); },
  create: function (p) { return apiFetch('/api/integrations', { method: 'POST', body: p }); },
  update: function (id, p) { return apiFetch('/api/integrations/' + encodeURIComponent(id), { method: 'PATCH', body: p }); },
  remove: function (id) { return apiFetch('/api/integrations/' + encodeURIComponent(id), { method: 'DELETE' }); },
  test: function (id) { return apiFetch('/api/integrations/' + encodeURIComponent(id) + '/test', { method: 'POST' }); },
  events: function (provider) {
    var qs = '?limit=50' + (provider ? '&provider=' + encodeURIComponent(provider) : '');
    return apiFetch('/api/integration-events' + qs);
  },
  apiKeys: function () { return apiFetch('/api/apikeys'); },
  createKey: function (p) { return apiFetch('/api/apikeys', { method: 'POST', body: p }); },
  revokeKey: function (id) { return apiFetch('/api/apikeys/' + encodeURIComponent(id), { method: 'DELETE' }); },
  googleConnect: function (integrationId) {
    var url = '/api/oauth/google/start' + (integrationId ? '?integrationId=' + encodeURIComponent(integrationId) : '');
    window.location.href = url;
    return new Promise(function () { /* página vai redirecionar */ });
  }
};

/* Modo demo: guarda SOMENTE metadados. Segredos nunca são persistidos. */
function demoLoad() {
  var raw = null;
  try { raw = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch (e) { raw = null; }
  if (!raw || typeof raw !== 'object') raw = {};
  return {
    integrations: Array.isArray(raw.integrations) ? raw.integrations : [],
    events: Array.isArray(raw.events) ? raw.events : [],
    apiKeys: Array.isArray(raw.apiKeys) ? raw.apiKeys : []
  };
}
function demoSave(db) {
  try { localStorage.setItem(LS_KEY, JSON.stringify({ version: 1, integrations: db.integrations, events: db.events.slice(0, 200), apiKeys: db.apiKeys })); }
  catch (e) { notify('Não foi possível salvar as integrações neste navegador.', 'error'); }
}
function demoPublic(rec) {
  // Remove marcadores internos antes de expor.
  var out = Object.assign({}, rec);
  delete out.demoFlags;
  out.config = Object.assign({}, rec.config || {});
  out.secretsMasked = Object.assign({}, rec.secretsMasked || {});
  return out;
}
function demoLog(db, ev) {
  db.events.unshift(Object.assign({ id: uid('ev'), at: nowIso() }, ev));
  if (db.events.length > 200) db.events.length = 200;
}
function splitPayload(provider, config, secrets) {
  // Garante que nada marcado como segredo vá para config.
  var p = providerByKey(provider) || { fields: [] };
  var cfg = {}, sec = {};
  p.fields.forEach(function (f) {
    if (f.type === 'secret') { if (secrets && secrets[f.name] != null) sec[f.name] = secrets[f.name]; }
    else if (config && config[f.name] !== undefined) cfg[f.name] = config[f.name];
  });
  if (config && config.oauthConnected) { cfg.oauthConnected = true; cfg.oauthAccount = config.oauthAccount || ''; }
  return { config: cfg, secrets: sec };
}
function suspiciousSecret(v) { return /erro|invalid/i.test(String(v || '')); }

var demoBackend = {
  providers: function () { return Promise.resolve(EMBEDDED_PROVIDERS.slice()); },
  list: function () { return Promise.resolve(demoLoad().integrations.map(demoPublic)); },
  create: function (p) {
    var db = demoLoad();
    var parts = splitPayload(p.provider, p.config, p.secrets);
    var masked = {}, flags = { secretSuspicious: false };
    Object.keys(parts.secrets).forEach(function (k) {
      var v = String(parts.secrets[k] || '');
      if (!v) return;
      masked[k] = maskSecret(v);
      if (suspiciousSecret(v)) flags.secretSuspicious = true;
    });
    var rec = {
      id: uid('int'), provider: p.provider, name: String(p.name || providerName(p.provider)).slice(0, 80),
      status: 'pending', config: parts.config, secretsMasked: masked,
      lastTestAt: null, lastError: null, createdAt: nowIso(), updatedAt: nowIso(), demoFlags: flags
    };
    db.integrations.push(rec);
    demoLog(db, { provider: rec.provider, integrationId: rec.id, type: 'config', status: 'ok', summary: 'Integração "' + rec.name + '" criada (pendente de teste).' });
    demoSave(db);
    return Promise.resolve(demoPublic(rec));
  },
  update: function (id, p) {
    var db = demoLoad();
    var rec = db.integrations.filter(function (r) { return r.id === id; })[0];
    if (!rec) return Promise.reject(new Error('Integração não encontrada.'));
    var parts = splitPayload(rec.provider, p.config || {}, p.secrets || {});
    if (p.name != null) rec.name = String(p.name).slice(0, 80) || rec.name;
    if (p.config) rec.config = Object.assign({}, rec.config, parts.config);
    rec.demoFlags = rec.demoFlags || { secretSuspicious: false };
    var changedSecret = false;
    Object.keys(parts.secrets).forEach(function (k) {
      var v = String(parts.secrets[k] || '');
      if (!v) return;                              // vazio mantém o atual
      rec.secretsMasked[k] = maskSecret(v);
      changedSecret = true;
      rec.demoFlags['s_' + k] = suspiciousSecret(v);
    });
    if (changedSecret) {
      rec.demoFlags.secretSuspicious = Object.keys(rec.demoFlags).some(function (k) { return k.indexOf('s_') === 0 && rec.demoFlags[k]; });
    }
    rec.status = 'pending'; rec.lastError = null; rec.updatedAt = nowIso();
    demoLog(db, { provider: rec.provider, integrationId: rec.id, type: 'config', status: 'ok', summary: 'Integração "' + rec.name + '" atualizada.' });
    demoSave(db);
    return Promise.resolve(demoPublic(rec));
  },
  remove: function (id) {
    var db = demoLoad();
    var rec = db.integrations.filter(function (r) { return r.id === id; })[0];
    db.integrations = db.integrations.filter(function (r) { return r.id !== id; });
    if (rec) demoLog(db, { provider: rec.provider, integrationId: rec.id, type: 'config', status: 'ok', summary: 'Integração "' + rec.name + '" removida.' });
    demoSave(db);
    return Promise.resolve({ ok: true });
  },
  test: function (id) {
    var started = Date.now();
    return sleep(DEMO_TEST_DELAY).then(function () {
      var db = demoLoad();
      var rec = db.integrations.filter(function (r) { return r.id === id; })[0];
      if (!rec) throw new Error('Integração não encontrada.');
      var p = providerByKey(rec.provider) || { fields: [] };
      var problem = '';
      p.fields.forEach(function (f) {
        if (problem) return;
        if (f.type === 'secret') { if (f.required && !rec.secretsMasked[f.name]) problem = 'Segredo "' + f.label + '" não configurado.'; return; }
        var err = validateField(f, rec.config[f.name]);
        if (err) problem = err;
      });
      if (!problem && rec.demoFlags && rec.demoFlags.secretSuspicious) problem = DEMO_ERRORS[rec.provider] || 'Credencial recusada pelo provedor.';
      if (!problem && p.oauth && !rec.config.oauthConnected) problem = 'Conecte a conta Google antes de testar.';
      var ok = !problem;
      rec.status = ok ? 'connected' : 'error';
      rec.lastTestAt = nowIso();
      rec.lastError = ok ? null : problem;
      rec.updatedAt = nowIso();
      var latency = Date.now() - started;
      var detail = ok ? (DEMO_OK[rec.provider] || 'Conexão estabelecida.') + ' (simulação)' : problem;
      demoLog(db, { provider: rec.provider, integrationId: rec.id, type: 'test', status: ok ? 'ok' : 'error', summary: (ok ? 'Teste OK: ' : 'Teste falhou: ') + detail });
      demoSave(db);
      return { ok: ok, latencyMs: latency, detail: detail, integration: demoPublic(rec) };
    });
  },
  events: function (provider) {
    var evs = demoLoad().events;
    if (provider) evs = evs.filter(function (e) { return e.provider === provider; });
    return Promise.resolve(evs.slice(0, 50));
  },
  apiKeys: function () { return Promise.resolve(demoLoad().apiKeys.slice()); },
  createKey: function (p) {
    var db = demoLoad();
    var key = 'of_demo_' + randomToken(32);
    var rec = { id: uid('key'), name: String(p.name || 'Chave sem nome').slice(0, 60), prefix: key.slice(0, 12), scopes: Array.isArray(p.scopes) ? p.scopes : [], createdAt: nowIso(), lastUsedAt: null };
    db.apiKeys.unshift(rec);                         // só metadados; a chave em si não é guardada
    demoLog(db, { provider: 'apikey', integrationId: null, type: 'config', status: 'ok', summary: 'Chave de API "' + rec.name + '" gerada (' + rec.prefix + '…).' });
    demoSave(db);
    return Promise.resolve(Object.assign({}, rec, { key: key }));
  },
  revokeKey: function (id) {
    var db = demoLoad();
    var rec = db.apiKeys.filter(function (k) { return k.id === id; })[0];
    db.apiKeys = db.apiKeys.filter(function (k) { return k.id !== id; });
    if (rec) demoLog(db, { provider: 'apikey', integrationId: null, type: 'config', status: 'ok', summary: 'Chave de API "' + rec.name + '" revogada.' });
    demoSave(db);
    return Promise.resolve({ ok: true });
  },
  googleConnect: function () {
    return sleep(DEMO_TEST_DELAY).then(function () { return { oauthConnected: true, oauthAccount: 'loja.demo@gmail.com' }; });
  }
};

function backend() { return S.mode === 'server' ? serverBackend : demoBackend; }

/* Executa uma operação; se o servidor responder 401, cai para o modo demo. */
function run(method, args) {
  var b = backend();
  return b[method].apply(b, args || []).catch(function (err) {
    if (err && err.name === 'AuthError' && S.mode === 'server') {
      S.mode = 'demo'; S.reason = 'unauth';
      notify('Entre no servidor para gerenciar integrações reais. Usando o modo demo.', 'info');
      return reloadAll().then(function () { throw err; });
    }
    throw err;
  });
}

/* ---------------------------------------------------------
   Detecção do servidor
   --------------------------------------------------------- */
function detectServer() {
  if (location.protocol === 'file:' || typeof fetch !== 'function') return Promise.resolve({ ok: false });
  var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, HEALTH_TIMEOUT);
  return fetch('/api/health', { credentials: 'include', headers: { 'Accept': 'application/json' }, signal: ctrl ? ctrl.signal : undefined, cache: 'no-store' })
    .then(function (res) {
      if (!res.ok) return { ok: false };
      return res.json().then(function (j) { return { ok: !!(j && j.ok), auth: !!(j && j.auth), version: j && j.version }; }, function () { return { ok: false }; });
    })
    .catch(function () { return { ok: false }; })
    .then(function (r) { clearTimeout(timer); return r; });
}

function reloadAll() {
  var b = backend();
  return Promise.all([
    b.list().catch(function (e) { if (e && e.name === 'AuthError') throw e; return S.integrations; }),
    b.events(S.eventFilter).catch(function (e) { if (e && e.name === 'AuthError') throw e; return []; }),
    // Chaves de API exigem administrador ou gerente: atendente nem faz a requisição.
    (S.mode === 'server' && !S.canManage ? Promise.resolve([]) : b.apiKeys()).catch(function (e) { if (e && e.name === 'AuthError') throw e; return []; })
  ]).then(function (r) {
    S.integrations = Array.isArray(r[0]) ? r[0] : [];
    S.events = Array.isArray(r[1]) ? r[1] : [];
    S.apiKeys = Array.isArray(r[2]) ? r[2] : [];
    render();
    if (S.ready) emitChanged();     // no carregamento inicial, init() dispara uma única vez
  }, function (err) {
    if (err && err.name === 'AuthError' && S.mode === 'server') {
      S.mode = 'demo'; S.reason = 'unauth';
      return reloadAll();
    }
    render();
  });
}
function reloadEvents() {
  return run('events', [S.eventFilter]).then(function (evs) { S.events = Array.isArray(evs) ? evs : []; renderEvents(); }, function () { /* já tratado */ });
}

function emitChanged() {
  try {
    window.dispatchEvent(new CustomEvent(CHANGED_EVENT, { detail: { mode: S.mode, integrations: publicList() } }));
  } catch (e) { /* navegadores muito antigos */ }
}
function publicList() {
  return S.integrations.map(function (i) {
    return { id: i.id, provider: i.provider, name: i.name, status: i.status, config: Object.assign({}, i.config), secretsMasked: Object.assign({}, i.secretsMasked), lastTestAt: i.lastTestAt, lastError: i.lastError, createdAt: i.createdAt, updatedAt: i.updatedAt };
  });
}
function upsertLocal(integ) {
  if (!integ || !integ.id) return;
  var found = false;
  S.integrations = S.integrations.map(function (i) { if (i.id === integ.id) { found = true; return integ; } return i; });
  if (!found) S.integrations.push(integ);
}

/* ---------------------------------------------------------
   Navegação: item de menu + seção da view
   --------------------------------------------------------- */
var PLUG_SVG = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 2v6M15 2v6"/><path d="M6 8h12v4a6 6 0 0 1-12 0V8Z"/><path d="M12 18v4"/></svg>';
var navBtn = null, section = null;

function injectNav() {
  if (q('.nav-item[data-view="' + VIEW + '"]')) { navBtn = q('.nav-item[data-view="' + VIEW + '"]'); return; }
  navBtn = document.createElement('button');
  navBtn.type = 'button';
  navBtn.className = 'nav-item';
  navBtn.setAttribute('data-view', VIEW);
  navBtn.innerHTML = PLUG_SVG + '<span>Integrações</span><em class="nav-count integ-nav-count hidden" id="navIntegrationsCount" aria-label="integrações com erro"></em>';
  var settings = q('.nav-item[data-view="settings"]');
  if (settings && settings.parentNode) settings.parentNode.insertBefore(navBtn, settings.nextSibling);
  else {
    var nav = q('.side-nav');
    if (nav) nav.appendChild(navBtn); else return;
  }
  navBtn.addEventListener('click', function (e) {
    // main.js também liga a navegação pelos .nav-item; evitamos duplicar.
    e.stopImmediatePropagation();
    open();
  });
}

function injectSection() {
  section = q('#view-' + VIEW);
  if (section) return;
  var main = q('main.content') || q('.content') || q('main');
  if (!main) return;
  section = document.createElement('section');
  section.className = 'view';
  section.id = 'view-' + VIEW;
  section.setAttribute('aria-labelledby', 'integTitle');
  section.innerHTML = [
    '<div class="page-head">',
    '  <div><span class="eyebrow">CONEXÕES</span><h1 id="integTitle">Integrações</h1><p>Conecte WhatsApp, SMS, Google e pagamentos para que os disparos saiam de verdade.</p></div>',
    '  <div class="head-actions integ-head-actions">',
    '    <span class="badge integ-mode" id="integMode" role="status" aria-live="polite"></span>',
    '    <button class="btn btn-primary" type="button" id="integAddBtn">' + icon('plus') + ' Adicionar integração</button>',
    '  </div>',
    '</div>',
    '<div class="integ-notice hidden" id="integNotice" role="status" aria-live="polite"></div>',
    '<div class="integ-summary" id="integSummary" aria-live="polite"></div>',
    '<div class="integ-grid" id="integGrid"></div>',
    '<div class="card integ-panel" id="integKeysCard">',
    '  <div class="card-head"><div><h3 id="integKeysTitle">Chaves de API do ÓticaFlow</h3><p>Para sistemas externos consultarem clientes e criarem disparos. A chave completa aparece uma única vez.</p></div></div>',
    '  <form class="integ-keyform" id="integKeyForm" novalidate>',
    '    <label class="field"><span>Nome da chave</span><input name="name" id="integKeyName" maxlength="60" placeholder="Ex.: ERP da loja" required /></label>',
    '    <fieldset class="integ-scopes"><legend>Permissões</legend>' + API_SCOPES.map(function (s, i) {
      return '<label class="integ-check"><input type="checkbox" name="scopes" value="' + esc(s.value) + '"' + (i === 0 ? ' checked' : '') + ' /><span>' + esc(s.label) + ' <code>' + esc(s.value) + '</code></span></label>';
    }).join('') + '</fieldset>',
    '    <div class="integ-keyform-actions"><button class="btn btn-soft" type="submit">' + icon('plus') + ' Gerar chave</button></div>',
    '    <p class="integ-field-error" id="integKeyError" role="alert"></p>',
    '  </form>',
    '  <div class="integ-table-wrap"><table class="integ-table" aria-labelledby="integKeysTitle"><thead><tr><th scope="col">Nome</th><th scope="col">Prefixo</th><th scope="col">Permissões</th><th scope="col">Criada</th><th scope="col">Último uso</th><th scope="col"><span class="visually-hidden">Ações</span></th></tr></thead><tbody id="integKeysBody"></tbody></table></div>',
    '</div>',
    '<div class="card integ-panel" id="integEventsCard">',
    '  <div class="card-head"><div><h3 id="integEventsTitle">Log de eventos</h3><p>Testes, envios, webhooks recebidos e alterações de configuração.</p></div>',
    '    <div class="integ-events-tools"><label class="select-wrap">' + icon('filter') + '<span class="visually-hidden">Filtrar por provedor</span><select id="integEventFilter"></select></label>',
    '    <button class="icon-btn" type="button" id="integEventsRefresh" aria-label="Atualizar log de eventos" title="Atualizar">' + icon('refresh') + '</button></div></div>',
    '  <div class="integ-table-wrap"><table class="integ-table" aria-labelledby="integEventsTitle"><thead><tr><th scope="col">Quando</th><th scope="col">Provedor</th><th scope="col">Tipo</th><th scope="col">Status</th><th scope="col">Resumo</th></tr></thead><tbody id="integEventsBody"></tbody></table></div>',
    '</div>'
  ].join('');
  main.appendChild(section);
  bindSectionEvents();
}

function setCrumb() {
  var crumb = q('#crumb');
  if (crumb && crumb.textContent !== 'Integrações') crumb.textContent = 'Integrações';
}

function isActive() { return !!(section && section.classList.contains('active')); }

function manualShow() {
  qa('.view').forEach(function (v) { v.classList.toggle('active', v === section); });
  qa('.nav-item').forEach(function (n) { n.classList.toggle('active', n.getAttribute('data-view') === VIEW); });
  var sb = q('#sidebar'), ov = q('#sidebarOverlay');
  if (sb) sb.classList.remove('open');
  if (ov) ov.classList.remove('show');
  if (location.hash.slice(1) !== VIEW) history.replaceState(null, '', '#' + VIEW);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function open() {
  if (!section) return;
  var sv = typeof hooks.switchView === 'function' ? hooks.switchView : window.switchView;
  if (typeof sv === 'function') {
    try { sv(VIEW); } catch (e) { manualShow(); }
    if (!isActive()) manualShow();      // switchView antigo sem suporte à view
  } else manualShow();
  setCrumb();
  qa('.nav-item').forEach(function (n) { n.classList.toggle('active', n.getAttribute('data-view') === VIEW); });
  if (S.ready) reloadEvents();
}

function watchActivation() {
  if (!section || typeof MutationObserver !== 'function') return;
  var wasActive = isActive();
  new MutationObserver(function () {
    var act = isActive();
    if (act) setCrumb();
    if (act && !wasActive && S.ready) reloadEvents();
    wasActive = act;
  }).observe(section, { attributes: true, attributeFilter: ['class'] });
  var crumb = q('#crumb');
  if (crumb) {
    // switchView (main.js) pode reescrever o breadcrumb depois de ativar a view.
    new MutationObserver(function () { if (isActive()) setCrumb(); }).observe(crumb, { childList: true, characterData: true, subtree: true });
  }
}

/* ---------------------------------------------------------
   Renderização
   --------------------------------------------------------- */
function rememberFocus() {
  var a = document.activeElement;
  return a && section && section.contains(a) ? a.getAttribute('data-fkey') : null;
}
function restoreFocus(key) {
  if (!key) return;
  var el = section.querySelector('[data-fkey="' + key.replace(/"/g, '') + '"]');
  if (el && !el.disabled) el.focus();
}

function render() {
  if (!section) return;
  var fk = rememberFocus();
  var manage = S.mode !== 'server' || S.canManage;
  var keysCard = q('#integKeysCard', section), addBtn = q('#integAddBtn', section);
  if (keysCard) keysCard.classList.toggle('hidden', !manage);
  if (addBtn) addBtn.classList.toggle('hidden', !manage);
  renderMode();
  renderSummary();
  renderGrid();
  renderKeys();
  renderEventFilter();
  renderEvents();
  renderNavCount();
  restoreFocus(fk);
}

function renderMode() {
  var badge = q('#integMode'), notice = q('#integNotice');
  if (!badge) return;
  if (S.mode === 'server') {
    badge.className = 'badge badge-success integ-mode';
    badge.innerHTML = icon('check-circle') + ' Servidor conectado';
  } else {
    badge.className = 'badge badge-purple integ-mode';
    badge.innerHTML = icon('sparkles') + ' Modo demo';
  }
  if (S.mode === 'demo') {
    var msg = S.reason === 'unauth'
      ? '<strong>Entre no servidor para gerenciar integrações reais.</strong> O servidor está disponível, mas não há sessão ativa — usando o modo demo.'
      : '<strong>Modo demo:</strong> nenhum servidor do ÓticaFlow foi encontrado. Os testes de conexão são simulados e apenas metadados (sem segredos) ficam salvos neste navegador.';
    notice.innerHTML = icon('info') + '<p>' + msg + '</p>';
    notice.classList.remove('hidden');
  } else {
    notice.classList.add('hidden');
    notice.innerHTML = '';
  }
}

function renderSummary() {
  var el = q('#integSummary');
  if (!el) return;
  var chans = [['whatsapp', 'WhatsApp'], ['sms', 'SMS'], ['google', 'Google'], ['payments', 'Pagamentos']];
  el.innerHTML = chans.map(function (c) {
    var on = isConnected(c[0]);
    return '<span class="integ-chip ' + (on ? 'on' : '') + '"><span class="integ-dot" aria-hidden="true"></span>' + esc(c[1]) + ': <strong>' + (on ? 'ativo' : 'inativo') + '</strong></span>';
  }).join('');
}

function statusBadge(status) {
  var s = STATUS_INFO[status] || STATUS_INFO.none;
  return '<span class="badge ' + s.badge + '">' + icon(s.icon) + ' ' + esc(s.label) + '</span>';
}

function renderGrid() {
  var grid = q('#integGrid');
  if (!grid) return;
  grid.innerHTML = S.providers.map(function (p) {
    var style = PROVIDER_STYLE[p.key] || { icon: 'link', tone: 'hook' };
    var items = S.integrations.filter(function (i) { return i.provider === p.key; });
    var overall = items.some(function (i) { return i.status === 'connected'; }) ? 'connected'
      : items.some(function (i) { return i.status === 'error'; }) ? 'error'
      : items.length ? 'pending' : 'none';
    var body;
    if (!items.length) {
      body = '<p class="integ-empty">Nenhuma conta conectada.</p>' +
        '<div class="integ-actions"><button class="btn btn-primary btn-sm" type="button" data-act="configure" data-provider="' + esc(p.key) + '" data-fkey="cfg-' + esc(p.key) + '">' + icon('settings') + ' Configurar</button></div>';
    } else {
      body = items.map(function (i) {
        var busy = !!S.busy[i.id];
        var masked = Object.keys(i.secretsMasked || {}).map(function (k) {
          var f = (p.fields || []).filter(function (x) { return x.name === k; })[0];
          return '<li><span>' + esc(f ? f.label : k) + '</span><code>' + esc(i.secretsMasked[k]) + '</code></li>';
        }).join('');
        return '<div class="integ-item" data-id="' + esc(i.id) + '">' +
          '<div class="integ-item-top"><strong>' + esc(i.name) + '</strong><span class="integ-status" aria-live="polite">' + (busy ? '<span class="badge badge-info">' + icon('refresh', 'integ-spin') + ' Testando…</span>' : statusBadge(i.status)) + '</span></div>' +
          '<p class="integ-meta">Último teste: <span>' + esc(fmtRelative(i.lastTestAt)) + '</span>' + (i.config && i.config.oauthConnected ? ' · Google: <span>' + esc(i.config.oauthAccount || 'conectado') + '</span>' : '') + '</p>' +
          (i.lastError ? '<p class="integ-error" role="note">' + icon('alert') + '<span>' + esc(i.lastError) + '</span></p>' : '') +
          (masked ? '<ul class="integ-masked" aria-label="Segredos mascarados">' + masked + '</ul>' : '') +
          '<div class="integ-actions">' +
          '<button class="btn btn-soft btn-sm" type="button" data-act="test" data-id="' + esc(i.id) + '" data-fkey="test-' + esc(i.id) + '"' + (busy ? ' disabled' : '') + '>' + icon('activity') + ' Testar</button>' +
          '<button class="btn btn-ghost btn-sm" type="button" data-act="edit" data-id="' + esc(i.id) + '" data-fkey="edit-' + esc(i.id) + '">' + icon('edit') + ' Editar</button>' +
          '<button class="btn btn-ghost btn-sm danger" type="button" data-act="remove" data-id="' + esc(i.id) + '" data-fkey="rm-' + esc(i.id) + '">' + icon('trash') + ' Remover</button>' +
          '</div></div>';
      }).join('');
    }
    return '<article class="card integ-card status-' + overall + '" data-provider="' + esc(p.key) + '" aria-labelledby="integCard-' + esc(p.key) + '">' +
      '<div class="integ-card-head"><span class="integration-icon integ-tone-' + esc(style.tone) + '">' + icon(style.icon) + '</span>' +
      '<div class="integ-card-title"><h3 id="integCard-' + esc(p.key) + '">' + esc(p.name) + '</h3><small>' + esc(CATEGORY_LABELS[p.category] || p.category || '') + '</small></div>' +
      '<span class="integ-overall" aria-live="polite">' + statusBadge(overall) + '</span></div>' +
      '<p class="integ-desc">' + esc(p.description || '') + '</p>' +
      body +
      '</article>';
  }).join('');
}

function renderNavCount() {
  var el = q('#navIntegrationsCount');
  if (!el) return;
  var errs = S.integrations.filter(function (i) { return i.status === 'error'; }).length;
  el.textContent = String(errs);
  el.classList.toggle('hidden', !errs);
  el.classList.toggle('danger', !!errs);
}

function renderKeys() {
  var body = q('#integKeysBody');
  if (!body) return;
  if (!S.apiKeys.length) {
    body.innerHTML = '<tr class="integ-empty-row"><td colspan="6">Nenhuma chave de API gerada.</td></tr>';
    return;
  }
  body.innerHTML = S.apiKeys.map(function (k) {
    return '<tr>' +
      '<td data-label="Nome"><strong>' + esc(k.name) + '</strong></td>' +
      '<td data-label="Prefixo"><code>' + esc(k.prefix) + '…</code></td>' +
      '<td data-label="Permissões">' + (Array.isArray(k.scopes) && k.scopes.length ? k.scopes.map(function (s) { return '<code>' + esc(s) + '</code>'; }).join(' ') : '—') + '</td>' +
      '<td data-label="Criada">' + esc(fmtDateTime(k.createdAt)) + '</td>' +
      '<td data-label="Último uso">' + esc(k.lastUsedAt ? fmtDateTime(k.lastUsedAt) : 'nunca') + '</td>' +
      '<td class="integ-td-actions"><button class="btn btn-ghost btn-sm danger" type="button" data-act="revoke-key" data-id="' + esc(k.id) + '" data-fkey="revoke-' + esc(k.id) + '">' + icon('trash') + ' Revogar</button></td>' +
      '</tr>';
  }).join('');
}

function renderEventFilter() {
  var sel = q('#integEventFilter');
  if (!sel) return;
  var opts = [['', 'Todos os provedores']].concat(S.providers.map(function (p) { return [p.key, p.name]; })).concat([['apikey', 'Chaves de API']]);
  sel.innerHTML = opts.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (o[0] === S.eventFilter ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('');
}

function renderEvents() {
  var body = q('#integEventsBody');
  if (!body) return;
  var evs = S.events.filter(function (e) { return !S.eventFilter || e.provider === S.eventFilter; });
  if (!evs.length) {
    body.innerHTML = '<tr class="integ-empty-row"><td colspan="5">Nenhum evento registrado' + (S.eventFilter ? ' para este provedor' : '') + '.</td></tr>';
    return;
  }
  body.innerHTML = evs.map(function (e) {
    var ok = e.status === 'ok';
    return '<tr>' +
      '<td data-label="Quando">' + esc(fmtDateTime(e.at)) + '</td>' +
      '<td data-label="Provedor">' + esc(e.provider === 'apikey' ? 'Chaves de API' : providerName(e.provider)) + '</td>' +
      '<td data-label="Tipo">' + esc(EVENT_TYPES[e.type] || e.type || '—') + '</td>' +
      '<td data-label="Status"><span class="badge ' + (ok ? 'badge-success' : 'badge-danger') + '">' + (ok ? 'OK' : 'Erro') + '</span></td>' +
      '<td data-label="Resumo" class="integ-td-summary">' + esc(e.summary || '') + '</td>' +
      '</tr>';
  }).join('');
}

/* ---------------------------------------------------------
   Ações
   --------------------------------------------------------- */
function findIntegration(id) { return S.integrations.filter(function (i) { return i.id === id; })[0] || null; }

function testIntegration(id) {
  var integ = findIntegration(id);
  if (!integ || S.busy[id]) return Promise.resolve();
  S.busy[id] = true;
  renderGrid();
  return run('test', [id]).then(function (res) {
    delete S.busy[id];
    if (res && res.integration) upsertLocal(res.integration);
    var ok = !!(res && res.ok);
    var lat = res && res.latencyMs != null ? ' (' + res.latencyMs + ' ms)' : '';
    notify((ok ? 'Conectado: ' : 'Falha no teste: ') + ((res && res.detail) || '') + lat, ok ? 'success' : 'error');
    render();
    emitChanged();
    return reloadEvents();
  }, function (err) {
    delete S.busy[id];
    render();
    if (!err || err.name !== 'AuthError') notify('Não foi possível testar: ' + ((err && err.message) || 'erro desconhecido'), 'error');
  });
}

function removeIntegration(id) {
  return run('remove', [id]).then(function () {
    S.integrations = S.integrations.filter(function (i) { return i.id !== id; });
    notify('Integração removida', 'info');
    render(); emitChanged();
    return reloadEvents();
  }, function (err) {
    if (!err || err.name !== 'AuthError') notify('Não foi possível remover: ' + ((err && err.message) || ''), 'error');
  });
}

function bindSectionEvents() {
  q('#integAddBtn', section).addEventListener('click', function () { openWizard(); });
  section.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-act]');
    if (!btn || !section.contains(btn)) return;
    var act = btn.getAttribute('data-act'), id = btn.getAttribute('data-id');
    if (act === 'configure') openWizard({ provider: btn.getAttribute('data-provider') });
    else if (act === 'test') testIntegration(id);
    else if (act === 'edit') { var it = findIntegration(id); if (it) openWizard({ provider: it.provider, integration: it }); }
    else if (act === 'remove') { var r = findIntegration(id); if (r) openConfirm('Remover integração', 'Remover "' + r.name + '" (' + providerName(r.provider) + ')? Os disparos por este canal deixarão de funcionar.', 'Remover', function () { return removeIntegration(id); }); }
    else if (act === 'revoke-key') {
      var k = S.apiKeys.filter(function (x) { return x.id === id; })[0];
      if (k) openConfirm('Revogar chave de API', 'Revogar a chave "' + k.name + '" (' + k.prefix + '…)? Sistemas que a usam perderão o acesso imediatamente.', 'Revogar', function () {
        return run('revokeKey', [id]).then(function () {
          S.apiKeys = S.apiKeys.filter(function (x) { return x.id !== id; });
          renderKeys(); notify('Chave revogada', 'info'); return reloadEvents();
        }, function (err) { if (!err || err.name !== 'AuthError') notify('Não foi possível revogar: ' + ((err && err.message) || ''), 'error'); });
      });
    }
  });
  q('#integEventFilter', section).addEventListener('change', function (e) { S.eventFilter = e.target.value; renderEvents(); reloadEvents(); });
  q('#integEventsRefresh', section).addEventListener('click', function () { reloadEvents().then(function () { notify('Log atualizado', 'info'); }); });
  q('#integKeyForm', section).addEventListener('submit', function (e) {
    e.preventDefault();
    var form = e.target, nameInput = q('#integKeyName', form), errEl = q('#integKeyError', form);
    var name = nameInput.value.trim();
    var scopes = qa('input[name="scopes"]:checked', form).map(function (c) { return c.value; });
    var msg = !name ? 'Dê um nome para identificar a chave.' : !scopes.length ? 'Selecione pelo menos uma permissão.' : '';
    errEl.textContent = msg;
    nameInput.setAttribute('aria-invalid', !name ? 'true' : 'false');
    if (msg) { (name ? q('input[name="scopes"]', form) : nameInput).focus(); return; }
    run('createKey', [{ name: name, scopes: scopes }]).then(function (res) {
      var fullKey = res && res.key;
      var meta = Object.assign({}, res); delete meta.key;
      S.apiKeys = [meta].concat(S.apiKeys.filter(function (k) { return k.id !== meta.id; }));
      form.reset(); qa('input[name="scopes"]', form)[0].checked = true;
      renderKeys(); reloadEvents();
      if (fullKey) openKeyReveal(meta, fullKey);
      fullKey = null; res = null;
    }, function (err) { if (!err || err.name !== 'AuthError') errEl.textContent = 'Não foi possível gerar a chave: ' + ((err && err.message) || ''); });
  });
}

/* ---------------------------------------------------------
   Modal (independente dos modais do main.js)
   --------------------------------------------------------- */
var M = { backdrop: null, dialog: null, lastFocus: null, state: null };

function ensureModal() {
  if (M.backdrop) return;
  M.backdrop = document.createElement('div');
  M.backdrop.className = 'integ-backdrop';
  M.backdrop.id = 'integBackdrop';
  M.backdrop.innerHTML = '<div class="integ-dialog" id="integDialog" role="dialog" aria-modal="true" aria-labelledby="integDialogTitle" aria-describedby="integDialogDesc" tabindex="-1"></div>';
  document.body.appendChild(M.backdrop);
  M.dialog = q('#integDialog', M.backdrop);
  M.backdrop.addEventListener('mousedown', function (e) { if (e.target === M.backdrop) closeModal(); });
  M.dialog.addEventListener('keydown', trapFocus);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && isModalOpen()) { e.preventDefault(); closeModal(); }
  });
}
function isModalOpen() { return !!(M.backdrop && M.backdrop.classList.contains('open')); }
function focusables() {
  return qa('button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])', M.dialog)
    .filter(function (el) { return el.offsetParent !== null || el === document.activeElement; });
}
function trapFocus(e) {
  if (e.key !== 'Tab') return;
  var f = focusables();
  if (!f.length) { e.preventDefault(); return; }
  var first = f[0], last = f[f.length - 1];
  if (e.shiftKey && (document.activeElement === first || document.activeElement === M.dialog)) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}
function showModal(html, focusSel) {
  ensureModal();
  if (!isModalOpen()) M.lastFocus = document.activeElement;
  M.dialog.innerHTML = html;
  M.backdrop.classList.add('open');
  document.documentElement.classList.add('integ-modal-open');
  qa('[data-integ-close]', M.dialog).forEach(function (b) { b.addEventListener('click', closeModal); });
  setTimeout(function () {
    var t = (focusSel && q(focusSel, M.dialog)) || q('input:not([type="hidden"]):not([readonly]), select, textarea, button:not([data-integ-close])', M.dialog) || M.dialog;
    t.focus();
  }, 30);
}
function closeModal() {
  if (!M.backdrop) return;
  M.backdrop.classList.remove('open');
  document.documentElement.classList.remove('integ-modal-open');
  M.dialog.innerHTML = '';                  // descarta valores digitados (inclusive segredos)
  M.state = null;
  var lf = M.lastFocus; M.lastFocus = null;
  if (lf && document.contains(lf) && lf.focus) lf.focus();
  else if (section) { var b = q('#integAddBtn', section); if (b) b.focus(); }
}
function modalHead(eyebrow, title, desc) {
  return '<div class="modal-head"><div><span class="eyebrow">' + esc(eyebrow) + '</span><h2 id="integDialogTitle">' + esc(title) + '</h2><p id="integDialogDesc">' + desc + '</p></div>' +
    '<button class="icon-btn" type="button" data-integ-close aria-label="Fechar janela">' + icon('x') + '</button></div>';
}

function openConfirm(title, text, okLabel, onOk) {
  showModal(modalHead('CONFIRMAÇÃO', title, esc(text)) +
    '<div class="modal-body"><div class="modal-foot"><button class="btn btn-ghost" type="button" data-integ-close>Cancelar</button>' +
    '<button class="btn btn-primary integ-btn-danger" type="button" id="integConfirmOk">' + icon('trash') + ' ' + esc(okLabel) + '</button></div></div>', '#integConfirmOk');
  q('#integConfirmOk', M.dialog).addEventListener('click', function (e) {
    e.currentTarget.disabled = true;
    Promise.resolve(onOk()).then(closeModal, closeModal);
  });
}

function openKeyReveal(meta, fullKey) {
  showModal(modalHead('CHAVE DE API', 'Chave gerada', 'Copie agora: por segurança, <strong>esta é a única vez</strong> que a chave completa é exibida.') +
    '<div class="modal-body">' +
    '<div class="field"><span id="integKeyRevealLabel">Chave "' + esc(meta.name) + '"</span>' +
    '<div class="inline-field"><input type="text" readonly id="integKeyReveal" class="integ-mono" aria-labelledby="integKeyRevealLabel" value="' + esc(fullKey) + '" />' +
    '<button class="btn btn-soft" type="button" id="integKeyCopy">' + icon('copy') + ' Copiar</button></div></div>' +
    '<div class="sim-note">' + icon('alert') + '<p>Guarde a chave num cofre de senhas. Na lista só aparecerá o prefixo <code>' + esc(meta.prefix) + '…</code>. Se perder, revogue e gere outra.</p></div>' +
    '<div class="modal-foot"><button class="btn btn-primary" type="button" data-integ-close>' + icon('check') + ' Já copiei, fechar</button></div></div>', '#integKeyCopy');
  q('#integKeyCopy', M.dialog).addEventListener('click', function () {
    var inp = q('#integKeyReveal', M.dialog); inp.select();
    copyToClipboard(inp.value, 'Chave copiada');
  });
}

/* ----- Assistente "Adicionar integração" ----- */
function openWizard(opts) {
  opts = opts || {};
  M.state = { provider: opts.provider || null, integration: opts.integration || null, oauth: null };
  if (!M.state.provider) renderStep1(); else renderStep2();
}

function renderStep1() {
  var groups = {};
  S.providers.forEach(function (p) { (groups[p.category] = groups[p.category] || []).push(p); });
  var html = modalHead('ADICIONAR INTEGRAÇÃO · PASSO 1 DE 2', 'Escolha o provedor', 'Selecione o serviço que deseja conectar ao ÓticaFlow.') +
    '<div class="modal-body"><div class="integ-provider-list" role="list">' +
    Object.keys(groups).map(function (cat) {
      return '<div class="integ-provider-group" role="listitem"><h4>' + esc(CATEGORY_LABELS[cat] || cat) + '</h4><div class="integ-provider-options">' +
        groups[cat].map(function (p) {
          var st = PROVIDER_STYLE[p.key] || { icon: 'link', tone: 'hook' };
          var count = S.integrations.filter(function (i) { return i.provider === p.key; }).length;
          return '<button type="button" class="integ-provider-opt" data-pick="' + esc(p.key) + '">' +
            '<span class="integration-icon integ-tone-' + esc(st.tone) + '">' + icon(st.icon) + '</span>' +
            '<span class="integ-provider-text"><strong>' + esc(p.name) + '</strong><small>' + esc(p.description || '') + '</small>' +
            (count ? '<em>' + count + ' já configurada' + (count > 1 ? 's' : '') + '</em>' : '') + '</span>' + icon('chevron-right') + '</button>';
        }).join('') + '</div></div>';
    }).join('') +
    '</div><div class="modal-foot"><button class="btn btn-ghost" type="button" data-integ-close>Cancelar</button></div></div>';
  showModal(html, '.integ-provider-opt');
  qa('[data-pick]', M.dialog).forEach(function (b) {
    b.addEventListener('click', function () { M.state.provider = b.getAttribute('data-pick'); M.state.fromStep1 = true; renderStep2(); });
  });
}

function fieldId(name) { return 'integF-' + String(name).replace(/[^A-Za-z0-9_-]/g, ''); }

function renderField(f, integ) {
  var id = fieldId(f.name), editing = !!integ;
  var cfg = integ ? (integ.config || {}) : {};
  var masked = integ && integ.secretsMasked ? integ.secretsMasked[f.name] : '';
  var help = f.help ? '<small class="integ-help" id="' + id + '-help">' + esc(f.help) + '</small>' : '';
  var errId = id + '-err';
  var describedBy = (f.help ? id + '-help ' : '') + errId;
  var req = f.required && !(f.type === 'secret' && editing);
  var label = '<span id="' + id + '-label">' + esc(f.label) + (req ? ' *' : '') + '</span>';
  var common = ' id="' + id + '" name="' + esc(f.name) + '" aria-describedby="' + describedBy + '"' + (req ? ' aria-required="true"' : '');
  var control;

  if (f.type === 'select' && f.multiple) {
    var current = Array.isArray(cfg[f.name]) ? cfg[f.name] : (editing ? [] : (f.options || []).slice(0, 2).map(function (o) { return typeof o === 'string' ? o : o.value; }));
    return '<fieldset class="field integ-span integ-multi" aria-describedby="' + describedBy + '"><legend>' + esc(f.label) + (req ? ' *' : '') + '</legend>' +
      (f.options || []).map(function (o) {
        var v = typeof o === 'string' ? o : o.value, l = typeof o === 'string' ? o : o.label;
        return '<label class="integ-check"><input type="checkbox" name="' + esc(f.name) + '" value="' + esc(v) + '"' + (current.indexOf(v) >= 0 ? ' checked' : '') + ' /><span>' + esc(l) + '</span></label>';
      }).join('') + help + '<p class="integ-field-error" id="' + errId + '" role="alert"></p></fieldset>';
  }
  if (f.type === 'select') {
    var val = cfg[f.name] != null ? cfg[f.name] : '';
    control = '<select' + common + '>' + (f.options || []).map(function (o) {
      var v = typeof o === 'string' ? o : o.value, l = typeof o === 'string' ? o : o.label;
      return '<option value="' + esc(v) + '"' + (v === val ? ' selected' : '') + '>' + esc(l) + '</option>';
    }).join('') + '</select>';
  } else if (f.type === 'secret') {
    var gen = f.generate && !editing ? generateValue(f.generate) : '';
    var ph = editing && masked ? masked + ' (deixe vazio para manter)' : (f.placeholder || '');
    control = '<div class="integ-secret">' +
      '<input type="password" autocomplete="new-password" spellcheck="false" autocapitalize="off"' + common + ' placeholder="' + esc(ph) + '" value="' + esc(gen) + '" />' +
      '<button type="button" class="btn btn-ghost btn-sm" data-toggle-secret="' + id + '" aria-controls="' + id + '" aria-pressed="false">' + icon('eye') + '<span>Mostrar</span></button>' +
      (f.generate ? '<button type="button" class="btn btn-ghost btn-sm" data-generate="' + id + '" data-kind="' + esc(f.generate) + '">' + icon('refresh') + '<span>' + (editing ? 'Gerar novo' : 'Gerar') + '</span></button>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-copy="' + id + '" aria-label="Copiar ' + esc(f.label) + '">' + icon('copy') + '</button>' : '') +
      '</div>';
  } else {
    var v2 = cfg[f.name] != null ? String(cfg[f.name]) : (f.generate ? generateValue(f.generate) : '');
    var type = f.type === 'url' ? 'url' : 'text';
    control = '<div class="integ-secret"><input type="' + type + '" spellcheck="false" autocapitalize="off" autocomplete="off"' + common + (f.readonly ? ' readonly' : '') + ' placeholder="' + esc(f.placeholder || '') + '" value="' + esc(v2) + '" />' +
      (f.generate ? '<button type="button" class="btn btn-ghost btn-sm" data-copy="' + id + '" aria-label="Copiar ' + esc(f.label) + '">' + icon('copy') + '<span>Copiar</span></button>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-generate="' + id + '" data-kind="' + esc(f.generate) + '" aria-label="Gerar novo ' + esc(f.label) + '">' + icon('refresh') + '</button>' : '') + '</div>';
  }
  var span = (f.type === 'secret' || f.generate || f.type === 'url' || String(f.label).length > 34) ? ' integ-span' : '';
  return '<div class="field' + span + '"><label for="' + id + '">' + label + '</label>' + control + help +
    '<p class="integ-field-error" id="' + errId + '" role="alert"></p></div>';
}

function generateValue(kind) { return kind === 'hmac' ? 'whsec_of_' + randomToken(40) : 'vt_' + randomToken(28); }

function renderStep2() {
  var st = M.state, p = providerByKey(st.provider);
  if (!p) { renderStep1(); return; }
  var integ = st.integration, editing = !!integ;
  var title = editing ? 'Editar ' + p.name : p.name;
  var eyebrow = editing ? 'EDITAR INTEGRAÇÃO' : (st.fromStep1 ? 'ADICIONAR INTEGRAÇÃO · PASSO 2 DE 2' : 'CONFIGURAR INTEGRAÇÃO');
  var desc = esc(p.description || '') + (p.docsUrl ? ' <a href="' + esc(p.docsUrl) + '" target="_blank" rel="noopener noreferrer">Ver documentação</a>' : '');
  var oauthBlock = '';
  if (p.oauth) {
    var connected = (integ && integ.config && integ.config.oauthConnected) || (st.oauth && st.oauth.oauthConnected);
    var acct = (st.oauth && st.oauth.oauthAccount) || (integ && integ.config && integ.config.oauthAccount) || '';
    oauthBlock = '<div class="integ-oauth integ-span" aria-live="polite">' +
      '<button type="button" class="btn ' + (connected ? 'btn-ghost' : 'btn-primary') + '" id="integOauthBtn">' + icon('star') + ' ' + esc(connected ? 'Reconectar com Google' : (p.oauth.label || 'Conectar com Google')) + '</button>' +
      '<span id="integOauthStatus">' + (connected ? icon('check-circle') + ' Conta conectada: <strong>' + esc(acct || 'Google') + '</strong>' : 'Autorize o acesso ao perfil da loja.') + '</span></div>';
  }
  var html = modalHead(eyebrow, title, desc) +
    '<form class="modal-body" id="integForm" novalidate>' +
    (S.mode === 'demo' ? '<div class="sim-note">' + icon('info') + '<p>Modo demo: os segredos são usados só para validar o formato e <strong>não são salvos</strong> — apenas uma versão mascarada (ex.: EAAG••••3fQ).</p></div>' : '') +
    '<div class="form-grid integ-form-grid">' +
    '<div class="field integ-span"><label for="integF-name"><span>Nome de exibição *</span></label><input id="integF-name" name="__name" maxlength="80" value="' + esc(integ ? integ.name : p.name) + '" aria-describedby="integF-name-err" aria-required="true" /><p class="integ-field-error" id="integF-name-err" role="alert"></p></div>' +
    oauthBlock +
    p.fields.map(function (f) { return renderField(f, integ); }).join('') +
    '</div>' +
    '<p class="integ-form-error" id="integFormError" role="alert"></p>' +
    '<div class="modal-foot modal-foot-split"><div>' +
    (st.fromStep1 && !editing ? '<button type="button" class="btn btn-ghost" id="integBack">' + icon('chevron-left') + ' Voltar</button>' : '<button type="button" class="btn btn-ghost" data-integ-close>Cancelar</button>') +
    '</div><div>' +
    '<button type="submit" class="btn btn-ghost" data-submit="save">' + icon('check') + ' Salvar</button>' +
    '<button type="submit" class="btn btn-primary" data-submit="save-test">' + icon('activity') + ' Salvar e testar</button>' +
    '</div></div></form>';
  showModal(html, '#integF-name');
  wireForm(p, integ);
}

function wireForm(p, integ) {
  var form = q('#integForm', M.dialog);
  var back = q('#integBack', M.dialog);
  if (back) back.addEventListener('click', function () { M.state.provider = null; renderStep1(); });
  qa('[data-toggle-secret]', form).forEach(function (b) {
    b.addEventListener('click', function () {
      var inp = q('#' + b.getAttribute('data-toggle-secret'), form);
      var show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      b.setAttribute('aria-pressed', show ? 'true' : 'false');
      q('span', b).textContent = show ? 'Ocultar' : 'Mostrar';
    });
  });
  qa('[data-generate]', form).forEach(function (b) {
    b.addEventListener('click', function () {
      var inp = q('#' + b.getAttribute('data-generate'), form);
      inp.value = generateValue(b.getAttribute('data-kind'));
      clearFieldError(inp.name);
    });
  });
  qa('[data-copy]', form).forEach(function (b) {
    b.addEventListener('click', function () {
      var inp = q('#' + b.getAttribute('data-copy'), form);
      if (!inp.value) { notify('Nada para copiar — gere um valor primeiro.', 'info'); return; }
      copyToClipboard(inp.value);
    });
  });
  var oauthBtn = q('#integOauthBtn', form);
  if (oauthBtn) oauthBtn.addEventListener('click', function () {
    if (S.mode === 'server') {
      if (!integ) {
        // Precisa existir uma integração para o callback associar a conta.
        saveForm(p, integ, false, true);
      } else serverBackend.googleConnect(integ.id);
      return;
    }
    oauthBtn.disabled = true;
    q('#integOauthStatus', form).textContent = 'Abrindo autorização do Google (simulação)…';
    demoBackend.googleConnect().then(function (r) {
      if (!M.state) return;
      M.state.oauth = r;
      oauthBtn.disabled = false;
      oauthBtn.className = 'btn btn-ghost';
      oauthBtn.innerHTML = icon('star') + ' Reconectar com Google';
      q('#integOauthStatus', form).innerHTML = icon('check-circle') + ' Conta conectada: <strong>' + esc(r.oauthAccount) + '</strong>';
      notify('Conta Google conectada (simulação)');
    });
  });
  form.addEventListener('input', function (e) { if (e.target.name) clearFieldError(e.target.name); });
  form.addEventListener('change', function (e) { if (e.target.name) clearFieldError(e.target.name); });
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var which = e.submitter ? e.submitter.getAttribute('data-submit') : 'save-test';
    saveForm(p, integ, which === 'save-test', false);
  });
}

function clearFieldError(name) {
  if (!M.dialog) return;
  var id = name === '__name' ? 'integF-name' : fieldId(name);
  var err = q('#' + id + '-err', M.dialog);
  if (err) err.textContent = '';
  qa('[name="' + name.replace(/"/g, '') + '"]', M.dialog).forEach(function (el) { el.removeAttribute('aria-invalid'); });
}

function collect(p, form) {
  var config = {}, secrets = {};
  p.fields.forEach(function (f) {
    if (f.type === 'select' && f.multiple) {
      config[f.name] = qa('input[name="' + f.name + '"]:checked', form).map(function (c) { return c.value; });
      return;
    }
    var el = form.elements[f.name];
    if (!el) return;
    var v = String(el.value || '').trim();
    if (f.type === 'secret') secrets[f.name] = v; else config[f.name] = v;
  });
  return { config: config, secrets: secrets };
}

function saveForm(p, integ, thenTest, thenOauth) {
  var form = q('#integForm', M.dialog);
  if (!form) return;
  var editing = !!integ;
  var name = String(form.elements.__name.value || '').trim();
  var data = collect(p, form);
  var errors = [];
  if (!name) errors.push(['__name', 'Informe um nome de exibição.']);
  p.fields.forEach(function (f) {
    var v = f.type === 'secret' ? data.secrets[f.name] : data.config[f.name];
    var msg = validateField(f, v, { editing: editing && !!(integ.secretsMasked || {})[f.name] });
    if (msg) errors.push([f.name, msg]);
  });
  qa('.integ-field-error', form).forEach(function (el) { el.textContent = ''; });
  qa('[aria-invalid]', form).forEach(function (el) { el.removeAttribute('aria-invalid'); });
  var formErr = q('#integFormError', form);
  formErr.textContent = '';
  if (errors.length) {
    errors.forEach(function (er) {
      var id = er[0] === '__name' ? 'integF-name' : fieldId(er[0]);
      var errEl = q('#' + id + '-err', form);
      if (errEl) errEl.textContent = er[1];
      qa('[name="' + er[0] + '"]', form).forEach(function (el) { el.setAttribute('aria-invalid', 'true'); });
    });
    formErr.textContent = errors.length === 1 ? 'Corrija o campo destacado.' : 'Corrija os ' + errors.length + ' campos destacados.';
    var firstBad = q('[aria-invalid="true"]', form);
    if (firstBad) firstBad.focus();
    return;
  }
  if (M.state && M.state.oauth) Object.assign(data.config, M.state.oauth);
  // Na edição, segredo vazio = manter o atual: não enviamos a chave.
  Object.keys(data.secrets).forEach(function (k) { if (!data.secrets[k]) delete data.secrets[k]; });

  qa('button[type="submit"]', form).forEach(function (b) { b.disabled = true; });
  var op = editing
    ? run('update', [integ.id, { name: name, config: data.config, secrets: data.secrets }])
    : run('create', [{ provider: p.key, name: name, config: data.config, secrets: data.secrets }]);
  data = null;
  op.then(function (saved) {
    upsertLocal(saved);
    closeModal();
    render(); emitChanged();
    notify(editing ? 'Integração atualizada' : 'Integração salva' + (thenTest ? ' — testando conexão…' : ' — clique em Testar para validar'), thenTest ? 'info' : 'success');
    if (thenOauth && S.mode === 'server' && saved && saved.id) { serverBackend.googleConnect(saved.id); return; }
    if (thenTest && saved && saved.id) return testIntegration(saved.id);
    return reloadEvents();
  }, function (err) {
    if (err && err.name === 'AuthError') { closeModal(); return; }
    qa('button[type="submit"]', form).forEach(function (b) { b.disabled = false; });
    formErr.textContent = 'Não foi possível salvar: ' + ((err && err.message) || 'erro desconhecido');
  });
}

/* ---------------------------------------------------------
   API pública
   --------------------------------------------------------- */
function isConnected(canal) {
  var keys = CHANNELS[canal] || (providerByKey(canal) ? [canal] : []);
  return S.integrations.some(function (i) { return keys.indexOf(i.provider) >= 0 && i.status === 'connected'; });
}
function googleStats() {
  var g = S.integrations.filter(function (i) { return i.provider === 'google_business' && i.status === 'connected'; })[0];
  if (!g) return null;
  if (S.mode === 'server') {
    var st = g.stats || (g.config && g.config.stats);
    return st && typeof st === 'object' ? { rating: st.rating, total: st.total, distribution: Object.assign({}, st.distribution) } : null;
  }
  return { rating: 4.8, total: 327, distribution: { 5: 282, 4: 33, 3: 6, 2: 2, 1: 4 } };
}

var started = null;
window.OticaIntegrations = {
  __loaded: true,
  isConnected: isConnected,
  list: publicList,
  open: open,
  mode: function () { return S.mode; },
  googleStats: googleStats,
  refresh: function () { return reloadAll(); },
  /* Integração com o app: toast/switchView do main.js (sem globais). */
  setHooks: function (h) { hooks.toast = h && h.toast || null; hooks.switchView = h && h.switchView || null; },
  /* Inicia com uma detecção de servidor já em andamento (evita um segundo GET /api/health). */
  start: function (healthPromise) { if (!started) started = init(healthPromise); this.ready = started; return started; },
  /* Depois do login no servidor: detecta de novo (agora com sessão) e recarrega. */
  reconnect: function () { return init(); },
  ready: null
};

/* ---------------------------------------------------------
   Inicialização
   --------------------------------------------------------- */
function mount() {
  injectNav();
  injectSection();
  watchActivation();
  render();
  window.addEventListener('hashchange', function () { if (location.hash === '#' + VIEW && !isActive()) open(); });
  // Se a página já carregou (script injetado depois), abrimos a view do hash nós mesmos.
  if (location.hash === '#' + VIEW && document.readyState !== 'loading') setTimeout(function () { if (!isActive()) open(); else setCrumb(); }, 0);
}

function init(healthPromise) {
  // Hidrata do cache demo imediatamente para isConnected() responder rápido.
  if (!S.ready) demoBackend.list().then(function (l) { if (S.mode === 'demo') { S.integrations = l; render(); } });
  return (healthPromise || detectServer()).then(function (h) {
    if (h.ok && h.auth) { S.mode = 'server'; S.reason = 'ok'; }
    else { S.mode = 'demo'; S.reason = h.ok ? 'unauth' : 'offline'; S.canManage = true; }
    if (S.mode === 'server') {
      return serverBackend.me().then(function (u) { S.canManage = !!u && (u.access === 'admin' || u.access === 'gerente'); }, function () { S.canManage = false; })
        .then(function () { return serverBackend.providers(); })
        .then(function (list) { S.providers = mergeProviders(list); }, function () { /* usa embutido */ });
    }
    if (h.ok) {
      return serverBackend.providers().then(function (list) { S.providers = mergeProviders(list); }, function () { /* usa embutido */ });
    }
  }).then(function () {
    return reloadAll();
  }).then(function () {
    S.ready = true;
    render();
    emitChanged();   // garantia de um disparo após o carregamento
  });
}

// Monta a interface de forma síncrona quando possível, para que o main.js
// (DOMContentLoaded) já encontre #view-integrations ao ler o hash inicial.
if (document.readyState === 'loading' && !q('main.content')) {
  document.addEventListener('DOMContentLoaded', mount);
} else mount();
// Uso isolado (sem main.js): inicia sozinho quando a página terminar de carregar.
window.addEventListener('load', function () { if (!started) window.OticaIntegrations.start(); });
