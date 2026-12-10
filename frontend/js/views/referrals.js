/* Indicações, cupom, avaliação no Google e ofertas. */
import { $, esc } from '../core/dom.js';
import { fmt, fromIso, todayIso } from '../core/dates.js';
import { t } from '../core/i18n.js';
import { money, slugUpper, userInitials } from '../core/format.js';
import { api } from '../data/api.js';
import { state } from '../data/state.js';
import { integrationOn } from '../domain/channels.js';
import { findClient } from '../domain/events.js';
import { currentBrand, currentUser, isAutomationOn, owned } from '../domain/session.js';
import { copyText } from '../ui/files.js';
import { forceCloseModal, openModal } from '../ui/modal.js';
import { goIntegrations, switchView } from '../ui/nav.js';
import { toast, toastError } from '../ui/toast.js';
import { fillClientPicker, fillProductPicker, pickedClient, pickedProduct } from './pickers.js';
import { renderReports } from './reports.js';

let editingReferralId = null;
let editingOfferId = null;

/* ---------- Cupom e Google ---------- */
function referralCoupon() {
  const offers = owned(state.offers).filter((o) => o.active !== false);
  const offer = offers.find((o) => /amigo|indic/i.test(`${o.title} ${o.discount}`));
  if (offer && offer.discount) {
    return { code: offer.discount, validity: offer.validUntil ? `Válido até ${fromIso(offer.validUntil).toLocaleDateString('pt-BR')}` : 'Sem data de validade definida', source: 'offer' };
  }
  const first = slugUpper(String(currentUser().name || '').split(/\s+/)[0]).slice(0, 10) || 'LOJA';
  return { code: `AMIGO80-${first}`, validity: 'Válido por 30 dias a partir do envio', source: 'derived' };
}

function setGoogleDisconnected(body, badge, btn, note) {
  body.innerHTML = '<div class="empty-state"><svg class="icon"><use href="#i-star"></use></svg><p>Conecte o Google Business para ver avaliações.</p><button type="button" class="btn btn-soft btn-sm" data-go-integrations>Configurar integrações</button></div>';
  if (badge) { badge.textContent = 'Não conectado'; badge.className = 'badge badge-neutral'; }
  if (btn) { btn.disabled = true; btn.setAttribute('aria-disabled', 'true'); }
  if (note) note.textContent = 'Link de avaliação indisponível: conecte o Google Business em Integrações.';
}
function renderGoogleCard() {
  const body = $('#googleBody'), btn = $('#googleLink'), badge = $('#googleBadge'), note = $('#googleNote');
  if (!body) return;
  if (!integrationOn('google')) { setGoogleDisconnected(body, badge, btn, note); return; }
  const stats = (window.OticaIntegrations && typeof window.OticaIntegrations.googleStats === 'function') ? window.OticaIntegrations.googleStats() : null;
  if (stats && Number(stats.total) > 0) {
    const total = Number(stats.total) || 0;
    const rating = Number(stats.rating) || 0;
    const dist = stats.distribution || {};
    const bars = [5, 4, 3].map((n) => {
      const v = Number(dist[n]) || 0;
      return `<div><span>${n} estrelas</span><div class="mini-progress"><span style="width:${total ? Math.round(v / total * 100) : 0}%"></span></div><b>${v}</b></div>`;
    }).join('');
    body.innerHTML = `<div class="rating-big"><strong>${rating.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</strong><div><div class="stars">★★★★★</div><small>${total} avaliações${stats.place ? ' • ' + esc(stats.place) : ''}</small></div></div><div class="rating-bars">${bars}</div>`;
    if (badge) { badge.innerHTML = `<svg class="icon"><use href="#i-star"></use></svg> ${esc(rating.toLocaleString('pt-BR', { maximumFractionDigits: 1 }))}`; badge.className = 'badge badge-warn'; }
  } else {
    body.innerHTML = '<div class="empty-state"><svg class="icon"><use href="#i-star"></use></svg><p>Google Business conectado. As avaliações aparecem aqui após a primeira sincronização.</p></div>';
    if (badge) { badge.textContent = 'Conectado'; badge.className = 'badge badge-success'; }
  }
  const refOn = isAutomationOn('referral');
  if (btn) { btn.disabled = !refOn; btn.setAttribute('aria-disabled', String(!refOn)); }
  if (note) note.textContent = refOn ? t('Enviado automaticamente após check-in positivo.') : t('Gatilho de indicação pausado: link de avaliação bloqueado.');
}

