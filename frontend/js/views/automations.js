/* Motor de recompra: automações, simulador de mensagem, templates e histórico de disparos. */
import { $, $$, esc } from '../core/dom.js';
import { fmt, whenLabel } from '../core/dates.js';
import { t } from '../core/i18n.js';
import { api } from '../data/api.js';
import { isServer, state } from '../data/state.js';
import { AUTOMATION_BY_TEMPLATE, SEED_TEMPLATES } from '../domain/catalog.js';
import { channelLabel, effectiveLinks, integrationOn, isGoogleLink, isPaymentLink, resolveChannel } from '../domain/channels.js';
import { findClient } from '../domain/events.js';
import { announcePaymentLink, blockNoChannel, checkLimit, deliver, manualWaState, renderTemplateBody, sendManualWhatsapp, showSendError, styleManualWaButton } from '../domain/messaging.js';
import { automationResult, messageDispatches, monthlyLimit, sentThisMonth } from '../domain/metrics.js';
import { allTemplates, automationList, automationTitle, currentBrand, isAutomationOn, owned } from '../domain/session.js';
import { closeModal, openModal } from '../ui/modal.js';
import { toast, toastError } from '../ui/toast.js';
import { openNewClient } from './clients.js';
import { fillClientPicker } from './pickers.js';
import { refreshRevenueViews, renderAll } from './render.js';

let editingTemplateId = null;

export function renderAutomations() {
  $('#automationGrid').innerHTML = automationList().map((a) => `<div class="card auto-card ${a.on ? '' : 'off'}">
    <div class="auto-top"><span class="auto-icon ${a.tone}"><svg class="icon"><use href="#${a.icon}"></use></svg></span><span style="display:flex;align-items:center;gap:8px">${a.on ? '' : `<span class="badge badge-danger">${t('Pausada')}</span>`}<button type="button" class="toggle ${a.on ? 'on' : ''}" data-toggle="${esc(a.id)}" aria-label="${esc(a.on ? t('Pausar {titulo}', { titulo: a.title }) : t('Ativar {titulo}', { titulo: a.title }))}" aria-pressed="${a.on}"></button></span></div>
    <h3>${esc(a.title)}</h3><p>${esc(a.desc)}</p>
    <div class="auto-steps">${a.steps.map((s, i) => `${i ? '<span class="auto-step-arrow">›</span>' : ''}<span class="auto-step">${esc(s)}</span>`).join('')}</div>
    <div class="auto-foot"><span>Gatilho: <strong>${esc(a.trigger)}</strong></span><span class="badge badge-neutral" style="font-size:9px">${esc(automationResult(a))}</span></div>
  </div>`).join('');
}
async function toggleAutomation(id) {
  const on = !isAutomationOn(id);
  try { await api.automations.set(id, on); } catch (err) { toastError(err); return; }
  renderAll();
  const title = automationTitle(id);
  toast(on ? t('{titulo} ativada — lembretes voltaram a ser agendados', { titulo: title }) : t('{titulo} pausada — envios e lembretes suspensos', { titulo: title }), on ? 'success' : 'info');
}

/* ---------- Simulador ---------- */
function selectedTemplate() { const tpls = allTemplates(); return tpls.find((x) => x.id === $('#simTemplate').value) || tpls[0]; }
function selectedChannel() { return $('#simChannel .active')?.dataset.channel || 'whatsapp'; }

export function renderSimulator() {
  const tSel = $('#simTemplate'), cSel = $('#simClient');
  const oldT = tSel.value, oldC = cSel.value;
  const options = (list) => list.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
  tSel.innerHTML = `<optgroup label="Padrão">${options(SEED_TEMPLATES)}</optgroup>` +
    (state.customTemplates.length ? `<optgroup label="Personalizados">${options(state.customTemplates)}</optgroup>` : '');
  fillClientPicker(cSel, { selectedId: oldC });
  if (oldT && allTemplates().some((t) => t.id === oldT)) tSel.value = oldT;
  renderPreview();
}

function previewNotes(tpl, channel) {
  const resolved = resolveChannel(channel);
  const autoId = AUTOMATION_BY_TEMPLATE[tpl.automation];
  const msgs = [];
  if (autoId && !isAutomationOn(autoId)) msgs.push(t('Automação "{titulo}" pausada: envio bloqueado.', { titulo: automationTitle(autoId) }));
  if (!resolved) msgs.push('Nenhum canal conectado (WhatsApp/SMS): envio automático bloqueado — use "Abrir no WhatsApp".');
  else if (resolved !== channel) msgs.push(t('{canal} não conectado: o envio sairá por {destino}.', { canal: channelLabel(channel), destino: channelLabel(resolved) }));
  if (!integrationOn('payments') && (tpl.links || []).some((l) => isPaymentLink(l) || /1 clique/i.test(l.label))) msgs.push('Pagamentos desconectado: o link "1 clique" vira "Falar com a ótica".');
  if (!integrationOn('google') && (tpl.links || []).some((l) => isGoogleLink(l))) msgs.push('Google desconectado: o link de avaliação foi removido.');
  const used = sentThisMonth(), limit = monthlyLimit();
  if (used >= limit) msgs.push(t('Limite mensal de disparos atingido ({usado}/{limite}).', { usado: used, limite: limit }));
  return { msgs, resolved, used, limit };
}

