/* Alertas de atendimento e check-ins de adaptação (check-in negativo gera alerta vermelho). */
import { $, esc } from '../core/dom.js';
import { fmt, todayIso } from '../core/dates.js';
import { t } from '../core/i18n.js';
import { initials, money, toneFor } from '../core/format.js';
import { api } from '../data/api.js';
import { isServer, state } from '../data/state.js';
import { refreshCollections } from '../data/store.http.js';
import { onViewEnter } from '../ui/nav.js';
import { activeAlerts, alertAgo, findClient } from '../domain/events.js';
import { isAutomationOn, owned } from '../domain/session.js';
import { forceCloseModal, openModal } from '../ui/modal.js';
import { toast, toastError } from '../ui/toast.js';
import { renderClients } from './clients.js';
import { renderDashAlerts, renderKpis } from './dashboard.js';
import { fillClientPicker } from './pickers.js';
import { renderNotifications } from './shell.js';

let editingCheckinId = null;

function alertCard(a) {
  const c = findClient(a.clientId);
  const editBtn = a.checkinId && owned(state.checkins).some((k) => k.id === a.checkinId) ? `<button type="button" class="btn-resolve" data-edit-checkin="${esc(a.checkinId)}">Editar check-in</button>` : '';
  return `<div class="alert-card"><div class="alert-card-head"><div class="avatar avatar-rose">${esc(initials(c?.name || '?'))}</div><div><strong>${esc(t(c?.name || 'Cliente'))}</strong><small>${esc(t(c?.product || ''))} • ${t('check-in de 7 dias')}</small></div><span class="badge badge-danger">${a.priority === 'alta' ? t('URGENTE') : t('ATENÇÃO')}</span></div>
      <div class="alert-quote">“${esc(a.message)}”</div>
      <div class="alert-card-foot"><small>${t('Recebido {quando}', { quando: alertAgo(a) })} • ${esc(c?.phone || '')}</small><div class="alert-actions">${editBtn}<button type="button" class="btn-resolve" data-resolve="${esc(a.id)}">${t('Resolver')}</button><button type="button" class="btn-call" data-call="${esc(a.id)}"><svg class="icon"><use href="#i-phone"></use></svg> ${t('Ligar')}</button></div></div></div>`;
}
function checkinItem(k, i) {
  const c = findClient(k.clientId);
  const pos = k.sentiment === 'positive';
  const neutral = k.sentiment === 'neutral';
  const meta = `${k.source === 'pesquisa' ? `${t('Pesquisa pós-venda')} • ` : ''}${t(c?.product || '')} • ${fmt(k.date || todayIso())}`;
  return `<button type="button" class="positive-item positive-clickable" data-edit-checkin="${esc(k.id)}" title="Editar check-in"><div class="avatar ${toneFor(i)}">${esc(initials(c?.name || '?'))}</div><div><strong>${esc(t(c?.name || 'Cliente'))}</strong><p>${esc(meta)}</p></div><span class="badge ${pos ? 'badge-success' : neutral ? 'badge-warn' : 'badge-danger'}"><svg class="icon"><use href="#i-${pos ? 'check' : 'alert'}"></use></svg> ${esc(k.note || (pos ? t('Check-in positivo') : neutral ? t('Check-in neutro') : t('Check-in negativo')))}</span></button>`;
}

export function renderAlerts() {
  const paused = !isAutomationOn('checkin');
  $('#alertsList').innerHTML = paused
    ? `<div class="alerts-empty paused">${t('Check-in de adaptação pausado: novos alertas não são gerados e os existentes ficam suspensos. Reative a automação em Automações.')}</div>`
    : activeAlerts().map(alertCard).join('') || `<div class="alerts-empty">${t('Todos os alertas foram tratados. Excelente trabalho! 🎉')}</div>`;
  const checkins = owned(state.checkins).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const positives = checkins.filter((k) => k.sentiment === 'positive');
  $('#positiveList').innerHTML = checkins.map(checkinItem).join('') || `<div class="alerts-empty">${t('Nenhum check-in registrado ainda.')}</div>`;
  $('#checkinResponded').textContent = String(checkins.length);
  $('#checkinPositive').textContent = String(positives.length);
  $('#positiveBadge').textContent = positives.length === 1 ? t('{n} positivo', { n: positives.length }) : t('{n} positivos', { n: positives.length });
  $('#checkinRefunds').textContent = money(checkins.reduce((s, k) => s + (Number(k.value) || 0), 0));
  renderKpis(); renderDashAlerts();
}


