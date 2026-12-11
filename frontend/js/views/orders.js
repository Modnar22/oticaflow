/* Vendas + ordens de serviço: itens, pagamento, etapas do pedido, impressão da OS e aviso de "óculos prontos". */
import { addressLine, formatCpf } from '../core/br.js';
import { $, esc } from '../core/dom.js';
import { fmt, fmtFull, monthKey, todayIso } from '../core/dates.js';
import { t } from '../core/i18n.js';
import { money2 } from '../core/format.js';
import { api } from '../data/api.js';
import { isServer, state } from '../data/state.js';
import { AUTOMATION_KEYWORDS, ORDER_FLOW, ORDER_ITEM_KINDS, ORDER_STATUS, PAYMENT_METHODS, PURCHASE_SOURCES } from '../domain/catalog.js';
import { findClient } from '../domain/events.js';
import { integrationOn } from '../domain/channels.js';
import { deliver, sendManualWhatsapp, showSendError, templateForAutomation } from '../domain/messaging.js';
import { computeTotals, validateOrder } from '../domain/orders.js';
import { currentBrand, isAutomationOn, owned, us } from '../domain/session.js';
import { logAuditEvent } from './clients.js';
import { openSession } from './cash.js';
import { exportCsv } from '../ui/files.js';
import { forceCloseModal, openModal } from '../ui/modal.js';
import { switchView } from '../ui/nav.js';
import { toast, toastError } from '../ui/toast.js';
import { fillClientPicker, fillProductPicker, findProduct } from './pickers.js';
import { renderAll } from './render.js';
import { sendSurvey, surveyForOrder, surveyOpen, surveyStatusLabel } from './surveys.js';

let tab = 'abertas';
let detailOrderId = null;
let editingOrderId = null;
let rows = [];

