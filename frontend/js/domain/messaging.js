/* Envio de mensagens: demo registra o disparo localmente; servidor chama /api/messages/send. */
import { fmtFull, todayIso } from '../core/dates.js';
import { api } from '../data/api.js';
import { isServer } from '../data/state.js';
import { goIntegrations, switchView } from '../ui/nav.js';
import { toast } from '../ui/toast.js';
import { SEED_TEMPLATES } from './catalog.js';
import { channelLabel, effectiveLinks, integrationOn, isPaymentLink, resolveChannel } from './channels.js';
import { monthlyLimit, productForClient, sentThisMonth } from './metrics.js';
import { automationTitle, currentBrand, isAutomationOn } from './session.js';

/* Texto do template com as variáveis do cliente. */
export function renderTemplateBody(t, c) {
  return t.body.replaceAll('{{nome}}', c?.name.split(' ')[0] || ' cliente')
    .replaceAll('{{produto}}', c?.product || 'seu produto')
    .replaceAll('{{data}}', c?.lensEnd ? fmtFull(c.lensEnd) : c?.rxExpiry ? fmtFull(c.rxExpiry) : 'em breve')
    .replaceAll('Ótica Flow', currentBrand());
}
export function templateForAutomation(automationId) { return SEED_TEMPLATES.find((t) => t.id === automationId) || null; }

const FALLBACK_TEMPLATE = { name: 'Lembrete manual', body: 'Olá, {{nome}}! Passando para lembrar do seu {{produto}}. Qualquer dúvida, é só responder esta mensagem.', links: [] };

/* Um disparo registra apenas o envio (amount 0). Receita entra só por compras registradas. */
function makeDispatch(client, automation, channel, result, extra = {}) {
  const now = new Date();
  return {
    clientId: client?.id || '', client: client?.name || 'Cliente', automation, channel,
    when: now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }), result,
    status: 'enviado', revenue: '—', amount: 0,
    date: todayIso(), at: now.getTime(), ...extra
  };
}