/* ---------- Indicações ---------- */
export function renderReferrals() {
  const rows = owned(state.referrals).map((r) => {
    const c = findClient(r.clientId);
    return [c?.name || 'Cliente', r.friend, fmt(r.date || todayIso()), r.status, r.value ? money(r.value) : '—', r.id];
  });
  $('#referralBody').innerHTML = rows.map(([who, friend, date, status, value, id]) => `<tr>
    <td><strong style="color:var(--ink)">${esc(who)}</strong></td><td>${esc(friend)}</td><td>${esc(date)}</td>
    <td><span class="badge ${status === 'Resgatado' ? 'badge-success' : 'badge-info'}">${esc(t(status))}</span></td>
    <td><strong style="color:var(--ink)">${esc(value)}</strong></td>
    <td class="row-actions"><button type="button" class="icon-btn" data-edit-referral="${esc(id)}" title="Editar" aria-label="Editar indicação"><svg class="icon"><use href="#i-edit"></use></svg></button><button type="button" class="icon-btn danger" data-delete-referral="${esc(id)}" title="Excluir" aria-label="Excluir indicação"><svg class="icon"><use href="#i-trash"></use></svg></button></td>
  </tr>`).join('') || `<tr class="empty-row"><td colspan="6">${t('Nenhuma indicação registrada ainda.')}</td></tr>`;
  const count = $('#referralCount'); if (count) count.textContent = rows.length === 1 ? t('{n} indicação', { n: rows.length }) : t('{n} indicações', { n: rows.length });
  const coupon = referralCoupon();
  const code = $('#couponCode'); if (code) code.textContent = coupon.code;
  const validity = $('#couponValidity'); if (validity) validity.textContent = coupon.validity;
  const paused = !isAutomationOn('referral');
  const note = $('#referralPausedNote'); if (note) note.hidden = !paused;
  ['#copyCoupon', '#copyReferralLink'].forEach((sel) => $(sel)?.classList.toggle('is-blocked', paused));
  renderGoogleCard();
}
function referralGuard() {
  if (isAutomationOn('referral')) return true;
  toast(t('Gatilho de indicação pausado: cupom, link e avaliação estão bloqueados.'), 'error', { label: t('Abrir Automações'), onClick: () => switchView('automations') });
  return false;
}
function openReferralModal(id) {
  const r = id ? owned(state.referrals).find((x) => x.id === id) : null;
  editingReferralId = r ? r.id : null;
  const f = $('#referralForm');
  f.reset();
  fillClientPicker($('#referralClientSelect'), { selectedId: r?.clientId || '', placeholder: r ? '' : t('Selecione quem indicou') });
  fillClientPicker($('#referralFriendSelect'), { selectedId: r?.friendClientId || '', placeholder: t('Pessoa nova (ainda não é cliente)') });
  $('#referralModalTitle').textContent = r ? t('Editar indicação') : t('Nova indicação');
  f.friend.value = r?.friend || '';
  f.date.value = r?.date || todayIso();
  f.status.value = r?.status || 'Cupom enviado';
  f.value.value = r?.value || '';
  $('#deleteReferral').style.display = r ? '' : 'none';
  openModal('referralModal');
}
async function saveReferralFromForm() {
  const f = $('#referralForm');
  const friend = f.friend.value.trim();
  if (!friend) { toast(t('Informe o amigo indicado'), 'error'); return; }
  const who = pickedClient(f.clientId);
  if (!who.id) { toast('Selecione quem indicou', 'error'); return; }
  const friendClient = pickedClient(f.friendClientId);
  if (friendClient.id && friendClient.id === who.id) { toast('O amigo indicado não pode ser o próprio cliente que indicou', 'error'); return; }
  const data = { clientId: who.id, friendClientId: friendClient.id, friend, date: f.date.value || todayIso(), status: f.status.value, value: Number(f.value.value) || 0 };
  const wasEdit = !!editingReferralId;
  try {
    if (wasEdit) await api.referrals.update(editingReferralId, data);
    else await api.referrals.create(data);
  } catch (err) { toastError(err); return; }
  forceCloseModal(); renderReferrals();
  toast(wasEdit ? t('Indicação atualizada') : t('Indicação cadastrada'));
  editingReferralId = null;
}
async function deleteReferralItem() {
  const r = state.referrals.find((x) => x.id === editingReferralId);
  if (!r || !window.confirm(t('Excluir a indicação de {nome}?', { nome: r.friend }))) { editingReferralId = null; return; }
  try { await api.referrals.remove(r.id); } catch (err) { toastError(err); return; }
  forceCloseModal(); renderReferrals(); toast('Indicação excluída', 'info');
  editingReferralId = null;
}

