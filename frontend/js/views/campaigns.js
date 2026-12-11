/* Campanhas da vitrine: desconto sobre produtos escolhidos, publicados num link com "Garanta o seu" (WhatsApp da loja). */
import { $, esc } from '../core/dom.js';
import { todayIso } from '../core/dates.js';
import { t } from '../core/i18n.js';
import { money2 } from '../core/format.js';
import { api } from '../data/api.js';
import { isServer, runtime, state } from '../data/state.js';
import { CATEGORY_IMAGES } from '../domain/catalog.js';
import { manualWaState, optedOut, sendManualWhatsapp } from '../domain/messaging.js';
import { currentBrand, owned, us } from '../domain/session.js';
import { copyText } from '../ui/files.js';
import { forceCloseModal, openModal } from '../ui/modal.js';
import { toast, toastError } from '../ui/toast.js';

const GLASSES = ['Óculos de grau', 'Óculos de sol'];
let publicBase = '';
let sendingId = null;

const products = () => owned(state.products || []).filter((p) => p.active !== false);
const brDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const discounted = (price, pct) => Math.round(Number(price || 0) * (100 - pct)) / 100;
export const isOpen = (c) => c.active !== false && (!c.validUntil || c.validUntil >= todayIso());
export const openCampaigns = () => owned(state.campaigns || []).filter(isOpen)
  .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
/* Produto que está numa campanha aberta: o desconto dela (o maior, se houver mais de uma). */
export function campaignDiscount(productId) {
  return openCampaigns().filter((c) => (c.productIds || []).includes(productId)).reduce((m, c) => Math.max(m, c.discountPct || 0), 0);
}

export async function publicOrigin() {
  if (publicBase) return publicBase;
  try { publicBase = (await (await fetch('/api/health')).json()).publicUrl || ''; } catch { publicBase = ''; }
  publicBase = publicBase || location.origin;
  return publicBase;
}
const linkFor = async (c) => `${await publicOrigin()}/c/${encodeURIComponent(c.token)}`;
/* Endereço que só existe dentro da loja (este computador ou a rede Wi-Fi). */
function localOnly(url) {
  const h = new URL(url).hostname;
  return h === 'localhost' || h.endsWith('.local') || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1)/.test(h);
}

/* ---------- Criar campanha ---------- */
function renderPick() {
  const f = $('#campaignForm');
  const pct = Math.min(90, Math.max(0, Number(f.discountPct.value) || 0));
  const checked = new Set([...document.querySelectorAll('#campaignProducts input:checked')].map((i) => i.value));
  $('#campaignProducts').innerHTML = products().map((p) => `<label class="camp-item">
      <input type="checkbox" value="${esc(p.id)}" ${checked.has(p.id) ? 'checked' : ''} />
      <img src="${esc(p.photo || CATEGORY_IMAGES[p.category] || 'assets/display.jpg')}" alt="" />
      <span class="camp-item-main"><strong>${esc(p.name)}</strong><small>${esc(t(p.category))}</small></span>
      <span class="camp-item-price"><s>${money2(p.price)}</s><b>${money2(discounted(p.price, pct))}</b></span>
    </label>`).join('') || `<p class="muted-text">${t('Cadastre produtos no Inventário para montar a campanha.')}</p>`;
}
function selectProducts(mode) {
  document.querySelectorAll('#campaignProducts input').forEach((i) => {
    const p = products().find((x) => x.id === i.value);
    i.checked = mode === 'all' || (mode === 'glasses' && GLASSES.includes(p?.category));
  });
}
export function openNewCampaign() {
  const f = $('#campaignForm');
  f.reset();
  const month = new Date().toLocaleDateString('pt-BR', { month: 'long' });
  f.title.value = t('Ofertas de {mes}', { mes: month });
  f.discountPct.value = 10;
  f.whatsapp.value = us().shopWhatsapp || '';
  const end = new Date(); end.setDate(end.getDate() + 30);
  f.validUntil.value = end.toISOString().slice(0, 10);
  $('#campaignProducts').innerHTML = '';
  renderPick();
  selectProducts('glasses');
  if (!document.querySelector('#campaignProducts input:checked')) selectProducts('all');
  forceCloseModal();
  openModal('campaignModal');
}
async function submitCampaign(e) {
  e.preventDefault();
  const f = e.target;
  const productIds = [...document.querySelectorAll('#campaignProducts input:checked')].map((i) => i.value);
  const pct = Math.round(Number(f.discountPct.value));
  const digits = f.whatsapp.value.replace(/\D/g, '');
  if (!f.title.value.trim()) { toast('Dê um nome para a campanha.', 'error'); return; }
  if (!(pct >= 1 && pct <= 90)) { toast('O desconto deve ficar entre 1% e 90%.', 'error'); return; }
  if (digits.length < 10) { toast('Informe o WhatsApp da loja com DDD: é para ele que o cliente vai mandar mensagem.', 'error'); return; }
  if (!productIds.length) { toast('Escolha pelo menos um produto.', 'error'); return; }
  let camp;
  try {
    camp = await api.campaigns.create({ title: f.title.value.trim(), discountPct: pct, productIds, whatsapp: f.whatsapp.value.trim(),
      intro: f.intro.value.trim(), validUntil: f.validUntil.value || '' });
  } catch (err) { toastError(err); return; }
  // guarda o WhatsApp da loja para as próximas campanhas (só quem pode alterar dados da loja)
  if (f.whatsapp.value.trim() !== (us().shopWhatsapp || '') && (!isServer() || ['admin', 'gerente'].includes(runtime.user?.access))) {
    try { await api.settings.update({ shopWhatsapp: f.whatsapp.value.trim() }); } catch { /* não impede a campanha */ }
  }
  toast(t('Campanha "{nome}" criada com {pct}% de desconto em {n} produto(s).', { nome: camp.title, pct, n: productIds.length }));
  const { renderCarousel } = await import('./dashboard.js');
  renderCarousel();
  openSendCampaign(camp.id);
}

