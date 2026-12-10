import { $, $$ } from '../core/dom.js';
import { isMobileLayout, openMobileSidebar } from './sidebar.js';
import { closeModal } from './modal.js';

const VIEW_LABELS = { dashboard: 'Visão geral', clients: 'Clientes', orders: 'Vendas', cash: 'Caixa', inventory: 'Inventário', automations: 'Automações', alerts: 'Alertas de atendimento', spa: 'Spa dos Óculos', referrals: 'Indicações', reports: 'Relatórios', settings: 'Configurações', integrations: 'Integrações' };
const enterHooks = {};
/* Uma view pode reagir à própria ativação (ex.: o painel remede o carrossel). */
export function onViewEnter(view, fn) { enterHooks[view] = fn; }

export function switchView(view, opts = {}) {
  const { push = true, scroll = true } = opts;
  if (!view || !$('#view-' + view)) view = view === 'integrations' ? 'settings' : 'dashboard';
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + view));
  $$('.nav-item').forEach((n) => n.classList.toggle('active', n.dataset.view === view));
  $('#crumb').textContent = VIEW_LABELS[view] || 'Visão geral';
  if (isMobileLayout()) openMobileSidebar(false);
  if (location.hash.slice(1) !== view) {
    if (push) history.pushState({ view }, '', '#' + view);
    else history.replaceState({ view }, '', '#' + view);
  }
  if (enterHooks[view]) setTimeout(enterHooks[view], 30);
  if (scroll) window.scrollTo({ top: 0, behavior: 'smooth' });
}

export function goIntegrations() {
  closeModal();
  if (document.getElementById('view-integrations')) switchView('integrations');
  else { switchView('settings'); setTimeout(() => $('#integrationSummaryCard')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60); }
}

export function bindNavigation() {
  document.addEventListener('click', (e) => {
    const el = e.target.closest('.nav-item[data-view], [data-goto]');
    if (el) { switchView(el.dataset.view || el.dataset.goto); return; }
    if (e.target.closest('[data-go-integrations]')) goIntegrations();
  });
  window.addEventListener('popstate', () => switchView(location.hash.slice(1) || 'dashboard', { push: false }));
  window.addEventListener('hashchange', () => {
    const v = location.hash.slice(1) || 'dashboard';
    if (!$('#view-' + v)?.classList.contains('active')) switchView(v, { push: false });
  });
}
