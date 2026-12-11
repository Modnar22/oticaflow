/* Indicadores calculados no front a partir do cache (compras, disparos, Spa, clientes). */
import { DAY, fromIso, getToday, monthKey } from '../core/dates.js';
import { money } from '../core/format.js';
import { state } from '../data/state.js';
import { AUTOMATION_KEYWORDS } from './catalog.js';
import { owned, us } from './session.js';

/* Registros de pagamento recebidos pelo servidor não são disparos de mensagem. */
export function messageDispatches() { return owned(state.dispatches).filter((d) => d.automation !== 'Pagamento'); }
export function sentThisMonth() { const m = monthKey(); return messageDispatches().filter((d) => String(d.date || '').startsWith(m)).length; }
export function monthlyLimit() { return Math.max(1, Number(us().monthlyLimit) || 500); }
export function totalSent() { return messageDispatches().length; }

/* Compras atribuídas a um lembrete ou campanha. Venda de balcão (origem "other") é faturamento, não receita recuperada. */
export const recoveredPurchases = () => owned(state.purchases).filter((p) => (p.source || 'other') !== 'other');
export function revenueEntries() {
  const list = recoveredPurchases().map((p) => ({ date: p.date, amount: Number(p.amount) || 0, source: p.source || 'other' }));
  owned(state.spa).forEach((s) => { if (Number(s.saleValue) > 0 && s.date) list.push({ date: s.date, amount: Number(s.saleValue), source: 'spa' }); });
  return list;
}
export function totalRevenue() { return revenueEntries().reduce((s, e) => s + e.amount, 0); }
export function monthRevenue() { const m = monthKey(); return revenueEntries().filter((e) => String(e.date).startsWith(m)).reduce((s, e) => s + e.amount, 0); }
export function currentRange() { return us().chartRange === '30 dias' ? '30 dias' : '8 semanas'; }
export function revenueBuckets(range = currentRange()) {
  const now = getToday();
  const size = range !== '30 dias' ? 7 : 4;
  const buckets = Array(8).fill(0);
  revenueEntries().forEach((e) => {
    const day = e.date ? fromIso(e.date) : new Date(now);
    const age = Math.floor((now - day) / DAY);
    const idx = 7 - Math.floor(age / size);
    if (age >= 0 && idx >= 0 && idx < 8) buckets[idx] += e.amount;
  });
  return buckets;
}
/* Soma por semana (8 semanas, a última é a atual): items = [{ date, value }]. */
export function weeklySeries(items) {
  const now = getToday();
  const out = Array(8).fill(0);
  items.forEach(({ date, value = 1 }) => {
    if (!date) return;
    const age = Math.floor((now - fromIso(String(date).slice(0, 10))) / DAY);
    const idx = 7 - Math.floor(age / 7);
    if (age >= 0 && idx >= 0 && idx < 8) out[idx] += Number(value) || 0;
  });
  return out;
}

export function returnStats() {
  const clients = owned(state.clients);
  const returned = clients.filter((c) => c.returned).length;
  const rate = clients.length ? Math.round((returned / clients.length) * 1000) / 10 : 0;
  return { clients: clients.length, returned, rate };
}
export function channelSplit() {
  const list = messageDispatches();
  const wa = list.filter((d) => d.channel === 'WhatsApp').length;
  return { wa, total: list.length };
}
export function automationResult(a) {
  const list = messageDispatches().filter((d) => String(d.automation || '').includes(AUTOMATION_KEYWORDS[a.id] || a.title));
  const sales = revenueEntries().filter((e) => e.source === a.id);
  const amount = sales.reduce((s, e) => s + e.amount, 0);
  if (!list.length && !sales.length) return 'Sem resultados ainda';
  return `${list.length} disparo${list.length === 1 ? '' : 's'}${sales.length ? ' • ' + money(amount) : ''}`;
}
export function productMetrics(p) {
  const key = p.name.toLowerCase().split(' ')[0];
  const clients = owned(state.clients).filter((c) => (c.productId ? c.productId === p.id : String(c.product || '').toLowerCase().includes(key)));
  const ids = new Set(clients.map((c) => c.id));
  const names = new Set(clients.map((c) => c.name));
  const ds = messageDispatches().filter((d) => (d.clientId ? ids.has(d.clientId) : names.has(d.client)));
  const amount = recoveredPurchases().filter((b) => ids.has(b.clientId)).reduce((s, b) => s + (Number(b.amount) || 0), 0);
  const returned = clients.filter((c) => c.returned).length;
  return {
    reminders: String(ds.length),
    conversion: clients.length ? Math.round(returned / clients.length * 100) + '%' : '0%',
    revenue: money(amount),
    amount
  };
}
export function spaMetrics() {
  const m = monthKey();
  const month = owned(state.spa).filter((s) => String(s.date || '').startsWith(m));
  const done = month.filter((s) => s.status === 'Concluído');
  const sold = done.filter((s) => Number(s.saleValue) > 0);
  return {
    count: month.length,
    rate: done.length ? Math.round(sold.length / done.length * 100) : null,
    revenue: month.reduce((sum, s) => sum + (Number(s.saleValue) || 0), 0),
    done: done.length
  };
}
/* Produto do inventário que corresponde ao produto do cliente (para o link de pagamento). */
export function productForClient(c) {
  const linked = c?.productId ? owned(state.products).find((p) => p.id === c.productId && p.active && p.price > 0) : null;
  if (linked) return linked;
  const name = String(c?.product || '').toLowerCase();
  if (!name) return null;
  return owned(state.products).find((p) => p.active && p.price > 0 && (name.includes(p.name.toLowerCase()) || p.name.toLowerCase().includes(name)))
    || owned(state.products).find((p) => p.active && p.price > 0 && name.split(/\s+/)[0] && p.name.toLowerCase().startsWith(name.split(/\s+/)[0]))
    || null;
}
