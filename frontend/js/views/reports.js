/* Relatórios: receita, retorno, ticket, canais, ranking de produtos e CSV. */
import { $, esc } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { money, money2, pctChange, pctLabel, slugUpper } from '../core/format.js';
import { state } from '../data/state.js';
import {
  channelSplit, monthRevenue, monthlyLimit, productMetrics, returnStats, revenueEntries, sentThisMonth, totalRevenue, totalSent, recoveredPurchases } from '../domain/metrics.js';
import { currentBrand, owned, us } from '../domain/session.js';
import { PURCHASE_SOURCES } from '../domain/catalog.js';
import { exportCsv } from '../ui/files.js';
import { themeColor } from '../ui/theme.js';

/* Receita recuperada por origem (lembrete/campanha), em barras. */
function renderSourceBreakdown(entries) {
  const wrap = $('#sourceBreakdown');
  if (!wrap) return;
  const by = {};
  entries.forEach((e) => { by[e.source] = (by[e.source] || 0) + e.amount; });
  const rows = Object.entries(by).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...rows.map((r) => r[1]));
  const primary = themeColor('--primary') || '#2563eb';
  wrap.innerHTML = rows.map(([src, v]) => `<div class="funnel-row"><div class="funnel-row-top"><span>${esc(t(PURCHASE_SOURCES[src] || src))}</span><b>${money(v)}</b></div>
    <div class="funnel-bar"><span style="width:${Math.max(2, v / max * 100)}%;background:${primary}"></span></div></div>`).join('')
    || `<p class="muted-text">${t('Nenhuma venda recuperada ainda. Ao lançar uma venda, a origem é sugerida pelo último lembrete enviado ao cliente.')}</p>`;
}

export function renderReports() {
  const rev = totalRevenue();
  const sent = totalSent();
  const { returned } = returnStats();
  const purchases = recoveredPurchases();
  const entries = revenueEntries();
  const ticket = entries.length ? rev / entries.length : 0;
  const { wa, total } = channelSplit();
  const waPct = total ? Math.round(wa / total * 100) : 0;
  const prev = Number(us().revenuePrevious) || 0;

  $('#reportRevenue').textContent = money(rev);
  $('#reportRevenueDelta').textContent = prev ? t('{pct} no mês vs. período anterior', { pct: pctLabel(pctChange(monthRevenue(), prev)) }) : (purchases.length === 1 ? t('{n} compra registrada', { n: purchases.length }) : t('{n} compras registradas', { n: purchases.length }));
  renderSourceBreakdown(entries);
  $('#reportReturned').textContent = String(returned);
  $('#reportReturnedSub').textContent = t('de {n} lembretes', { n: sent });
  $('#reportTicket').textContent = money2(ticket);
  $('#reportTicketSub').textContent = `${entries.length} venda${entries.length === 1 ? '' : 's'} registrada${entries.length === 1 ? '' : 's'}`;
  $('#reportOffers').textContent = String(owned(state.offers).filter((o) => o.active !== false).length);

  $('#donutTotal').textContent = String(sent);
  $('#donutWa').textContent = waPct + '%';
  const donut = $('#channelDonut');
  if (donut) donut.style.background = total ? `conic-gradient(#25d366 0 ${waPct}%, ${themeColor('--primary') || '#3b82f6'} ${waPct}% 100%)` : (themeColor('--line') || '#e7ecf3');
}

export function renderProducts() {
  const rows = owned(state.products).filter((p) => p.active).map((p) => ({ p, m: productMetrics(p) })).sort((a, b) => b.m.amount - a.m.amount);
  $('#productBody').innerHTML = rows.map(({ p, m }) => `<tr><td><strong style="color:var(--ink)">${esc(p.name)}</strong></td><td>${esc(p.category)}</td><td>${esc(m.reminders)}</td><td>${esc(m.conversion)}</td><td><strong style="color:var(--ink)">${esc(m.revenue)}</strong></td></tr>`).join('') || '<tr class="empty-row"><td colspan="5">Nenhum produto ativo no inventário.</td></tr>';
}

function downloadReport() {
  const { returned, rate } = returnStats();
  exportCsv(`relatorio-${slugUpper(currentBrand()).toLowerCase() || 'oticaflow'}.csv`, ['Métrica', 'Valor'], [
    ['Receita registrada (compras + Spa)', money(totalRevenue())],
    ['Receita no mês', money(monthRevenue())],
    ['Lembretes enviados', totalSent()],
    ['Disparos no mês', `${sentThisMonth()} / ${monthlyLimit()}`],
    ['Clientes que retornaram', returned],
    ['Taxa de retorno', rate.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%'],
    ['Ofertas ativas', owned(state.offers).filter((o) => o.active !== false).length]
  ]);
}

export function bindReports() {
  $('#downloadReport').addEventListener('click', downloadReport);
}
