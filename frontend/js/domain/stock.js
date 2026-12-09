/* Movimentações de estoque: entradas (cadastro/ajuste/reposição) e saídas (venda).
   Cada produto guarda seu próprio histórico em `product.movements` (mais recente primeiro),
   o que mantém estoque + histórico atômicos em uma única gravação. */
import { todayIso } from '../core/dates.js';
import { uid } from '../core/ids.js';

export function makeMovement({ type, qty, reason = '', date = '', clientId = '', clientName = '' } = {}) {
  return {
    id: uid('m'),
    type: type === 'saida' ? 'saida' : 'entrada',
    qty: Math.max(1, Number(qty) || 1),
    date: date || todayIso(),
    reason: String(reason || ''),
    clientId: clientId || '',
    clientName: clientName || ''
  };
}

export function movementsOf(p) {
  return Array.isArray(p?.movements) ? p.movements : [];
}

/* Histórico consolidado de todos os produtos, mais recente primeiro. */
export function collectMovements(products) {
  return products
    .flatMap((p) => movementsOf(p).map((m) => ({ ...m, productId: p.id, productName: p.name })))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.id).localeCompare(String(a.id)));
}