function openCheckinModal(id) {
  const k = id ? owned(state.checkins).find((x) => x.id === id) : null;
  editingCheckinId = k ? k.id : null;
  const f = $('#checkinForm');
  f.reset();
  fillClientPicker($('#checkinClientSelect'), { selectedId: k?.clientId || '', placeholder: k ? '' : 'Selecione o cliente' });
  $('#checkinModalTitle').textContent = k ? 'Editar check-in' : 'Registrar check-in';
  f.sentiment.value = k?.sentiment || 'positive';
  f.value.value = k?.value || '';
  f.date.value = k?.date || todayIso();
  f.note.value = k?.note || '';
  $('#deleteCheckin').style.display = k ? '' : 'none';
  openModal('checkinModal');
}

/* Check-in negativo gera (ou atualiza) um alerta vermelho; voltar a positivo remove o alerta ligado. */
async function syncCheckinAlert(k) {
  const existing = state.alerts.find((a) => a.checkinId === k.id);
  if (k.sentiment === 'negative' || (k.sentiment === 'neutral' && existing)) {
    if (!isAutomationOn('checkin')) return 'paused';
    const message = k.note || 'Cliente relatou desconforto no check-in de adaptação.';
    if (existing) { await api.alerts.update(existing.id, { message, clientId: k.clientId }); return 'updated'; }
    await api.alerts.create({ clientId: k.clientId, checkinId: k.id, message, createdAt: Date.now(), priority: 'alta' });
    return 'created';
  }
  if (existing) await api.alerts.remove(existing.id);
  return 'none';
}

async function saveCheckinFromForm() {
  const f = $('#checkinForm');
  const clientId = f.clientId.value === '__legacy__' ? '' : f.clientId.value;
  if (!clientId) { toast('Selecione um cliente', 'error'); return; }
  const data = { clientId, sentiment: f.sentiment.value, value: Number(f.value.value) || 0, date: f.date.value || todayIso(), note: f.note.value.trim() };
  const wasEdit = !!editingCheckinId;
  let alertResult = 'none';
  try {
    const rec = wasEdit ? await api.checkins.update(editingCheckinId, data) : await api.checkins.create(data);
    alertResult = await syncCheckinAlert(rec);
  } catch (err) { toastError(err); return; }
  forceCloseModal(); renderAlerts(); renderClients();
  let msg = wasEdit ? 'Check-in atualizado' : 'Check-in registrado';
  if (alertResult === 'created') msg += ' — alerta vermelho criado';
  if (alertResult === 'paused') msg += ' — automação de check-in pausada, nenhum alerta gerado';
  toast(msg, alertResult === 'created' ? 'info' : 'success');
  editingCheckinId = null;
}

async function deleteCheckinItem() {
  const k = state.checkins.find((x) => x.id === editingCheckinId);
  if (!k || !window.confirm('Excluir este check-in?')) return;
  try {
    await api.checkins.remove(k.id);
    for (const a of state.alerts.filter((x) => x.checkinId === k.id)) await api.alerts.remove(a.id);
  } catch (err) { toastError(err); return; }
  forceCloseModal(); renderAlerts(); renderClients(); toast('Check-in excluído', 'info');
  editingCheckinId = null;
}

async function resolveAlert(id) {
  try { await api.alerts.remove(id); } catch (err) { toastError(err); return; }
  renderAlerts(); renderClients(); renderNotifications(); toast('Alerta marcado como resolvido');
}

/* No servidor, ao abrir a tela busca as respostas novas da pesquisa pós-venda. */
async function refreshAlerts() {
  if (!isServer()) return;
  try { await refreshCollections(['alerts', 'checkins', 'surveys']); } catch { return; }
  renderAlerts(); renderNotifications();
}

export function bindAlerts() {
  onViewEnter('alerts', refreshAlerts);
  // delegação: botões aparecem no painel e na tela de alertas
  document.addEventListener('click', (e) => {
    const call = e.target.closest('[data-call]');
    if (call) { const a = owned(state.alerts).find((x) => x.id === call.dataset.call); const c = findClient(a?.clientId); toast(`Ligando para ${c?.name || 'cliente'}${c?.phone ? ' • ' + c.phone : ''}...`, 'info'); return; }
    const res = e.target.closest('[data-resolve]');
    if (res) { resolveAlert(res.dataset.resolve); return; }
    const ek = e.target.closest('[data-edit-checkin]');
    if (ek) openCheckinModal(ek.dataset.editCheckin);
  });
  $('#newCheckin').addEventListener('click', () => openCheckinModal(null));
  $('#checkinForm').addEventListener('submit', (e) => { e.preventDefault(); saveCheckinFromForm(); });
  $('#deleteCheckin').addEventListener('click', deleteCheckinItem);
}
