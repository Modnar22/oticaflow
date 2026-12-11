/* Store do modo servidor: fetch em /api (sessão por cookie, header anti-CSRF em toda escrita). */
import { whenLabel } from '../core/dates.js';
import { STATE_VERSION, defaultUserSettings, normalizeProduct } from './seed.js';
import { runtime, setState, state } from './state.js';

const PATHS = { templates: 'templates' };
const COLLECTIONS = ['clients', 'products', 'dispatches', 'alerts', 'checkins', 'referrals', 'offers', 'spa', 'templates', 'purchases', 'orders', 'cash', 'campaigns', 'surveys'];
const DISPATCH_STATUS = { sent: 'enviado', queued: 'na fila', delivered: 'entregue', read: 'lido', failed: 'falhou', paid: 'pago' };
const SERVER_FIELDS = ['id', 'ownerUserId', 'createdAt', 'updatedAt'];

export class ApiError extends Error {
  constructor(message, status) { super(message); this.name = 'ApiError'; this.status = status; }
}

function errorMessage(data, status) {
  const d = data && data.detail;
  if (typeof d === 'string') return d;
  if (Array.isArray(d) && d[0] && d[0].msg) return d[0].msg;
  if (status === 0) return 'Servidor indisponível. Verifique se o ÓticaFlow está rodando.';
  return `Erro ${status} no servidor.`;
}

