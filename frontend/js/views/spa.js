/* Spa dos Óculos: agenda semanal, atendimentos (com venda gerada) e convites. */
import { $, esc } from '../core/dom.js';
import { addDays, fmt, iso, todayIso, weekMonday } from '../core/dates.js';
import { locale, t } from '../core/i18n.js';
import { money } from '../core/format.js';
import { api } from '../data/api.js';
import { isServer, state } from '../data/state.js';
import { resolveChannel } from '../domain/channels.js';
import { spaInviteTargets } from '../domain/events.js';
import { blockNoChannel, checkLimit, deliver, showSendError, templateForAutomation } from '../domain/messaging.js';
import { spaMetrics } from '../domain/metrics.js';
import { isAutomationOn, owned } from '../domain/session.js';
import { forceCloseModal, openModal } from '../ui/modal.js';
import { switchView } from '../ui/nav.js';
import { toast, toastError } from '../ui/toast.js';
import { fillClientPicker, pickedClient } from './pickers.js';
import { refreshRevenueViews } from './render.js';

let selectedSpaDay = null;
let editingSpaId = null;

function spaDays() {
  const monday = weekMonday();
  return Array.from({ length: 7 }, (_, i) => {
    const d = addDays(i, monday);
    const label = new Intl.DateTimeFormat(locale(), { weekday: 'short' }).format(d).replace('.', '').toUpperCase();
    return [label, iso(d), String(d.getDate()).padStart(2, '0')];
  });
}

function spaItem(s) {
  const badge = s.status === 'Confirmado' ? 'badge-success' : s.status === 'Concluído' ? 'badge-info' : 'badge-warn';
  const sale = Number(s.saleValue) > 0 ? ` • venda ${money(s.saleValue)}` : '';
  return `<button type="button" class="spa-item spa-clickable" data-spa="${esc(s.id)}" title="Gerenciar atendimento"><span class="spa-time">${esc(s.time)}</span><div><strong>${esc(s.name)}</strong><small>${esc(s.date ? fmt(s.date) : '—')} • ${esc(s.detail)}${esc(sale)}</small></div><span class="badge ${badge}">${esc(s.status)}</span></button>`;
}

export function renderSpa() {
  const days = spaDays();
  const tIso = todayIso();
  const spa = owned(state.spa);
  $('#weekStrip').innerHTML = days.map(([d, dateIso, n]) => {
    const count = spa.filter((s) => s.date === dateIso).length;
    const cls = [dateIso === tIso ? 'today' : '', selectedSpaDay === dateIso ? 'selected' : ''].filter(Boolean).join(' ');
    return `<button type="button" class="week-day ${cls}" data-day="${esc(dateIso)}" title="${esc(t('Ver atendimentos de {dia} {num}', { dia: d, num: n }))}" aria-pressed="${selectedSpaDay === dateIso}"><span>${esc(d)}</span><strong>${esc(n)}</strong>${count ? `<em>${count}</em>` : ''}</button>`;
  }).join('');
  const monday = days[0][1];
  const list = (selectedSpaDay ? spa.filter((s) => s.date === selectedSpaDay) : spa.filter((s) => String(s.date) >= monday))
    .slice().sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  $('#spaList').innerHTML = list.map(spaItem).join('') || `<p style="padding:6px 0;color:var(--muted-2);font-size:11px">${selectedSpaDay ? 'Nenhum horário neste dia.' : 'Nenhum horário a partir desta semana.'}</p>`;

  const m = spaMetrics();
  $('#spaMonthCount').textContent = String(m.count);
  $('#spaConvRate').textContent = m.rate === null ? '—' : m.rate + '%';
  $('#spaConvSub').textContent = m.rate === null ? t('nenhum atendimento concluído no mês') : (m.done === 1 ? t('de {n} atendimento concluído', { n: m.done }) : t('de {n} atendimentos concluídos', { n: m.done }));
  $('#spaRevenue').textContent = money(m.revenue);
  const paused = !isAutomationOn('spa');
  const note = $('#spaPausedNote');
  if (note) note.hidden = !paused;
  $('#inviteSpa')?.classList.toggle('is-blocked', paused);
}

