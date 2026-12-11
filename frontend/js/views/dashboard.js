/* Visão geral: KPIs, gráficos, funil, próximos disparos, alertas e carrossel do catálogo. */
import { $, $$, esc } from '../core/dom.js';
import { addDays, diffDays, fmt, getToday, iso, monthKey, relLabel } from '../core/dates.js';
import { t, locale } from '../core/i18n.js';
import { initials, money, money2, moneyShort, pctChange, pctLabel } from '../core/format.js';
import { api } from '../data/api.js';
import { state } from '../data/state.js';
import { CATEGORY_IMAGES } from '../domain/catalog.js';
import { resolveChannel } from '../domain/channels.js';
import { activeAlerts, alertAgo, clientEvents, findClient } from '../domain/events.js';
import {
  currentRange, messageDispatches, monthRevenue, monthlyLimit, returnStats, revenueBuckets,
  revenueEntries, sentThisMonth, totalSent, recoveredPurchases, weeklySeries } from '../domain/metrics.js';
import { automationList, isAutomationOn, owned, us } from '../domain/session.js';
import { onViewEnter } from '../ui/nav.js';
import { onLayoutChange } from '../ui/sidebar.js';
import { themeColor } from '../ui/theme.js';
import { toastError } from '../ui/toast.js';
import { renderAutomations } from './automations.js';
import { campaignDiscount } from './campaigns.js';
import { openClientDetail } from './clients.js';
import { openProductModal } from './inventory.js';
import { renderReferrals } from './referrals.js';
import { renderProducts, renderReports } from './reports.js';
import { renderNotifications } from './shell.js';

function deltaEl(el, value, suffix = '', hasBaseline = true) {
  if (!el) return;
  if (!hasBaseline) {
    el.classList.remove('up', 'down');
    el.classList.add('neutral');
    el.textContent = 'sem base';
    el.title = 'Defina o período anterior em Configurações > Parâmetros dos indicadores';
    return;
  }
  el.classList.remove('neutral');
  el.title = '';
  const up = value >= 0;
  el.classList.toggle('up', up);
  el.classList.toggle('down', !up);
  el.innerHTML = `<svg class="icon"><use href="#i-${up ? 'arrow-up-right' : 'arrow-down'}"></use></svg> ${pctLabel(value)}${suffix}`;
}

function renderKpiCards() {
  const settings = us();
  const dispatches = messageDispatches(), alerts = activeAlerts();
  const { returned, rate: returnRate } = returnStats();
  const previousRate = Number(settings.returnPrevious) || 0;
  const revMonth = monthRevenue();
  const sentMonth = sentThisMonth();

  $('#kpiRecovered').textContent = money(revMonth);
  $('#kpiSent').textContent = String(sentMonth);
  $('#kpiReturn').textContent = returnRate.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';
  $('#kpiRisk').textContent = String(alerts.length);

  // Base: valor informado em Configurações; se vazio, o mês anterior calculado dos próprios dados.
  const prevKey = monthKey(new Date(getToday().getFullYear(), getToday().getMonth() - 1, 15));
  const revPrev = Number(settings.revenuePrevious) || revenueEntries().filter((e) => String(e.date).startsWith(prevKey)).reduce((a, e) => a + e.amount, 0);
  const sentPrev = Number(settings.sentPrevious) || dispatches.filter((x) => String(x.date || '').startsWith(prevKey)).length;
  deltaEl($('#deltaRevenue'), pctChange(revMonth, revPrev), '', revPrev > 0);
  deltaEl($('#deltaSent'), pctChange(sentMonth, sentPrev), '', sentPrev > 0);
  deltaEl($('#deltaReturn'), Math.round((returnRate - previousRate) * 10) / 10, ' p.p.', previousRate > 0);
  $('#footRevenue').textContent = revPrev > 0 ? (Number(settings.revenuePrevious) ? t('vs. {valor} no período anterior', { valor: money(revPrev) }) : t('vs. {valor} no mês anterior', { valor: money(revPrev) })) : t('Compras registradas neste mês');
  $('#footSent').textContent = sentPrev > 0 ? t('vs. {n} no mês anterior', { n: sentPrev }) : sentMonth ? t('Mensagens enviadas neste mês') : t('Nenhum disparo neste mês');
  $('#footReturn').textContent = returned === 1 ? t('{n} cliente voltou à loja', { n: returned }) : t('{n} clientes voltaram à loja', { n: returned });
  $('#footRisk').textContent = isAutomationOn('checkin') ? t('{n} check-ins com desconforto', { n: alerts.length }) : t('Check-in pausado: alertas suspensos');

  renderSparks();
  const buckets = revenueBuckets();
  $('#chartTotal').textContent = money(buckets.reduce((a, b) => a + b, 0));
  const chartDelta = $('#chartDelta');
  if (chartDelta) { chartDelta.classList.remove('up', 'down'); chartDelta.classList.add('neutral'); chartDelta.textContent = currentRange() === '30 dias' ? 'últimos 30 dias' : 'últimas 8 semanas'; }
  const f = funnelSets();
  const conv = f.reached.size ? Math.round(f.buyerIds.size / f.reached.size * 1000) / 10 : 0;
  $('#funnelInsight').textContent = conv.toLocaleString(locale(), { maximumFractionDigits: 1 }) + '%';

  $('#todayLabel').textContent = new Date().toLocaleDateString(locale(), { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }).toUpperCase();
  $('#heroRecoveredClients').textContent = returned === 1 ? t('{n} cliente', { n: returned }) : t('{n} clientes', { n: returned });
  const last = dispatches[0];
  $('#heroFloatTitle').textContent = last ? t('Último disparo') : t('Nenhum disparo ainda');
  $('#heroFloatText').textContent = last ? `${last.client} • ${last.channel}` : 'Use o simulador para começar';
}