/* ---------- Enviar campanha ---------- */
function messageFor(c, link) {
  return `Olá, {{nome}}! A ${currentBrand()} separou modelos com ${c.discountPct}% de desconto na campanha "${c.title}"`
    + `${c.validUntil ? ` (até ${brDate(c.validUntil)})` : ''}. Veja as opções e toque em "Garanta o seu": ${link}`;
}
const sentTo = (c) => new Set(owned(state.dispatches || []).filter((d) => d.automation === 'Campanha' && String(d.body || '').includes(c.token)).map((d) => d.clientId));

export async function openSendCampaign(id = null) {
  const list = openCampaigns();
  if (!list.length) {
    toast(t('Nenhuma campanha ativa. Crie uma campanha primeiro.'), 'info', { label: t('Criar campanha'), onClick: openNewCampaign });
    return;
  }
  sendingId = list.some((c) => c.id === id) ? id : list[0].id;
  $('#campaignSelect').innerHTML = list.map((c) => `<option value="${esc(c.id)}" ${c.id === sendingId ? 'selected' : ''}>${esc(c.title)} — ${c.discountPct}%</option>`).join('');
  $('#campaignClientSearch').value = '';
  forceCloseModal();
  openModal('campaignSendModal');
  await renderSend();
}
async function renderSend() {
  const c = owned(state.campaigns || []).find((x) => x.id === sendingId);
  if (!c) return;
  const link = await linkFor(c);
  $('#campaignLink').value = link;
  $('#campaignOpen').href = link;
  const warn = $('#campaignWarn');
  warn.hidden = isServer() && !localOnly(link);
  warn.textContent = !isServer()
    ? t('Modo demonstração: a página da campanha só existe com o servidor do ÓticaFlow ligado.')
    : t('Este link usa o endereço do computador da loja: abre nos aparelhos ligados à rede da loja, mas não no celular do cliente fora dela. Para abrir de qualquer lugar, o sistema precisa estar publicado na internet.');
  const clicks = Object.values(c.clicks || {}).reduce((a, n) => a + Number(n || 0), 0);
  const top = Object.entries(c.clicks || {}).sort((a, b) => b[1] - a[1])[0];
  const topName = top ? (state.products || []).find((p) => p.id === top[0])?.name : '';
  const sent = sentTo(c);
  $('#campaignStats').innerHTML = [
    [t('Enviada para'), sent.size, t('clientes')], [t('Visitas'), c.views || 0, t('aberturas da página')],
    [t('Interessados'), clicks, topName ? t('mais procurado: {p}', { p: topName }) : t('cliques em "Garanta o seu"')],
    [t('Desconto'), `${c.discountPct}%`, c.validUntil ? t('até {d}', { d: brDate(c.validUntil) }) : t('sem data de fim')],
  ].map(([l, v, s]) => `<div class="card mini-stat"><span>${esc(l)}</span><strong>${esc(v)}</strong><small>${esc(s)}</small></div>`).join('');
  const q = $('#campaignClientSearch').value.trim().toLowerCase();
  const clients = owned(state.clients || []).filter((x) => !q || x.name.toLowerCase().includes(q) || String(x.phone || '').includes(q))
    .sort((a, b) => (optedOut(a) - optedOut(b)) || a.name.localeCompare(b.name));
  $('#campaignClients').innerHTML = clients.map((x) => {
    const wa = manualWaState(x);
    const action = optedOut(x) ? `<small class="muted-text">${t('Não aceita marketing')}</small>`
      : !wa.ok ? `<small class="muted-text">${esc(t('Sem WhatsApp válido'))}</small>`
        : `${sent.has(x.id) ? `<span class="badge badge-success">${t('Enviada')}</span>` : ''}<button type="button" class="btn btn-wa-ghost btn-sm" data-camp-send="${esc(x.id)}"><svg class="icon"><use href="#i-whatsapp"></use></svg> ${sent.has(x.id) ? t('Reenviar') : t('Enviar')}</button>`;
    return `<div class="camp-client"><span><strong>${esc(x.name)}</strong><small>${esc(x.phone || '—')}${x.city && x.city !== 'Não informado' ? ` • ${esc(x.city)}` : ''}</small></span><span class="camp-client-act">${action}</span></div>`;
  }).join('') || `<p class="muted-text">${t('Nenhum cliente encontrado.')}</p>`;
}
async function sendTo(clientId) {
  const c = owned(state.campaigns || []).find((x) => x.id === sendingId);
  const client = owned(state.clients || []).find((x) => x.id === clientId);
  if (!c || !client) return;
  const template = { name: 'Campanha', body: messageFor(c, await linkFor(c)), links: [] };
  const r = await sendManualWhatsapp({ client, template });
  if (!r) return;
  try { await api.campaigns.update(c.id, { sent: (c.sent || 0) + 1 }); } catch { /* contagem é só informativa */ }
  renderSend();
}
async function endCampaign() {
  const c = owned(state.campaigns || []).find((x) => x.id === sendingId);
  if (!c || !window.confirm(t('Encerrar a campanha "{nome}"? Quem abrir o link verá que ela terminou.', { nome: c.title }))) return;
  try { await api.campaigns.update(c.id, { active: false }); } catch (err) { toastError(err); return; }
  forceCloseModal();
  toast(t('Campanha encerrada.'));
  const { renderCarousel } = await import('./dashboard.js');
  renderCarousel();
}

