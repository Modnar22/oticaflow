/* Importação de clientes por planilha (CSV): leitura, mapeamento de colunas, validação, prévia e envio em lote.
   Aceita o CSV do Excel/Google Planilhas (";" ou ","), em UTF-8 ou Windows-1252, e datas DD/MM/AAAA ou AAAA-MM-DD. */
import { $, esc } from '../core/dom.js';
import { isValidCpf, onlyDigits } from '../core/br.js';
import { shiftIso } from '../core/dates.js';
import { t } from '../core/i18n.js';
import { toneFor } from '../core/format.js';
import { api } from '../data/api.js';
import { state } from '../data/state.js';
import { PRODUCT_CATEGORIES } from '../domain/catalog.js';
import { owned } from '../domain/session.js';
import { exportCsv } from '../ui/files.js';
import { forceCloseModal, openModal } from '../ui/modal.js';
import { toast, toastError } from '../ui/toast.js';
import { renderSimulator } from './automations.js';
import { renderTimeline } from './dashboard.js';
import { lensCycleDays } from './pickers.js';

const MAX_ROWS = 5000;
const MAX_BYTES = 5 * 1024 * 1024;
const PREVIEW_ROWS = 8;
const MAX_ERRORS_SHOWN = 30;

/* Colunas do modelo (também usadas pelo "Exportar CSV", para a planilha ir e voltar sem ajustes). */
export const IMPORT_COLUMNS = ['Nome', 'Telefone', 'Cidade', 'E-mail', 'Tipo', 'Produto', 'Data da compra', 'Validade da receita', 'Fim do ciclo das lentes', 'Entrega', 'Observações',
  'CPF', 'Nascimento', 'CEP', 'Endereço', 'Número', 'Complemento', 'Bairro', 'UF', 'Aceita mensagens'];

/* Nomes de coluna aceitos (sem acento, minúsculos, só letras e números) -> campo do cliente. */
const ALIASES = {
  name: ['nome', 'nomecompleto', 'cliente', 'nomedocliente', 'paciente', 'name'],
  phone: ['telefone', 'celular', 'whatsapp', 'fone', 'tel', 'telefonecomddd', 'telefonecelular', 'contato', 'phone'],
  city: ['cidade', 'cidadeuf', 'municipio', 'cidadeestado', 'city'],
  email: ['email', 'emaildocliente'],
  type: ['tipo', 'tipodecompra', 'categoria', 'tipodeproduto'],
  product: ['produto', 'item', 'produtocomprado', 'product'],
  purchaseDate: ['datadacompra', 'compra', 'datacompra', 'ultimacompra', 'datadaultimacompra', 'datadevenda', 'venda'],
  rxExpiry: ['validadedareceita', 'receita', 'validadereceita', 'vencimentodareceita', 'vencimentoreceita'],
  lensEnd: ['fimdociclodaslentes', 'fimdociclo', 'fimdaslentes', 'fimlentes', 'trocadelentes'],
  deliveryDate: ['entrega', 'datadeentrega', 'dataentrega', 'entregaretirada', 'retirada'],
  notes: ['observacoes', 'observacao', 'obs', 'notas', 'anotacoes'],
  cpf: ['cpf', 'cpfdocliente', 'documento'],
  birthDate: ['nascimento', 'datadenascimento', 'datanascimento', 'aniversario', 'dtnascimento'],
  cep: ['cep', 'codigopostal'],
  street: ['endereco', 'rua', 'logradouro', 'avenida', 'enderecorua'],
  number: ['numero', 'num', 'no', 'nro'],
  complement: ['complemento', 'compl'],
  district: ['bairro'],
  uf: ['uf', 'estado'],
  consent: ['aceitamensagens', 'autorizamensagens', 'consentimento', 'aceitawhatsapp', 'optin', 'lgpd']
};
const UFS = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '));
const YES = new Set(['sim', 's', 'yes', 'y', 'x', '1', 'true', 'autoriza', 'aceita']);
const NO = new Set(['nao', 'n', 'no', '0', 'false', 'naoautoriza', 'naoaceita']);
const FIELD_OF = Object.fromEntries(Object.entries(ALIASES).flatMap(([field, names]) => names.map((n) => [n, field])));
const DATE_FIELDS = { purchaseDate: 'Data da compra', rxExpiry: 'Validade da receita', lensEnd: 'Fim do ciclo das lentes', deliveryDate: 'Entrega', birthDate: 'Nascimento' };