/* Mini-gráficos dos cards: últimas 8 semanas com dados reais. */
function sparkPath(data) {
  const max = Math.max(...data, 0);
  return data.map((v, i) => `${i ? 'L' : 'M'}${Math.round(i * 120 / 7)} ${max ? Math.round(29 - (v / max) * 25) : 29}`).join(' ');
}
function renderSparks() {
  const series = {
    sparkRevenue: weeklySeries(revenueEntries().map((e) => ({ date: e.date, value: e.amount }))),
    sparkSent: weeklySeries(messageDispatches().map((d) => ({ date: d.date }))),
    sparkReturn: weeklySeries(recoveredPurchases().map((p) => ({ date: p.date }))),
    sparkRisk: weeklySeries(owned(state.checkins).filter((k) => k.sentiment === 'negative').map((k) => ({ date: k.date }))),
  };
  Object.entries(series).forEach(([id, data]) => { const p = $('#' + id); if (p) p.setAttribute('d', sparkPath(data)); });
}

/* Contadores do menu, card lateral e uso do limite mensal. */
function renderCounters() {
  const clients = owned(state.clients), alerts = activeAlerts();
  const sentMonth = sentThisMonth();
  $('#navAlertsCount').textContent = String(alerts.length);
  $('#navClientsCount').textContent = String(clients.length);
  $('#alertOpenCount').textContent = String(alerts.length);
  const active = automationList().filter((a) => a.on).length;
  $('#autoStatus').textContent = active === 1 ? t('{n} ativa', { n: active }) : t('{n} ativas', { n: active });
  $('#sideCardText').textContent = t('{a} automações ativas monitorando {n} cliente(s).', { a: active, n: clients.length });
  const limit = monthlyLimit();
  const pct = Math.round(sentMonth / limit * 100);
  $('#sideCardFoot').textContent = t('{a} de {b} disparos do mês ({pct}%)', { a: sentMonth, b: limit, pct: Math.min(100, pct) });
  $('#sideCardProgress').style.width = Math.min(100, pct) + '%';
  $('#sideCardProgress').classList.toggle('full', sentMonth >= limit);
  const limitInfo = $('#limitInfo');
  if (limitInfo) {
    limitInfo.textContent = sentMonth >= limit
      ? t('Limite atingido: {a}/{b} disparos neste mês. Novos envios estão bloqueados.', { a: sentMonth, b: limit })
      : t('{a}/{b} disparos usados neste mês.', { a: sentMonth, b: limit });
    limitInfo.classList.toggle('danger-text', sentMonth >= limit);
  }
}

/* KPIs + tudo que resume os mesmos números (relatórios, ranking, indicações, automações, notificações). */
export function renderKpis() {
  renderKpiCards();
  renderCounters();
  renderReports();
  renderProducts();
  renderReferrals();
  renderAutomations();
  renderNotifications();
}