export async function http(path, { method = 'GET', body } = {}) {
  const headers = { Accept: 'application/json' };
  if (method !== 'GET') headers['X-Requested-With'] = 'OticaFlow';
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch(path, { method, headers, credentials: 'same-origin', cache: 'no-store', body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch (_) {
    throw new ApiError(errorMessage(null, 0), 0);
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (_) { data = null; }
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/api/auth/')) window.dispatchEvent(new CustomEvent('oticaflow:session-expired'));
    throw new ApiError(errorMessage(data, res.status), res.status);
  }
  return data;
}

/* ---------- normalização do que vem do servidor para o formato do cache ---------- */
function normDispatch(d) {
  return {
    ...d,
    clientId: d.clientId || '',
    when: d.when && d.when !== 'agora' ? d.when : whenLabel(d.createdAt),
    status: DISPATCH_STATUS[d.status] || d.status || 'enviado'
  };
}
function normalize(name, rec) {
  if (name === 'dispatches') return normDispatch(rec);
  if (name === 'products') return normalizeProduct(rec, rec.ownerUserId);
  if (name === 'templates') return { ...rec, custom: true };
  return rec;
}
function toSettings(settings, automations) {
  return defaultUserSettings({
    ...settings,
    brand: { name: settings?.brand?.name || 'ÓticaFlow', logo: settings?.brand?.logo || '' },
    automations: Object.fromEntries((automations || []).map((a) => [a.id, a.on !== false]))
  });
}
function userItem(u) { return { id: u.id, name: u.name, role: u.role, unit: u.unit, email: u.email, access: u.access }; }

/* Imagens em data URL vão para /api/uploads; o registro guarda só a URL /media/... */
async function uploadIfDataUrl(value) {
  if (typeof value !== 'string' || !value.startsWith('data:')) return value;
  const r = await http('/api/uploads', { method: 'POST', body: { dataUrl: value } });
  return r.url;
}
async function outgoing(name, data) {
  const body = { ...data };
  SERVER_FIELDS.forEach((k) => delete body[k]);
  if (name === 'products' && 'photo' in body) body.photo = await uploadIfDataUrl(body.photo);
  if (name === 'offers' && 'image' in body) body.image = await uploadIfDataUrl(body.image);
  if (name === 'templates') delete body.custom;
  return body;
}
const pathOf = (name) => '/api/' + (PATHS[name] || name);

async function loadAll(user) {
  const lists = await Promise.all(COLLECTIONS.map((n) => http(pathOf(n))));
  const [settings, automations] = await Promise.all([http('/api/settings'), http('/api/automations')]);
  const users = user.access === 'admin' ? await http('/api/users') : [user];
  const s = {
    version: STATE_VERSION,
    integrations: { whatsapp: false, google: false, payments: false },
    users: users.map(userItem),
    currentUserId: user.id,
    onboarded: true,
    userSettings: { [user.id]: toSettings(settings, automations) }
  };
  COLLECTIONS.forEach((n, i) => { s[n === 'templates' ? 'customTemplates' : n] = (lists[i] || []).map((r) => normalize(n, r)); });
  setState(s);
  return s;
}

/* Recarrega só algumas coleções (ex.: respostas de pesquisa que chegaram pelo link público). */
export async function refreshCollections(names) {
  const lists = await Promise.all(names.map((n) => http(pathOf(n))));
  names.forEach((n, i) => { state[n === 'templates' ? 'customTemplates' : n] = (lists[i] || []).map((r) => normalize(n, r)); });
}

export const httpStore = {
  mode: 'server',
  load(user = runtime.user) { return loadAll(user); },
  persist() { /* o servidor já persistiu */ },
  async list(name) { return (await http(pathOf(name))).map((r) => normalize(name, r)); },
  async get(name, id) { return normalize(name, await http(`${pathOf(name)}/${encodeURIComponent(id)}`)); },
  async create(name, data) {
    return normalize(name, await http(pathOf(name), { method: 'POST', body: await outgoing(name, data) }));
  },
  /* Cadastro em lote: o servidor valida linha a linha e ignora telefones já cadastrados. */
  async importClients(rows) {
    const res = await http('/api/clients/import', { method: 'POST', body: { clients: rows } });
    return { ...res, created: (res.created || []).map((r) => normalize('clients', r)) };
  },
  async update(name, id, patch) {
    return normalize(name, await http(`${pathOf(name)}/${encodeURIComponent(id)}`, { method: 'PATCH', body: await outgoing(name, patch) }));
  },
  async remove(name, id) {
    if (name === 'alerts') return http(`/api/alerts/${encodeURIComponent(id)}/resolve`, { method: 'POST' });
    return http(`${pathOf(name)}/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },
  async updateSettings(patch) {
    const body = { ...patch };
    if (body.brand) body.brand = { ...body.brand, logo: await uploadIfDataUrl(body.brand.logo) };
    const saved = await http('/api/settings', { method: 'PATCH', body });
    const cur = state.userSettings[state.currentUserId];
    const next = toSettings(saved, []);
    next.automations = cur.automations;
    state.userSettings[state.currentUserId] = next;
    return next;
  },
  async setAutomation(id, on) {
    await http(`/api/automations/${encodeURIComponent(id)}`, { method: 'PATCH', body: { on } });
    const s = state.userSettings[state.currentUserId];
    s.automations = { ...(s.automations || {}), [id]: on };
  },
  users: {
    async create(data) {
      const u = userItem(await http('/api/users', { method: 'POST', body: data }));
      state.users.push(u);
      return u;
    },
    async update(id, data) {
      const u = userItem(await http(`/api/users/${encodeURIComponent(id)}`, { method: 'PATCH', body: data }));
      state.users = state.users.map((x) => (x.id === id ? u : x));
      if (runtime.user && runtime.user.id === id) runtime.user = { ...runtime.user, ...u };
      return u;
    },
    async remove(id) {
      await http(`/api/users/${encodeURIComponent(id)}`, { method: 'DELETE' });
      state.users = state.users.filter((x) => x.id !== id);
    },
    async activate() { throw new Error('No servidor, cada pessoa entra com o próprio e-mail e senha.'); }
  },
  auth: {
    status: () => http('/api/auth/status'),
    setup: (data) => http('/api/auth/setup', { method: 'POST', body: data }),
    login: (email, password) => http('/api/auth/login', { method: 'POST', body: { email, password } }),
    logout: () => http('/api/auth/logout', { method: 'POST' })
  },
  async sendMessage(payload) {
    const res = await http('/api/messages/send', { method: 'POST', body: payload });
    return { ...res, dispatch: res.dispatch ? normDispatch(res.dispatch) : null };
  },
  paymentLink: (payload) => http('/api/payments/links', { method: 'POST', body: payload }),
  importLocal: (saved, { replace = false } = {}) => http('/api/import/localstorage' + (replace ? '?replace=true' : ''), { method: 'POST', body: saved }),
  onboard() { return Promise.reject(new Error('Use o primeiro acesso do servidor.')); }
};

/* GET /api/health com tempo limite. Responde { ok, auth, version, demoProviders } ou { ok: false }. */
export async function detectServer(timeout = 1500) {
  if (location.protocol === 'file:' || typeof fetch !== 'function') return { ok: false };
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = setTimeout(() => ctrl && ctrl.abort(), timeout);
  try {
    const res = await fetch('/api/health', { headers: { Accept: 'application/json' }, cache: 'no-store', credentials: 'same-origin', signal: ctrl ? ctrl.signal : undefined });
    if (!res.ok) return { ok: false };
    const j = await res.json();
    return { ok: !!(j && j.ok), auth: !!(j && j.auth), version: j && j.version, demoProviders: !!(j && j.demoProviders) };
  } catch (_) {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}
