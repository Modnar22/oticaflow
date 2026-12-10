/* Datas locais (meio-dia, para não sofrer com fuso/horário de verão). */
import { locale, t } from './i18n.js';
export const DAY = 86400000;
/* "Hoje" é recalculado a cada chamada: a aplicação pode ficar aberta depois da meia-noite. */
export function getToday() { const d = new Date(); d.setHours(12, 0, 0, 0); return d; }
export function addDays(n, base = getToday()) { const d = new Date(base); d.setDate(d.getDate() + n); return d; }
export function iso(d) { const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; }
export function todayIso() { return iso(getToday()); }
export function monthKey(d = getToday()) { return iso(d).slice(0, 7); }
export function fromIso(s) { return new Date(String(s) + 'T12:00:00'); }
export function shiftIso(s, n) { return iso(addDays(n, fromIso(s))); }
export function diffDays(s) { return Math.round((fromIso(s) - getToday()) / DAY); }
export function weekMonday(base = getToday()) { const d = new Date(base); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d; }
/* Aceita timestamp numérico (modo demo) ou data ISO (servidor). */
export function toTime(ts) { return typeof ts === 'number' ? ts : Date.parse(ts); }
export function agoLabel(ts) {
  const time = toTime(ts);
  if (!Number.isFinite(time)) return '—';
  const min = Math.max(0, Math.round((Date.now() - time) / 60000));
  if (min < 1) return t('agora');
  if (min < 60) return t('há {n} min', { n: min });
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? t('há {h}h {m}min', { h, m: min % 60 }) : t('há {h}h', { h });
  const d = Math.floor(h / 24);
  return d === 1 ? t('há {n} dia', { n: d }) : t('há {n} dias', { n: d });
}
export function fmt(s) { return new Intl.DateTimeFormat(locale(), { day: '2-digit', month: 'short' }).format(fromIso(s)).replace('.', ''); }
export function fmtFull(s) { return new Intl.DateTimeFormat(locale(), { day: '2-digit', month: 'long', year: 'numeric' }).format(fromIso(s)); }
export function relLabel(s) {
  const n = diffDays(s);
  if (n === 0) return t('Hoje');
  if (n === 1) return t('Amanhã');
  if (n > 1) return t('Em {n} dias', { n });
  if (n === -1) return t('Ontem');
  return t('Atrasado {n}d', { n: Math.abs(n) });
}
/* "09:42" se for hoje; "Ontem, 17:20"; senão "08 dez". */
export function whenLabel(ts) {
  const time = toTime(ts);
  if (!Number.isFinite(time)) return '—';
  const d = new Date(time);
  const hora = d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
  const day = iso(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12));
  const n = diffDays(day);
  if (n === 0) return hora;
  if (n === -1) return t('Ontem, {hora}', { hora });
  return fmt(day);
}
