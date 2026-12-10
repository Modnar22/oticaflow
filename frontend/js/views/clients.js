/* Clientes: tabela, ficha (histórico), cadastro/edição, compra registrada e lembrete manual. */
import { $, esc } from '../core/dom.js';
import { diffDays, fmt, fmtFull, relLabel, shiftIso, todayIso } from '../core/dates.js';
import { t } from '../core/i18n.js';
import { initials, money2, toneFor } from '../core/format.js';
import { api } from '../data/api.js';
import { addressLine, ageFrom, formatCep, formatCpf, isValidCpf, lookupCep, onlyDigits } from '../core/br.js';
import { http } from '../data/store.http.js';
import { isServer, runtime, state } from '../data/state.js';
import { ORDER_STATUS, PURCHASE_SOURCES } from '../domain/catalog.js';
import { channelLabel, channelNote, integrationOn, resolveChannel } from '../domain/channels.js';
import { clientStatus, findClient, nextEvent } from '../domain/events.js';
import { announcePaymentLink, blockNoChannel, checkLimit, deliver, manualWaState, optedOut, sendManualWhatsapp, showSendError, styleManualWaButton, templateForAutomation } from '../domain/messaging.js';
import { automationTitle, isAutomationOn, owned } from '../domain/session.js';
import { exportCsv } from '../ui/files.js';
import { forceCloseModal, openModal } from '../ui/modal.js';
import { switchView } from '../ui/nav.js';
import { toast, toastError } from '../ui/toast.js';
import { renderSimulator } from './automations.js';
import { IMPORT_COLUMNS, bindClientImport } from './clientImport.js';
import { renderFunnel, renderKpis, renderTimeline } from './dashboard.js';
import { openProductModal, renderInventory } from './inventory.js';
import { fillProductPicker, lensCycleDays, pickedProduct } from './pickers.js';
import { refreshRevenueViews, renderAll } from './render.js';

let editingClientId = null;
let detailId = null;
export function currentDetailId() { return detailId; }

export function renderClients() {
  const q = ($('#clientSearch')?.value || '').toLowerCase().trim();
  const filter = $('#clientFilter')?.value || 'all';
  const all = owned(state.clients);
  const qDigits = q.replace(/\D/g, '');
  const list = all.filter((c) => {
    const match = !q || [c.name, c.product, c.phone, c.city, c.email].some((v) => String(v || '').toLowerCase().includes(q))
      || (qDigits.length >= 3 && String(c.cpf || '').includes(qDigits));
    return match && (filter === 'all' || clientStatus(c).key === filter);
  });
  $('#clientsBody').innerHTML = list.map((c) => {
    const st = clientStatus(c), ev = nextEvent(c);
    const due = ev ? `<span class="reminder-date ${diffDays(ev.date) <= 0 ? 'late' : diffDays(ev.date) <= 7 ? 'soon' : ''}">${fmt(ev.date)}</span><small style="display:block;color:var(--muted-2)">${esc(ev.type)} • ${relLabel(ev.date)}</small>` : '—';
    return `<tr data-client="${esc(c.id)}" style="cursor:pointer">
      <td><div class="client-cell"><div class="avatar ${esc(c.tone)}">${esc(initials(c.name))}</div><div><strong>${esc(c.name)}</strong>${optedOut(c) ? ` <span class="badge badge-neutral" title="${esc(t('Pediu para não receber mensagens de marketing (LGPD)'))}">${t('Sem marketing')}</span>` : ''}<small>${esc([c.city, c.uf].filter(Boolean).join(' / ') || '—')} • WhatsApp</small></div></div></td>
      <td><strong style="color:var(--ink);font-size:11px">${esc(c.product)}</strong><small style="display:block;color:var(--muted);font-size:10px">${esc(c.type)}</small></td>
      <td>${c.purchaseDate ? fmt(c.purchaseDate) : '—'}</td><td>${c.rxExpiry ? fmt(c.rxExpiry) : '—'}</td><td>${due}</td>
      <td><span class="badge ${st.cls}">${st.label}</span></td>
      <td><button type="button" class="row-action" title="Ver detalhes" aria-label="${esc(t('Ver detalhes de {nome}', { nome: c.name }))}"><svg class="icon"><use href="#i-chevron-right"></use></svg></button></td></tr>`;
  }).join('') || '<tr class="empty-row"><td colspan="7">Nenhum cliente encontrado com esses filtros.</td></tr>';
  $('#tableCount').textContent = list.length + (list.length === 1 ? ' cliente' : ' clientes');
  $('#statTotal').textContent = all.length;
  $('#statLenses').textContent = all.filter((c) => c.type === 'Lentes de contato').length;
  $('#statRx').textContent = all.filter((c) => { if (!c.rxExpiry) return false; const n = diffDays(shiftIso(c.rxExpiry, -30)); return n >= 0 && n <= 30; }).length;
  $('#statWa').textContent = all.filter((c) => c.channel === 'whatsapp').length;
  renderKpis();
}

