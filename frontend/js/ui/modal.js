import { $, $$ } from '../core/dom.js';

let lastFocusedBeforeModal = null;
/* Modais obrigatórios (onboarding/primeiro acesso) não fecham com Esc nem com clique fora. */
const BLOCKING = ['#onboardModal.open'];

function trapModalFocus(e) {
  if (e.key !== 'Tab') return;
  const modal = $('.modal.open');
  if (!modal) return;
  const focusable = $$('button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])', modal)
    .filter((el) => el.offsetParent !== null);
  if (!focusable.length) return;
  const first = focusable[0], last = focusable[focusable.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

export function openModal(id) {
  if (!$('.modal.open')) lastFocusedBeforeModal = document.activeElement;
  $('#modalBackdrop').classList.add('open');
  $$('.modal').forEach((m) => m.classList.remove('open'));
  const modal = $('#' + id);
  modal.classList.add('open');
  const target = modal.querySelector('input:not([type="hidden"]), select, textarea, button');
  if (target) setTimeout(() => target.focus(), 40);
}
export function isModalOpen(id) { return !!$('#' + id)?.classList.contains('open'); }
function isBlockingModalOpen() { return BLOCKING.some((sel) => !!$(sel)); }
export function closeModal() {
  if (isBlockingModalOpen()) return;
  forceCloseModal(true);
}
export function forceCloseModal(restoreFocus = false) {
  $('#modalBackdrop').classList.remove('open');
  $$('.modal').forEach((m) => m.classList.remove('open'));
  if (restoreFocus && lastFocusedBeforeModal && lastFocusedBeforeModal.focus) lastFocusedBeforeModal.focus();
  lastFocusedBeforeModal = null;
}

export function bindModals() {
  $$('[data-close-modal]').forEach((b) => b.addEventListener('click', closeModal));
  $('#modalBackdrop').addEventListener('click', (e) => { if (e.target === $('#modalBackdrop')) closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });
  document.addEventListener('keydown', trapModalFocus);
}
