/* Moldura do app: marca, usuário, saudação, notificações, busca global, selo de modo e menu do usuário. */
import { $, esc } from '../core/dom.js';
import { todayIso } from '../core/dates.js';
import { t } from '../core/i18n.js';
import { userInitials } from '../core/format.js';
import { api } from '../data/api.js';
import { isServer, runtime, state } from '../data/state.js';
import { ACCESS_LABELS } from '../domain/catalog.js';
import { activeAlerts, alertAgo, findClient } from '../domain/events.js';
import { monthlyLimit, returnStats, sentThisMonth, messageDispatches } from '../domain/metrics.js';
import { currentBrand, currentLogo, currentUser, owned, us } from '../domain/session.js';
import { switchView } from '../ui/nav.js';
import { toast, toastError } from '../ui/toast.js';
import { logout } from './auth.js';
import { renderClients } from './clients.js';
import { renderInventory } from './inventory.js';
import { openUserModal } from './users.js';

function brandMarkup() {
  const logo = currentLogo();
  return logo ? `<img src="${esc(logo)}" alt="Logotipo" />` : '<svg class="icon"><use href="#i-eye"></use></svg>';
}
export function applyBrand() {
  const name = currentBrand();
  const parts = name.trim().split(/\s+/);
  const last = parts.pop() || 'ÓticaFlow';
  const rest = parts.join(' ');
  $('#brandMark').innerHTML = brandMarkup();
  $('#brandWordmark').innerHTML = `${esc(rest)}${rest ? ' ' : ''}<span>${esc(last)}</span>`;
  $('#couponBrand').textContent = name;
  $('#previewMark').innerHTML = brandMarkup();
  $('#previewName').textContent = name;
  document.title = `${name} — ${t('Gestão inteligente para óticas')}`;
  if ($('#phoneTitle')) $('#phoneTitle').textContent = name;
}
function greetingForHour(hour) {
  if (hour >= 5 && hour < 12) return t('Bom dia');
  if (hour >= 12 && hour < 18) return t('Boa tarde');
  return t('Boa noite');
}
export function updateGreeting() {
  const first = String(currentUser().name || '').trim().split(/\s+/)[0] || t('usuário');
  const g = $('#greetingText'); if (g) g.textContent = greetingForHour(new Date().getHours());
  const n = $('#greetingName'); if (n) n.textContent = first;
}
export function applyUser() {
  const u = currentUser();
  const ini = userInitials(u.name);
  ['sideUserAvatar', 'topUserAvatar'].forEach((id) => { const el = $('#' + id); if (el) el.textContent = ini; });
  ['sideUserName', 'topUserName'].forEach((id) => { const el = $('#' + id); if (el) el.textContent = u.name; });
  const role = $('#sideUserRole'); if (role) role.textContent = u.role || t('Usuário');
  const unit = $('#topUserUnit'); if (unit) unit.textContent = u.unit || '—';
  updateGreeting();
}

/* Selo discreto do modo de dados. */
export function applyMode() {
  document.body.classList.toggle('server-mode', isServer());
  document.body.classList.toggle('demo-mode', !isServer());
  const badge = $('#modeBadge');
  if (!badge) return;
  badge.hidden = false;
  badge.className = 'mode-badge ' + (isServer() ? 'server' : 'demo');
  badge.textContent = isServer() ? t('Servidor local • dados salvos no banco') : t('Modo demo (dados salvos neste navegador)');
  badge.title = isServer() ? t('Conectado ao servidor do ÓticaFlow') : t('Nenhum servidor encontrado: os dados ficam apenas neste navegador.');
}

/* ---------- Notificações ---------- */
function notificationItems() {
  const items = [];
  const alert = activeAlerts()[0];
  if (alert) {
    const c = findClient(alert.clientId);
    items.push(['i-alert', 'var(--red-soft)', 'var(--red)', `${c?.name || t('Cliente')}: ${alert.message}`, alertAgo(alert), 'alerts']);
  }
  const tIso = todayIso();
  const sentToday = messageDispatches().filter((d) => d.date === tIso).length;
  if (sentToday) items.push(['i-refresh', 'var(--primary-soft)', 'var(--primary)', sentToday === 1 ? t('{n} mensagem enviada hoje.', { n: sentToday }) : t('{n} mensagens enviadas hoje.', { n: sentToday }), t('hoje'), 'automations', '#dispatchHistory']);
  const confirmed = owned(state.spa).filter((s) => s.status === 'Confirmado' && String(s.date) >= tIso).length;
  if (confirmed) items.push(['i-sparkles', 'var(--green-soft)', 'var(--green)', confirmed === 1 ? t('{n} atendimento confirmado na agenda do Spa.', { n: confirmed }) : t('{n} atendimentos confirmados na agenda do Spa.', { n: confirmed }), t('agenda'), 'spa']);
  const { returned } = returnStats();
  if (returned) items.push(['i-star', 'var(--amber-soft)', 'var(--amber)', returned === 1 ? t('{n} cliente voltou à loja após um lembrete.', { n: returned }) : t('{n} clientes voltaram à loja após um lembrete.', { n: returned }), t('total'), 'reports']);
  const used = sentThisMonth(), limit = monthlyLimit();
  if (used >= limit) items.push(['i-alert', 'var(--red-soft)', 'var(--red)', t('Limite mensal de disparos atingido ({usado}/{limite}).', { usado: used, limite: limit }), t('este mês'), 'settings', '#setMonthlyLimit']);
  return items;
}
function notificationSignature(items) { return items.map((i) => i[3]).join('|'); }
export function renderNotifications() {
  const items = notificationItems();
  $('#notifList').innerHTML = items.map(([icon, bg, color, text, time, view, anchor]) => `<button type="button" class="notif-item" data-notif-view="${view}" data-notif-anchor="${anchor || ''}"><span class="notif-icon" style="background:${bg};color:${color}"><svg class="icon"><use href="#${icon}"></use></svg></span><div><p>${esc(text)}</p><small>${esc(time)}</small></div><svg class="icon notif-go"><use href="#i-chevron-right"></use></svg></button>`).join('') || `<div style="padding:10px;color:var(--muted-2);font-size:11px">${esc(t('Nenhuma novidade por enquanto.'))}</div>`;
  const dot = $('.notif-dot');
  const unread = items.length > 0 && notificationSignature(items) !== (us().notifReadSig || '');
  if (dot) dot.style.display = unread ? '' : 'none';
  $('#notifBtn')?.setAttribute('aria-label', unread ? t('Notificações (há novidades)') : t('Notificações'));
}
async function markNotificationsRead() {
  try { await api.settings.update({ notifReadSig: notificationSignature(notificationItems()) }); } catch (err) { toastError(err); return; }
  renderNotifications();
  toast(t('Notificações marcadas como lidas'), 'info');
}