/* ---------- Envio manual pelo WhatsApp (wa.me) ---------- */
/* Telefone -> dígitos com DDI. "+..." mantém o DDI; 10–11 dígitos (DDD + número) ganham 55; 0 de tronco cai. */
export function waDigits(phone) {
  const raw = String(phone || '').trim();
  if (!raw) return '';
  let d = raw.replace(/\D/g, '');
  if (raw.startsWith('+')) return d.length >= 8 && d.length <= 15 ? d : '';
  if (d.startsWith('00')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  else if (d.length === 12 && d.startsWith('0') && !d.startsWith('00')) d = d.slice(1);
  if (d.length === 10 || d.length === 11) return '55' + d;
  return d.length >= 12 && d.length <= 15 ? d : '';
}
export function waUrl(digits, text) { return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`; }
/* Mesmo texto do simulador: variáveis substituídas + links do template (ajustados às integrações). */
export function manualMessageBody(t, client) {
  const tpl = t || FALLBACK_TEMPLATE;
  let body = renderTemplateBody(tpl, client);
  const parts = effectiveLinks(tpl).map((l) => `${l.label}: ${/^https?:/.test(l.url) ? l.url : 'https://' + l.url}`);
  if (parts.length) body += '\n\n' + parts.join('\n');
  return body;
}
/* Estado do botão "Abrir no WhatsApp" para um cliente. */
export function manualWaState(client) {
  if (!client) return { ok: false, hint: 'Selecione um cliente.' };
  const digits = waDigits(client.phone);
  if (!digits) return { ok: false, hint: client.phone ? `Telefone "${client.phone}" inválido para o WhatsApp: corrija o cadastro.` : 'Cliente sem telefone: edite o cadastro para abrir o WhatsApp.' };
  return { ok: true, digits, hint: 'Abre a conversa no WhatsApp com a mensagem pronta; você envia manualmente.' };
}
/* Ação principal: "Abrir no WhatsApp" quando o WhatsApp não está integrado. */
export function styleManualWaButton(btn, sendBtn, client) {
  if (!btn) return;
  const st = manualWaState(client);
  const primary = !integrationOn('whatsapp');
  btn.disabled = !st.ok;
  btn.title = st.hint;
  btn.classList.toggle('btn-wa-primary', primary);
  btn.classList.toggle('btn-wa-ghost', !primary);
  if (sendBtn) { sendBtn.classList.toggle('btn-primary', !primary); sendBtn.classList.toggle('btn-ghost', primary); }
}

/* Abre wa.me em nova aba e registra o disparo "enviado manualmente". Não exige integração,
   mas respeita automação pausada e limite mensal. A aba é aberta antes de qualquer await
   (bloqueadores de pop-up exigem o clique do usuário). Retorna o disparo ou null. */
export async function sendManualWhatsapp({ client, template = null, automationId = null }) {
  const st = manualWaState(client);
  if (!st.ok) { toast(st.hint, 'error'); return null; }
  if (automationId && !isAutomationOn(automationId)) {
    toast(`A automação "${automationTitle(automationId)}" está pausada. Ative-a em Automações para enviar.`, 'error', { label: 'Abrir Automações', onClick: () => switchView('automations') });
    return null;
  }
  if (!checkLimit(1)) return null;
  const body = manualMessageBody(template, client);
  const url = waUrl(st.digits, body);
  window.open(url, '_blank', 'noopener');
  const automation = automationId ? automationTitle(automationId) : (template?.name || 'Lembrete manual');
  try {
    const dispatch = await api.dispatches.create(makeDispatch(client, automation, 'WhatsApp', 'Enviado manualmente (wa.me)', {
      status: 'enviado manualmente', to: st.digits, body, provider: 'wa.me', ...(isServer() ? { when: 'agora' } : {})
    }));
    toast(`Conversa com ${client.name} aberta no WhatsApp. Disparo registrado como enviado manualmente.`, 'success');
    return { dispatch, url };
  } catch (err) {
    showSendError(err);
    return null;
  }
}

/* Corpo final: texto + links (no servidor, o link de pagamento real substitui o placeholder). */
async function composeBody(t, client) {
  let body = renderTemplateBody(t, client);
  let paymentUrl = '';
  const links = effectiveLinks(t);
  const parts = [];
  for (const l of links) {
    let url = l.url;
    if (isServer() && !l.replaced && isPaymentLink(l) && integrationOn('payments')) {
      const p = productForClient(client);
      if (p) {
        const link = await api.payments.link({ amount: p.price, description: p.name, clientId: client.id });
        url = link.url;
        paymentUrl = link.url;
      }
    }
    parts.push(`${l.label}: ${/^https?:/.test(url) ? url : 'https://' + url}`);
  }
  if (parts.length) body += '\n\n' + parts.join('\n');
  return { body, paymentUrl };
}

/* Envia para um cliente. Retorna { dispatch, channel, fallback } ou lança erro (com status no servidor).
   template: objeto de template (opcional); automation: nome exibido no histórico (demo);
   serverAutomation: id/alias enviado ao servidor, que bloqueia (409) se a automação estiver pausada. */
export async function deliver({ client, preferred, automation, serverAutomation, template = null, result = 'Enviado • aguardando resposta' }) {
  if (!isServer()) {
    const ch = resolveChannel(preferred);
    if (!ch) return null;
    const dispatch = await api.dispatches.create(makeDispatch(client, automation, channelLabel(ch), result));
    return { dispatch, channel: ch, fallback: ch !== preferred };
  }
  // No servidor, a decisão final (canal conectado, automação pausada, limite) é dele: o 409 vira toast.
  const ch = resolveChannel(preferred) || preferred;
  const t = template || FALLBACK_TEMPLATE;
  const { body, paymentUrl } = await composeBody(t, client);
  const res = await api.messages.send({
    clientId: client.id, to: client.phone || '', channel: ch, body,
    automation: serverAutomation || automation, templateName: template?.name || automation
  });
  return { dispatch: res.dispatch, channel: ch, fallback: ch !== preferred, demo: !!res.demo, paymentUrl };
}

/* Depois do envio com link de pagamento real: atalho para abrir o link (útil na demonstração). */
export function announcePaymentLink(r) {
  if (!r || !r.paymentUrl) return;
  toast('Link de pagamento incluído na mensagem.', 'info', { label: 'Abrir link', onClick: () => window.open(r.paymentUrl, '_blank', 'noopener') });
}

/* Mostra o erro do servidor (409: canal desconectado, automação pausada ou limite) com o atalho certo.
   manual: callback opcional "Abrir no WhatsApp" oferecido quando o canal não está conectado. */
export function showSendError(err, manual = null) {
  const msg = (err && err.message) || 'Não foi possível enviar a mensagem.';
  if (err && err.status === 409 && /canal|conectad/i.test(msg)) {
    toast(manual ? `${msg} Você pode enviar manualmente pelo WhatsApp.` : msg, 'error', [manual ? { label: 'Abrir no WhatsApp', onClick: manual } : null, { label: 'Configurar integrações', onClick: goIntegrations }]);
  }
  else if (err && err.status === 409 && /limite/i.test(msg)) toast(msg, 'error', { label: 'Abrir Configurações', onClick: () => switchView('settings') });
  else if (err && err.status === 409 && /pausad/i.test(msg)) toast(msg, 'error', { label: 'Abrir Automações', onClick: () => switchView('automations') });
  else toast(msg, 'error');
}


/* ---------- Bloqueios do modo demo (no servidor, quem decide é a API) ---------- */
export function blockNoChannel(manual = null) {
  toast(manual ? 'Nenhum canal de mensagem conectado (WhatsApp ou SMS): o envio automático foi bloqueado. Envie manualmente pelo WhatsApp.' : 'Nenhum canal de mensagem conectado (WhatsApp ou SMS). O envio foi bloqueado.', 'error',
    [manual ? { label: 'Abrir no WhatsApp', onClick: manual } : null, { label: 'Configurar integrações', onClick: goIntegrations }]);
}
export function checkLimit(count = 1) {
  const used = sentThisMonth(), limit = monthlyLimit();
  if (used + count > limit) {
    toast(`Limite mensal de disparos atingido (${used}/${limit}). Ajuste o limite em Configurações.`, 'error', { label: 'Abrir Configurações', onClick: () => switchView('settings') });
    return false;
  }
  return true;
}
