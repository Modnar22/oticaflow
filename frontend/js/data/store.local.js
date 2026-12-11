/* Store do modo demo: tudo em memória e salvo em localStorage (com a migração de versões). */
import { uid } from '../core/ids.js';
import { toast } from '../ui/toast.js';
import { loadState } from './migrate.js';
import { OWNED_KEYS, STORAGE_KEY, defaultUserSettings, normalizeProduct } from './seed.js';
import { setState, state } from './state.js';
import { prepareLocalCash } from '../domain/cash.js';
import { applyLocalOrderEffects, prepareLocalOrder } from '../domain/orders.js';

const userName = () => (state.users || []).find((u) => u.id === state.currentUserId)?.name || '';

const PREFIX = { clients: 'c', products: 'p-', dispatches: 'd', alerts: 'a', checkins: 'k', referrals: 'r', offers: 'o', spa: 's', templates: 't', purchases: 'b', orders: 'os', cash: 'cx', campaigns: 'cp', surveys: 'sv' };
const KEY = { templates: 'customTemplates' };
const notAvailable = () => Promise.reject(new Error('Disponível apenas com o servidor do ÓticaFlow.'));

let storageWarned = false;
function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    if (!storageWarned) {
      storageWarned = true;
      const quota = err && (err.name === 'QuotaExceededError' || err.code === 22);
      toast(quota ? 'Armazenamento local cheio — remova fotos grandes ou exporte os dados.' : 'Não foi possível salvar localmente (navegador em modo arquivo).', 'error');
    }
  }
}
function settingsOf(id) {
  state.userSettings = state.userSettings || {};
  if (!state.userSettings[id]) state.userSettings[id] = defaultUserSettings();
  return state.userSettings[id];
}

export const localStore = {
  mode: 'demo',
  async load() { setState(loadState()); saveState(); return state; },   // persiste o estado já migrado (v3)
  persist: saveState,
  async list(name) { return state[KEY[name] || name]; },
  async get(name, id) { return (state[KEY[name] || name] || []).find((x) => x.id === id) || null; },
  async create(name, data) {
    const base = { id: uid(PREFIX[name] || ''), ...(name === 'templates' ? {} : { ownerUserId: state.currentUserId }), ...data };
    if (name === 'orders') { const o = prepareLocalOrder(base, null, userName()); applyLocalOrderEffects(o, null); return o; }
    if (name === 'cash') return prepareLocalCash(base, null, userName());
    if (name === 'campaigns') return { views: 0, clicks: {}, sent: 0, ...base, token: crypto.randomUUID().replace(/-/g, '').slice(0, 16) };
    return name === 'products' ? normalizeProduct(base, state.currentUserId) : base;
  },
  async update(name, id, patch, current) {
    if (name === 'orders') { const o = prepareLocalOrder(patch, current, userName()); applyLocalOrderEffects(o, current); return o; }
    if (name === 'cash') return prepareLocalCash(patch, current, userName());
    if (name === 'campaigns') return { ...current, ...patch, token: current.token, views: current.views || 0, clicks: current.clicks || {} };
    return { ...current, ...patch };
  },
  async remove(name) {
    if (name === 'orders') throw Object.assign(new Error('Vendas não são excluídas: use "Cancelar venda" para manter o histórico.'), { status: 409 });
    if (name === 'cash') throw Object.assign(new Error('O caixa não é excluído: ele fica no histórico.'), { status: 409 });
    return true;
  },
  async updateSettings(patch) { return Object.assign(settingsOf(state.currentUserId), patch); },
  async setAutomation(id, on) {
    const s = settingsOf(state.currentUserId);
    s.automations = { ...(s.automations || {}), [id]: on };
  },
  users: {
    async create(data) {
      const u = { id: uid('u'), ...data };
      state.users.push(u);
      state.userSettings[u.id] = defaultUserSettings();
      return u;
    },
    async update(id, data) {
      const idx = state.users.findIndex((x) => x.id === id);
      if (idx >= 0) state.users[idx] = { ...state.users[idx], ...data };
      return state.users[idx];
    },
    async remove(id) {
      if (state.users.length <= 1) throw new Error('Não é possível excluir o único usuário');
      state.users = state.users.filter((x) => x.id !== id);
      delete state.userSettings[id];
      if (state.currentUserId === id) state.currentUserId = state.users[0].id;
    },
    async activate(id) { if (state.users.some((u) => u.id === id)) state.currentUserId = id; }
  },
  /* Primeiro acesso no demo: cria o perfil e passa para ele os dados e configurações de demonstração. */
  async onboard({ name, role, unit, email }) {
    const id = uid('u');
    const previousId = state.currentUserId;
    state.users = [{ id, name, role: role || 'Gerente da ótica', unit, email }];
    state.currentUserId = id;
    OWNED_KEYS.forEach((key) => state[key].forEach((rec) => { rec.ownerUserId = id; }));
    state.userSettings = { [id]: state.userSettings[previousId] || defaultUserSettings() };
    state.onboarded = true;
    saveState();
  },
  auth: { status: notAvailable, setup: notAvailable, login: notAvailable, logout: notAvailable },
  sendMessage: notAvailable,
  paymentLink: notAvailable,
  importLocal: notAvailable
};
