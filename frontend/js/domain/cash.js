/* Caixa do dia: resumo por forma de pagamento e dinheiro esperado na gaveta.
   No servidor, o backend calcula o mesmo (e é ele quem vale no fechamento). */
import { todayIso } from '../core/dates.js';
import { state } from '../data/state.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/* Recebimentos das vendas no dia (vendas canceladas não contam). */
export function cashPayments(day, orders = state.orders || []) {
  const out = [];
  orders.forEach((o) => {
    if (o.status === 'cancelado') return;
    (o.payments || []).forEach((p) => { if (p.date === day) out.push({ ...p, orderId: o.id, number: o.number, clientName: o.clientName }); });
  });
  return out;
}

export function computeCash(session, orders = state.orders || []) {
  const pays = cashPayments(session.date, orders);
  const summary = {};
  pays.forEach((p) => { summary[p.method] = round2((summary[p.method] || 0) + Number(p.amount)); });
  const moves = session.movements || [];
  const sangria = round2(moves.filter((m) => m.type === 'sangria').reduce((s, m) => s + Number(m.amount), 0));
  const suprimento = round2(moves.filter((m) => m.type === 'suprimento').reduce((s, m) => s + Number(m.amount), 0));
  const expectedCash = round2(Number(session.openingAmount || 0) + (summary.dinheiro || 0) + suprimento - sangria);
  const total = round2(Object.values(summary).reduce((s, v) => s + v, 0));
  return { summary, salesCount: new Set(pays.map((p) => p.orderId)).size, sangria, suprimento, expectedCash, total, payments: pays };
}

const fail = (msg, status = 409) => { throw Object.assign(new Error(msg), { status }); };

/* Mesmas regras do servidor, para o modo demonstração. */
export function prepareLocalCash(data, before, userName) {
  const now = new Date().toISOString();
  const out = { ...(before || {}), ...data };
  if (!before) {
    const other = (state.cash || []).find((c) => c.status === 'aberto' || c.date === (out.date || todayIso()));
    if (other) fail(`Já existe um caixa para ${other.date}. Feche o caixa aberto antes de abrir outro (um caixa por dia).`);
    Object.assign(out, { date: out.date || todayIso(), status: 'aberto', openedAt: now, openedBy: userName, movements: [], countedCash: null, closedAt: '', closedBy: '' });
  } else {
    if (before.status === 'fechado') fail('Caixa fechado não pode ser alterado.');
    const old = before.movements || [];
    const next = out.movements || [];
    const key = (m) => `${m.type}|${round2(m.amount)}|${m.note || ''}`;
    if (next.slice(0, old.length).map(key).join() !== old.map(key).join()) fail('Sangrias e suprimentos já lançados não podem ser alterados.');
    Object.assign(out, { date: before.date, openedAt: before.openedAt, openedBy: before.openedBy, movements: [...old, ...next.slice(old.length).map((m) => ({ ...m, at: now, by: userName }))] });
  }
  const calc = computeCash(out);
  Object.assign(out, { summary: calc.summary, salesCount: calc.salesCount, expectedCash: calc.expectedCash });
  if (out.status === 'fechado') {
    if (out.countedCash == null || out.countedCash === '') fail('Informe o dinheiro contado na gaveta para fechar o caixa.', 422);
    Object.assign(out, { closedAt: now, closedBy: userName, difference: round2(Number(out.countedCash) - calc.expectedCash) });
  } else Object.assign(out, { countedCash: null, difference: 0, closedAt: '', closedBy: '' });
  return out;
}