function detailTimeline(c) {
  const ev = nextEvent(c);
  const purchases = owned(state.purchases).filter((p) => p.clientId === c.id).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  return [
    ...purchases.map((p) => ({ icon: 'i-trending', tone: 'green', title: `${/^OS #\d+/.test(p.description || '') ? t('Venda') + ' ' + p.description.match(/^OS #\d+/)[0] : t('Compra registrada')} • ${money2(p.amount)}`, sub: `${p.description || PURCHASE_SOURCES[p.source] || 'Compra'} • ${fmtFull(p.date)}`, time: PURCHASE_SOURCES[p.source] || '' })),
    ...(purchases.some((p) => p.date === c.purchaseDate) ? [] : [{ icon: 'i-check-circle', tone: 'green', title: 'Compra original', sub: c.purchaseDate ? fmtFull(c.purchaseDate) : '—', time: 'Concluído' }]),
    ...(c.deliveryDate ? [{ icon: 'i-message', tone: 'violet', title: 'Check-in de adaptação (7 dias)', sub: isAutomationOn('checkin') ? 'Disparado automaticamente após a entrega' : 'Automação pausada', time: fmt(shiftIso(c.deliveryDate, 7)) }] : []),
    { icon: 'i-refresh', tone: 'blue', title: ev ? ev.type : 'Próximo lembrete', sub: ev ? 'Lembrete automático agendado' : 'Sem lembrete pendente', time: ev ? relLabel(ev.date) : '—' }
  ];
}

export function openClientDetail(id) {
  const c = findClient(id); if (!c) return;
  $('#detailName').textContent = c.name;
  $('#detailSub').textContent = `${c.product || t('Sem compra registrada')} • ${[c.city, c.uf].filter(Boolean).join(' / ') || '—'}`;
  const age = ageFrom(c.birthDate);
  const boxes = [
    ['Telefone', c.phone || '—'], ['CPF', c.cpf ? formatCpf(c.cpf) : '—'],
    ['Nascimento', c.birthDate ? `${fmtFull(c.birthDate)}${age !== '' ? ` (${t('{n} anos', { n: age })})` : ''}` : '—'], ['E-mail', c.email || '—'],
    ['Produto', c.product || '—'], ['Data da compra', c.purchaseDate ? fmtFull(c.purchaseDate) : '—'], ['Validade da receita', c.rxExpiry ? fmtFull(c.rxExpiry) : '—'],
    ['Fim do ciclo das lentes', c.lensEnd ? fmtFull(c.lensEnd) : 'Não aplicável'],
    ['Mensagens (LGPD)', consentLabel(c)]
  ];
  const address = addressLine(c);
  $('#detailGrid').innerHTML = boxes.map(([label, value]) => `<div class="detail-box"><span>${esc(t(label))}</span><strong>${esc(value)}</strong></div>`).join('')
    + (address ? `<div class="detail-box detail-box-wide"><span>${t('Endereço')}</span><strong>${esc(address)}</strong></div>` : '');
  const orders = owned(state.orders || []).filter((o) => o.clientId === c.id);
  $('#detailOrders').innerHTML = orders.length ? `<h4>${t('Vendas e ordens de serviço')}</h4>` + orders.map((o) => `<button type="button" class="detail-order" data-open-order="${esc(o.id)}"><strong>OS #${esc(o.number)}</strong><span>${fmt(o.date)} • ${money2(o.total)}</span><span class="badge ${ORDER_STATUS[o.status]?.cls || 'badge-neutral'}">${esc(t(ORDER_STATUS[o.status]?.label || o.status))}</span></button>`).join('') : '';
  $('#detailExport').hidden = !canExportClientData();
  $('#detailTimeline').innerHTML = detailTimeline(c).map((i) => `<div class="timeline-item"><span class="timeline-dot ${i.tone}"><svg class="icon"><use href="#${i.icon}"></use></svg></span><div class="timeline-body"><strong>${esc(i.title)}</strong><p>${esc(i.sub)}</p></div><span class="timeline-time">${esc(i.time)}</span></div>`).join('');
  detailId = id;
  $('#detailReturn').innerHTML = `<svg class="icon"><use href="#i-check-circle"></use></svg> ${c.returned ? 'Desmarcar retorno' : 'Marcar retorno'}`;
  const note = $('#detailChannelNote');
  if (note) {
    const n = channelNote(c.channel);
    const wa = manualWaState(c);
    note.textContent = n.blocked ? `${n.text} Use "Abrir no WhatsApp" para enviar manualmente.` : n.text;
    if (!wa.ok) note.textContent += ` ${wa.hint}`;
    note.classList.toggle('danger-text', n.blocked && !wa.ok);
  }
  styleManualWaButton($('#detailWa'), $('#detailSend'), c);
  openModal('detailModal');
}