export function bindCampaigns() {
  $('#campaignNewBtn').addEventListener('click', openNewCampaign);
  $('#campaignSendBtn').addEventListener('click', () => openSendCampaign());
  $('#campaignForm').addEventListener('submit', submitCampaign);
  $('#campaignForm').discountPct.addEventListener('input', renderPick);
  $('#campaignForm').addEventListener('click', (e) => { const b = e.target.closest('[data-camp-select]'); if (b) selectProducts(b.dataset.campSelect); });
  $('#campaignSelect').addEventListener('change', (e) => { sendingId = e.target.value; renderSend(); });
  $('#campaignClientSearch').addEventListener('input', renderSend);
  $('#campaignClients').addEventListener('click', (e) => { const b = e.target.closest('[data-camp-send]'); if (b) sendTo(b.dataset.campSend); });
  $('#campaignCopy').addEventListener('click', () => copyText($('#campaignLink').value));
  $('#campaignCopyMsg').addEventListener('click', async () => {
    const c = owned(state.campaigns || []).find((x) => x.id === sendingId);
    if (!c) return;
    const text = messageFor(c, await linkFor(c)).replace('Olá, {{nome}}!', 'Olá!');
    copyText(text);
    setTimeout(() => toast(t('Cole a mensagem em listas de transmissão, grupos ou no status do WhatsApp.'), 'info'), 1200);
  });
  $('#campaignEnd').addEventListener('click', endCampaign);
}