export function renderPreview() {
  const tpl = selectedTemplate();
  const c = findClient($('#simClient').value) || owned(state.clients)[0];
  const channel = selectedChannel();
  $('#phoneMock').classList.toggle('sms', channel === 'sms');
  $('#phoneTitle').textContent = currentBrand();
  $('#phoneStatus').textContent = channel === 'whatsapp' ? 'online • WhatsApp' : 'SMS • +55 11 4000-2200';
  const body = renderTemplateBody(tpl, c);
  const links = effectiveLinks(tpl).map((l) => `<span class="bubble-link" role="link" aria-disabled="true">${esc(l.label)}</span>`).join('');
  const screen = $('#phoneScreen');
  screen.innerHTML = `<div class="bubble in">Oi! Tudo bem?<span class="bubble-meta">10:12</span></div>
    <div class="bubble out">${esc(body)}${links}<span class="bubble-meta">10:14 ✓✓</span></div>
    <div class="bubble in" style="opacity:.7">${tpl.id === 'checkin' ? 'Estou ótimo, obrigada! 😊' : 'Perfeito, obrigada!'}<span class="bubble-meta">10:16</span></div>`;
  screen.scrollTop = screen.scrollHeight;
  styleManualWaButton($('#simWa'), $('#sendTest'), c);
  const waHint = $('#simWaHint');
  if (waHint) {
    const wa = manualWaState(c);
    waHint.textContent = !wa.ok ? wa.hint : !integrationOn('whatsapp') ? 'WhatsApp não integrado: "Abrir no WhatsApp" abre a conversa com a mensagem pronta para você enviar.' : '';
  }
  const note = $('#simChannelNote');
  if (!note) return;
  const { msgs, resolved, used, limit } = previewNotes(tpl, channel);
  note.innerHTML = msgs.length ? msgs.map((m) => `<span>${esc(m)}</span>`).join('') : `<span>${esc(t('Pronto para enviar por {canal} • {a}/{b} disparos no mês.', { canal: channelLabel(resolved), a: used, b: limit }))}</span>`;
  note.classList.toggle('warn', msgs.length > 0);
}

/* Quando do disparo recalculado no render: o valor pré-computado fica em pt e não
   muda quando o usuário troca o idioma. Hora pura ("09:42") é universal. */
function dispatchWhen(d) {
  const raw = String(d.when || '');
  if (d.createdAt) return whenLabel(d.createdAt);
  if (raw === 'agora') return t('agora');
  const hm = /^Ontem,\s*(\d{1,2}:\d{2})$/.exec(raw);
  if (hm) return t('Ontem, {hora}', { hora: hm[1] });
  if (/^\d{1,2}:\d{2}$/.test(raw)) return raw;
  if (d.date) return fmt(d.date);
  return t(raw);
}
export function renderDispatches() {
  const list = owned(state.dispatches);
  $('#dispatchBody').innerHTML = list.map((d) => `<tr>
    <td><strong style="color:var(--ink)">${esc(d.client)}</strong></td><td>${esc(t(d.automation || ''))}</td>
    <td>${d.channel === 'WhatsApp' ? '<span class="badge badge-success">WhatsApp</span>' : d.channel === 'SMS' ? '<span class="badge badge-info">SMS</span>' : `<span class="badge badge-neutral">${esc(t(d.channel))}</span>`}</td>
    <td>${esc(dispatchWhen(d))}</td><td>${esc(t(d.result || ''))}</td><td><span class="badge badge-neutral">${esc(t(d.status || 'enviado'))}</span></td></tr>`).join('') || `<tr class="empty-row"><td colspan="6">${t('Nenhum disparo registrado ainda.')}</td></tr>`;
  $('#dispatchCount').textContent = t('{n} disparos • {a}/{b} no mês', { n: messageDispatches().length, a: sentThisMonth(), b: monthlyLimit() });
}

async function handleSendTest() {
  const t = selectedTemplate();
  const autoId = AUTOMATION_BY_TEMPLATE[t.automation];
  if (autoId && !isAutomationOn(autoId)) {
    toast(`A automação "${automationTitle(autoId)}" está pausada. Ative-a em Automações para enviar.`, 'error');
    return;
  }
  const c = findClient($('#simClient').value) || owned(state.clients)[0];
  if (!c) { toast('Cadastre um cliente antes de enviar.', 'error', { label: 'Cadastrar cliente', onClick: openNewClient }); return; }
  const channel = selectedChannel();
  const manual = manualWaState(c).ok ? handleSendManual : null;
  if (!isServer()) {
    if (!resolveChannel(channel)) { blockNoChannel(manual); return; }
    if (!checkLimit(1)) return;
  }
  let r;
  try {
    r = await deliver({ client: c, preferred: channel, automation: t.name, serverAutomation: t.automation, template: t });
  } catch (err) { showSendError(err, manual); return; }
  refreshRevenueViews();
  toast(r.fallback
    ? `${channelLabel(channel)} não conectado: mensagem enviada para ${c.name} por ${channelLabel(r.channel)}.`
    : `Mensagem enviada para ${c.name} via ${channelLabel(r.channel)}. Registre a compra quando o cliente converter.`, r.fallback ? 'info' : 'success');
  announcePaymentLink(r);
}