export function renderBars(range = currentRange()) {
  const weekly = range !== '30 dias';
  const data = revenueBuckets(range);
  const labels = weekly ? ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8'] : Array.from({ length: 8 }, (_, i) => fmt(iso(addDays(-(7 - i) * 4))));
  const max = Math.max(...data, 1);
  $('#barsChart').innerHTML = data.map((v, i) => `<div class="bar-col"><span class="bar-value">${v ? esc(moneyShort(v)) : ''}</span><div class="bar ${i === data.length - 1 ? 'current' : ''}" style="height:${v ? Math.max(2, Math.round(v / max * 74)) : 0}%" title="${money(v)}"></div><span class="bar-label">${esc(labels[i])}</span></div>`).join('');
  $$('#chartRange button').forEach((b) => b.classList.toggle('active', b.textContent.trim() === range));
  const sub = $('#chartSub'); if (sub) sub.textContent = weekly ? 'Compras registradas nas últimas 8 semanas' : 'Compras registradas nos últimos 30 dias';
  const total = $('#chartTotal'); if (total) total.textContent = money(data.reduce((a, b) => a + b, 0));
  const delta = $('#chartDelta'); if (delta) delta.textContent = weekly ? 'últimas 8 semanas' : 'últimos 30 dias';
}

/* Funil: cada etapa é um subconjunto da anterior (clientes alcançados → voltaram → compraram). */
function funnelSets() {
  const reached = new Set(messageDispatches().map((d) => d.clientId).filter(Boolean));
  const buyerIds = new Set(recoveredPurchases().map((p) => p.clientId).filter((id) => reached.has(id)));
  const back = new Set(owned(state.clients).filter((c) => reached.has(c.id) && (c.returned || buyerIds.has(c.id))).map((c) => c.id));
  return { reached, back, buyerIds };
}

export function renderFunnel() {
  const { reached, back, buyerIds } = funnelSets();
  const total = Math.max(1, reached.size);
  const rows = [
    ['Clientes que receberam lembrete', reached.size, 100, themeColor('--primary')],
    ['Voltaram à loja', back.size, Math.round(back.size / total * 100), '#8b5cf6'],
    ['Compraram depois do lembrete', buyerIds.size, Math.round(buyerIds.size / total * 100), '#10b981']
  ];
  $('#funnel').innerHTML = rows.map(([label, value, pct, color]) => `<div class="funnel-row"><div class="funnel-row-top"><span>${label}</span><b>${value}</b></div><div class="funnel-bar"><span style="width:${Math.max(2, pct)}%;background:linear-gradient(90deg,${color}99,${color})"></span></div></div>`).join('');
}

export function renderTimeline() {
  const events = [];
  owned(state.clients).forEach((c) => clientEvents(c).forEach((e) => events.push({ ...e, client: c.name, clientId: c.id, days: diffDays(e.date) })));
  const upcoming = events.filter((e) => e.days >= -3 && e.days <= 70).sort((a, b) => a.days - b.days).slice(0, 5);
  const wrap = $('#nextReminders');
  wrap.innerHTML = upcoming.map((e) => {
    const title = e.days < 0 ? t('{tipo} — atrasado', { tipo: e.type }) : e.type;
    return `<button type="button" class="timeline-item timeline-clickable" data-client="${esc(e.clientId)}" title="Ver cliente"><span class="timeline-dot ${esc(e.tone)}"><svg class="icon"><use href="#${esc(e.icon)}"></use></svg></span><div class="timeline-body"><strong>${esc(title)}</strong><p>${esc(e.client)} • ${fmt(e.date)}</p><small>${e.days < 0 ? t('Disparo pendente') : t('Disparo automático agendado')}</small></div><span class="timeline-time">${relLabel(e.date)}</span></button>`;
  }).join('') || `<p style="padding:10px 0;color:var(--muted);font-size:11px">${t('Nenhum disparo próximo.')}</p>`;
  const paused = automationList().filter((a) => !a.on);
  if (paused.length) {
    wrap.innerHTML += `<p class="timeline-note">${t('{n} automação(ões) pausada(s): {lista}. Os lembretes correspondentes foram suspensos.', { n: paused.length, lista: paused.map((a) => esc(a.title)).join(', ') })}</p>`;
  }
  if (!resolveChannel('whatsapp')) {
    wrap.innerHTML += '<p class="timeline-note">Nenhum canal de mensagem conectado: os disparos agendados não serão enviados até você conectar WhatsApp.</p>';
  }
}

export function renderDashAlerts() {
  if (!isAutomationOn('checkin')) {
    $('#dashAlerts').innerHTML = '<div class="paused-note">Check-in de adaptação pausado: os alertas de desconforto estão suspensos.</div>';
    return;
  }
  $('#dashAlerts').innerHTML = activeAlerts().slice(0, 3).map((a) => {
    const c = findClient(a.clientId);
    return `<div class="alert-mini"><div class="avatar avatar-rose">${esc(initials(c?.name || '?'))}</div><div class="alert-mini-body"><strong>${esc(t(c?.name || 'Cliente'))}</strong><p>“${esc(a.message)}”</p><small>${esc(alertAgo(a))} • ${t('check-in 7 dias')}</small></div><button type="button" data-call="${esc(a.id)}">${t('Ligar')}</button></div>`;
  }).join('') || '<div style="padding:14px;color:#047857;background:var(--green-soft);border-radius:10px;font-size:11px;font-weight:700">Nenhum alerta em aberto. Tudo em dia! 🎉</div>';
}

