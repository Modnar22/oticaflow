/* Dados de demonstração (modo demo) e formato do estado salvo no navegador. */
import { addDays, fmt, iso, weekMonday } from '../core/dates.js';
import { toneFor } from '../core/format.js';
import { clone, uid } from '../core/ids.js';
import { PRODUCT_CATEGORIES } from '../domain/catalog.js';

export const STORAGE_KEY = 'oticaflow_state_v1';
export const STATE_VERSION = 3;
export const OWNED_KEYS = ['clients', 'alerts', 'dispatches', 'purchases', 'spa', 'checkins', 'referrals', 'offers', 'products', 'orders', 'cash', 'campaigns', 'surveys'];

export const DEFAULT_WARRANTY_TERMS = 'A garantia cobre defeitos de fabricação da armação e das lentes nos prazos acima, contados da entrega. Não cobre quebra, riscos, mau uso, quedas, contato com produtos químicos ou calor, nem ajustes feitos fora da ótica. Para usar a garantia, apresente este recibo. Adaptação ao grau: procure a ótica em até 30 dias após a entrega.';

export function defaultUserSettings(overrides = {}) {
  return {
    automations: { repurchase: true, rx: true, checkin: true, spa: true, referral: true, ready: true, birthday: true },
    brand: { name: 'ÓticaFlow', logo: '' },
    theme: 'azul',
    lang: 'pt',
    revenuePrevious: 0, sentPrevious: 0, returnPrevious: 0, monthlyLimit: 500,
    lgpdCnpj: '', lgpdContact: '', lgpdAddress: '',
    warrantyFrameMonths: 12, warrantyLensMonths: 3, warrantyTerms: DEFAULT_WARRANTY_TERMS, shopWhatsapp: '',
    chartRange: '8 semanas', notifReadSig: '',
    ...overrides
  };
}

/* Produto do inventário de demonstração com o mesmo nome (clientes antigos ficam só com o nome). */
function seedProductId(name) {
  const row = PRODUCT_ROWS.find((r) => r[0].toLowerCase() === String(name).toLowerCase());
  return row ? 'p-' + row[2].toLowerCase() : '';
}

export function seedClients() {
  const rows = [
    ['Mariana Costa', '(11) 98877-1234', 'São Paulo, SP', 'Lentes de contato', 'Acuvue Oasys 6 meses', -170, 47, 64, -163, 'whatsapp'],
    ['Rafael Mendes', '(21) 99741-8820', 'Rio de Janeiro, RJ', 'Óculos de grau', 'Titânio + progressivas', -360, null, -2, -353, 'whatsapp'],
    ['Camila Ferreira', '(11) 98120-4477', 'São Paulo, SP', 'Lentes de contato', 'Biofinity 6 meses', -160, 52, 90, -153, 'whatsapp'],
    ['João Paulo Alves', '(11) 98765-0091', 'São Paulo, SP', 'Óculos de sol', 'Wayfarer polarizada', -45, null, 300, -38, 'whatsapp'],
    ['Beatriz Lima', '(31) 99188-2043', 'Belo Horizonte, MG', 'Lentes de contato', 'Acuvue Vita', -178, 40, 31, -171, 'whatsapp'],
    ['Lucas Souza', '(11) 98444-1122', 'São Paulo, SP', 'Óculos de grau', 'Armação nórdica + anti-reflexo', -200, null, 12, -193, 'whatsapp'],
    ['Fernanda Rocha', '(41) 99633-7710', 'Curitiba, PR', 'Lentes de contato', 'Dailies Total 1', -25, 150, 200, -18, 'whatsapp'],
    ['Gustavo Martins', '(11) 99001-3388', 'São Paulo, SP', 'Óculos de grau', 'Metal leve + lentes digitais', -120, null, 45, -113, 'whatsapp']
  ];
  return rows.map((r, i) => ({
    id: 'c' + (i + 1), name: r[0], phone: r[1], city: r[2], type: r[3], product: r[4], productId: seedProductId(r[4]),
    purchaseDate: iso(addDays(r[5])), lensEnd: r[6] !== null ? iso(addDays(r[6])) : '',
    rxExpiry: iso(addDays(r[7])), deliveryDate: iso(addDays(r[8])), channel: r[9], tone: toneFor(i), returned: i < 3
  }));
}

function seedAlerts() {
  return [
    { id: 'a1', clientId: 'c1', message: 'O grau novo está me incomodando um pouco — sinto dor de cabeça.', createdAt: Date.now() - 18 * 60000, priority: 'alta' },
    { id: 'a2', clientId: 'c2', message: 'A haste do meu óculos ficou torta de novo.', createdAt: Date.now() - 46 * 60000, priority: 'alta' },
    { id: 'a3', clientId: 'c5', message: 'As lentes estão secando rápido demais. Trocaram o modelo?', createdAt: Date.now() - 72 * 60000, priority: 'media' }
  ];
}

