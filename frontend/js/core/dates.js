/* Datas locais (meio-dia, para não sofrer com fuso/horário de verão). */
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
  const t = toTime(ts);
  if (!Number.isFinite(t)) return '—';
  const min = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `há ${h}h${min % 60 ? ' ' + (min % 60) + 'min' : ''}`;
  const d = Math.floor(h / 24);
  return `há ${d} dia${d === 1 ? '' : 's'}`;
}
export function fmt(s) { return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short' }).format(fromIso(s)).replace('.', ''); }
export function fmtFull(s) { return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' }).format(fromIso(s)); }
export function relLabel(s) { const n = diffDays(s); if (n === 0) return 'Hoje'; if (n === 1) return 'Amanhã'; if (n > 1) return `Em ${n} dias`; if (n === -1) return 'Ontem'; return `Atrasado ${Math.abs(n)}d`; }
/* "09:42" se for hoje; "Ontem, 17:20"; senão "08 dez". */
export function whenLabel(ts) {
  const t = toTime(ts);
  if (!Number.isFinite(t)) return '—';
  const d = new Date(t);
  const time = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const day = iso(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12));
  const n = diffDays(day);
  if (n === 0) return time;
  if (n === -1) return `Ontem, ${time}`;
  return fmt(day);
}
