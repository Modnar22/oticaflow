/* Regras das vendas / ordens de serviço que o modo demo aplica sozinho (no servidor, o backend aplica as mesmas). */
import { todayIso } from '../core/dates.js';
import { uid } from '../core/ids.js';
import { state } from '../data/state.js';
import { makeMovement } from './stock.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export function computeTotals(order) {
  const subtotal = round2((order.items || []).reduce((s, i) => s + (Number(i.qty) || 0) * (Number(i.unitPrice) || 0), 0));
  const discount = round2(order.discount);
  const total = round2(Math.max(0, subtotal - discount));
  const paid = round2((order.payments || []).reduce((s, p) => s + (Number(p.amount) || 0), 0));
  return { subtotal, discount, total, paid, balance: round2(Math.max(0, total - paid)) };
}

export function validateOrder(order) {
  if (!order.clientId) return 'Selecione o cliente.';
  if (!(order.items || []).length) return 'Adicione pelo menos um item.';
  if ((order.items || []).some((i) => !String(i.description || '').trim())) return 'Descreva todos os itens.';
  const t = computeTotals(order);
  if (t.discount > t.subtotal) return 'O desconto não pode ser maior que o subtotal.';
  if (t.paid > t.total + 0.001) return 'Os pagamentos passam do total da venda.';
  return '';
}

/* Número, nome do cliente, totais e histórico de etapas (modo demo). */
export function prepareLocalOrder(data, before, userName) {
  const out = { ...(before || {}), ...data };
  if (before?.status === 'cancelado') throw Object.assign(new Error('Venda cancelada não pode ser alterada.'), { status: 409 });
  const err = validateOrder(out);
  if (err) throw Object.assign(new Error(err), { status: 422 });
  Object.assign(out, computeTotals(out));
  const client = (state.clients || []).find((c) => c.id === out.clientId);
  if (client) out.clientName = client.name;
  const at = new Date().toISOString();
  if (!before) {
    out.purchaseId = null;
    out.number = Math.max(0, ...(state.orders || []).map((o) => Number(o.number) || 0)) + 1;
    out.status = out.status || 'aguardando';
    out.statusHistory = [{ status: out.status, at, by: userName || '' }];
  } else {
    if (out.clientId !== before.clientId) throw Object.assign(new Error('O cliente de uma venda não pode ser trocado. Cancele e lance uma nova venda.'), { status: 409 });
    out.number = before.number;
    out.purchaseId = before.purchaseId;
    out.statusHistory = [...(before.statusHistory || [])];
    if (out.status !== before.status) out.statusHistory.push({ status: out.status, at, by: userName || '' });
  }
  return out;
}

/* ---------- Efeitos da venda no modo demo (no servidor, o backend faz o mesmo numa transação) ---------- */
function qtyByProduct(o) {
  const out = {};
  if (!o || o.status === 'cancelado') return out;
  (o.items || []).forEach((i) => { if (i.productId) out[i.productId] = (out[i.productId] || 0) + (Number(i.qty) || 1); });
  return out;
}
export function applyLocalOrderEffects(order, before) {
  const today = todayIso();
  const reason = !before ? `Venda OS #${order.number}` : order.status === 'cancelado' ? `Cancelamento OS #${order.number}` : `Ajuste da OS #${order.number}`;
  const oldQ = qtyByProduct(before), newQ = qtyByProduct(order);
  new Set([...Object.keys(oldQ), ...Object.keys(newQ)]).forEach((pid) => {
    const delta = (newQ[pid] || 0) - (oldQ[pid] || 0);
    const p = (state.products || []).find((x) => x.id === pid);
    if (!delta || !p) return;
    p.stock = Math.max(0, (Number(p.stock) || 0) - delta);
    p.movements = [makeMovement({ type: delta > 0 ? 'saida' : 'entrada', qty: Math.abs(delta), reason, date: today, clientId: order.clientId, clientName: order.clientName }), ...(p.movements || [])];
  });
  state.purchases = state.purchases || [];
  const purchase = state.purchases.find((p) => p.id === order.purchaseId);
  const data = {
    clientId: order.clientId, productId: (order.items.find((i) => i.productId) || {}).productId || null, amount: order.total, date: order.date,
    description: `OS #${order.number} — ${order.items.map((i) => i.description).join(', ')}`.slice(0, 80), source: order.source || 'other'
  };
  if (order.status === 'cancelado') {
    state.purchases = state.purchases.filter((p) => p.id !== order.purchaseId);
    order.purchaseId = null;
  } else if (purchase) Object.assign(purchase, data);
  else {
    const rec = { id: uid('b'), ownerUserId: state.currentUserId, ...data };
    state.purchases.unshift(rec);
    order.purchaseId = rec.id;
  }
  const c = (state.clients || []).find((x) => x.id === order.clientId);
  if (!c) return;
  if (!before) {
    const main = order.items.find((i) => i.kind === 'armacao' && i.productId) || order.items.find((i) => i.productId) || order.items[0];
    const prod = (state.products || []).find((p) => p.id === main?.productId);
    Object.assign(c, { product: prod?.name || main?.description || c.product, productId: prod?.id || c.productId || null, purchaseDate: order.date, returned: true });
    if (['Lentes de contato', 'Óculos de grau', 'Óculos de sol'].includes(prod?.category)) c.type = prod.category;
  } else if (order.status === 'entregue' && before.status !== 'entregue') c.deliveryDate = today;
}