/* ---------- Carrossel do catálogo ---------- */
let carouselItems = [];
let carouselIndex = 0;
export function renderCarousel() {
  carouselItems = owned(state.products).filter((p) => p.active).map((p) => ({ p, off: campaignDiscount(p.id) })).map(({ p, off }) => ({
    img: p.photo || CATEGORY_IMAGES[p.category] || 'assets/display.jpg',
    tag: off ? t('CAMPANHA -{pct}%', { pct: off }) : p.stock <= p.minStock ? t('ESTOQUE BAIXO') : t('NO CATÁLOGO'),
    name: p.name,
    meta: p.sku ? t('{categoria} • {sku}', { categoria: p.category, sku: p.sku }) : t(p.category),
    price: off ? money2(Math.round(p.price * (100 - off)) / 100) : money2(p.price),
    product: p.id
  }));
  $('#carouselTrack').innerHTML = carouselItems.map((it) => `<div class="slide"><div class="slide-img"><img src="${esc(it.img)}" alt="${esc(it.name)}" /><span class="slide-tag">${esc(it.tag)}</span></div><div class="slide-body"><strong>${esc(it.name)}</strong><small>${esc(it.meta)}</small><div class="slide-bottom"><span class="slide-price">${esc(it.price)}</span><button type="button" data-promo="${esc(it.product)}" title="Editar produto" aria-label="${esc(t('Editar {nome}', { nome: it.name }))}"><svg class="icon"><use href="#i-edit"></use></svg></button></div></div></div>`).join('') || `<p style="padding:6px 0;color:var(--muted-2);font-size:11px">${t('Nenhum produto ativo no inventário.')}</p>`;
  updateCarousel();
}
/* Mede a largura real do slide + gap (muda no mobile). */
function slideStep() {
  const track = $('#carouselTrack');
  const slide = track?.querySelector('.slide');
  if (!slide) return 252;
  const gap = parseFloat(getComputedStyle(track).columnGap || getComputedStyle(track).gap) || 0;
  return slide.getBoundingClientRect().width + gap;
}
function perView() {
  const w = $('.carousel-window');
  if (!w) return 1;
  const cs = getComputedStyle(w);
  const inner = w.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
  const gap = parseFloat(getComputedStyle($('#carouselTrack')).columnGap) || 0;
  return Math.max(1, Math.floor((inner + gap) / slideStep()));
}
export function updateCarousel() {
  const track = $('#carouselTrack');
  if (!track) return;
  const maxIndex = Math.max(0, carouselItems.length - perView());
  carouselIndex = Math.max(0, Math.min(carouselIndex, maxIndex));
  track.style.transform = `translateX(-${Math.round(carouselIndex * slideStep())}px)`;
  $('#carouselDots').innerHTML = Array.from({ length: maxIndex + 1 }, (_, i) => `<button type="button" class="${i === carouselIndex ? 'active' : ''}" data-dot="${i}" aria-label="Slide ${i + 1}"></button>`).join('');
}

export function bindDashboard() {
  onViewEnter('dashboard', updateCarousel);
  onLayoutChange(updateCarousel);
  // período do gráfico (persistido por usuário)
  $$('#chartRange button').forEach((b) => b.addEventListener('click', async () => {
    try {
      await api.settings.update({ chartRange: b.textContent.trim() === '30 dias' ? '30 dias' : '8 semanas' });
      renderBars();
    } catch (err) { toastError(err); }
  }));
  $('#carouselPrev').addEventListener('click', () => { carouselIndex = Math.max(0, carouselIndex - 1); updateCarousel(); });
  $('#carouselNext').addEventListener('click', () => { carouselIndex = Math.min(Math.max(0, carouselItems.length - perView()), carouselIndex + 1); updateCarousel(); });
  $('#carouselDots').addEventListener('click', (e) => { const d = e.target.closest('[data-dot]'); if (d) { carouselIndex = +d.dataset.dot; updateCarousel(); } });
  window.addEventListener('resize', updateCarousel);
  $('#carouselTrack').addEventListener('click', (e) => { const b = e.target.closest('[data-promo]'); if (b) openProductModal(b.dataset.promo); });
  $('#nextReminders').addEventListener('click', (e) => {
    const item = e.target.closest('[data-client]');
    if (item) openClientDetail(item.dataset.client);
  });
}
