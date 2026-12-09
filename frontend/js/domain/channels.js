/* Canais de envio e integrações (status vem de window.OticaIntegrations). */
import { state } from '../data/state.js';

export function integrationOn(canal) {
  try {
    return window.OticaIntegrations ? !!window.OticaIntegrations.isConnected(canal) : !!state.integrations?.[canal];
  } catch (_) { return false; }
}
export function channelLabel(ch) { return ch === 'sms' ? 'SMS' : 'WhatsApp'; }
/* Canal preferido se conectado; senão o outro canal de mensagem conectado; senão null. */
export function resolveChannel(preferred) {
  const first = preferred === 'sms' ? 'sms' : 'whatsapp';
  const other = first === 'whatsapp' ? 'sms' : 'whatsapp';
  if (integrationOn(first)) return first;
  if (integrationOn(other)) return other;
  return null;
}
export function channelNote(preferred) {
  const ch = resolveChannel(preferred);
  if (!ch) return { text: 'Nenhum canal conectado: o envio será bloqueado.', blocked: true };
  if (ch !== preferred) return { text: `${channelLabel(preferred)} não conectado: o lembrete sairá por ${channelLabel(ch)}.`, blocked: false };
  return { text: `Envio por ${channelLabel(ch)}.`, blocked: false };
}
export function isPaymentLink(l) { return l.kind === 'payment' || /1 clique|pagar|pagamento|checkout/i.test(`${l.label} ${l.url}`); }
export function isGoogleLink(l) { return l.kind === 'google' || /google/i.test(`${l.label} ${l.url}`); }
/* Links do template ajustados às integrações: sem Google, some a avaliação; sem pagamentos, o "1 clique" vira contato. */
export function effectiveLinks(t) {
  const out = [];
  (t.links || []).forEach((l) => {
    if (isGoogleLink(l) && !integrationOn('google')) return;
    if (isPaymentLink(l) && !integrationOn('payments')) { out.push({ label: 'Falar com a ótica', url: 'oticaflow.com/r/atendimento', replaced: true }); return; }
    out.push(l);
  });
  return out;
}