/* ---------- Cadastro / edição ---------- */
function setClientFormMode(isEdit) {
  $('#clientModalTitle').textContent = isEdit ? 'Editar cliente' : 'Novo cliente';
  $('#clientSubmit').innerHTML = `<svg class="icon"><use href="#i-check"></use></svg> ${isEdit ? 'Salvar alterações' : 'Cadastrar cliente'}`;
}
let autoLensEnd = '';
function fillClientProduct(c) {
  fillProductPicker($('#clientProductSelect'), { selectedId: c?.productId || '', legacyName: c?.product || '' });
}
/* Produto escolhido: ajusta o tipo de compra e, para lentes com duração no nome, sugere o fim do ciclo. */
function onClientProductChange() {
  const f = $('#clientForm');
  const { product: p } = pickedProduct(f.productId);
  const hint = $('#lensEndHint');
  if (p && [...f.type.options].some((o) => o.value === p.category)) f.type.value = p.category;
  const days = lensCycleDays(p);
  if (days && f.purchaseDate.value && (!f.lensEnd.value || f.lensEnd.value === autoLensEnd)) {
    autoLensEnd = shiftIso(f.purchaseDate.value, days);
    f.lensEnd.value = autoLensEnd;
    if (hint) { hint.textContent = `Sugerido: ciclo de ${days} dias a partir da compra.`; hint.hidden = false; }
  } else if (hint && f.lensEnd.value !== autoLensEnd) hint.hidden = true;
}
export function openNewClient() {
  editingClientId = null;
  autoLensEnd = '';
  $('#clientForm').reset();
  fillClientProduct(null);
  $('#lensEndHint').hidden = true;
  showConsentInfo(null);
  setClientFormMode(false);
  openModal('clientModal');
}
function openClientEdit(id) {
  const c = findClient(id); if (!c) return;
  editingClientId = id;
  const f = $('#clientForm');
  f.reset();
  autoLensEnd = '';
  ['name', 'phone', 'city', 'email', 'birthDate', 'street', 'number', 'complement', 'district', 'uf', 'purchaseDate', 'rxExpiry', 'lensEnd', 'deliveryDate'].forEach((k) => { f[k].value = c[k] || ''; });
  f.cpf.value = c.cpf ? formatCpf(c.cpf) : '';
  f.cep.value = c.cep ? formatCep(c.cep) : '';
  fillClientProduct(c);
  $('#lensEndHint').hidden = true;
  f.channel.value = c.channel || 'whatsapp';
  f.type.value = c.type || 'Lentes de contato';
  [...f.consent].forEach((r) => { r.checked = r.value === (c.consent || ''); });
  showConsentInfo(c);
  setClientFormMode(true);
  forceCloseModal();
  openModal('clientModal');
}
function showConsentInfo(c) {
  const info = $('#consentInfo');
  if (!info) return;
  info.textContent = c?.consentAt
    ? t('Última alteração: {quando} — {origem}.', { quando: fmtFull(String(c.consentAt).slice(0, 10)), origem: c.consentSource || t('cadastro') })
    : t('Quem não autoriza continua recebendo só avisos de serviço (ex.: óculos prontos). O cliente pode responder SAIR a qualquer momento.');
}
async function submitClientForm(e) {
  e.preventDefault();
  const f = new FormData(e.target);
  const prod = pickedProduct(e.target.productId);
  const name = String(f.get('name') || '').replace(/[0-9]/g, '').trim();
  if (!name) { toast('Informe o nome completo (sem números)', 'error'); return; }
  const phone = String(f.get('phone') || '').replace(/\D/g, '').slice(0, 11);
  if (phone.length < 10) { toast('Telefone deve ter DDD + número (10 ou 11 dígitos)', 'error'); return; }
  const cpf = onlyDigits(f.get('cpf'));
  if (cpf && !isValidCpf(cpf)) { toast('CPF inválido: confira os números.', 'error'); return; }
  if (cpf && owned(state.clients).some((c) => c.cpf === cpf && c.id !== editingClientId)) { toast('Este CPF já está cadastrado para outro cliente.', 'error'); return; }
  const cep = onlyDigits(f.get('cep'));
  if (cep && cep.length !== 8) { toast('CEP deve ter 8 dígitos.', 'error'); return; }
  const birthDate = f.get('birthDate') || '';
  if (birthDate && birthDate > todayIso()) { toast('A data de nascimento não pode ser no futuro.', 'error'); return; }
  const prev = editingClientId ? findClient(editingClientId) : null;
  const consent = String(f.get('consent') ?? '');
  const consentChanged = (prev?.consent || '') !== consent;
  const data = {
    name, phone, city: String(f.get('city') || '').trim() || 'Não informado',
    cpf, birthDate, email: String(f.get('email') || '').trim(), cep,
    street: String(f.get('street') || '').trim(), number: String(f.get('number') || '').trim(),
    complement: String(f.get('complement') || '').trim(), district: String(f.get('district') || '').trim(), uf: f.get('uf') || '',
    type: f.get('type'), product: prod.name || prev?.product || '', productId: prod.id || null, purchaseDate: f.get('purchaseDate') || '', rxExpiry: f.get('rxExpiry') || '',
    lensEnd: f.get('lensEnd') || '', deliveryDate: f.get('deliveryDate') || f.get('purchaseDate') || '', channel: f.get('channel'),
    consent, ...(consentChanged ? { consentAt: new Date().toISOString(), consentSource: t('Informado no cadastro pela equipe') } : {})
  };
  const wasEdit = !!editingClientId;
  try {
    // Edição preserva id, dono, tom do avatar e o status de retorno.
    if (wasEdit) await api.clients.update(editingClientId, data);
    else await api.clients.create({ ...data, tone: toneFor(owned(state.clients).length), returned: false });
  } catch (err) { toastError(err); return; }
  editingClientId = null;
  forceCloseModal(); renderClients(); renderSimulator(); renderTimeline();
  toast(wasEdit ? `${data.name} atualizado(a).` : `${data.name} cadastrado(a). Automações já configuradas!`);
}
/* ---------- LGPD ---------- */
function consentLabel(c) {
  if (c.consent === 'granted') return t('Autorizou');
  if (c.consent === 'denied') return t('Não recebe marketing');
  return t('Não perguntado');
}
/* Exportar todos os dados de um cliente (direito de acesso): no servidor, só administrador ou gerente. */
function canExportClientData() { return !isServer() || ['admin', 'gerente'].includes(runtime.user?.access); }
async function exportClientData(c) {
  let data;
  try {
    if (isServer()) data = await http(`/api/clients/${encodeURIComponent(c.id)}/data-export`);
    else {
      data = { exportedAt: new Date().toISOString(), client: c };
      ['orders', 'purchases', 'dispatches', 'alerts', 'checkins', 'referrals', 'spa'].forEach((k) => { data[k] = (state[k] || []).filter((r) => r.clientId === c.id); });
    }
  } catch (err) { toastError(err); return; }
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `dados-${(c.name || 'cliente').toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast(t('Dados de {nome} exportados. Entregue o arquivo somente ao próprio cliente.', { nome: c.name }), 'info');
}
/* Registra no servidor ações feitas só na tela (ex.: exportar a base em CSV). */
export function logAuditEvent(action, entity, summary, entityId = null) {
  if (isServer()) http('/api/audit/events', { method: 'POST', body: { action, entity, summary, entityId } }).catch(() => {});
}

function bindDocumentInputs() {
  const f = $('#clientForm');
  f.cpf.addEventListener('input', () => { f.cpf.value = formatCpf(f.cpf.value); });
  f.cpf.addEventListener('blur', () => {
    const ok = !f.cpf.value || isValidCpf(f.cpf.value);
    f.cpf.classList.toggle('invalid', !ok);
    $('#cpfHint').textContent = ok ? t('Necessário para emitir nota fiscal no nome do cliente.') : t('CPF inválido: confira os números.');
    $('#cpfHint').classList.toggle('danger-text', !ok);
  });
  f.cep.addEventListener('input', async () => {
    f.cep.value = formatCep(f.cep.value);
    if (onlyDigits(f.cep.value).length !== 8) return;
    const hint = $('#cepHint');
    hint.textContent = t('Buscando endereço…');
    const addr = await lookupCep(f.cep.value);
    if (!addr) { hint.textContent = t('CEP não encontrado (ou sem internet): preencha o endereço manualmente.'); return; }
    if (addr.street) f.street.value = addr.street;
    if (addr.district) f.district.value = addr.district;
    if (addr.city) f.city.value = addr.city;
    if (addr.uf) f.uf.value = addr.uf;
    hint.textContent = t('Endereço preenchido pelo CEP. Complete o número.');
    f.number.focus();
  });
}

async function deleteClient(id) {
  const c = findClient(id); if (!c) return;
  if ((state.orders || []).some((o) => o.clientId === id)) { toast('Este cliente tem vendas registradas e não pode ser excluído.', 'error'); return; }
  if (!window.confirm(t('Excluir o cliente "{nome}" e seus lembretes, check-ins, indicações e compras?', { nome: c.name }))) return;
  try { await api.clients.remove(id); } catch (err) { toastError(err); return; }
  forceCloseModal(); renderAll();
  toast('Cliente excluído', 'info');
}

/* ---------- Ações da ficha ---------- */
async function sendReminderManual(c) {
  const autoId = nextEvent(c)?.automation || null;
  const r = await sendManualWhatsapp({ client: c, template: templateForAutomation(autoId), automationId: autoId });
  if (r) { renderClients(); refreshRevenueViews(); }
}
async function sendReminder(c) {
  const autoId = nextEvent(c)?.automation;
  if (autoId && !isAutomationOn(autoId)) { toast(`A automação "${automationTitle(autoId)}" está pausada.`, 'error'); return; }
  if (!isServer()) {
    if (!resolveChannel(c.channel)) { blockNoChannel(manualWaState(c).ok ? () => sendReminderManual(c) : null); return; }
    if (!checkLimit(1)) return;
  }
  let r;
  try {
    r = await deliver({ client: c, preferred: c.channel, automation: 'Lembrete manual', serverAutomation: autoId || 'Lembrete manual', template: templateForAutomation(autoId) });
  } catch (err) { showSendError(err, manualWaState(c).ok ? () => sendReminderManual(c) : null); return; }
  forceCloseModal(); renderClients(); refreshRevenueViews();
  const link = integrationOn('payments') ? 'com link de 1 clique' : 'com contato da ótica (pagamentos não conectado)';
  toast(r.fallback ? `${channelLabel(c.channel)} não conectado: lembrete enviado para ${c.name} por ${channelLabel(r.channel)}.` : `Lembrete enviado para ${c.name} ${link}.`, r.fallback ? 'info' : 'success');
  announcePaymentLink(r);
}
async function toggleReturn(c) {
  let rec;
  try { rec = await api.clients.update(c.id, { returned: !c.returned }); } catch (err) { toastError(err); return; }
  forceCloseModal(); renderClients(); renderFunnel();
  toast(rec.returned ? 'Retorno registrado. Lance a venda para o valor entrar no caixa e nos relatórios.' : 'Retorno desmarcado', 'info',
    rec.returned ? { label: t('Nova venda'), onClick: () => { switchView('orders'); import('./orders.js').then((m) => m.openNewOrder(c.id)); } } : null);
}

export function bindClients() {
  document.querySelectorAll('[data-action="new-client"]').forEach((b) => b.addEventListener('click', openNewClient));
  $('#clientForm').addEventListener('submit', submitClientForm);
  $('#clientProductSelect').addEventListener('change', onClientProductChange);
  $('#clientForm').purchaseDate.addEventListener('change', onClientProductChange);
  // Nome: bloqueia números enquanto digita. Telefone: só dígitos, máximo 11.
  const nameInput = $('#clientForm').name;
  nameInput.addEventListener('input', () => { nameInput.value = nameInput.value.replace(/[0-9]/g, '').replace(/\s{2,}/g, ' '); });
  const phoneInput = $('#clientForm').phone;
  phoneInput.addEventListener('input', () => { phoneInput.value = phoneInput.value.replace(/\D/g, '').slice(0, 11); });
  // Lista vazia: atalho para o cadastro (cliente ou produto) a partir de qualquer formulário.
  document.addEventListener('click', (e) => {
    const go = e.target.closest('[data-picker-go]');
    if (!go) return;
    e.preventDefault();
    if (go.dataset.pickerGo === 'clients') openNewClient();
    else { forceCloseModal(); switchView('inventory'); openProductModal(null); }
  });
  $('#clientsBody').addEventListener('click', (e) => { const row = e.target.closest('tr[data-client]'); if (row) openClientDetail(row.dataset.client); });
  $('#detailSend').addEventListener('click', () => { const c = findClient(detailId); if (c) sendReminder(c); });
  $('#detailWa').addEventListener('click', () => { const c = findClient(detailId); if (c) sendReminderManual(c); });
  $('#detailReturn').addEventListener('click', () => { const c = findClient(detailId); if (c) toggleReturn(c); });
  $('#detailNewOrder').addEventListener('click', () => { const id = detailId; switchView('orders'); import('./orders.js').then((m) => m.openNewOrder(id)); });
  $('#detailEdit').addEventListener('click', () => openClientEdit(detailId));
  $('#detailDelete').addEventListener('click', () => deleteClient(detailId));
  $('#clientSearch').addEventListener('input', renderClients);
  $('#clientFilter').addEventListener('change', renderClients);
  $('#refreshClients').addEventListener('click', () => { renderClients(); toast('Base atualizada', 'info'); });
  // Mesmas colunas e datas DD/MM/AAAA da importação: o arquivo exportado pode ser reimportado sem ajustes.
  const br = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
  $('#exportClients').addEventListener('click', () => {
    const list = owned(state.clients);
    exportCsv('clientes-oticaflow.csv', IMPORT_COLUMNS, list.map((c) => [
      c.name, c.phone, c.city, c.email || '', c.type, c.product, br(c.purchaseDate), br(c.rxExpiry), br(c.lensEnd), br(c.deliveryDate), c.notes || '',
      c.cpf ? formatCpf(c.cpf) : '', br(c.birthDate), c.cep ? formatCep(c.cep) : '', c.street || '', c.number || '', c.complement || '', c.district || '', c.uf || '',
      c.consent === 'granted' ? 'Sim' : c.consent === 'denied' ? 'Não' : ''
    ]));
    logAuditEvent('export', 'clients', `Base de clientes exportada em CSV (${list.length} clientes)`);
  });
  bindClientImport({ onImported: renderClients });
  bindDocumentInputs();
  $('#detailExport').addEventListener('click', () => { const c = findClient(detailId); if (c) exportClientData(c); });
}
