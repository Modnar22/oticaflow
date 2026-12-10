/* Inventário: lista com filtros, cadastro/edição com foto, exclusão, exportação e histórico de movimentações. */
import { $, esc } from '../core/dom.js';
import { fmt, todayIso } from '../core/dates.js';
import { t } from '../core/i18n.js';
import { money2 } from '../core/format.js';
import { api } from '../data/api.js';
import { state } from '../data/state.js';
import { PRODUCT_CATEGORIES } from '../domain/catalog.js';
import { collectMovements, makeMovement } from '../domain/stock.js';
import { owned } from '../domain/session.js';
import { exportCsv, resizeImage } from '../ui/files.js';
import { closeModal, openModal } from '../ui/modal.js';
import { toast, toastError } from '../ui/toast.js';
import { renderCarousel } from './dashboard.js';
import { renderProducts } from './reports.js';

let pendingProductPhoto = null;
let editingProductId = null;
const EMPTY_PHOTO = '<svg class="icon"><use href="#i-box"></use></svg>';

function isLowStock(p) { return p.stock <= p.minStock; }
function categoryOptions() { return PRODUCT_CATEGORIES.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join(''); }

function fillProductCategorySelect() {
  const sel = $('#productCategorySelect');
  if (!sel) return;
  const current = sel.value;
  sel.innerHTML = categoryOptions();
  if (current) sel.value = current;
}

function filteredProducts() {
  const filterSel = $('#productCategoryFilter');
  const q = ($('#productSearch')?.value || '').toLowerCase().trim();
  const cat = filterSel?.value || 'all';
  const stockFilter = $('#productStockFilter')?.value || 'all';
  return owned(state.products).filter((p) => {
    const match = !q || [p.name, p.sku, p.description, p.category].some((v) => String(v).toLowerCase().includes(q));
    const inCat = cat === 'all' || p.category === cat;
    const inStock = stockFilter === 'all' ||
      (stockFilter === 'low' && isLowStock(p)) ||
      (stockFilter === 'active' && p.active) ||
      (stockFilter === 'inactive' && !p.active);
    return match && inCat && inStock;
  });
}

function productRow(p) {
  const photo = p.photo ? `<img class="product-photo" src="${esc(p.photo)}" alt="" />` : `<span class="product-photo empty">${EMPTY_PHOTO}</span>`;
  const desc = p.description ? esc(p.description.length > 90 ? p.description.slice(0, 90) + '…' : p.description) : '<span style="color:var(--muted-2)">Sem descrição</span>';
  const stockCls = isLowStock(p) ? 'badge-danger' : 'badge-success';
  return `<tr data-product="${esc(p.id)}">
      <td><div class="product-cell">${photo}<div><strong style="color:var(--ink)">${esc(p.name)}</strong><small class="desc-cell">${desc}</small></div></div></td>
      <td>${esc(p.category)}</td>
      <td><code>${esc(p.sku || '—')}</code></td>
      <td><strong style="color:var(--ink)">${money2(p.price)}</strong></td>
      <td><span class="badge ${stockCls}">${Number(p.stock)} un.</span><small style="display:block;color:var(--muted-2)">${t('mín. {n}', { n: Number(p.minStock) })}</small></td>
      <td><span class="badge ${p.active ? 'badge-success' : 'badge-info'}">${p.active ? 'Ativo' : 'Inativo'}</span></td>
      <td class="row-actions">
        <button class="icon-btn" data-edit-product="${esc(p.id)}" title="Editar produto" aria-label="${esc(t('Editar {nome}', { nome: p.name }))}"><svg class="icon"><use href="#i-edit"></use></svg></button>
        <button class="icon-btn danger" data-delete-product="${esc(p.id)}" title="Excluir produto" aria-label="${esc(t('Excluir {nome}', { nome: p.name }))}"><svg class="icon"><use href="#i-trash"></use></svg></button>
      </td>
    </tr>`;
}