let parsed = null;   // { rows: [cliente pronto], errors: [{line, message}], duplicates, ignoredColumns, total }

const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

/* Texto do arquivo: tenta UTF-8; se houver bytes inválidos, é o CSV "ANSI" do Excel (Windows-1252). */
async function readText(file) {
  const buf = await file.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, ''); }
  catch (_) { return new TextDecoder('windows-1252').decode(buf); }
}

function detectDelimiter(text) {
  const first = text.split(/\r?\n/, 1)[0] || '';
  const count = (ch) => first.split(ch).length - 1;
  return [';', ',', '\t'].sort((a, b) => count(b) - count(a))[0];
}

/* CSV com aspas ("a;b", "" escapado) e quebras de linha dentro de aspas. */
export function parseCsv(text, delim = detectDelimiter(text)) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/* DD/MM/AAAA, DD/MM/AA, DD-MM-AAAA, DD.MM.AAAA ou AAAA-MM-DD -> AAAA-MM-DD. Vazio -> ''. Inválida -> null. */
export function toIsoDate(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  let y, m, d;
  let r = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (r) [, y, m, d] = r.map(Number);
  else if ((r = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(?:\s.*)?$/.exec(s))) {
    [, d, m, y] = r.map(Number);
    if (y < 100) y += y >= 70 ? 1900 : 2000;
  } else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/* Telefone só com dígitos, sem DDI 55 (mesma regra do servidor para achar duplicados). */
export function phoneKey(v) {
  const digits = String(v || '').replace(/\D/g, '');
  return digits.length > 11 && digits.startsWith('55') ? digits.slice(2) : digits;
}

function findProduct(name) {
  const key = fold(name);
  return key ? owned(state.products).find((p) => fold(p.name) === key) || null : null;
}
function findCategory(v) {
  const key = fold(v);
  return key ? PRODUCT_CATEGORIES.find((c) => fold(c) === key) || null : null;
}

/* Converte as linhas do CSV em clientes prontos para cadastrar, com os erros por linha da planilha. */
export function buildImport(table) {
  const [header = [], ...body] = table;
  const fields = header.map((h) => FIELD_OF[fold(h)] || null);
  const ignoredColumns = header.filter((h, i) => h.trim() && !fields[i]).map((h) => h.trim());
  const missing = ['name', 'phone'].filter((f) => !fields.includes(f));
  if (missing.length) {
    return { fatal: t('A planilha precisa das colunas "Nome" e "Telefone" na primeira linha. Baixe o modelo para ver o formato.') };
  }
  if (body.length > MAX_ROWS) return { fatal: t('Máximo de {n} clientes por importação. Divida a planilha em partes.', { n: MAX_ROWS }) };

  const known = new Set(owned(state.clients).map((c) => phoneKey(c.phone)).filter(Boolean));
  const knownCpf = new Set(owned(state.clients).map((c) => c.cpf).filter(Boolean));
  const rows = [], errors = [];
  let duplicates = 0;
  body.forEach((cells, idx) => {
    const line = idx + 2;   // linha 1 é o cabeçalho
    const raw = {};
    fields.forEach((f, i) => { if (f && raw[f] == null) raw[f] = String(cells[i] ?? '').trim(); });
    const fail = (message) => errors.push({ line, message });

    const name = (raw.name || '').replace(/\s{2,}/g, ' ');
    if (!name) return fail(t('nome em branco'));
    if (/\d/.test(name)) return fail(t('nome "{nome}" contém números', { nome: name }));
    const phone = phoneKey(raw.phone);
    if (!phone) return fail(t('{nome}: telefone em branco', { nome: name }));
    if (phone.length < 10 || phone.length > 11) return fail(t('{nome}: telefone "{tel}" precisa de DDD + número (10 ou 11 dígitos)', { nome: name, tel: raw.phone }));
    if (raw.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(raw.email)) return fail(t('{nome}: e-mail "{email}" inválido', { nome: name, email: raw.email }));

    const dates = {};
    for (const [f, label] of Object.entries(DATE_FIELDS)) {
      const iso = toIsoDate(raw[f]);
      if (iso === null) return fail(t('{nome}: {campo} "{valor}" não é uma data válida (use DD/MM/AAAA)', { nome: name, campo: t(label), valor: raw[f] }));
      dates[f] = iso;
    }
    const cpf = onlyDigits(raw.cpf);
    if (cpf && !isValidCpf(cpf)) return fail(t('{nome}: CPF "{cpf}" inválido', { nome: name, cpf: raw.cpf }));
    const cep = onlyDigits(raw.cep);
    if (cep && cep.length !== 8) return fail(t('{nome}: CEP "{cep}" deve ter 8 dígitos', { nome: name, cep: raw.cep }));
    const uf = String(raw.uf || '').toUpperCase().trim();
    if (uf && !UFS.has(uf)) return fail(t('{nome}: UF "{uf}" inválida', { nome: name, uf: raw.uf }));
    const consentRaw = fold(raw.consent);
    const consent = YES.has(consentRaw) ? 'granted' : NO.has(consentRaw) ? 'denied' : '';
    if (known.has(phone) || (cpf && knownCpf.has(cpf))) { duplicates++; return; }
    known.add(phone);
    if (cpf) knownCpf.add(cpf);

    const product = findProduct(raw.product);
    const type = findCategory(raw.type) || (product && findCategory(product.category)) || 'Óculos de grau';
    const cycle = lensCycleDays(product);
    rows.push({
      name, phone, email: raw.email || '', city: raw.city || 'Não informado', type,
      product: product ? product.name : (raw.product || ''), productId: product ? product.id : null,
      purchaseDate: dates.purchaseDate, rxExpiry: dates.rxExpiry,
      lensEnd: dates.lensEnd || (cycle && dates.purchaseDate ? shiftIso(dates.purchaseDate, cycle) : ''),
      deliveryDate: dates.deliveryDate || dates.purchaseDate, notes: raw.notes || '', channel: 'whatsapp',
      cpf, birthDate: dates.birthDate || '', cep, street: raw.street || '', number: raw.number || '', complement: raw.complement || '',
      district: raw.district || '', uf, consent
    });
  });
  return { rows, errors, duplicates, ignoredColumns, total: body.length };
}

/* ---------- Tela ---------- */
function resetImport() {
  parsed = null;
  $('#importFile').value = '';
  $('#importFileName').textContent = t('Clique para escolher ou arraste o arquivo CSV aqui');
  $('#importPreview').hidden = true;
  $('#importPreview').innerHTML = '';
  setConfirm(0);
}
function setConfirm(n) {
  const btn = $('#importConfirm');
  btn.disabled = !n;
  btn.innerHTML = `<svg class="icon"><use href="#i-check"></use></svg> ${n === 1 ? t('Importar 1 cliente') : n ? t('Importar {n} clientes', { n }) : t('Importar clientes')}`;
}

export function openImportClients() {
  resetImport();
  openModal('importModal');
}

function fmtBr(iso) { return iso ? iso.split('-').reverse().join('/') : '—'; }

function renderPreview() {
  const box = $('#importPreview');
  const { rows, errors, duplicates, ignoredColumns } = parsed;
  const chips = [
    `<span class="badge badge-success">${rows.length === 1 ? t('1 pronto para importar') : t('{n} prontos para importar', { n: rows.length })}</span>`,
    duplicates ? `<span class="badge badge-neutral">${duplicates === 1 ? t('1 já cadastrado (ignorado)') : t('{n} já cadastrados (ignorados)', { n: duplicates })}</span>` : '',
    errors.length ? `<span class="badge badge-danger">${errors.length === 1 ? t('1 linha com erro') : t('{n} linhas com erro', { n: errors.length })}</span>` : ''
  ].join('');
  const table = rows.length ? `<div class="table-scroll"><table class="data-table">
      <thead><tr><th>${t('Nome')}</th><th>${t('Telefone')}</th><th>${t('Produto')}</th><th>${t('Data da compra')}</th><th>${t('Validade da receita')}</th></tr></thead>
      <tbody>${rows.slice(0, PREVIEW_ROWS).map((r) => `<tr><td><strong>${esc(r.name)}</strong></td><td>${esc(r.phone)}</td><td>${esc(r.product || '—')}</td><td>${fmtBr(r.purchaseDate)}</td><td>${fmtBr(r.rxExpiry)}</td></tr>`).join('')}</tbody>
    </table></div>${rows.length > PREVIEW_ROWS ? `<p class="import-note">${t('Mostrando {a} de {b} clientes.', { a: PREVIEW_ROWS, b: rows.length })}</p>` : ''}` : '';
  const errList = errors.length ? `<ul class="import-errors">${errors.slice(0, MAX_ERRORS_SHOWN).map((e) => `<li>${esc(t('Linha {n}: {erro}', { n: e.line, erro: e.message }))}</li>`).join('')}${errors.length > MAX_ERRORS_SHOWN ? `<li>${esc(t('… e mais {n} linhas com erro.', { n: errors.length - MAX_ERRORS_SHOWN }))}</li>` : ''}</ul><p class="import-note">${t('As linhas com erro não serão importadas. Corrija a planilha e importe de novo se quiser incluí-las — quem já foi importado será ignorado.')}</p>` : '';
  const ignored = ignoredColumns.length ? `<p class="import-note">${esc(t('Colunas ignoradas: {lista}.', { lista: ignoredColumns.join(', ') }))}</p>` : '';
  const unknownProducts = rows.filter((r) => r.product && !r.productId).length;
  const prodNote = unknownProducts ? `<p class="import-note">${t('{n} cliente(s) com produto que não está no Inventário: o nome será mantido, e você pode vincular depois em "Editar cadastro".', { n: unknownProducts })}</p>` : '';
  box.innerHTML = `<div class="import-summary">${chips}</div>${table}${errList}${prodNote}${ignored}`;
  box.hidden = false;
  setConfirm(rows.length);
}

async function loadFile(file) {
  if (!file) return;
  resetImport();
  $('#importFileName').textContent = file.name;
  if (file.size > MAX_BYTES) { toast('Arquivo maior que 5 MB. Divida a planilha em partes.', 'error'); return; }
  if (/\.(xlsx?|ods)$/i.test(file.name)) { toast('Salve a planilha como CSV (Arquivo > Salvar como > CSV) e escolha o arquivo .csv.', 'error'); return; }
  let result;
  try { result = buildImport(parseCsv(await readText(file))); } catch (err) { toastError(err); return; }
  if (result.fatal) { toast(result.fatal, 'error'); return; }
  parsed = result;
  renderPreview();
}

async function confirmImport() {
  if (!parsed || !parsed.rows.length) return;
  const btn = $('#importConfirm');
  btn.disabled = true;
  btn.textContent = t('Importando…');
  let res;
  try {
    const base = owned(state.clients).length;
    res = await api.clients.importMany(parsed.rows.map((r, i) => ({ ...r, tone: toneFor(base + i), returned: false })));
  } catch (err) { toastError(err); setConfirm(parsed.rows.length); return; }
  const skipped = parsed.duplicates + res.duplicates;
  const failed = parsed.errors.length + res.errors.length;
  forceCloseModal();
  renderClientsAfterImport();
  const parts = [res.created.length === 1 ? t('1 cliente importado') : t('{n} clientes importados', { n: res.created.length })];
  if (skipped) parts.push(t('{n} já cadastrado(s)', { n: skipped }));
  if (failed) parts.push(t('{n} com erro', { n: failed }));
  toast(parts.join(' • '), res.created.length ? 'success' : 'info');
  parsed = null;
}

let renderClientsAfterImport = () => {};

function downloadTemplate() {
  exportCsv('modelo-importacao-clientes.csv', IMPORT_COLUMNS, [
    ['Mariana Costa', '11988771234', 'São Paulo', 'mariana@email.com', 'Lentes de contato', 'Acuvue Oasys 6 meses', '22/06/2026', '11/02/2027', '22/12/2026', '29/06/2026', 'Prefere contato à tarde',
      '529.982.247-25', '12/04/1985', '01310-100', 'Av. Paulista', '1000', 'Apto 12', 'Bela Vista', 'SP', 'Sim'],
    ['Rafael Mendes', '21997418820', 'Rio de Janeiro', '', 'Óculos de grau', 'Titânio + progressivas', '10/01/2026', '10/01/2027', '', '', '',
      '', '', '', '', '', '', '', 'RJ', '']
  ]);
}

export function bindClientImport({ onImported }) {
  renderClientsAfterImport = () => { onImported(); renderSimulator(); renderTimeline(); };
  $('#importClients').addEventListener('click', openImportClients);
  $('#importTemplate').addEventListener('click', downloadTemplate);
  $('#importFile').addEventListener('change', (e) => loadFile(e.target.files[0]));
  $('#importConfirm').addEventListener('click', confirmImport);
  const drop = $('#importDrop');
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('dragover'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove('dragover')));
  drop.addEventListener('drop', (e) => { e.preventDefault(); loadFile(e.dataTransfer?.files?.[0]); });
}