/* ---------- Ofertas ---------- */
export function renderOffers() {
  const wrap = $('#offersList');
  if (!wrap) return;
  wrap.innerHTML = owned(state.offers).map((o) => {
    const img = o.image ? `<img src="${esc(o.image)}" alt="" />` : '<span class="offer-icon"><svg class="icon"><use href="#i-gift"></use></svg></span>';
    const active = o.active !== false;
    return `<div class="offer-item ${active ? '' : 'inactive'}">
      ${img}
      <div class="offer-body"><span class="badge ${active ? 'badge-purple' : 'badge-neutral'}">${active ? 'OFERTA ATIVA' : 'INATIVA'}</span><h4>${esc(o.title)}</h4><p>${esc(o.description || 'Sem descrição')}</p><code>${esc(o.discount || 'SEM-CUPOM')}</code>${o.validUntil ? `<small class="offer-valid">até ${esc(fromIso(o.validUntil).toLocaleDateString('pt-BR'))}</small>` : ''}</div>
      <div class="offer-actions">
        <button type="button" class="icon-btn" data-edit-offer="${esc(o.id)}" title="Editar oferta" aria-label="Editar oferta"><svg class="icon"><use href="#i-edit"></use></svg></button>
        <button type="button" class="icon-btn" data-coupon-offer="${esc(o.id)}" title="Copiar cupom" aria-label="Copiar cupom" ${active ? '' : 'disabled'}><svg class="icon"><use href="#i-copy"></use></svg></button>
      </div>
    </div>`;
  }).join('') || '<p style="padding:6px 0;color:var(--muted-2);font-size:11px">Nenhuma oferta cadastrada.</p>';
}
function randomCoupon() {
  const a = ['SOL', 'SPA', 'AMIGO', 'LENTE', 'VIP'];
  return a[Math.floor(Math.random() * a.length)] + Math.floor(10 + Math.random() * 90);
}
function openOfferModal(id) {
  const o = id ? owned(state.offers).find((x) => x.id === id) : null;
  editingOfferId = o ? o.id : null;
  const f = $('#offerForm');
  f.reset();
  $('#offerModalTitle').textContent = o ? t('Editar oferta') : t('Nova oferta');
  fillProductPicker($('#offerProductSelect'), { selectedId: o?.productId || '', placeholder: 'Oferta sem produto específico' });
  f.title.value = o?.title || '';
  f.description.value = o?.description || '';
  f.discount.value = o?.discount || randomCoupon();
  f.image.value = o?.image || '';
  f.validUntil.value = o?.validUntil || '';
  f.active.checked = o ? o.active !== false : true;
  $('#deleteOffer').style.display = o ? '' : 'none';
  openModal('offerModal');
}
async function saveOfferFromForm() {
  const f = $('#offerForm');
  const title = f.title.value.trim();
  if (!title) { toast('Informe o título da oferta', 'error'); return; }
  const data = { productId: pickedProduct(f.productId).id, title, description: f.description.value.trim(), discount: f.discount.value.trim() || randomCoupon(), image: f.image.value.trim(), validUntil: f.validUntil.value || '', active: f.active.checked };
  const wasEdit = !!editingOfferId;
  try {
    if (wasEdit) await api.offers.update(editingOfferId, data);
    else await api.offers.create(data);
  } catch (err) { toastError(err); return; }
  forceCloseModal(); renderOffers(); renderReports(); renderReferrals();
  toast(wasEdit ? 'Oferta atualizada' : 'Oferta criada com cupom');
  editingOfferId = null;
}
async function deleteOfferItem() {
  const o = state.offers.find((x) => x.id === editingOfferId);
  if (!o || !window.confirm(`Excluir a oferta "${o.title}"?`)) return;
  try { await api.offers.remove(o.id); } catch (err) { toastError(err); return; }
  forceCloseModal(); renderOffers(); renderReports(); renderReferrals(); toast('Oferta excluída', 'info');
  editingOfferId = null;
}

