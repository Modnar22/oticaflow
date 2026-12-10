/* Leitura e migração do estado salvo em localStorage (modo demo). */
import { getToday, iso, todayIso } from '../core/dates.js';
import { clone } from '../core/ids.js';
import {
  LEGACY_PRODUCT_COLS, OWNED_KEYS, PRODUCT_ROWS, STATE_VERSION, STORAGE_KEY, USER_SEED,
  defaultUserSettings, freshState, normalizeProduct, seedPurchases
} from './seed.js';

function migrateToV2(s, firstUser) {
  // v1: sem ownerUserId, produtos sem normalização, clientes sem "returned".
  if (Array.isArray(s.clients)) s.clients = s.clients.map((c) => ({ returned: false, ...c }));
  if (Array.isArray(s.products)) s.products = s.products.map((p) => normalizeProduct(p, firstUser));
}

function migrateSettingsToUsers(s) {
  // Configurações globais passam a ser por usuário.
  const legacyAuto = {};
  (Array.isArray(s.automations) ? s.automations : []).forEach((a) => { legacyAuto[a.id] = a.on !== false; });
  s.userSettings = s.userSettings || {};
  s.users.forEach((u) => {
    if (s.userSettings[u.id]) return;
    s.userSettings[u.id] = defaultUserSettings({
      automations: { ...defaultUserSettings().automations, ...legacyAuto },
      brand: { name: s.brand?.name || 'ÓticaFlow', logo: s.brand?.logo || '' },
      revenuePrevious: Number(s.revenuePrevious) || 0, sentPrevious: Number(s.sentPrevious) || 0,
      returnPrevious: Number(s.returnPrevious) || 0, monthlyLimit: Number(s.monthlyLimit) || 500,
      chartRange: s.chartRange === '30 dias' ? '30 dias' : '8 semanas'
    });
  });
  ['automations', 'brand', 'revenuePrevious', 'sentPrevious', 'returnPrevious', 'monthlyLimit', 'sentBaseline', 'chartRange'].forEach((k) => delete s[k]);
}

function migrateRecordsToV3(s, firstUser) {
  // Disparos: sem receita embutida, com id do cliente quando possível.
  if (Array.isArray(s.dispatches)) {
    s.dispatches = s.dispatches.map((d) => {
      const c = (s.clients || []).find((x) => x.id === d.clientId || x.name === d.client);
      return { ...d, clientId: d.clientId || c?.id || '', amount: 0, revenue: '—', status: d.status || 'enviado', date: d.date || todayIso() };
    });
  }
  if (!Array.isArray(s.purchases)) {
    const hasSeedClients = (s.clients || []).some((c) => c.id === 'c1');
    s.purchases = hasSeedClients ? seedPurchases().map((p) => ({ ...p, ownerUserId: (s.clients.find((c) => c.id === p.clientId) || {}).ownerUserId || firstUser })).filter((p) => (s.clients || []).some((c) => c.id === p.clientId)) : [];
  }
  // Spa: "DD" vira data completa no mês corrente.
  if (Array.isArray(s.spa)) {
    const base = getToday();
    s.spa = s.spa.map((x) => {
      if (x.date) return x;
      const day = Math.min(28, Math.max(1, parseInt(x.day, 10) || base.getDate()));
      const { day: _d, ...rest } = x;
      return { saleValue: 0, ...rest, date: iso(new Date(base.getFullYear(), base.getMonth(), day, 12)) };
    });
  }
  // Produtos do seed antigo tinham colunas trocadas (custo/estoque/mínimo).
  if (Array.isArray(s.products)) {
    s.products = s.products.map((p) => {
      const legacy = LEGACY_PRODUCT_COLS[p.sku];
      const row = PRODUCT_ROWS.find((r) => r[2] === p.sku);
      if (legacy && row && Number(p.price) === legacy[0] && Number(p.stock) === legacy[1] && Number(p.minStock) === legacy[2] && Number(p.cost) === legacy[3]) {
        return { ...p, price: row[3], cost: row[4], stock: row[5], minStock: row[6] };
      }
      return p;
    });
  }
  if (Array.isArray(s.offers)) s.offers = s.offers.map((o) => ({ active: true, validUntil: '', ...o }));
}

/* Migração por versão. Cada ramo leva o estado salvo da versão N para N+1. */
export function migrate(saved) {
  const s = { ...saved };
  const v = Number(s.version) || 1;
  if (!Array.isArray(s.users) || !s.users.length) s.users = clone(USER_SEED);
  const firstUser = s.users[0].id;
  if (v < 2) migrateToV2(s, firstUser);
  if (v < 3) {
    // Dono obrigatório: registros órfãos vão para o primeiro usuário.
    OWNED_KEYS.forEach((k) => { if (Array.isArray(s[k])) s[k].forEach((r) => { if (!r.ownerUserId) r.ownerUserId = firstUser; }); });
    // Integrações nunca tiveram credencial: voltam para "desconectado".
    s.integrations = { whatsapp: false, google: false, payments: false };
    migrateSettingsToUsers(s);
    migrateRecordsToV3(s, firstUser);
  }
  s.version = STATE_VERSION;
  return s;
}

/* JSON salvo (ou null). Usado também para oferecer a importação no modo servidor. */
export function readSavedState() {
  let raw = null;
  try { raw = localStorage.getItem(STORAGE_KEY); } catch (_) { raw = null; }
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw);
    return saved && typeof saved === 'object' ? saved : null;
  } catch (_) { return null; }
}

export function loadState() {
  const saved = readSavedState();
  if (!saved) return freshState();
  const s = migrate(saved);
  // Coleções ausentes recebem o padrão; coleções vazias são respeitadas (não repovoar com seed).
  const fresh = freshState();
  [...OWNED_KEYS, 'users', 'customTemplates'].forEach((k) => { if (!Array.isArray(s[k])) s[k] = fresh[k]; });
  s.products = s.products.map((p) => normalizeProduct(p, s.users[0].id));
  s.integrations = { whatsapp: false, google: false, payments: false, ...(s.integrations || {}) };
  delete s.integrations.sms;
  // Canal SMS removido: clientes antigos passam a usar WhatsApp.
  if (Array.isArray(s.clients)) s.clients.forEach((c) => { if (c.channel === 'sms') c.channel = 'whatsapp'; });
  s.userSettings = s.userSettings || {};
  if (!s.users.some((u) => u.id === s.currentUserId)) s.currentUserId = s.users[0].id;
  s.onboarded = s.onboarded === true;
  return s;
}