const SEED_CLIENT_IDS = { 'Mariana Costa': 'c1', 'Rafael Mendes': 'c2', 'Camila Ferreira': 'c3', 'João Paulo Alves': 'c4', 'Beatriz Lima': 'c5', 'Lucas Souza': 'c6', 'Fernanda Rocha': 'c7', 'Gustavo Martins': 'c8' };
const DISPATCH_CLIENTS = Object.keys(SEED_CLIENT_IDS);
const DISPATCH_AUTOMATIONS = ['Reposição de lentes', 'Check-in 7 dias', 'Renovação de receita', 'Spa dos Óculos', 'Indicação + Google'];
const DISPATCH_RESULTS = ['Respondido', 'Agendado', 'Clicou', 'Entregue'];

/* Histórico de demonstração: somente envios (sem receita embutida). */
function seedDispatches() {
  const perWeek = [3, 4, 3, 4, 5, 4, 5, 6];
  const recent = [
    ['Mariana Costa', 'Reposição de lentes', 'WhatsApp', 'Respondido', '09:42'],
    ['Rafael Mendes', 'Check-in 7 dias', 'WhatsApp', 'Alerta criado', '09:10'],
    ['Beatriz Lima', 'Renovação de receita', 'WhatsApp', 'Agendado', '08:36'],
    ['Camila Ferreira', 'Spa dos Óculos', 'WhatsApp', 'Clicou', 'Ontem, 17:20'],
    ['Gustavo Martins', 'Indicação + Google', 'WhatsApp', 'Respondido', 'Ontem, 15:04'],
    ['Lucas Souza', 'Reposição de lentes', 'WhatsApp', 'Entregue', 'Ontem, 11:15']
  ];
  const out = [];
  let n = 0;
  perWeek.forEach((count, wi) => {
    for (let i = 0; i < count; i++) {
      const r = wi === 7 ? recent[i] : null;
      const daysAgo = wi === 7 ? (i < 3 ? 0 : 1) : (7 - wi) * 7 + (i % 5);
      const name = r ? r[0] : DISPATCH_CLIENTS[n % DISPATCH_CLIENTS.length];
      out.push({
        id: 'd' + (wi + 1) + '-' + (i + 1),
        clientId: SEED_CLIENT_IDS[name] || '', client: name,
        automation: r ? r[1] : DISPATCH_AUTOMATIONS[n % DISPATCH_AUTOMATIONS.length],
        channel: r ? r[2] : 'WhatsApp',
        when: r ? r[4] : fmt(iso(addDays(-daysAgo))),
        result: r ? r[3] : DISPATCH_RESULTS[n % DISPATCH_RESULTS.length],
        status: 'enviado', revenue: '—', amount: 0,
        date: iso(addDays(-daysAgo))
      });
      n++;
    }
  });
  return out;
}

/* Compras registradas manualmente (conversões). São a única fonte de "receita recuperada". */
export function seedPurchases() {
  return [
    ['c1', -2, 379.8, 'Reposição Acuvue Oasys (2 caixas)', 'repurchase'],
    ['c2', -9, 1290, 'Armação titânio + progressivas', 'rx'],
    ['c3', -16, 339.8, 'Reposição Biofinity', 'repurchase'],
    ['c5', -26, 189.9, 'Reposição Acuvue Vita', 'repurchase'],
    ['c8', -38, 459.9, 'Óculos de sol após o Spa', 'spa'],
    ['c4', -47, 59.9, 'Kit solução + estojo', 'other']
  ].map(([clientId, days, amount, description, source], i) => ({ id: 'b' + (i + 1), clientId, date: iso(addDays(days)), amount, description, source }));
}

function spaSeed() {
  const mon = weekMonday();
  const at = (n) => iso(addDays(n, mon));
  return [
    { id: 's1', date: at(0), time: '09:00', name: 'Camila Ferreira', clientId: 'c3', detail: 'Limpeza + ajuste de hastes', status: 'Confirmado', saleValue: 0 },
    { id: 's2', date: at(1), time: '10:30', name: 'Gustavo Martins', clientId: 'c8', detail: 'Troca de plaquetas', status: 'Confirmado', saleValue: 0 },
    { id: 's3', date: at(3), time: '14:00', name: 'João Paulo Alves', clientId: 'c4', detail: 'Limpeza ultrassônica', status: 'Confirmado', saleValue: 0 },
    { id: 's4', date: at(5), time: '16:30', name: 'Fernanda Rocha', clientId: 'c7', detail: 'Ajuste + limpeza', status: 'A confirmar', saleValue: 0 },
    { id: 's5', date: iso(addDays(-8)), time: '11:00', name: 'Lucas Souza', clientId: 'c6', detail: 'Limpeza + troca de plaquetas', status: 'Concluído', saleValue: 0 }
  ];
}

const OFFER_SEED = [
  { id: 'o1', title: 'Oferta sugerida', description: 'Óculos de sol com lente polarizada — 15% OFF para clientes do Spa.', discount: 'SOL15', image: 'assets/sunglasses.jpg', active: true, validUntil: '' }
];
export const USER_SEED = [
  { id: 'u1', name: 'Ana Prado', role: 'Gerente da ótica', unit: 'Unidade Jardins', email: 'ana@oticaflow.com.br' }
];