function renderMovementHistory() {
  const body = $('#movementBody');
  if (!body) return;
  const moves = collectMovements(owned(state.products));
  $('#movementCount').textContent = moves.length + (moves.length === 1 ? ' registro' : ' registros');
  body.innerHTML = moves.slice(0, 50).map((m) => {
    const saida = m.type === 'saida';
    const origin = m.reason ? `${esc(m.reason)}${m.clientName ? ` • ${esc(m.clientName)}` : ''}` : '—';
    return `<tr>
      <td>${fmt(m.date)}</td>
      <td><strong style="color:var(--ink)">${esc(m.productName)}</strong></td>
      <td><span class="badge ${saida ? 'badge-warn' : 'badge-success'}">${saida ? 'Saída' : 'Entrada'}</span></td>
      <td><strong style="color:var(--ink)">${saida ? '−' : '+'}${Number(m.qty) || 1} un.</strong></td>
      <td>${origin}</td>
    </tr>`;
  }).join('') || '<tr><td colspan="5" style="text-align:center;padding:24px;color:var(--muted-2)">Nenhuma movimentação registrada.</td></tr>';
  const foot = $('#movementFoot');
  if (foot) foot.textContent = moves.length > 50 ? `Mostrando os 50 registros mais recentes de ${moves.length}` : 'Atualizado a cada venda e ajuste de estoque';
}

export function renderInventory() {
  fillProductCategorySelect();
  const filterSel = $('#productCategoryFilter');
  if (filterSel && !filterSel.dataset.ready) {
    filterSel.innerHTML = '<option value="all">Todas as categorias</option>' + categoryOptions();
    filterSel.dataset.ready = '1';
  }
  const products = owned(state.products);
  const list = filteredProducts();
  $('#inventoryBody').innerHTML = list.map(productRow).join('') || '<tr><td colspan="7" style="text-align:center;padding:24px;color:var(--muted-2)">Nenhum produto encontrado.</td></tr>';
  $('#invTotal').textContent = String(products.filter((p) => p.active).length);
  $('#invLow').textContent = String(products.filter(isLowStock).length);
  $('#invValue').textContent = money2(products.reduce((s, p) => s + p.cost * p.stock, 0));
  $('#invNoPhoto').textContent = String(products.filter((p) => !p.photo).length);
  $('#navProductsCount').textContent = String(products.length);
  $('#inventoryCount').textContent = t('{a} de {b} produtos', { a: list.length, b: products.length });
  renderMovementHistory();
}

export function openProductModal(id) {
  editingProductId = id || null;
  pendingProductPhoto = null;
  const form = $('#productForm');
  form.reset();
  fillProductCategorySelect();
  const p = id ? owned(state.products).find((x) => x.id === id) : null;
  $('#productModalTitle').textContent = p ? 'Editar produto' : 'Novo produto';
  if (p) {
    ['name', 'sku', 'category', 'price', 'cost', 'stock', 'minStock', 'description'].forEach((k) => { form[k].value = p[k]; });
    form.active.checked = p.active !== false;
    pendingProductPhoto = p.photo || null;
    $('#productPhotoPreview').innerHTML = p.photo ? `<img src="${esc(p.photo)}" alt="Prévia da foto" />` : EMPTY_PHOTO;
  } else {
    form.active.checked = true;
    $('#productPhotoPreview').innerHTML = EMPTY_PHOTO;
  }
  openModal('productModal');
}