function openSpaModal(id) {
  const s = id ? owned(state.spa).find((x) => x.id === id) : null;
  editingSpaId = s ? s.id : null;
  const f = $('#spaForm');
  f.reset();
  // Registro antigo: só o nome (sem clientId) -> tenta casar pelo nome; senão "(não cadastrado) nome".
  const byName = s && !s.clientId ? owned(state.clients).find((c) => c.name.toLowerCase() === String(s.name || '').toLowerCase()) : null;
  fillClientPicker($('#spaClientSelect'), { selectedId: s?.clientId || byName?.id || '', legacyName: s?.name || '', placeholder: 'Selecione o cliente' });
  $('#spaModalTitle').textContent = s ? 'Gerenciar atendimento' : 'Novo atendimento';
  f.date.value = s?.date || selectedSpaDay || todayIso();
  f.time.value = s?.time || '10:00';
  f.detail.value = s?.detail || '';
  f.status.value = s?.status || 'A confirmar';
  f.saleValue.value = Number(s?.saleValue) > 0 ? s.saleValue : '';
  $('#deleteSpa').style.display = s ? '' : 'none';
  $('#confirmSpa').style.display = s ? '' : 'none';
  openModal('spaModal');
}
function spaFormData() {
  const f = $('#spaForm');
  const { id, name } = pickedClient(f.clientId);
  return { date: f.date.value || todayIso(), time: f.time.value, name, clientId: id, detail: f.detail.value.trim(), status: f.status.value, saleValue: Math.max(0, Number(f.saleValue.value) || 0) };
}
async function saveSpa(data, okMsg) {
  try {
    if (editingSpaId) await api.spa.update(editingSpaId, data);
    else await api.spa.create(data, { at: 'end' });
  } catch (err) { toastError(err); return; }
  forceCloseModal(); renderSpa(); refreshRevenueViews(); toast(okMsg);
  editingSpaId = null;
}
function saveSpaFromForm() {
  const data = spaFormData();
  if (!data.name) { toast('Selecione o cliente', 'error'); return; }
  saveSpa(data, editingSpaId ? 'Atendimento atualizado' : 'Horário adicionado à agenda');
}
function confirmSpaItem() {
  const s = state.spa.find((x) => x.id === editingSpaId);
  if (!s) return;
  const data = spaFormData();
  saveSpa({ ...data, name: data.name || s.name, status: 'Confirmado' }, 'Atendimento confirmado');
}
async function deleteSpaItem() {
  const s = state.spa.find((x) => x.id === editingSpaId);
  if (!s || !window.confirm(`Excluir o atendimento de ${s.name}?`)) return;
  try { await api.spa.remove(s.id); } catch (err) { toastError(err); return; }
  forceCloseModal(); renderSpa(); refreshRevenueViews(); toast('Atendimento excluído', 'info');
  editingSpaId = null;
}

async function inviteSpa() {
  if (!isAutomationOn('spa')) { toast('Spa dos Óculos está pausado: convites bloqueados.', 'error', { label: 'Abrir Automações', onClick: () => switchView('automations') }); return; }
  if (!isServer() && !resolveChannel('whatsapp')) { blockNoChannel(); return; }
  const targets = spaInviteTargets();
  if (!targets.length) { toast('Nenhum cliente na janela de 4–6 meses após a compra (ou todos já foram convidados).', 'info'); return; }
  if (!isServer() && !checkLimit(targets.length)) return;
  let fallback = 0, sent = 0;
  for (const c of targets) {
    try {
      const r = await deliver({ client: c, preferred: c.channel, automation: 'Spa dos Óculos', serverAutomation: 'spa', template: templateForAutomation('spa'), result: 'Convite enviado' });
      if (r?.fallback) fallback++;
      sent++;
    } catch (err) {
      refreshRevenueViews();
      if (sent) toast(`${sent} convite(s) enviado(s) antes da falha.`, 'info');
      showSendError(err);
      return;
    }
  }
  refreshRevenueViews();
  toast(`Convites de Spa enviados para ${targets.length} cliente${targets.length === 1 ? '' : 's'}${fallback ? ` (${fallback} pelo canal alternativo)` : ''}.`);
}

export function bindSpa() {
  $('#weekStrip').addEventListener('click', (e) => {
    const day = e.target.closest('[data-day]');
    if (!day) return;
    selectedSpaDay = selectedSpaDay === day.dataset.day ? null : day.dataset.day;
    renderSpa();
  });
  $('#spaList').addEventListener('click', (e) => {
    const item = e.target.closest('[data-spa]');
    if (item) openSpaModal(item.dataset.spa);
  });
  $('#addSpaSlot').addEventListener('click', () => openSpaModal(null));
  $('#spaForm').addEventListener('submit', (e) => { e.preventDefault(); saveSpaFromForm(); });
  $('#deleteSpa').addEventListener('click', deleteSpaItem);
  $('#confirmSpa').addEventListener('click', confirmSpaItem);
  $('#inviteSpa').addEventListener('click', inviteSpa);
}
