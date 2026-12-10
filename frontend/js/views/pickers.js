/* Listas seletoras de cliente e de produto (nada de texto livre para cliente/produto nos formulários).
   - Clientes do usuário/loja atual, em ordem alfabética.
   - Produtos ATIVOS do inventário, agrupados por categoria (<optgroup>) e em ordem alfabética.
   - Registro antigo cujo valor não está na lista: opção "(não cadastrado) <valor>" selecionada (LEGACY).
   - Lista vazia: opção desabilitada + botão que leva ao cadastro (data-picker-go). */
import { esc } from '../core/dom.js';
import { locale } from '../core/i18n.js';
import { state } from '../data/state.js';
import { PRODUCT_CATEGORIES } from '../domain/catalog.js';
import { owned } from '../domain/session.js';

export const LEGACY = '__legacy__';
/* Collator do idioma ativo (recriado só quando o idioma muda). */
let collatorLang = '';
let collator = null;
function byName(a, b) {
  const lang = locale();
  if (!collator || collatorLang !== lang) { collator = new Intl.Collator(lang, { sensitivity: 'base' }); collatorLang = lang; }
  return collator.compare(String(a.name || ''), String(b.name || ''));
}

export function sortedClients() { return owned(state.clients).slice().sort(byName); }
export function activeProducts() { return owned(state.products).filter((p) => p.active !== false).sort(byName); }
export function findProduct(id) { return id ? owned(state.products).find((p) => p.id === id) || null : null; }
/* Produto do cadastro antigo (só nome): procura um produto ativo com o mesmo nome. */
export function productByName(name) {
  const n = String(name || '').trim();
  return n ? activeProducts().find((p) => collator.compare(p.name, n) === 0) || null : null;
}

/* Botão "cadastre..." logo depois do select (criado sob demanda e reaproveitado). */
function emptyHint(sel, show, kind) {
  let hint = sel.parentElement.querySelector(`.picker-empty[data-for="${sel.id || sel.name}"]`);
  if (!show) { if (hint) hint.hidden = true; return; }
  if (!hint) {
    hint = document.createElement('button');
    hint.type = 'button';
    hint.className = 'link-btn picker-empty';
    hint.dataset.for = sel.id || sel.name;
    sel.insertAdjacentElement('afterend', hint);
  }
  hint.dataset.pickerGo = kind;
  hint.textContent = kind === 'clients' ? '+ Cadastrar cliente' : '+ Cadastrar produto no Inventário';
  hint.hidden = false;
}

function legacyOption(label) { return `<option value="${LEGACY}" data-legacy="${esc(label)}">(não cadastrado) ${esc(label)}</option>`; }

/* opts: selectedId, legacyName (valor antigo em texto), placeholder (opção vazia inicial), required */
export function fillClientPicker(sel, { selectedId = '', legacyName = '', placeholder = '' } = {}) {
  if (!sel) return;
  const list = sortedClients();
  const has = selectedId && list.some((c) => c.id === selectedId);
  const legacy = !has && legacyName ? legacyOption(legacyName) : '';
  let html = '';
  if (!list.length) html = '<option value="" disabled selected>Nenhum cliente cadastrado — cadastre em Clientes</option>';
  else if (placeholder) html = `<option value="">${esc(placeholder)}</option>`;
  html += legacy + list.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
  sel.innerHTML = html;
  if (has) sel.value = selectedId;
  else if (legacy) sel.value = LEGACY;
  else if (list.length && !placeholder) sel.value = list[0].id;
  else if (list.length) sel.value = '';
  emptyHint(sel, !list.length, 'clients');
}

/* Produtos ativos agrupados por categoria. Produto inativo já vinculado aparece como "(inativo)". */
export function fillProductPicker(sel, { selectedId = '', legacyName = '', placeholder = 'Selecione um produto' } = {}) {
  if (!sel) return;
  const list = activeProducts();
  const current = findProduct(selectedId);
  const inactive = current && current.active === false ? `<option value="${esc(current.id)}">(inativo) ${esc(current.name)}</option>` : '';
  const byNameMatch = !current && !selectedId ? productByName(legacyName) : null;
  const legacy = !current && !byNameMatch && legacyName ? legacyOption(legacyName) : '';
  let html = '';
  if (!list.length) html = '<option value="" disabled>Nenhum produto cadastrado</option>';
  if (placeholder) html = `<option value="">${esc(placeholder)}</option>` + html;
  html += legacy + inactive;
  const cats = [...PRODUCT_CATEGORIES, ...new Set(list.map((p) => p.category).filter((c) => !PRODUCT_CATEGORIES.includes(c)))];
  cats.forEach((cat) => {
    const items = list.filter((p) => (p.category || 'Acessórios') === cat);
    if (items.length) html += `<optgroup label="${esc(cat)}">${items.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</optgroup>`;
  });
  sel.innerHTML = html;
  if (current) sel.value = current.id;
  else if (byNameMatch) sel.value = byNameMatch.id;
  else if (legacy) sel.value = LEGACY;
  else sel.value = '';
  emptyHint(sel, !list.length, 'inventory');
}

/* Valor escolhido: { id, name } (id vazio para "(não cadastrado)"). */
export function pickedClient(sel) {
  if (!sel || !sel.value) return { id: '', name: '' };
  if (sel.value === LEGACY) return { id: '', name: sel.selectedOptions[0]?.dataset.legacy || '' };
  const c = owned(state.clients).find((x) => x.id === sel.value);
  return { id: c?.id || '', name: c?.name || '' };
}
export function pickedProduct(sel) {
  if (!sel || !sel.value) return { id: '', name: '', product: null };
  if (sel.value === LEGACY) return { id: '', name: sel.selectedOptions[0]?.dataset.legacy || '', product: null };
  const p = findProduct(sel.value);
  return { id: p?.id || '', name: p?.name || '', product: p };
}

/* Duração do ciclo inferida do nome/descrição do produto de lentes (em dias), ou 0. */
export function lensCycleDays(p) {
  if (!p || p.category !== 'Lentes de contato') return 0;
  const t = `${p.name} ${p.description || ''}`.toLowerCase();
  const m = t.match(/(\d{1,2})\s*(mes|meses|mês)\b/);
  if (m) return Number(m[1]) * 30;
  if (/semestral/.test(t)) return 180;
  if (/trimestral/.test(t)) return 90;
  if (/anual/.test(t)) return 365;
  if (/mensal/.test(t)) return 30;
  if (/quinzenal/.test(t)) return 15;
  return 0;
}