const methodOptions = (sel = 'pix') => Object.entries(PAYMENT_METHODS).map(([k, v]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${esc(t(v))}</option>`).join('');
const statusBadge = (s) => `<span class="badge ${ORDER_STATUS[s]?.cls || 'badge-neutral'}">${esc(t(ORDER_STATUS[s]?.short || s))}</span>`;
const isOpen = (o) => !['entregue', 'cancelado'].includes(o.status);
const nextStatus = (s) => { const i = ORDER_FLOW.indexOf(s); return i >= 0 && i < ORDER_FLOW.length - 1 ? ORDER_FLOW[i + 1] : null; };
export function findOrder(id) { return (state.orders || []).find((o) => o.id === id) || null; }

/* ---------- Lista ---------- */
const TABS = [
  ['abertas', 'Em aberto', isOpen],
  ...ORDER_FLOW.map((s) => [s, ORDER_STATUS[s].short, (o) => o.status === s]),
  ['cancelado', 'Canceladas', (o) => o.status === 'cancelado'],
  ['todas', 'Todas', () => true]
];

export function renderOrders() {
  const all = owned(state.orders || []).slice().sort((a, b) => (b.number || 0) - (a.number || 0));
  const tabsEl = $('#orderTabs');
  if (!tabsEl) return;
  tabsEl.innerHTML = TABS.map(([key, label, fn]) => `<button type="button" role="tab" class="status-tab${key === tab ? ' active' : ''}" aria-selected="${key === tab}" data-order-tab="${key}">${esc(t(label))} <em>${all.filter(fn).length}</em></button>`).join('');
  const q = ($('#orderSearch')?.value || '').toLowerCase().trim();
  const filter = (TABS.find(([k]) => k === tab) || TABS[0])[2];
  const list = all.filter((o) => filter(o) && (!q || String(o.number) === q.replace(/\D/g, '') || String(o.clientName || '').toLowerCase().includes(q)));
  $('#ordersBody').innerHTML = list.map((o) => {
    const late = o.expectedDate && isOpen(o) && o.status !== 'pronto' && o.expectedDate < todayIso();
    return `<tr data-order="${esc(o.id)}" style="cursor:pointer">
      <td><strong>#${esc(o.number)}</strong></td>
      <td><strong>${esc(o.clientName || '—')}</strong><small style="display:block;color:var(--muted)">${esc((o.items || []).map((i) => i.description).join(', ').slice(0, 60))}</small></td>
      <td>${o.date ? fmt(o.date) : '—'}</td>
      <td>${o.expectedDate ? `<span class="${late ? 'danger-text' : ''}">${fmt(o.expectedDate)}${late ? ` • ${t('atrasado')}` : ''}</span>` : '—'}</td>
      <td>${money2(o.total)}</td>
      <td>${o.balance > 0 && o.status !== 'cancelado' ? `<strong class="danger-text">${money2(o.balance)}</strong>` : `<span style="color:var(--muted)">${t('Quitado')}</span>`}</td>
      <td>${statusBadge(o.status)}</td>
      <td><button type="button" class="row-action" aria-label="${esc(t('Abrir OS {n}', { n: o.number }))}"><svg class="icon"><use href="#i-chevron-right"></use></svg></button></td></tr>`;
  }).join('') || `<tr class="empty-row"><td colspan="8">${t('Nenhuma venda nesta etapa.')}</td></tr>`;
  $('#orderCount').textContent = `${list.length} ${list.length === 1 ? t('venda') : t('vendas')}`;
  const month = all.filter((o) => o.status !== 'cancelado' && String(o.date).startsWith(monthKey()));
  $('#ordMonthTotal').textContent = money2(month.reduce((s, o) => s + (Number(o.total) || 0), 0));
  $('#ordMonthCount').textContent = `${month.length} ${month.length === 1 ? t('venda') : t('vendas')}`;
  $('#ordInProgress').textContent = all.filter((o) => ['aguardando', 'laboratorio', 'montagem'].includes(o.status)).length;
  const ready = all.filter((o) => o.status === 'pronto').length;
  $('#ordReady').textContent = ready;
  $('#ordBalance').textContent = money2(all.filter((o) => o.status !== 'cancelado').reduce((s, o) => s + (Number(o.balance) || 0), 0));
  const nav = $('#navOrdersCount');
  if (nav) { nav.textContent = ready; nav.hidden = !ready; }
}

/* ---------- Nova venda ---------- */
function itemRow(item = {}) {
  const kind = item.kind || 'armacao';
  return `<div class="order-item" data-kind="${kind}">
    <span class="order-item-kind">${esc(t(ORDER_ITEM_KINDS[kind] || kind))}</span>
    <select class="oi-product" aria-label="${esc(t('Produto do inventário'))}"></select>
    <input class="oi-desc" maxlength="120" placeholder="${esc(t('Descrição'))}" value="${esc(item.description || '')}" aria-label="${esc(t('Descrição'))}" />
    <input class="oi-qty" type="number" min="1" max="999" value="${item.qty || 1}" aria-label="${esc(t('Quantidade'))}" />
    <input class="oi-price" type="number" min="0" step="0.01" value="${item.unitPrice ?? ''}" placeholder="0,00" aria-label="${esc(t('Valor unitário'))}" />
    <button type="button" class="icon-btn oi-remove" aria-label="${esc(t('Remover item'))}"><svg class="icon"><use href="#i-trash"></use></svg></button>
  </div>`;
}
function addItem(kind) {
  const wrap = $('#orderItems');
  wrap.insertAdjacentHTML('beforeend', itemRow({ kind }));
  const row = wrap.lastElementChild;
  fillProductPicker(row.querySelector('.oi-product'), { placeholder: t('Sem produto do estoque') });
  row.querySelector('.oi-desc').focus();
  updateFormTotals();
}
function readForm() {
  const f = $('#orderForm');
  const editing = editingOrderId ? findOrder(editingOrderId) : null;
  const items = [...$('#orderItems').children].map((row) => ({
    kind: row.dataset.kind,
    productId: row.querySelector('.oi-product').value || null,
    description: row.querySelector('.oi-desc').value.trim(),
    qty: Math.max(1, Math.round(Number(row.querySelector('.oi-qty').value) || 1)),
    unitPrice: Math.max(0, Number(row.querySelector('.oi-price').value) || 0)
  }));
  const paidNow = editing ? 0 : Math.max(0, Number(f.paidNow.value) || 0);
  const payments = editing ? (editing.payments || []) : paidNow > 0 ? [{ method: f.method.value, amount: Math.round(paidNow * 100) / 100, installments: Math.max(1, Number(f.installments.value) || 1), date: f.date.value || todayIso(), note: t('Entrada') }] : [];
  return {
    clientId: f.clientId.value, date: f.date.value || todayIso(), expectedDate: f.expectedDate.value || '', lab: f.lab.value.trim(),
    source: f.source.value, items, discount: Math.max(0, Number(f.discount.value) || 0), payments, notes: f.notes.value.trim(),
    status: editing ? editing.status : 'aguardando'
  };
}
function updateFormTotals() {
  const tt = computeTotals(readForm());
  $('#orderTotals').innerHTML = `<span>${t('Subtotal')} <strong>${money2(tt.subtotal)}</strong></span><span>${t('Desconto')} <strong>− ${money2(tt.discount)}</strong></span><span class="order-total-main">${t('Total')} <strong>${money2(tt.total)}</strong></span><span>${editingOrderId ? t('Já pago') : t('Pago agora')} <strong>${money2(tt.paid)}</strong></span><span>${t('Saldo a receber')} <strong class="${tt.balance > 0 ? 'danger-text' : ''}">${money2(tt.balance)}</strong></span>`;
}
function setOrderFormMode(order) {
  editingOrderId = order?.id || null;
  const f = $('#orderForm');
  $('#orderModalTitle').textContent = order ? t('Editar venda #{n}', { n: order.number }) : t('Nova venda');
  $('#orderSubmit').innerHTML = `<svg class="icon"><use href="#i-check"></use></svg> ${order ? t('Salvar alterações') : t('Registrar venda')}`;
  f.clientId.disabled = !!order;
  $('#orderPayNow').hidden = !!order;
  $('#orderEditNote').hidden = !order;
}
/* Origem sugerida: o último lembrete/campanha enviado ao cliente nos últimos 90 dias.
   Assim a venda entra como "receita recuperada" sem o vendedor precisar lembrar de marcar. */
export function suggestedSource(clientId) {
  if (!clientId) return 'other';
  const since = new Date(); since.setDate(since.getDate() - 90);
  const limit = since.toISOString().slice(0, 10);
  const last = owned(state.dispatches || []).filter((d) => d.clientId === clientId && String(d.date || '') >= limit)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .map((d) => Object.keys(AUTOMATION_KEYWORDS).find((k) => PURCHASE_SOURCES[k] && String(d.automation || '').includes(AUTOMATION_KEYWORDS[k])))
    .find(Boolean);
  return last || 'other';
}
export function openNewOrder(clientId = '') {
  const f = $('#orderForm');
  f.reset();
  setOrderFormMode(null);
  fillClientPicker(f.clientId, { selectedId: clientId, placeholder: t('Selecione o cliente') });
  f.date.value = todayIso();
  f.source.value = suggestedSource(clientId);
  $('#orderMethod').innerHTML = methodOptions('pix');
  $('#orderItems').innerHTML = '';
  forceCloseModal();
  openModal('orderModal');
  addItem('armacao');
  addItem('lente');
  if (clientId) $('#orderItems .oi-desc')?.focus(); else f.clientId.focus();
}
/* Edição dos itens, desconto e dados do pedido. Pagamentos já lançados ficam como estão (entram no caixa). */
function openEditOrder(id) {
  const o = findOrder(id); if (!o) return;
  const f = $('#orderForm');
  f.reset();
  setOrderFormMode(o);
  fillClientPicker(f.clientId, { selectedId: o.clientId });
  f.date.value = o.date || todayIso();
  f.expectedDate.value = o.expectedDate || '';
  f.lab.value = o.lab || '';
  f.source.value = o.source || 'other';
  f.discount.value = o.discount || 0;
  f.notes.value = o.notes || '';
  $('#orderItems').innerHTML = '';
  forceCloseModal();
  openModal('orderModal');
  (o.items || []).forEach((item) => {
    $('#orderItems').insertAdjacentHTML('beforeend', itemRow(item));
    const sel = $('#orderItems').lastElementChild.querySelector('.oi-product');
    fillProductPicker(sel, { selectedId: item.productId || '', placeholder: t('Sem produto do estoque') });
  });
  updateFormTotals();
}
/* No servidor, estoque, compra e cliente mudam junto com a venda: só recarregamos essas listas. */
async function syncOrderEffects() {
  if (!isServer()) return;
  await Promise.all([api.products.list(), api.purchases.list(), api.clients.list()]);
}
async function submitOrder(e) {
  e.preventDefault();
  const data = readForm();
  const err = validateOrder(data);
  if (err) { toast(t(err), 'error'); return; }
  const btn = $('#orderSubmit');
  btn.disabled = true;
  let order;
  const editing = editingOrderId;
  try {
    if (editing) {
      const { clientId, payments, status, ...patch } = data;
      order = await api.orders.update(editing, patch);
    } else {
      order = await api.orders.create(data);
    }
    await syncOrderEffects();
  } catch (error) { toastError(error); return; } finally { btn.disabled = false; }
  editingOrderId = null;
  forceCloseModal();
  renderAll();
  if (!editing && order.paid > 0) warnCashClosed();
  toast(editing ? t('Venda #{n} atualizada: {total}.', { n: order.number, total: money2(order.total) })
    : t('Venda #{n} registrada: {total}.', { n: order.number, total: money2(order.total) }));
  openOrderDetail(order.id);
}

/* ---------- Detalhe da OS ---------- */
export function openOrderDetail(id) {
  const o = findOrder(id); if (!o) return;
  detailOrderId = id;
  const c = findClient(o.clientId);
  $('#orderDetailTitle').textContent = `OS #${o.number} • ${o.clientName || ''}`;
  $('#orderDetailSub').textContent = [fmtFull(o.date), o.lab ? `${t('Laboratório')}: ${o.lab}` : '', o.expectedDate ? `${t('Previsão')}: ${fmtFull(o.expectedDate)}` : ''].filter(Boolean).join(' • ');
  const cancelled = o.status === 'cancelado';
  $('#orderSteps').innerHTML = cancelled
    ? `<div class="order-step cancelled">${t('Venda cancelada')}</div>`
    : ORDER_FLOW.map((s, i) => `<div class="order-step${ORDER_FLOW.indexOf(o.status) >= i ? ' done' : ''}${o.status === s ? ' current' : ''}"><span>${i + 1}</span>${esc(t(ORDER_STATUS[s].short))}</div>`).join('');
  $('#orderDetailItems').innerHTML = (o.items || []).map((i) => `<div class="order-line"><span><small>${esc(t(ORDER_ITEM_KINDS[i.kind] || i.kind))}</small>${esc(i.description)}${i.qty > 1 ? ` × ${i.qty}` : ''}</span><strong>${money2(i.qty * i.unitPrice)}</strong></div>`).join('');
  $('#orderDetailTotals').innerHTML = `<span>${t('Subtotal')} <strong>${money2(o.subtotal)}</strong></span>${o.discount ? `<span>${t('Desconto')} <strong>− ${money2(o.discount)}</strong></span>` : ''}<span class="order-total-main">${t('Total')} <strong>${money2(o.total)}</strong></span><span>${t('Pago')} <strong>${money2(o.paid)}</strong></span><span>${t('Saldo')} <strong class="${o.balance > 0 ? 'danger-text' : ''}">${money2(o.balance)}</strong></span>`;
  $('#orderDetailPayments').innerHTML = (o.payments || []).map((p) => `<div class="order-line"><span><small>${fmt(p.date)}</small>${esc(t(PAYMENT_METHODS[p.method] || p.method))}${p.installments > 1 ? ` • ${p.installments}x` : ''}${p.note ? ` • ${esc(p.note)}` : ''}</span><strong>${money2(p.amount)}</strong></div>`).join('') || `<p class="muted-text">${t('Nenhum pagamento ainda.')}</p>`;
  $('#orderPayForm').hidden = cancelled || !(o.balance > 0);
  $('#orderPayMethod').innerHTML = methodOptions('pix');
  $('#orderPayForm').amount.value = o.balance > 0 ? o.balance : '';
  $('#orderDetailHistory').innerHTML = (o.statusHistory || []).slice().reverse().map((h) => `<div class="timeline-item"><span class="timeline-dot ${h.status === 'cancelado' ? 'red' : 'blue'}"><svg class="icon"><use href="#i-check-circle"></use></svg></span><div class="timeline-body"><strong>${esc(t(ORDER_STATUS[h.status]?.label || h.status))}</strong><p>${esc(h.by || '')}</p></div><span class="timeline-time">${h.at ? fmt(String(h.at).slice(0, 10)) : ''}</span></div>`).join('');
  const notes = $('#orderDetailNotes');
  notes.hidden = !o.notes; notes.textContent = o.notes ? `${t('Observações')}: ${o.notes}` : '';
  const next = nextStatus(o.status);
  const adv = $('#orderAdvance');
  adv.hidden = cancelled || !next;
  if (next) adv.innerHTML = `<svg class="icon"><use href="#i-chevron-right"></use></svg> ${esc(t('Mover para "{etapa}"', { etapa: t(ORDER_STATUS[next].short) }))}`;
  $('#orderCancel').hidden = cancelled || o.status === 'entregue';
  $('#orderEdit').hidden = cancelled;
  $('#orderReceipt').hidden = cancelled;
  $('#orderReceiptWa').hidden = cancelled || !c;
  $('#orderNotify').hidden = o.status !== 'pronto' || !c;
  const sv = surveyForOrder(o.id);
  $('#orderSurvey').hidden = o.status !== 'entregue' || !c || sv?.status === 'respondida';
  $('#orderSurvey').innerHTML = `<svg class="icon"><use href="#i-whatsapp"></use></svg> ${surveyOpen(sv) ? t('Reenviar pesquisa') : t('Enviar pesquisa')}`;
  $('#orderSurveyStatus').textContent = surveyStatusLabel(o);
  $('#orderSurveyStatus').hidden = !surveyStatusLabel(o);
  if (o.status === 'pronto') $('#orderNotify').innerHTML = `<svg class="icon"><use href="#i-whatsapp"></use></svg> ${o.readyNotifiedAt ? t('Avisar de novo') : t('Avisar cliente')}`;
  forceCloseModal();
  openModal('orderDetailModal');
}

async function advance() {
  const o = findOrder(detailOrderId); if (!o) return;
  const next = nextStatus(o.status); if (!next) return;
  if (next === 'entregue' && o.balance > 0 && !window.confirm(t('Ainda há {saldo} a receber. Entregar mesmo assim?', { saldo: money2(o.balance) }))) return;
  let updated;
  try {
    updated = await api.orders.update(o.id, { status: next });
    if (next === 'entregue') await syncOrderEffects();
  } catch (err) { toastError(err); return; }
  renderAll();
  toast(t('OS #{n}: {etapa}.', { n: o.number, etapa: t(ORDER_STATUS[next].label) }));
  if (next === 'pronto') await notifyReady(updated, { auto: true });
  if (next === 'entregue') await sendSurvey(updated, { auto: true });
  openOrderDetail(o.id);
}

/* Aviso "seus óculos estão prontos": automático pelo canal conectado; sem canal, oferece o WhatsApp manual. */
async function notifyReady(o, { auto = false } = {}) {
  const c = findClient(o.clientId);
  if (!c) return;
  if (auto && !isAutomationOn('ready')) { toast(t('Automação "Óculos prontos" pausada: use "Avisar cliente" para enviar manualmente.'), 'info'); return; }
  const template = templateForAutomation('ready');
  const vars = { os: String(o.number), saldo: o.balance > 0 ? ` ${t('Saldo a pagar na retirada: {v}.', { v: money2(o.balance) })}` : '' };
  const markSent = async () => { try { await api.orders.update(o.id, { readyNotifiedAt: new Date().toISOString() }); } catch (_) { /* aviso já saiu */ } };
  if (integrationOn('whatsapp')) {
    try {
      const r = await deliver({ client: c, preferred: 'whatsapp', automation: 'Óculos prontos', serverAutomation: 'ready', template, vars, result: 'Aviso de óculos prontos' });
      if (!r) throw new Error('Canal não conectado.');
      await markSent();
      toast(t('Aviso de óculos prontos enviado para {nome}.', { nome: c.name }));
      renderAll();
      return;
    } catch (err) { if (!auto) { showSendError(err); return; } }
  }
  if (auto && !window.confirm(t('Abrir o WhatsApp para avisar {nome} que os óculos estão prontos?', { nome: c.name }))) return;
  const sent = await sendManualWhatsapp({ client: c, template, automationId: 'ready', vars });
  if (sent) await markSent();
}

async function receivePayment(e) {
  e.preventDefault();
  const o = findOrder(detailOrderId); if (!o) return;
  const f = e.target;
  const amount = Math.round((Number(f.amount.value) || 0) * 100) / 100;
  if (!(amount > 0)) { toast('Informe o valor recebido.', 'error'); return; }
  if (amount > o.balance + 0.001) { toast(t('O valor passa do saldo ({saldo}).', { saldo: money2(o.balance) }), 'error'); return; }
  try {
    await api.orders.update(o.id, { payments: [...(o.payments || []), { method: f.method.value, amount, installments: 1, date: todayIso(), note: t('Recebimento') }] });
  } catch (err) { toastError(err); return; }
  renderAll();
  toast(t('Recebido {v} na OS #{n}.', { v: money2(amount), n: o.number }));
  warnCashClosed();
  openOrderDetail(o.id);
}

async function cancelOrder() {
  const o = findOrder(detailOrderId); if (!o) return;
  if (!window.confirm(t('Cancelar a venda #{n}? Os itens voltam ao estoque e a receita sai dos relatórios. A venda fica no histórico.', { n: o.number }))) return;
  try {
    await api.orders.update(o.id, { status: 'cancelado' });
    await syncOrderEffects();
  } catch (err) { toastError(err); return; }
  renderAll();
  toast(t('Venda #{n} cancelada.', { n: o.number }), 'info');
  openOrderDetail(o.id);
}

/* Recebimento sem caixa aberto: o valor entra no caixa do dia quando ele for aberto, mas vale o lembrete. */
function warnCashClosed() {
  if (!openSession()) toast(t('O caixa de hoje não está aberto. Abra o caixa para conferir os recebimentos no fim do dia.'), 'info', { label: t('Abrir Caixa'), onClick: () => switchView('cash') });
}

/* ---------- Recibo e termo de garantia ---------- */
const addMonths = (iso, n) => { const d = new Date(`${iso}T12:00:00`); d.setMonth(d.getMonth() + Number(n || 0)); return d.toISOString().slice(0, 10); };
const brDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '—');
/* Garantia conta da entrega; antes de entregar, da data da venda. */
export function warrantyInfo(o, settings = us()) {
  const delivered = (o.statusHistory || []).filter((h) => h.status === 'entregue').map((h) => String(h.at).slice(0, 10)).pop();
  const start = delivered || o.date;
  const kinds = new Set((o.items || []).map((i) => i.kind));
  const frame = Number(settings.warrantyFrameMonths ?? 12), lens = Number(settings.warrantyLensMonths ?? 3);
  const lines = [];
  if (kinds.has('armacao') && frame > 0) lines.push({ label: 'Armação', months: frame, until: addMonths(start, frame) });
  if ((kinds.has('lente') || kinds.has('tratamento')) && lens > 0) lines.push({ label: 'Lentes e tratamentos', months: lens, until: addMonths(start, lens) });
  return { start, delivered: !!delivered, lines, terms: settings.warrantyTerms || '' };
}
export function receiptText(o) {
  const w = warrantyInfo(o);
  const items = (o.items || []).map((i) => `• ${i.qty > 1 ? `${i.qty}x ` : ''}${i.description}: ${money2(i.qty * i.unitPrice)}`).join('\n');
  const pays = (o.payments || []).map((p) => `• ${brDate(p.date)} ${t(PAYMENT_METHODS[p.method] || p.method)}${p.installments > 1 ? ` (${p.installments}x)` : ''}: ${money2(p.amount)}`).join('\n');
  const war = w.lines.map((l) => `• ${t(l.label)}: ${t('até {data}', { data: brDate(l.until) })}`).join('\n');
  return [
    t('Olá, {nome}! Segue o recibo da sua compra na {loja}.', { nome: (o.clientName || '').split(' ')[0], loja: currentBrand() }),
    '', `*${t('Recibo — OS nº {n}', { n: o.number })}* (${brDate(o.date)})`, items,
    o.discount ? `${t('Desconto')}: − ${money2(o.discount)}` : null, `*${t('Total')}: ${money2(o.total)}*`,
    pays ? `\n${t('Pagamentos')}:\n${pays}` : null, o.balance > 0 ? `${t('Saldo a pagar')}: ${money2(o.balance)}` : t('Pagamento quitado. Obrigado!'),
    war ? `\n*${t('Garantia')}*${w.delivered ? '' : ` (${t('contada a partir da entrega')})`}:\n${war}` : null,
    w.terms ? `\n${w.terms}` : null
  ].filter((x) => x != null).join('\n');
}
function printReceipt(o) {
  const c = findClient(o.clientId) || {};
  const s = us();
  const w = warrantyInfo(o);
  const win = window.open('', '_blank', 'width=820,height=900');
  if (!win) { toast('Permita pop-ups para imprimir o recibo.', 'error'); return; }
  const lines = (o.items || []).map((i) => `<tr><td>${esc(i.description)}</td><td class="r">${i.qty}</td><td class="r">${money2(i.unitPrice)}</td><td class="r">${money2(i.qty * i.unitPrice)}</td></tr>`).join('');
  const pays = (o.payments || []).map((p) => `<tr><td>${brDate(p.date)}</td><td>${esc(PAYMENT_METHODS[p.method] || p.method)}${p.installments > 1 ? ` (${p.installments}x)` : ''}</td><td class="r">${money2(p.amount)}</td></tr>`).join('') || '<tr><td colspan="3">—</td></tr>';
  const war = w.lines.map((l) => `<li><b>${esc(l.label)}:</b> ${l.months} ${l.months === 1 ? 'mês' : 'meses'} — até ${brDate(l.until)}</li>`).join('');
  const shop = [s.lgpdCnpj ? `CNPJ ${esc(s.lgpdCnpj)}` : '', s.lgpdAddress ? esc(s.lgpdAddress) : ''].filter(Boolean).join(' • ');
  win.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Recibo OS ${esc(o.number)}</title><style>
    body{font:12px/1.5 system-ui,sans-serif;color:#0f172a;max-width:760px;margin:24px auto;padding:0 16px}header{display:flex;justify-content:space-between;border-bottom:2px solid #0f172a;padding-bottom:8px;margin-bottom:12px}
    h1{font-size:18px;margin:0}h2{font-size:14px;margin:18px 0 6px}.muted{color:#0f172a}table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #e2e8f0;padding:5px 6px;text-align:left}th{background:#f8fafc}.r{text-align:right}
    .tot{text-align:right;margin-top:6px}.box{border:1px solid #cbd5e1;border-radius:8px;padding:10px 14px}.sign{display:flex;gap:40px;margin-top:40px}.sign div{flex:1;border-top:1px solid #0f172a;padding-top:4px;text-align:center}
    @media print{body{margin:0}}</style></head><body>
    <header><div><h1>${esc(currentBrand())}</h1><div class="muted">${shop}</div></div><div class="r"><b>RECIBO — OS nº ${esc(o.number)}</b><div class="muted">${brDate(o.date)}</div></div></header>
    <p><b>Cliente:</b> ${esc(o.clientName || c.name || '')}${c.cpf ? ` • CPF ${esc(formatCpf(c.cpf))}` : ''}${c.phone ? ` • ${esc(c.phone)}` : ''}</p>
    <table><thead><tr><th>Descrição</th><th class="r">Qtd</th><th class="r">Unit.</th><th class="r">Total</th></tr></thead><tbody>${lines}</tbody></table>
    <p class="tot">Subtotal ${money2(o.subtotal)}${o.discount ? ` • Desconto ${money2(o.discount)}` : ''} • <b>Total ${money2(o.total)}</b></p>
    <h2>Pagamentos</h2><table><thead><tr><th>Data</th><th>Forma</th><th class="r">Valor</th></tr></thead><tbody>${pays}</tbody></table>
    <p class="tot"><b>${o.balance > 0 ? `Saldo a pagar: ${money2(o.balance)}` : 'Pagamento quitado'}</b></p>
    <p>Recebemos de ${esc(o.clientName || '')} a quantia de <b>${money2(o.paid)}</b> referente aos itens acima.</p>
    <h2>Termo de garantia</h2><div class="box">${war ? `<ul>${war}</ul>` : '<p>Itens sem garantia de fabricação.</p>'}
    <p class="muted">${w.delivered ? `Prazos contados da entrega em ${brDate(w.start)}.` : 'Prazos contados a partir da entrega dos óculos.'}</p>
    ${w.terms ? `<p>${esc(w.terms)}</p>` : ''}</div>
    <div class="sign"><div>${esc(currentBrand())}</div><div>${esc(o.clientName || 'Cliente')}</div></div>
    <script>window.onload=()=>window.print()<\/script></body></html>`);
  win.document.close();
  logAuditEvent('print', 'orders', `Recibo da OS #${o.number} impresso`, o.id);
}
async function sendReceipt(o) {
  const c = findClient(o.clientId); if (!c) return;
  const template = { name: 'Recibo e garantia', body: receiptText(o), links: [], transactional: true };
  if (integrationOn('whatsapp')) {
    try {
      const r = await deliver({ client: c, preferred: 'whatsapp', automation: 'Recibo e garantia', serverAutomation: 'receipt', template, result: 'Recibo enviado' });
      if (r) { toast(t('Recibo enviado para {nome}.', { nome: c.name })); renderAll(); return; }
    } catch (err) { showSendError(err); return; }
  }
  await sendManualWhatsapp({ client: c, template });
}

/* ---------- Impressão da OS (via do cliente e da loja) ---------- */
function printOrder() {
  const o = findOrder(detailOrderId); if (!o) return;
  const c = findClient(o.clientId) || {};
  const w = window.open('', '_blank', 'width=820,height=900');
  if (!w) { toast('Permita pop-ups para imprimir a OS.', 'error'); return; }
  const lines = (o.items || []).map((i) => `<tr><td>${esc(ORDER_ITEM_KINDS[i.kind] || i.kind)}</td><td>${esc(i.description)}</td><td class="r">${i.qty}</td><td class="r">${money2(i.unitPrice)}</td><td class="r">${money2(i.qty * i.unitPrice)}</td></tr>`).join('');
  const pays = (o.payments || []).map((p) => `<tr><td>${fmt(p.date)}</td><td>${esc(PAYMENT_METHODS[p.method] || p.method)}${p.installments > 1 ? ` (${p.installments}x)` : ''}</td><td class="r">${money2(p.amount)}</td></tr>`).join('') || '<tr><td colspan="3">—</td></tr>';
  const via = (label) => `<section><header><div><h1>${esc(currentBrand())}</h1><p>${esc(label)}</p></div><div class="os">OS nº ${esc(o.number)}<small>${fmtFull(o.date)}</small></div></header>
    <p><b>Cliente:</b> ${esc(o.clientName || c.name || '')}${c.phone ? ` • ${esc(c.phone)}` : ''}${c.cpf ? ` • CPF ${esc(formatCpf(c.cpf))}` : ''}</p>
    ${addressLine(c) ? `<p><b>Endereço:</b> ${esc(addressLine(c))}</p>` : ''}
    <p><b>Laboratório:</b> ${esc(o.lab || '—')} &nbsp; <b>Previsão de entrega:</b> ${o.expectedDate ? fmtFull(o.expectedDate) : '—'} &nbsp; <b>Etapa:</b> ${esc(ORDER_STATUS[o.status]?.label || o.status)}</p>
    <table><thead><tr><th>Tipo</th><th>Descrição</th><th class="r">Qtd</th><th class="r">Unit.</th><th class="r">Total</th></tr></thead><tbody>${lines}</tbody></table>
    <p class="tot">Subtotal ${money2(o.subtotal)} • Desconto ${money2(o.discount)} • <b>Total ${money2(o.total)}</b> • Pago ${money2(o.paid)} • <b>Saldo ${money2(o.balance)}</b></p>
    <table><thead><tr><th>Data</th><th>Pagamento</th><th class="r">Valor</th></tr></thead><tbody>${pays}</tbody></table>
    ${o.notes ? `<p><b>Observações:</b> ${esc(o.notes)}</p>` : ''}
    <p class="sign">Assinatura do cliente: ______________________________________</p></section>`;
  w.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>OS ${esc(o.number)}</title><style>
    body{font:12px/1.45 system-ui,sans-serif;color:#0f172a;margin:24px}section{border:1px solid #cbd5e1;border-radius:8px;padding:16px;margin-bottom:22px;page-break-inside:avoid}
    header{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:1px solid #e2e8f0;margin-bottom:8px}h1{font-size:18px;margin:0}header p{margin:2px 0 8px;color:#0f172a}
    .os{font-size:16px;font-weight:700;text-align:right}.os small{display:block;font-size:11px;font-weight:400;color:#0f172a}p{margin:4px 0}
    table{width:100%;border-collapse:collapse;margin:8px 0}th,td{border-bottom:1px solid #e2e8f0;padding:4px 6px;text-align:left}th{background:#f8fafc}.r{text-align:right}
    .tot{text-align:right}.sign{margin-top:22px}@media print{body{margin:0}}</style></head><body>${via('Via do cliente')}${via('Via da loja')}<script>window.onload=()=>window.print()<\/script></body></html>`);
  w.document.close();
}

function exportOrders() {
  const list = owned(state.orders || []);
  const br = (d) => (d ? d.split('-').reverse().join('/') : '');
  exportCsv('vendas-oticaflow.csv', ['OS', 'Data', 'Cliente', 'Itens', 'Subtotal', 'Desconto', 'Total', 'Pago', 'Saldo', 'Etapa', 'Previsão', 'Laboratório', 'Origem'],
    list.map((o) => [o.number, br(o.date), o.clientName, (o.items || []).map((i) => `${i.qty}x ${i.description}`).join(' | '), o.subtotal, o.discount, o.total, o.paid, o.balance,
      ORDER_STATUS[o.status]?.label || o.status, br(o.expectedDate), o.lab || '', PURCHASE_SOURCES[o.source] || '']));
}

export function bindOrders() {
  $('#orderForm').clientId.addEventListener('change', (e) => { if (!editingOrderId) $('#orderForm').source.value = suggestedSource(e.target.value); });
  $('#newOrder').addEventListener('click', () => openNewOrder());
  $('#exportOrders').addEventListener('click', exportOrders);
  $('#orderSearch').addEventListener('input', renderOrders);
  $('#orderTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-order-tab]'); if (b) { tab = b.dataset.orderTab; renderOrders(); } });
  $('#ordersBody').addEventListener('click', (e) => { const tr = e.target.closest('tr[data-order]'); if (tr) openOrderDetail(tr.dataset.order); });
  $('#orderForm').addEventListener('submit', submitOrder);
  $('#orderForm').addEventListener('input', updateFormTotals);
  $('#orderForm').querySelector('.order-item-add').addEventListener('click', (e) => { const b = e.target.closest('[data-add-item]'); if (b) addItem(b.dataset.addItem); });
  $('#orderItems').addEventListener('click', (e) => {
    const rm = e.target.closest('.oi-remove');
    if (rm) { rm.closest('.order-item').remove(); updateFormTotals(); }
  });
  $('#orderItems').addEventListener('change', (e) => {
    if (!e.target.classList.contains('oi-product')) return;
    const row = e.target.closest('.order-item');
    const p = findProduct(e.target.value);
    if (!p) return;
    row.querySelector('.oi-desc').value = p.name;
    if (Number(p.price) > 0) row.querySelector('.oi-price').value = p.price;
    if ((Number(p.stock) || 0) <= 0) toast(t('"{nome}" está sem estoque.', { nome: p.name }), 'info');
    updateFormTotals();
  });
  $('#orderAdvance').addEventListener('click', advance);
  $('#orderEdit').addEventListener('click', () => openEditOrder(detailOrderId));
  $('#orderReceipt').addEventListener('click', () => { const o = findOrder(detailOrderId); if (o) printReceipt(o); });
  $('#orderReceiptWa').addEventListener('click', () => { const o = findOrder(detailOrderId); if (o) sendReceipt(o); });
  $('#orderCancel').addEventListener('click', cancelOrder);
  $('#orderPrint').addEventListener('click', printOrder);
  $('#orderNotify').addEventListener('click', () => { const o = findOrder(detailOrderId); if (o) notifyReady(o); });
  $('#orderSurvey').addEventListener('click', async () => { const o = findOrder(detailOrderId); if (o) { await sendSurvey(o); openOrderDetail(o.id); } });
  $('#orderPayForm').addEventListener('submit', receivePayment);
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-open-order]');
    if (b) { switchView('orders'); openOrderDetail(b.dataset.openOrder); }
  });
}