function checkinSeed() {
  return [
    { id: 'k1', clientId: 'c8', sentiment: 'positive', date: iso(addDays(0)), value: 142, note: 'Avaliou 5★ e gerou cupom' },
    { id: 'k2', clientId: 'c4', sentiment: 'positive', date: iso(addDays(-1)), value: 189, note: 'Avaliou 5★ no Google' },
    { id: 'k3', clientId: 'c7', sentiment: 'positive', date: iso(addDays(-2)), value: 96, note: 'Indicou uma amiga' }
  ];
}

function referralSeed() {
  return [
    { id: 'r1', clientId: 'c8', friend: 'Marina Martins', date: iso(addDays(-1)), status: 'Resgatado', value: 549 },
    { id: 'r2', clientId: 'c7', friend: 'Aline Rocha', date: iso(addDays(-3)), status: 'Resgatado', value: 469 },
    { id: 'r3', clientId: 'c4', friend: 'Diego Alves', date: iso(addDays(-6)), status: 'Cupom enviado', value: 0 },
    { id: 'r4', clientId: 'c3', friend: 'Sofia Ferreira', date: iso(addDays(-10)), status: 'Resgatado', value: 629 }
  ];
}

/* name, categoria, SKU, preço, custo, estoque, estoque mínimo */
export const PRODUCT_ROWS = [
  ['Acuvue Oasys 6 meses', 'Lentes de contato', 'LC-ACUVUE-OASYS-6', 189.9, 112, 24, 10],
  ['Armação Titânio + progressivas', 'Óculos de grau', 'OC-TITANIO-PROG', 1290, 640, 8, 3],
  ['Biofinity 6 meses', 'Lentes de contato', 'LC-BIOFINITY-6', 169.9, 98, 18, 10],
  ['Wayfarer polarizada', 'Óculos de sol', 'OS-WAYFARER-POL', 459.9, 210, 12, 4],
  ['Kit solução + estojo', 'Cuidados', 'CU-KIT-SOLUCAO', 59.9, 24, 32, 40]
];
/* Valores do seed antigo (colunas trocadas) para corrigir dados salvos na migração v3. */
export const LEGACY_PRODUCT_COLS = {
  'LC-ACUVUE-OASYS-6': [189.9, 112, 24, 10], 'OC-TITANIO-PROG': [1290, 8, 6, 3], 'LC-BIOFINITY-6': [169.9, 18, 15, 10],
  'OS-WAYFARER-POL': [459.9, 12, 9, 4], 'CU-KIT-SOLUCAO': [59.9, 32, 40, 12]
};
function seedProducts() {
  const descriptions = {
    'LC-ACUVUE-OASYS-6': 'Lente de contato hidrogel de silicone, descarte semestral. Conforto prolongado para uso diário.',
    'OC-TITANIO-PROG': 'Armação em titânio leve com lentes progressivas. Ajuste e centralização incluídos.',
    'LC-BIOFINITY-6': 'Lente de contato mensal de alta oxigenação. Indicada para olhos secos.',
    'OS-WAYFARER-POL': 'Óculos de sol polarizado com proteção UV400. Armação clássica unissex.',
    'CU-KIT-SOLUCAO': 'Kit com solução multiuso, estojo e pinça para higiene das lentes.'
  };
  return PRODUCT_ROWS.map(([name, category, sku, price, cost, stock, minStock]) => ({
    id: 'p-' + sku.toLowerCase(), name, category, sku,
    price, cost, stock, minStock,
    description: descriptions[sku] || '', photo: '', active: true
  }));
}

export function normalizeProduct(p, fallbackOwner) {
  return {
    ...(p.createdAt ? { createdAt: p.createdAt, updatedAt: p.updatedAt } : {}),
    id: p.id || uid('p-'),
    name: String(p.name || 'Produto sem nome'),
    sku: String(p.sku || ''),
    category: PRODUCT_CATEGORIES.includes(p.category) ? p.category : 'Acessórios',
    description: String(p.description || ''),
    photo: String(p.photo || ''),
    price: Number(p.price) || 0,
    cost: Number(p.cost) || 0,
    stock: Math.max(0, Number(p.stock) || 0),
    minStock: Math.max(0, Number(p.minStock) || 0),
    movements: Array.isArray(p.movements) ? p.movements : [],
    active: p.active !== false,
    ownerUserId: p.ownerUserId || fallbackOwner || 'u1'
  };
}

export function freshState() {
  const fresh = {
    version: STATE_VERSION,
    clients: seedClients(), alerts: seedAlerts(), dispatches: seedDispatches(), purchases: seedPurchases(),
    spa: spaSeed(), checkins: checkinSeed(), referrals: referralSeed(), orders: [], cash: [], campaigns: [], surveys: [],
    integrations: { whatsapp: false, google: false, payments: false },
    products: seedProducts(), offers: clone(OFFER_SEED), users: clone(USER_SEED),
    currentUserId: 'u1', onboarded: false, customTemplates: [],
    userSettings: { u1: defaultUserSettings() }
  };
  OWNED_KEYS.forEach((key) => fresh[key].forEach((rec) => { rec.ownerUserId = rec.ownerUserId || 'u1'; }));
  return fresh;
}
