/* Regras das vendas / ordens de serviço que o modo demo aplica sozinho (no servidor, o backend aplica as mesmas). */
import { state } from '../data/state.js';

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
    out.number = Math.max(0, ...(state.orders || []).map((o) => Number(o.number) || 0)) + 1;
    out.status = out.status || 'aguardando';
    out.statusHistory = [{ status: out.status, at, by: userName || '' }];
  } else {
    out.number = before.number;
    out.statusHistory = [...(before.statusHistory || [])];
    if (out.status !== before.status) out.statusHistory.push({ status: out.status, at, by: userName || '' });
  }
  return out;
}
