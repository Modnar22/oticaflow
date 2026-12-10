/* Eventos calculados por cliente (reposição, receita, check-in, Spa) e status. */
import { agoLabel, diffDays, shiftIso } from '../core/dates.js';
import { t } from '../core/i18n.js';
import { state } from '../data/state.js';
import { isAutomationOn, owned } from './session.js';

/* Spa: 4 meses após a compra; se essa janela já passou, 6 meses. Só para óculos. */
export function spaEventDate(c) {
  if (!c.purchaseDate || !/óculos/i.test(c.type || '')) return '';
  const four = shiftIso(c.purchaseDate, 120);
  const six = shiftIso(c.purchaseDate, 180);
  return diffDays(four) >= -7 ? four : six;
}
export function clientEvents(c) {
  const out = [];
  if (c.lensEnd && isAutomationOn('repurchase')) out.push({ type: t('Reposição de lentes'), automation: 'repurchase', date: shiftIso(c.lensEnd, -30), icon: 'i-refresh', tone: 'blue' });
  if (c.rxExpiry && isAutomationOn('rx')) out.push({ type: t('Renovação de receita'), automation: 'rx', date: shiftIso(c.rxExpiry, -30), icon: 'i-calendar', tone: 'cyan' });
  if (c.deliveryDate && isAutomationOn('checkin')) out.push({ type: t('Check-in de adaptação'), automation: 'checkin', date: shiftIso(c.deliveryDate, 7), icon: 'i-message', tone: 'violet' });
  const spa = spaEventDate(c);
  if (spa && isAutomationOn('spa')) out.push({ type: t('Spa dos Óculos'), automation: 'spa', date: spa, icon: 'i-sparkles', tone: 'green' });
  return out;
}
export function nextEvent(c) {
  const evs = clientEvents(c).sort((a, b) => a.date.localeCompare(b.date));
  return evs.find((e) => diffDays(e.date) >= 0) || evs[evs.length - 1] || null;
}
/* Check-in pausado suspende os alertas de adaptação. */
export function activeAlerts() { return isAutomationOn('checkin') ? owned(state.alerts) : []; }
export function clientStatus(c) {
  if (activeAlerts().some((a) => a.clientId === c.id)) return { key: 'attention', label: t('Atenção'), cls: 'badge-danger' };
  const ev = nextEvent(c);
  if (ev && diffDays(ev.date) <= 14) return { key: 'soon', label: t('Agendar'), cls: 'badge-warn' };
  return { key: 'ok', label: t('Em dia'), cls: 'badge-success' };
}
export function findClient(id) { return owned(state.clients).find((c) => c.id === id); }
/* Clientes na janela do Spa (±30 dias) sem convite nos últimos 30 dias. */
export function spaInviteTargets() {
  const recent = new Set(owned(state.dispatches).filter((d) => /spa/i.test(d.automation) && diffDays(d.date) >= -30).map((d) => d.clientId));
  return owned(state.clients).filter((c) => {
    const ev = clientEvents(c).find((x) => x.automation === 'spa');
    return ev && Math.abs(diffDays(ev.date)) <= 30 && !recent.has(c.id);
  });
}
export function alertAgo(a) { return a.createdAt ? agoLabel(a.createdAt) : (a.ago || '—'); }