/* Busca global: clientes e produtos. */
function runGlobalSearch(q) {
  const term = String(q || '').trim().toLowerCase();
  if (!term) return;
  const clients = owned(state.clients).filter((c) => [c.name, c.product, c.phone, c.city].some((v) => String(v || '').toLowerCase().includes(term)));
  const products = owned(state.products).filter((p) => [p.name, p.sku, p.description, p.category].some((v) => String(v || '').toLowerCase().includes(term)));
  const goProducts = () => { $('#productSearch').value = q; switchView('inventory'); renderInventory(); };
  if (clients.length) {
    $('#clientSearch').value = q; switchView('clients'); renderClients();
    if (products.length) toast(t('{n} cliente(s) e {m} produto(s) encontrados.', { n: clients.length, m: products.length }), 'info', { label: t('Ver produtos'), onClick: goProducts });
  } else if (products.length) {
    goProducts();
  } else {
    toast(t('Nada encontrado para "{q}" em clientes ou produtos.', { q }), 'info');
  }
}

/* ---------- Menu do usuário (modo servidor: conta, equipe e Sair) ---------- */
function closeUserMenu() {
  const menu = $('#userMenu');
  if (!menu || menu.hidden) return;
  menu.hidden = true;
  ['#userMenuBtn', '#sideUserBtn'].forEach((s) => $(s)?.setAttribute('aria-expanded', 'false'));
}
function openUserMenu(anchor) {
  const menu = $('#userMenu');
  const u = runtime.user || {};
  $('#userMenuName').textContent = u.name || currentUser().name;
  $('#userMenuMeta').textContent = `${u.email || ''}${u.access ? ' • ' + t(ACCESS_LABELS[u.access] || u.access) : ''}`;
  $('#userMenuTeam').querySelector('span').textContent = u.access === 'admin' ? t('Usuários e acessos') : t('Minha conta');
  menu.hidden = false;
  const r = anchor.getBoundingClientRect();
  const width = menu.offsetWidth;
  const left = Math.max(8, Math.min(window.innerWidth - width - 8, r.right - width));
  const top = r.bottom + 8 + width > window.innerHeight && r.top > 200 ? r.top - menu.offsetHeight - 8 : r.bottom + 8;
  menu.style.left = `${left}px`;
  menu.style.top = `${Math.max(8, top)}px`;
  anchor.setAttribute('aria-expanded', 'true');
  menu.querySelector('button')?.focus();
}
function onUserButton(e) {
  if (!isServer()) { openUserModal(state.currentUserId); return; }
  e.stopPropagation();
  const menu = $('#userMenu');
  if (!menu.hidden) closeUserMenu(); else openUserMenu(e.currentTarget);
}

export function bindShell() {
  $('#notifBtn').addEventListener('click', (e) => { e.stopPropagation(); $('#notifPanel').classList.toggle('open'); });
  $('#notifList').addEventListener('click', (e) => {
    const item = e.target.closest('[data-notif-view]');
    if (!item) return;
    $('#notifPanel').classList.remove('open');
    switchView(item.dataset.notifView);
    const target = item.dataset.notifAnchor && document.querySelector(item.dataset.notifAnchor);
    if (target) setTimeout(() => target.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120);
  });
  document.addEventListener('click', (e) => {
    if (!$('#notifPanel').contains(e.target) && !e.target.closest('#notifBtn')) $('#notifPanel').classList.remove('open');
    if (!e.target.closest('#userMenu')) closeUserMenu();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { $('#notifPanel').classList.remove('open'); closeUserMenu(); } });
  window.addEventListener('resize', closeUserMenu);
  $('#markAllRead').addEventListener('click', markNotificationsRead);
  $('#globalSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') runGlobalSearch(e.target.value); });
  [$('#userMenuBtn'), $('#sideUserBtn')].forEach((btn) => btn?.addEventListener('click', onUserButton));
  $('#userMenuTeam').addEventListener('click', () => { closeUserMenu(); openUserModal(state.currentUserId); });
  $('#userMenuLogout').addEventListener('click', () => { closeUserMenu(); logout(); });
}
