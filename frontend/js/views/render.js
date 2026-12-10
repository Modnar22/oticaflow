/* Pontos de re-renderização compartilhados entre as telas. */
import { $ } from '../core/dom.js';
import { channelNote } from '../domain/channels.js';
import { findClient } from '../domain/events.js';
import { isModalOpen } from '../ui/modal.js';
import { renderAlerts } from './alerts.js';
import { renderAutomations, renderDispatches, renderPreview, renderSimulator } from './automations.js';
import { currentDetailId, renderClients } from './clients.js';
import { renderOrders } from './orders.js';
import { renderCash } from './cash.js';
import { renderBirthdays } from './birthdays.js';
import { renderAreaChart, renderBars, renderCarousel, renderDashAlerts, renderFunnel, renderKpis, renderTimeline } from './dashboard.js';
import { renderInventory } from './inventory.js';
import { renderOffers, renderReferrals } from './referrals.js';
import { renderProducts, renderReports } from './reports.js';
import { renderIntegrationSummary } from './settings.js';
import { renderNotifications } from './shell.js';
import { renderSpa } from './spa.js';

export function renderAll() {
  renderClients(); renderOrders(); renderCash(); renderBirthdays(); renderAutomations(); renderSimulator(); renderDispatches(); renderAlerts(); renderSpa();
  renderReferrals(); renderProducts(); renderInventory(); renderCarousel(); renderNotifications();
  renderOffers(); renderReports(); renderTimeline(); renderBars(); renderAreaChart(); renderFunnel(); renderDashAlerts(); renderKpis();
}

/* Atualiza tudo que depende de disparos/receita, preservando o período do gráfico. */
export function refreshRevenueViews() {
  renderKpis(); renderDispatches(); renderBars(); renderAreaChart(); renderFunnel(); renderTimeline(); renderPreview(); renderSpa();
}

/* Tudo o que depende do estado das integrações. */
export function onIntegrationsChanged() {
  renderIntegrationSummary(); renderPreview(); renderTimeline(); renderReferrals();
  if (isModalOpen('detailModal') && currentDetailId()) {
    const note = $('#detailChannelNote'); const c = findClient(currentDetailId());
    if (note && c) { const n = channelNote(c.channel); note.textContent = n.text; note.classList.toggle('danger-text', n.blocked); }
  }
}