async function saveProduct(e) {
  e.preventDefault();
  const f = new FormData(e.target);
  const name = String(f.get('name') || '').trim();
  if (!name) { toast('Informe o nome do produto', 'error'); return; }
  const current = editingProductId ? state.products.find((x) => x.id === editingProductId) : null;
  const data = {
    name,
    sku: String(f.get('sku') || '').trim().toUpperCase(),
    category: String(f.get('category') || 'Acessórios'),
    description: String(f.get('description') || '').trim(),
    price: Number(f.get('price')) || 0,
    cost: Number(f.get('cost')) || 0,
    stock: Math.max(0, Number(f.get('stock')) || 0),
    minStock: Math.max(0, Number(f.get('minStock')) || 0),
    active: f.get('active') === 'on',
    photo: pendingProductPhoto !== null ? pendingProductPhoto : (current?.photo || '')
  };
  const wasEdit = !!editingProductId;
  // Diferença de estoque vira movimentação (entrada na reposição, saída no ajuste para baixo).
  const prevStock = current ? Math.max(0, Number(current.stock) || 0) : 0;
  if (data.stock !== prevStock) {
    data.movements = [
      makeMovement({
        type: data.stock > prevStock ? 'entrada' : 'saida',
        qty: Math.abs(data.stock - prevStock),
        reason: wasEdit ? 'Ajuste manual de estoque' : 'Cadastro inicial',
        date: todayIso()
      }),
      ...(Array.isArray(current?.movements) ? current.movements : [])
    ];
  }
  try {
    if (wasEdit) await api.products.update(editingProductId, data);
    else await api.products.create(data);
  } catch (err) { toastError(err); return; }
  closeModal(); renderInventory(); renderProducts(); renderCarousel();
  toast(wasEdit ? 'Produto atualizado' : 'Produto cadastrado no inventário');
  editingProductId = null;
}

async function deleteProduct(id) {
  const p = owned(state.products).find((x) => x.id === id);
  if (!p) return;
  if (!window.confirm(`Excluir o produto "${p.name}" do inventário?`)) return;
  try { await api.products.remove(id); } catch (err) { toastError(err); return; }
  renderInventory(); renderProducts(); renderCarousel();
  toast('Produto excluído', 'info');
}

async function processProductPhoto(file) {
  if (!file) return;
  if (!file.type.startsWith('image/')) { toast('Escolha um arquivo de imagem', 'error'); return; }
  if (file.size > 10 * 1024 * 1024) { toast('A imagem deve ter até 10 MB', 'error'); return; }
  try {
    const img = await resizeImage(file, { max: 480 });
    pendingProductPhoto = img.dataUrl;
    $('#productPhotoPreview').innerHTML = `<img src="${pendingProductPhoto}" alt="Prévia da foto" />`;
    toast(`Foto preparada (${img.width}×${img.height})`);
  } catch (err) { toastError(err); }
}

export function bindInventory() {
  $('#newProduct').addEventListener('click', () => openProductModal(null));
  $('#productSearch').addEventListener('input', renderInventory);
  $('#productCategoryFilter').addEventListener('change', renderInventory);
  $('#productStockFilter').addEventListener('change', renderInventory);
  $('#productForm').addEventListener('submit', saveProduct);
  $('#productPhoto').addEventListener('change', (e) => processProductPhoto(e.target.files[0]));
  $('#removeProductPhoto').addEventListener('click', () => {
    pendingProductPhoto = '';
    $('#productPhotoPreview').innerHTML = EMPTY_PHOTO;
    toast('Foto removida — salve para aplicar', 'info');
  });
  $('#inventoryBody').addEventListener('click', (e) => {
    const edit = e.target.closest('[data-edit-product]');
    if (edit) { openProductModal(edit.dataset.editProduct); return; }
    const del = e.target.closest('[data-delete-product]');
    if (del) deleteProduct(del.dataset.deleteProduct);
  });
  $('#exportProducts').addEventListener('click', () => exportCsv('inventario-oticaflow.csv',
    ['Nome', 'SKU', 'Categoria', 'Descrição', 'Preço', 'Custo', 'Estoque', 'Mínimo', 'Status', 'Com foto'],
    owned(state.products).map((p) => [p.name, p.sku, p.category, p.description, p.price, p.cost, p.stock, p.minStock, p.active ? 'Ativo' : 'Inativo', p.photo ? 'Sim' : 'Não'])));
}
