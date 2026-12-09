import { $, esc } from '../core/dom.js';

/* Toast com ação opcional ({ label, onClick }) ou lista de ações. */
export function toast(msg, type = 'success', action = null) {
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.innerHTML = `<span class="toast-icon"><svg class="icon"><use href="#i-${type === 'error' ? 'x' : type === 'info' ? 'info' : 'check'}"></use></svg></span><span>${esc(msg)}</span>`;
  const actions = (Array.isArray(action) ? action : [action]).filter((a) => a && a.label);
  actions.forEach((a) => {
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'toast-action'; btn.textContent = a.label;
    btn.addEventListener('click', () => { el.remove(); if (a.onClick) a.onClick(); });
    el.appendChild(btn);
  });
  if (actions.length > 1) el.classList.add('multi');
  $('#toasts').appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transform = 'translateX(20px)'; el.style.transition = '.25s'; setTimeout(() => el.remove(), 260); }, actions.length ? 7000 : 3600);
}

/* Erro de uma operação assíncrona (API ou armazenamento) vira toast. */
export function toastError(err, fallback = 'Não foi possível concluir a operação.') {
  toast((err && err.message) || fallback, 'error');
}
