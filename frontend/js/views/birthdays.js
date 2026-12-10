/* Aniversariantes da semana (painel) e envio dos parabéns pelo WhatsApp. */
import { $, esc } from '../core/dom.js';
import { getToday, iso } from '../core/dates.js';
import { t } from '../core/i18n.js';
import { initials } from '../core/format.js';
import { state } from '../data/state.js';
import { integrationOn } from '../domain/channels.js';
import { deliver, optedOut, sendManualWhatsapp, showSendError, templateForAutomation } from '../domain/messaging.js';
import { isAutomationOn, owned } from '../domain/session.js';
import { toast } from '../ui/toast.js';
import { renderAll } from './render.js';

const WINDOW_DAYS = 7;

/* Próximo aniversário (hoje conta) e a idade que a pessoa vai fazer. 29/02 vira 28/02 em ano não bissexto. */
export function birthdayInfo(c, today = getToday()) {
  if (!c?.birthDate) return null;
  const [y, m, d] = c.birthDate.split('-').map(Number);
  const at = (year) => {
    const last = new Date(year, m, 0).getDate();
    const dt = new Date(year, m - 1, Math.min(d, last));
    dt.setHours(12, 0, 0, 0);
    return dt;
  };
  let next = at(today.getFullYear());
  if (next < new Date(today.getFullYear(), today.getMonth(), today.getDate())) next = at(today.getFullYear() + 1);
  const days = Math.round((next - today) / 86400000);
  return { date: iso(next), days, age: next.getFullYear() - y };
}

function sentThisYear(c) {
  const year = String(getToday().getFullYear());
  return owned(state.dispatches || []).some((d) => d.clientId === c.id && /anivers/i.test(d.automation || '') && String(d.date || '').startsWith(year));
}

export function upcomingBirthdays(days = WINDOW_DAYS) {
  return owned(state.clients || [])
    .map((c) => ({ c, info: birthdayInfo(c) }))
    .filter((x) => x.info && x.info.days <= days)
    .sort((a, b) => a.info.days - b.info.days);
}

export function renderBirthdays() {
  const block = $('#birthdayBlock');
  if (!block) return;
  const list = isAutomationOn('birthday') ? upcomingBirthdays() : [];
  block.hidden = !list.length;
  $('#birthdayList').innerHTML = list.map(({ c, info }) => {
    const when = info.days === 0 ? t('Hoje') : info.days === 1 ? t('Amanhã') : t('Em {n} dias', { n: info.days });
    const done = sentThisYear(c);
    const action = optedOut(c) ? `<small class="muted-text">${t('Sem marketing')}</small>`
      : done ? `<span class="badge badge-success">${t('Parabéns enviado')}</span>`
        : info.days === 0 ? `<button type="button" class="btn btn-wa-ghost btn-sm" data-birthday="${esc(c.id)}"><svg class="icon"><use href="#i-whatsapp"></use></svg> ${t('Enviar parabéns')}</button>`
          : '';
    return `<div class="birthday-row"><div class="avatar ${esc(c.tone || 'blue')}">${esc(initials(c.name))}</div>
      <div class="birthday-main"><strong>${esc(c.name)}</strong><small>${when} • ${t('{n} anos', { n: info.age })}</small></div>${action}</div>`;
  }).join('');
}

async function sendBirthday(id) {
  const c = owned(state.clients).find((x) => x.id === id);
  if (!c) return;
  const template = templateForAutomation('birthday');
  if (integrationOn('whatsapp')) {
    try {
      const r = await deliver({ client: c, preferred: 'whatsapp', automation: 'Aniversário', serverAutomation: 'birthday', template, result: 'Parabéns enviado' });
      if (r) { toast(t('Parabéns enviado para {nome}.', { nome: c.name })); renderAll(); return; }
    } catch (err) { showSendError(err); return; }
  }
  const sent = await sendManualWhatsapp({ client: c, template, automationId: 'birthday' });
  if (sent) renderAll();
}

export function bindBirthdays() {
  $('#birthdayList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-birthday]');
    if (b) sendBirthday(b.dataset.birthday);
  });
}