async function handleSendManual() {
  const t = selectedTemplate();
  const c = findClient($('#simClient').value);
  if (!c) { toast('Cadastre um cliente antes de enviar.', 'error', { label: 'Cadastrar cliente', onClick: openNewClient }); return; }
  const r = await sendManualWhatsapp({ client: c, template: t, automationId: AUTOMATION_BY_TEMPLATE[t.automation] || null });
  if (r) refreshRevenueViews();
}

/* ---------- Templates personalizados ---------- */
function fillTemplateForm(t, suffix = '') {
  const f = $('#templateForm');
  f.name.value = (t?.name || '') + suffix;
  f.automation.value = t?.automation || 'reposicao';
  f.body.value = t?.body || '';
  f.link1Label.value = t?.links?.[0]?.label || '';
  f.link1Url.value = t?.links?.[0]?.url || '';
  f.link2Label.value = t?.links?.[1]?.label || '';
  f.link2Url.value = t?.links?.[1]?.url || '';
}
function openTemplateModal(id) {
  editingTemplateId = id || null;
  $('#templateForm').reset();
  const tpl = id ? allTemplates().find((x) => x.id === id) : null;
  $('#templateModalTitle').textContent = tpl ? t('Editar template') : t('Novo template');
  fillTemplateForm(tpl);
  openModal('templateModal');
}
async function saveTemplate(e) {
  e.preventDefault();
  const f = new FormData(e.target);
  const links = [];
  if (f.get('link1Label') && f.get('link1Url')) links.push({ label: f.get('link1Label').trim(), url: f.get('link1Url').trim() });
  if (f.get('link2Label') && f.get('link2Url')) links.push({ label: f.get('link2Label').trim(), url: f.get('link2Url').trim() });
  const data = { name: f.get('name').trim(), automation: f.get('automation'), body: f.get('body').trim(), links, custom: true };
  let tpl;
  try {
    const exists = editingTemplateId && state.customTemplates.some((x) => x.id === editingTemplateId);
    tpl = exists ? await api.templates.update(editingTemplateId, data) : await api.templates.create(data, { at: 'end' });
  } catch (err) { toastError(err); return; }
  closeModal(); renderSimulator();
  $('#simTemplate').value = tpl.id; renderPreview();
  toast('Template salvo e selecionado no simulador');
}
function editSelectedTemplate() {
  const t = allTemplates().find((x) => x.id === $('#simTemplate').value);
  if (!t) return;
  if (t.custom) { openTemplateModal(t.id); return; }
  openTemplateModal(null);
  fillTemplateForm(t, ' (cópia)');
  toast('Template padrão aberto como cópia editável', 'info');
}
async function deleteSelectedTemplate() {
  const t = allTemplates().find((x) => x.id === $('#simTemplate').value);
  if (!t) return;
  if (!t.custom) { toast('Templates padrão não podem ser excluídos — edite para criar uma cópia', 'error'); return; }
  if (!window.confirm(`Excluir o template "${t.name}"?`)) return;
  try { await api.templates.remove(t.id); } catch (err) { toastError(err); return; }
  renderSimulator(); toast('Template excluído');
}

export function bindAutomations() {
  // delegação: o grid é redesenhado a cada render
  $('#automationGrid').addEventListener('click', (e) => { const t = e.target.closest('[data-toggle]'); if (t) toggleAutomation(t.dataset.toggle); });
  $('#simTemplate').addEventListener('change', renderPreview);
  $('#simClient').addEventListener('change', () => {
    const c = findClient($('#simClient').value);
    if (c) $$('#simChannel button').forEach((x) => x.classList.toggle('active', x.dataset.channel === c.channel));
    renderPreview();
  });
  $$('#simChannel button').forEach((b) => b.addEventListener('click', () => { $$('#simChannel button').forEach((x) => x.classList.remove('active')); b.classList.add('active'); renderPreview(); }));
  $('#sendTest').addEventListener('click', handleSendTest);
  $('#simWa').addEventListener('click', handleSendManual);
  $('#newTemplate').addEventListener('click', () => openTemplateModal(null));
  $('#editTemplate').addEventListener('click', editSelectedTemplate);
  $('#deleteTemplate').addEventListener('click', deleteSelectedTemplate);
  $('#templateForm').addEventListener('submit', saveTemplate);
}
