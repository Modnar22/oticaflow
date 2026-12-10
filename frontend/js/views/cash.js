/* Caixa do dia: abertura com troco, recebimentos por forma de pagamento, sangria/suprimento e fechamento. */
import { $, esc } from '../core/dom.js';
import { todayIso } from '../core/dates.js';
import { t } from '../core/i18n.js';
import { money2 } from '../core/format.js';
import { api } from '../data/api.js';
import { state } from '../data/state.js';
import { PAYMENT_METHODS } from '../domain/catalog.js';
import { computeCash } from '../domain/cash.js';
import { currentBrand, owned } from '../domain/session.js';
import { onViewEnter } from '../ui/nav.js';
import { toast, toastError } from '../ui/toast.js';
import { logAuditEvent } from './clients.js';

const signed = (v) => (v < 0 ? `− ${money2(-v)}` : v > 0 ? `+ ${money2(v)}` : money2(0));
const brDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '—');
const hour = (at) => { const d = new Date(at); return isNaN(d) ? '' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const sessions = () => owned(state.cash || []).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
export const openSession = () => sessions().find((c) => c.status === 'aberto') || null;
let viewingId = null;   // caixa antigo aberto para consulta

function current() {
  if (viewingId) return sessions().find((c) => c.id === viewingId) || null;
  return openSession() || sessions().find((c) => c.date === todayIso()) || null;
}

export function renderCash() {
  // Caixa aberto: só uma borda avermelhada no item do menu (o texto fica para leitores de tela)
  const nav = document.querySelector('.nav-item[data-view="cash"]');
  const open = openSession();
  if (nav) {
    nav.classList.toggle('cash-is-open', !!open);
    nav.title = open ? t('Caixa aberto') : '';
    if (open) nav.setAttribute('aria-label', `${t('Caixa')} (${t('aberto')})`); else nav.removeAttribute('aria-label');
  }
  if (!$('#view-cash')) return;
  const s = current();
  const stale = open && open.date !== todayIso();
  $('#cashOpenCard').hidden = !!s;
  $('#cashOpenHint').textContent = t('Abra o caixa no início do dia informando o troco que está na gaveta.');
  $('#cashSession').hidden = !s;
  $('#cashPrint').hidden = !s;
  renderHistory();
  if (!s) return;
  const calc = computeCash(s);
  const closed = s.status === 'fechado';
  const summary = closed ? s.summary || calc.summary : calc.summary;
  const expected = closed ? s.expectedCash : calc.expectedCash;
  $('#cashStatus').innerHTML = `<span class="badge ${closed ? 'badge-neutral' : 'badge-success'}">${closed ? t('Fechado') : t('Aberto')}</span>
    <strong>${t('Caixa de {data}', { data: brDate(s.date) })}</strong>
    <span>${t('Aberto por {nome} às {hora} com troco de {valor}', { nome: esc(s.openedBy || '—'), hora: hour(s.openedAt), valor: money2(s.openingAmount) })}</span>
    ${closed ? `<span>${t('Fechado por {nome} às {hora}', { nome: esc(s.closedBy || '—'), hora: hour(s.closedAt) })}</span>` : ''}
    ${stale ? `<span class="danger-text">${t('Este caixa é de outro dia: feche-o para abrir o de hoje.')}</span>` : ''}
    ${viewingId ? `<button type="button" class="link-btn" id="cashBackToday">${t('Voltar ao caixa atual')}</button>` : ''}`;
  const methods = Object.keys(PAYMENT_METHODS).filter((m) => summary[m] || ['dinheiro', 'pix', 'credito', 'debito'].includes(m));
  const total = Object.values(summary).reduce((a, v) => a + Number(v), 0);
  $('#cashTiles').innerHTML = methods.map((m) => `<div class="card mini-stat"><span>${esc(t(PAYMENT_METHODS[m]))}</span><strong>${money2(summary[m] || 0)}</strong></div>`).join('')
    + `<div class="card mini-stat cash-total"><span>${t('Total recebido')}</span><strong>${money2(total)}</strong><small>${t('{n} venda(s)', { n: closed ? s.salesCount : calc.salesCount })}</small></div>`
    + `<div class="card mini-stat cash-total"><span>${t('Dinheiro esperado na gaveta')}</span><strong>${money2(expected)}</strong><small>${t('troco + dinheiro + suprimentos − sangrias')}</small></div>`
    + (closed ? `<div class="card mini-stat cash-total"><span>${t('Diferença')}</span><strong class="${s.difference < 0 ? 'danger-text' : ''}">${signed(s.difference)}</strong><small>${t('Contado: {v}', { v: money2(s.countedCash) })}</small></div>` : '');
  $('#cashPayments').innerHTML = calc.payments.map((p) => `<div class="order-line"><span><small>OS #${esc(p.number)}</small>${esc(p.clientName || '')} • ${esc(t(PAYMENT_METHODS[p.method] || p.method))}${p.installments > 1 ? ` (${p.installments}x)` : ''}</span><strong>${money2(p.amount)}</strong></div>`).join('')
    || `<p class="muted-text">${t('Nenhum recebimento neste dia.')}</p>`;
  $('#cashMoves').innerHTML = (s.movements || []).map((m) => `<div class="order-line"><span><small>${hour(m.at)} • ${esc(m.by || '')}</small>${m.type === 'sangria' ? t('Sangria') : t('Suprimento')}${m.note ? ` — ${esc(m.note)}` : ''}</span><strong class="${m.type === 'sangria' ? 'danger-text' : ''}">${m.type === 'sangria' ? '−' : '+'} ${money2(m.amount)}</strong></div>`).join('')
    || `<p class="muted-text">${t('Nenhuma sangria ou suprimento.')}</p>`;
  $('#cashMoveForm').hidden = closed;
  $('#cashCloseCard').hidden = closed;
  if (closed && s.notes) $('#cashStatus').insertAdjacentHTML('beforeend', `<span>${t('Observações')}: ${esc(s.notes)}</span>`);
  updateDiffPreview();
}

function renderHistory() {
  const list = sessions();
  $('#cashHistory').innerHTML = list.map((c) => {
    const total = Object.values(c.summary || {}).reduce((a, v) => a + Number(v), 0);
    const diff = c.status === 'fechado' ? `<strong class="${c.difference < 0 ? 'danger-text' : ''}">${signed(c.difference)}</strong>` : `<span class="badge badge-success">${t('Aberto')}</span>`;
    return `<tr data-cash="${esc(c.id)}" style="cursor:pointer"><td><strong>${brDate(c.date)}</strong></td><td>${esc(c.openedBy || '—')}</td><td>${esc(c.closedBy || '—')}</td>
      <td>${money2(total)}</td><td>${money2(c.expectedCash)}</td><td>${c.countedCash == null ? '—' : money2(c.countedCash)}</td><td>${diff}</td>
      <td><button type="button" class="row-action" aria-label="${esc(t('Ver caixa de {data}', { data: brDate(c.date) }))}"><svg class="icon"><use href="#i-chevron-right"></use></svg></button></td></tr>`;
  }).join('') || `<tr class="empty-row"><td colspan="8">${t('Nenhum caixa registrado ainda.')}</td></tr>`;
}

function updateDiffPreview() {
  const s = current();
  const el = $('#cashDiffPreview');
  if (!s || s.status === 'fechado' || !el) return;
  const counted = $('#cashCloseForm').countedCash.value;
  const expected = computeCash(s).expectedCash;
  if (counted === '') { el.textContent = t('Esperado na gaveta: {v}.', { v: money2(expected) }); el.className = 'limit-info'; return; }
  const diff = Math.round((Number(counted) - expected) * 100) / 100;
  el.textContent = diff === 0 ? t('Confere com o esperado ({v}).', { v: money2(expected) })
    : diff > 0 ? t('Sobra de {v} em relação ao esperado ({e}).', { v: money2(diff), e: money2(expected) })
      : t('Falta de {v} em relação ao esperado ({e}).', { v: money2(-diff), e: money2(expected) });
  el.className = `limit-info${diff < 0 ? ' danger-text' : ''}`;
}

async function openCash(e) {
  e.preventDefault();
  const amount = Math.max(0, Number(e.target.openingAmount.value) || 0);
  try { await api.cash.create({ openingAmount: Math.round(amount * 100) / 100, date: todayIso() }); } catch (err) { toastError(err); return; }
  viewingId = null;
  renderCash();
  toast(t('Caixa aberto com troco de {v}.', { v: money2(amount) }));
}
async function addMovement(e) {
  e.preventDefault();
  const s = current(); if (!s) return;
  const f = e.target;
  const amount = Math.round((Number(f.amount.value) || 0) * 100) / 100;
  if (!(amount > 0)) { toast('Informe o valor.', 'error'); return; }
  if (f.type.value === 'sangria' && !f.note.value.trim()) { toast('Informe o motivo da sangria.', 'error'); return; }
  try {
    await api.cash.update(s.id, { movements: [...(s.movements || []), { type: f.type.value, amount, note: f.note.value.trim() }] });
  } catch (err) { toastError(err); return; }
  f.reset();
  renderCash();
  toast(t('{tipo} de {v} lançada.', { tipo: f.type.value === 'sangria' ? t('Sangria') : t('Suprimento'), v: money2(amount) }));
}
async function closeCash(e) {
  e.preventDefault();
  const s = current(); if (!s) return;
  const f = e.target;
  if (f.countedCash.value === '') { toast('Informe o dinheiro contado na gaveta.', 'error'); return; }
  const counted = Math.round((Number(f.countedCash.value) || 0) * 100) / 100;
  const expected = computeCash(s).expectedCash;
  const diff = Math.round((counted - expected) * 100) / 100;
  if (diff !== 0 && !window.confirm(t('O dinheiro contado ({c}) é diferente do esperado ({e}). Fechar mesmo assim? A diferença fica registrada.', { c: money2(counted), e: money2(expected) }))) return;
  let closed;
  try { closed = await api.cash.update(s.id, { status: 'fechado', countedCash: counted, notes: f.notes.value.trim() }); } catch (err) { toastError(err); return; }
  f.reset();
  viewingId = closed.id;
  renderCash();
  toast(t('Caixa de {data} fechado.', { data: brDate(closed.date) }));
}

function printCash() {
  const s = current(); if (!s) return;
  const calc = computeCash(s);
  const closed = s.status === 'fechado';
  const summary = closed ? s.summary || {} : calc.summary;
  const w = window.open('', '_blank', 'width=720,height=860');
  if (!w) { toast('Permita pop-ups para imprimir.', 'error'); return; }
  const rows = Object.entries(summary).map(([m, v]) => `<tr><td>${esc(PAYMENT_METHODS[m] || m)}</td><td class="r">${money2(v)}</td></tr>`).join('') || '<tr><td colspan="2">—</td></tr>';
  const moves = (s.movements || []).map((m) => `<tr><td>${hour(m.at)}</td><td>${m.type === 'sangria' ? 'Sangria' : 'Suprimento'}${m.note ? ` — ${esc(m.note)}` : ''}</td><td>${esc(m.by || '')}</td><td class="r">${m.type === 'sangria' ? '−' : '+'} ${money2(m.amount)}</td></tr>`).join('') || '<tr><td colspan="4">—</td></tr>';
  w.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Caixa ${brDate(s.date)}</title><style>
    body{font:12px/1.5 system-ui,sans-serif;color:#0f172a;max-width:640px;margin:24px auto;padding:0 16px}h1{font-size:18px;margin:0 0 4px}h2{font-size:13px;margin:16px 0 4px}
    table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #e2e8f0;padding:4px 6px;text-align:left}.r{text-align:right}.big td{font-weight:700}.sign{margin-top:40px;border-top:1px solid #0f172a;width:60%;padding-top:4px}</style></head><body>
    <h1>${esc(currentBrand())} — Caixa de ${brDate(s.date)}</h1>
    <p>Aberto por ${esc(s.openedBy || '—')} às ${hour(s.openedAt)}${closed ? ` • Fechado por ${esc(s.closedBy || '—')} às ${hour(s.closedAt)}` : ' • (ainda aberto)'}</p>
    <h2>Recebimentos por forma de pagamento</h2><table>${rows}<tr class="big"><td>Total</td><td class="r">${money2(Object.values(summary).reduce((a, v) => a + Number(v), 0))}</td></tr></table>
    <h2>Sangrias e suprimentos</h2><table>${moves}</table>
    <h2>Conferência do dinheiro</h2><table>
      <tr><td>Troco inicial</td><td class="r">${money2(s.openingAmount)}</td></tr>
      <tr><td>Recebido em dinheiro</td><td class="r">${money2(summary.dinheiro || 0)}</td></tr>
      <tr><td>Suprimentos</td><td class="r">+ ${money2(calc.suprimento)}</td></tr>
      <tr><td>Sangrias</td><td class="r">− ${money2(calc.sangria)}</td></tr>
      <tr class="big"><td>Esperado na gaveta</td><td class="r">${money2(closed ? s.expectedCash : calc.expectedCash)}</td></tr>
      ${closed ? `<tr><td>Contado</td><td class="r">${money2(s.countedCash)}</td></tr><tr class="big"><td>Diferença</td><td class="r">${signed(s.difference)}</td></tr>` : ''}
    </table>${s.notes ? `<p><b>Observações:</b> ${esc(s.notes)}</p>` : ''}
    <p class="sign">Responsável pela conferência</p><script>window.onload=()=>window.print()<\/script></body></html>`);
  w.document.close();
  logAuditEvent('print', 'reports', `Resumo do caixa de ${brDate(s.date)} impresso`);
}

export function bindCash() {
  onViewEnter('cash', () => { viewingId = null; renderCash(); });
  $('#cashOpenForm').addEventListener('submit', openCash);
  $('#cashMoveForm').addEventListener('submit', addMovement);
  $('#cashCloseForm').addEventListener('submit', closeCash);
  $('#cashCloseForm').addEventListener('input', updateDiffPreview);
  $('#cashPrint').addEventListener('click', printCash);
  $('#cashHistory').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-cash]');
    if (!tr) return;
    viewingId = tr.dataset.cash === openSession()?.id ? null : tr.dataset.cash;
    renderCash();
    $('#view-cash').scrollIntoView({ behavior: 'smooth' });
  });
  $('#cashStatus').addEventListener('click', (e) => { if (e.target.closest('#cashBackToday')) { viewingId = null; renderCash(); } });
}
