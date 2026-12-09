import { $, $$ } from '../core/dom.js';

/* Menu lateral: recolhível no desktop (preferência salva) e gaveta no mobile. */
const SIDEBAR_PREF_KEY = 'oticaflow_sidebar_collapsed';
const mobileQuery = window.matchMedia('(max-width: 1020px)');
const listeners = [];

export function isMobileLayout() { return mobileQuery.matches; }
/* Avisado quando a largura útil muda (ex.: o carrossel remede os slides). */
export function onLayoutChange(fn) { listeners.push(fn); }

function syncMenuButton() {
  const btn = $('#menuBtn');
  if (!btn) return;
  const mobile = isMobileLayout();
  const expanded = mobile ? $('#sidebar').classList.contains('open') : !document.body.classList.contains('sidebar-collapsed');
  btn.setAttribute('aria-expanded', String(expanded));
  const label = mobile ? (expanded ? 'Fechar menu' : 'Abrir menu') : (expanded ? 'Recolher menu lateral' : 'Expandir menu lateral');
  btn.setAttribute('aria-label', label);
  btn.title = label;
  const use = btn.querySelector('use');
  if (use) use.setAttribute('href', mobile && expanded ? '#i-x' : '#i-menu');
}
export function openMobileSidebar(open) {
  $('#sidebar').classList.toggle('open', open);
  $('#sidebarOverlay').classList.toggle('show', open);
  document.body.classList.toggle('sidebar-open', open);
  syncMenuButton();
}
function toggleSidebar() {
  if (isMobileLayout()) { openMobileSidebar(!$('#sidebar').classList.contains('open')); return; }
  const collapsed = !document.body.classList.contains('sidebar-collapsed');
  document.body.classList.toggle('sidebar-collapsed', collapsed);
  try { localStorage.setItem(SIDEBAR_PREF_KEY, collapsed ? '1' : '0'); } catch (_) { /* sem persistência */ }
  syncMenuButton();
  setTimeout(() => listeners.forEach((fn) => fn()), 300);
}
export function initSidebar() {
  let collapsed = false;
  try { collapsed = localStorage.getItem(SIDEBAR_PREF_KEY) === '1'; } catch (_) { collapsed = false; }
  document.body.classList.toggle('sidebar-collapsed', collapsed);
  $$('.sidebar .nav-item').forEach((n) => { if (!n.title) n.title = n.querySelector('span')?.textContent || ''; });
  const onChange = () => { if (!isMobileLayout()) openMobileSidebar(false); syncMenuButton(); };
  if (mobileQuery.addEventListener) mobileQuery.addEventListener('change', onChange); else mobileQuery.addListener(onChange);
  $('#menuBtn').addEventListener('click', toggleSidebar);
  $('#sidebarOverlay').addEventListener('click', () => openMobileSidebar(false));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isMobileLayout() && $('#sidebar').classList.contains('open')) { openMobileSidebar(false); $('#menuBtn').focus(); }
  });
  syncMenuButton();
}
