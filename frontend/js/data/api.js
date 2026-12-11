/* Interface de dados usada pelas telas. Assíncrona; a implementação vem de um "store":
   - store.local.js (modo demo, localStorage)
   - store.http.js  (modo servidor, fetch em /api)
   As leituras síncronas das telas usam o cache em state.js, que o api.js mantém atualizado. */
import { runtime, state } from './state.js';

let store = null;
export function useStore(s) { store = s; runtime.mode = s.mode; }

const COLLECTION = {
  clients: 'clients', products: 'products', dispatches: 'dispatches', alerts: 'alerts', checkins: 'checkins',
  referrals: 'referrals', offers: 'offers', spa: 'spa', templates: 'customTemplates', purchases: 'purchases', orders: 'orders', cash: 'cash', campaigns: 'campaigns', surveys: 'surveys'
};
const CLIENT_LINKED = ['alerts', 'checkins', 'referrals', 'purchases'];

function entity(name) {
  const key = COLLECTION[name];
  const find = (id) => (state[key] || []).find((x) => x.id === id);
  return {
    async list() { state[key] = await store.list(name); return state[key]; },
    async get(id) { return find(id) || store.get(name, id); },
    /* at: 'start' (mais recente primeiro, padrão) ou 'end'. */
    async create(data, { at = 'start' } = {}) {
      const rec = await store.create(name, data);
      if (at === 'end') state[key].push(rec); else state[key].unshift(rec);
      store.persist();
      return rec;
    },
    async update(id, patch) {
      const cur = find(id);
      if (!cur) throw new Error('Registro não encontrado.');
      const rec = await store.update(name, id, patch, cur);
      const idx = state[key].findIndex((x) => x.id === id);
      if (idx >= 0) state[key][idx] = rec;
      store.persist();
      return rec;
    },
    async remove(id) {
      await store.remove(name, id);
      state[key] = state[key].filter((x) => x.id !== id);
      if (name === 'clients') CLIENT_LINKED.forEach((k) => { state[k] = (state[k] || []).filter((x) => x.clientId !== id); });
      store.persist();
    }
  };
}

/* Clientes ganham o cadastro em lote (importação de planilha). Sem endpoint próprio (modo demo), cria um a um. */
function clientsEntity() {
  const base = entity('clients');
  base.importMany = async (rows) => {
    let res;
    if (store.importClients) res = await store.importClients(rows);
    else {
      const created = [];
      for (const r of rows) created.push(await store.create('clients', r));
      res = { created, errors: [], duplicates: 0 };
    }
    state.clients.unshift(...[...res.created].reverse());
    store.persist();
    return res;
  };
  return base;
}

export const api = {
  clients: clientsEntity(),
  products: entity('products'),
  dispatches: entity('dispatches'),
  alerts: entity('alerts'),
  checkins: entity('checkins'),
  referrals: entity('referrals'),
  offers: entity('offers'),
  spa: entity('spa'),
  templates: entity('templates'),
  purchases: entity('purchases'),
  orders: entity('orders'),
  cash: entity('cash'),
  campaigns: entity('campaigns'),
  surveys: entity('surveys'),

  /* Configurações do usuário ativo (marca, limite, parâmetros, período do gráfico...). */
  settings: {
    async update(patch) { const s = await store.updateSettings(patch); store.persist(); return s; }
  },
  automations: {
    async set(id, on) { await store.setAutomation(id, on); store.persist(); }
  },
  users: {
    async create(data) { const u = await store.users.create(data); store.persist(); return u; },
    async update(id, data) { const u = await store.users.update(id, data); store.persist(); return u; },
    async remove(id) { await store.users.remove(id); store.persist(); },
    async activate(id) { await store.users.activate(id); store.persist(); }
  },
  auth: {
    status: () => store.auth.status(),
    setup: (data) => store.auth.setup(data),
    login: (email, password) => store.auth.login(email, password),
    logout: () => store.auth.logout()
  },
  messages: {
    /* Somente modo servidor: o servidor envia pelo provedor e registra o disparo. */
    async send(payload) {
      const res = await store.sendMessage(payload);
      if (res && res.dispatch) state.dispatches.unshift(res.dispatch);
      return res;
    }
  },
  payments: { link: (payload) => store.paymentLink(payload) },
  importLocal: (saved, opts) => store.importLocal(saved, opts),
  /* Recarrega o cache inteiro (modo servidor) ou relê o localStorage (demo). */
  load: (user) => store.load(user),
  persist: () => store.persist(),
  /* Específico do modo demo (perfil inicial sem senha). */
  onboardLocal: (profile) => store.onboard(profile)
};
