/* Suporte: botão flutuante (canto inferior direito) que abre o modal de chamado
   e direciona para o WhatsApp do suporte via wa.me.
   TODO: definir o número real do suporte antes de publicar (placeholder hoje). */
import { $ } from '../core/dom.js';
import { openModal } from './modal.js';

/* Número do suporte em wa.me: apenas dígitos, com DDI (55 = Brasil). */
export const SUPPORT_WA_NUMBER = '559999999999';
export const SUPPORT_WA_TEXT = 'Olá! Preciso de suporte no ÓticaFlow.';

export function supportUrl() {
  return `https://wa.me/${SUPPORT_WA_NUMBER}?text=${encodeURIComponent(SUPPORT_WA_TEXT)}`;
}

export function bindSupport() {
  const fab = $('#supportFab');
  const link = $('#supportWaBtn');
  if (link) link.href = supportUrl();
  if (!fab) return;
  fab.addEventListener('click', () => openModal('supportModal'));
}
