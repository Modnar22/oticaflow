/* Formatação de dinheiro, percentuais, iniciais e CSV. */
export function money(v) { return 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
/* Valor curto para rótulos de gráfico: R$ 350, R$ 1,2 mil. */
export function moneyShort(v) { const n = Number(v || 0); return n >= 1000 ? 'R$ ' + (n / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mil' : 'R$ ' + Math.round(n).toLocaleString('pt-BR'); }
export function money2(v) { return 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
export const avatarTones = ['avatar-blue', 'avatar-violet', 'avatar-teal', 'avatar-amber', 'avatar-rose'];
export function initials(name) { return String(name || '?').trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase(); }
export const userInitials = initials;
export function toneFor(i) { return avatarTones[i % avatarTones.length]; }
export function pctChange(current, previous) {
  if (!previous) return 0;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}
export function pctLabel(v) {
  const s = Math.abs(v).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%';
  return (v >= 0 ? '+' : '−') + s;
}
export function slugUpper(v) { return String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]/g, '').toUpperCase(); }
export function plural(n, one, many) { return n === 1 ? one : many; }
/* Neutraliza fórmulas em planilhas (CSV injection). */
export function csvCell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}
