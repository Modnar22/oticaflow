/* Pesquisa pós-venda: ao entregar a venda, o cliente recebe um link (válido por 7 dias) com uma enquete curta.
   A resposta chega pelo servidor como check-in; se for ruim ou neutra, vira alerta em "Alertas de atendimento". */
import { t } from '../core/i18n.js';
import { api } from '../data/api.js';
import { isServer, state } from '../data/state.js';
import { integrationOn } from '../domain/channels.js';
import { findClient } from '../domain/events.js';
import { deliver, sendManualWhatsapp, showSendError } from '../domain/messaging.js';
import { currentBrand, isAutomationOn, owned } from '../domain/session.js';
import { switchView } from '../ui/nav.js';
import { toast, toastError } from '../ui/toast.js';
import { publicOrigin } from './campaigns.js';

const today = () => new Date().toISOString().slice(0, 10);
export const surveyForOrder = (orderId) => owned(state.surveys || [])
  .filter((s) => s.orderId === orderId)
  .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0] || null;
export const surveyOpen = (s) => !!s && s.status !== 'respondida'
  && (s.expiresAtTs ? new Date(s.expiresAtTs) > new Date() : (!s.expiresAt || s.expiresAt >= today()));
const expiryLabel = (s) => (s.expiresAtTs
  ? new Date(s.expiresAtTs).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
  : s.expiresAt.split('-').reverse().join('/'));

function productOf(o) {
  const items = o.items || [];
  const main = items.find((i) => i.kind === 'armacao') || items.find((i) => i.kind === 'lente') || items[0];
  return main?.description || '';
}

/* Cria (ou reaproveita, se ainda válida) a pesquisa da venda e manda o link pelo WhatsApp. */
export async function sendSurvey(o, { auto = false } = {}) {
  const c = findClient(o.clientId);
  if (!c) return;
  if (!isAutomationOn('checkin')) {
    toast(t('A automação "Check-in de adaptação" está pausada: a pesquisa pós-venda não foi enviada.'), 'info', { label: t('Abrir Automações'), onClick: () => switchView('automations') });
    return;
  }
  if (!isServer()) {
    if (!auto) toast(t('Modo demonstração: a pesquisa pós-venda só funciona com o servidor do ÓticaFlow ligado.'), 'info');
    return;
  }
  let s = surveyForOrder(o.id);
  try {
    if (!surveyOpen(s)) s = await api.surveys.create({ clientId: c.id, orderId: o.id, product: productOf(o) });
  } catch (err) { toastError(err); return; }
  const link = `${await publicOrigin()}/p/${encodeURIComponent(s.token)}`;
  const template = {
    name: 'Pesquisa pós-venda',
    body: `Olá, {{nome}}! Obrigado por escolher a ${currentBrand()}. 😊\n\nQueremos saber como está sendo sua experiência com ${productOf(o) || 'a sua compra'}. `
      + `Responda nossa pesquisa rápida (menos de 1 minuto) — o link vale por 7 dias:\n${link}`,
    links: [],
  };
  if (integrationOn('whatsapp')) {
    try {
      const r = await deliver({ client: c, preferred: 'whatsapp', automation: 'Check-in de adaptação', serverAutomation: 'checkin', template, result: 'Pesquisa pós-venda enviada' });
      if (!r) throw new Error('Canal não conectado.');
      toast(t('Pesquisa pós-venda enviada para {nome}.', { nome: c.name }));
      return;
    } catch (err) { if (!auto) { showSendError(err); return; } }
  }
  if (auto && !window.confirm(t('Venda entregue! Abrir o WhatsApp para enviar a pesquisa de satisfação (válida por 7 dias) para {nome}?', { nome: c.name }))) return;
  await sendManualWhatsapp({ client: c, template, automationId: 'checkin' });
}

/* Texto curto do estado da pesquisa de uma venda (para o detalhe da venda). */
export function surveyStatusLabel(o) {
  const s = surveyForOrder(o.id);
  if (!s) return '';
  if (s.status === 'respondida') return t('Pesquisa respondida: nota {n}/5', { n: s.rating });
  if (!surveyOpen(s)) return t('Pesquisa expirou sem resposta');
  return t('Pesquisa enviada • aguardando resposta até {d}', { d: expiryLabel(s) });
}