function openGoogleReview() {
  if (!integrationOn('google')) { toast('Google Business não conectado.', 'error', { label: 'Configurar integrações', onClick: goIntegrations }); return; }
  if (!referralGuard()) return;
  const url = (window.OticaIntegrations && typeof window.OticaIntegrations.googleReviewUrl === 'function' && window.OticaIntegrations.googleReviewUrl()) || 'https://www.google.com/maps';
  window.open(url, '_blank', 'noopener');
}

export function bindReferrals() {
  $('#newReferral').addEventListener('click', () => openReferralModal(null));
  $('#referralForm').addEventListener('submit', (e) => { e.preventDefault(); saveReferralFromForm(); });
  $('#deleteReferral').addEventListener('click', deleteReferralItem);
  $('#referralBody').addEventListener('click', (e) => {
    const edit = e.target.closest('[data-edit-referral]');
    if (edit) { openReferralModal(edit.dataset.editReferral); return; }
    const del = e.target.closest('[data-delete-referral]');
    if (del) { editingReferralId = del.dataset.deleteReferral; deleteReferralItem(); }
  });
  $('#newOffer').addEventListener('click', () => openOfferModal(null));
  $('#referralFriendSelect').addEventListener('change', () => {
    const f = $('#referralForm');
    const c = pickedClient(f.friendClientId);
    if (c.id) f.friend.value = c.name;
  });
  $('#offerProductSelect').addEventListener('change', () => {
    const f = $('#offerForm');
    const { product: p } = pickedProduct(f.productId);
    if (!p) return;
    if (!f.title.value.trim()) f.title.value = p.name;
    if (!f.description.value.trim() && p.description) f.description.value = p.description;
    if (!f.image.value.trim() && p.photo) f.image.value = p.photo;
  });
  $('#offerForm').addEventListener('submit', (e) => { e.preventDefault(); saveOfferFromForm(); });
  $('#deleteOffer').addEventListener('click', deleteOfferItem);
  $('#generateCoupon').addEventListener('click', () => { $('#offerForm').discount.value = randomCoupon(); toast('Código gerado'); });
  $('#offersList').addEventListener('click', (e) => {
    const edit = e.target.closest('[data-edit-offer]');
    if (edit) { openOfferModal(edit.dataset.editOffer); return; }
    const coupon = e.target.closest('[data-coupon-offer]');
    if (coupon) {
      const o = owned(state.offers).find((x) => x.id === coupon.dataset.couponOffer);
      if (o && o.active !== false) copyText(`${o.discount} — ${o.title}`);
    }
  });
  $('#copyCoupon').addEventListener('click', () => { if (referralGuard()) copyText($('#couponCode')?.textContent || referralCoupon().code); });
  $('#copyReferralLink').addEventListener('click', () => {
    if (!referralGuard()) return;
    copyText(`https://oticaflow.com/r/${slugUpper(currentBrand()).toLowerCase() || 'loja'}-${userInitials(currentUser().name).toLowerCase()}`);
  });
  $('#googleLink').addEventListener('click', openGoogleReview);
}
