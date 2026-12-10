/* Configurações → Privacidade e LGPD (dados da ótica + política de privacidade) e Registro de atividades. */
import { $, esc } from '../core/dom.js';
import { fmt } from '../core/dates.js';
import { t } from '../core/i18n.js';
import { api } from '../data/api.js';
import { http } from '../data/store.http.js';
import { isServer, runtime } from '../data/state.js';
import { currentBrand, us } from '../domain/session.js';
import { exportCsv } from '../ui/files.js';
import { onViewEnter } from '../ui/nav.js';
import { toast, toastError } from '../ui/toast.js';

const PAGE = 50;
const ACTION_LABELS = { create: 'Criou', update: 'Alterou', delete: 'Excluiu', login: 'Entrou', login_failed: 'Senha errada', logout: 'Saiu', export: 'Exportou', print: 'Imprimiu', view: 'Consultou' };
const ACTION_TONES = { create: 'green', update: 'blue', delete: 'red', login: 'violet', login_failed: 'red', logout: 'violet', export: 'amber', print: 'amber', view: 'blue' };
let audit = { items: [], total: 0 };
let fieldLabels = {};
let searchTimer = null;

const canManage = () => !isServer() || ['admin', 'gerente'].includes(runtime.user?.access);
const timeLabel = (at) => { const d = new Date(at); return isNaN(d) ? '' : `${fmt(at.slice(0, 10))} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

/* ---------- Privacidade e LGPD ---------- */
export function renderPrivacy() {
  const s = us();
  $('#lgpdCnpj').value = s.lgpdCnpj || '';
  $('#lgpdContact').value = s.lgpdContact || '';
  $('#lgpdAddress').value = s.lgpdAddress || '';
  const editable = canManage();
  ['#lgpdCnpj', '#lgpdContact', '#lgpdAddress'].forEach((sel) => { $(sel).disabled = !editable; });
  $('#saveLgpdBtn').hidden = !editable;
  $('#warrantyFrameMonths').value = s.warrantyFrameMonths ?? 12;
  $('#warrantyLensMonths').value = s.warrantyLensMonths ?? 3;
  $('#warrantyTerms').value = s.warrantyTerms || '';
  ['#warrantyFrameMonths', '#warrantyLensMonths', '#warrantyTerms'].forEach((sel) => { $(sel).disabled = !editable; });
  $('#saveWarrantyBtn').hidden = !editable;
  $('#auditCard').hidden = !canManage();
  loadAudit();
}
async function saveLgpd() {
  const patch = { lgpdCnpj: $('#lgpdCnpj').value.trim(), lgpdContact: $('#lgpdContact').value.trim(), lgpdAddress: $('#lgpdAddress').value.trim() };
  try { await api.settings.update(patch); } catch (err) { toastError(err); return; }
  toast('Dados da LGPD salvos');
  loadAudit();
}

async function saveWarranty() {
  const months = (sel) => Math.min(120, Math.max(0, Math.round(Number($(sel).value) || 0)));
  const patch = { warrantyFrameMonths: months('#warrantyFrameMonths'), warrantyLensMonths: months('#warrantyLensMonths'), warrantyTerms: $('#warrantyTerms').value.trim() };
  try { await api.settings.update(patch); } catch (err) { toastError(err); return; }
  toast('Garantia salva: vale para os próximos recibos.');
}

function policyHtml() {
  const s = us();
  const brand = esc(currentBrand());
  const cnpj = s.lgpdCnpj ? `, CNPJ ${esc(s.lgpdCnpj)}` : '';
  const address = s.lgpdAddress ? `, com endereço em ${esc(s.lgpdAddress)}` : '';
  const contact = esc(s.lgpdContact || '[preencha o contato do encarregado em Configurações]');
  const today = new Date().toLocaleDateString('pt-BR');
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Política de privacidade — ${brand}</title><style>
    body{font:14px/1.6 system-ui,sans-serif;color:#0f172a;max-width:760px;margin:32px auto;padding:0 20px}h1{font-size:22px}h2{font-size:16px;margin-top:22px}
    .note{background:#fef3c7;border:1px solid #f59e0b;border-radius:8px;padding:10px 14px;font-size:13px}@media print{.note{display:none}}</style></head><body>
    <p class="note">Modelo gerado pelo ÓticaFlow a partir dos dados cadastrados. Revise com um advogado antes de publicar ou entregar aos clientes. Esta faixa não aparece na impressão.</p>
    <h1>Política de privacidade — ${brand}</h1>
    <p>Esta política explica como a ${brand}${cnpj}${address} ("ótica") trata os dados pessoais dos clientes, de acordo com a Lei Geral de Proteção de Dados (Lei 13.709/2018 — LGPD).</p>
    <h2>1. Quais dados coletamos</h2>
    <p>Nome, telefone/WhatsApp, e-mail, CPF, data de nascimento, endereço, histórico de compras e pagamentos, ordens de serviço e, quando necessário para confeccionar seus óculos ou lentes, os dados da sua receita (grau e medidas), que são dados de saúde.</p>
    <h2>2. Para que usamos</h2>
    <p>Para vender e entregar produtos e serviços, emitir nota fiscal, acompanhar o pedido junto ao laboratório, avisar quando os óculos estiverem prontos, lembrar o vencimento da receita e o fim do ciclo das lentes e oferecer garantia e manutenção.</p>
    <p>As bases legais são a execução do contrato de compra, o cumprimento de obrigações legais (fiscais), a tutela da saúde (dados da receita) e o seu consentimento (mensagens de lembrete e ofertas).</p>
    <h2>3. Mensagens pelo WhatsApp</h2>
    <p>Só enviamos lembretes e ofertas a quem autorizou. Para parar de receber, basta responder <strong>SAIR</strong> a qualquer mensagem; para voltar a receber, responda <strong>VOLTAR</strong>. Avisos sobre o seu pedido (por exemplo, "seus óculos estão prontos") continuam sendo enviados, porque fazem parte do serviço contratado.</p>
    <h2>4. Com quem compartilhamos</h2>
    <p>Somente com quem é necessário para prestar o serviço: laboratório óptico (dados do pedido e da receita), meios de pagamento, contabilidade e órgãos fiscais, e o provedor de mensagens do WhatsApp. Não vendemos seus dados.</p>
    <h2>5. Segurança e guarda</h2>
    <p>O acesso ao sistema é feito com usuário e senha pessoais, com níveis de permissão, e cada alteração fica registrada (quem, o quê e quando). Guardamos os dados enquanto houver relacionamento e pelos prazos exigidos em lei (por exemplo, fiscais).</p>
    <h2>6. Seus direitos</h2>
    <p>Você pode pedir a confirmação e o acesso aos seus dados, a correção, a cópia (portabilidade), a eliminação dos dados tratados com base no consentimento e a revogação do consentimento a qualquer momento.</p>
    <h2>7. Contato do encarregado</h2>
    <p>${contact}</p>
    <p><small>Última atualização: ${today}.</small></p></body></html>`;
}
function openPolicy() {
  const w = window.open('', '_blank', 'width=860,height=900');
  if (!w) { toast('Permita pop-ups para ver a política.', 'error'); return; }
  w.document.write(policyHtml());
  w.document.close();
}

/* ---------- Registro de atividades ---------- */
function filters() {
  const p = new URLSearchParams();
  const q = $('#auditSearch').value.trim(), entity = $('#auditEntity').value, action = $('#auditAction').value;
  if (q) p.set('q', q);
  if (entity) p.set('entity', entity);
  if (action) p.set('action', action);
  return p;
}
export async function loadAudit({ more = false } = {}) {
  const list = $('#auditList');
  if (!list) return;
  if (!isServer()) {
    list.innerHTML = '';
    $('#auditCount').textContent = '';
    $('#auditMore').hidden = true;
    $('#auditNote').textContent = t('O registro de atividades funciona com o servidor do ÓticaFlow (vários usuários). No modo demonstração ele não é gravado.');
    return;
  }
  if (!canManage()) return;
  $('#auditNote').textContent = t('O registro não pode ser editado nem apagado. CPF e senhas aparecem como "(protegido)".');
  const p = filters();
  p.set('limit', PAGE);
  p.set('offset', more ? audit.items.length : 0);
  try {
    const res = await http(`/api/audit?${p}`);
    audit = { items: more ? [...audit.items, ...res.items] : res.items, total: res.total };
    fieldLabels = res.fieldLabels || fieldLabels;
  } catch (err) { toastError(err); return; }
  renderAudit();
}
function changesText(changes) {
  if (!changes || typeof changes !== 'object') return '';
  return Object.entries(changes).slice(0, 6).map(([k, v]) => Array.isArray(v) ? `${t(fieldLabels[k] || k)}: ${v[0] === '' || v[0] == null ? '—' : v[0]} → ${v[1] === '' || v[1] == null ? '—' : v[1]}` : `${t(fieldLabels[k] || k)}: ${v}`).join(' • ');
}
function renderAudit() {
  $('#auditList').innerHTML = audit.items.map((e) => `<div class="audit-row">
      <span class="audit-dot ${ACTION_TONES[e.action] || 'blue'}"></span>
      <div class="audit-main"><strong>${esc(e.summary || `${e.entityLabel} ${e.action}`)}</strong>
        ${changesText(e.changes) ? `<small>${esc(changesText(e.changes))}</small>` : ''}</div>
      <div class="audit-meta"><span>${esc(e.userName || t('Sistema'))}</span><small>${esc(t(ACTION_LABELS[e.action] || e.action))} • ${timeLabel(e.at)}${e.ip ? ` • IP ${esc(e.ip)}` : ''}</small></div>
    </div>`).join('') || `<p class="muted-text">${t('Nenhuma atividade com esses filtros.')}</p>`;
  $('#auditCount').textContent = t('{n} de {total} registros', { n: audit.items.length, total: audit.total });
  $('#auditMore').hidden = audit.items.length >= audit.total;
}
async function exportAudit() {
  if (!isServer()) return;
  const p = filters();
  p.set('limit', 1000);
  let items;
  try { items = (await http(`/api/audit?${p}`)).items; } catch (err) { toastError(err); return; }
  exportCsv('registro-de-atividades.csv', ['Data e hora', 'Usuário', 'Ação', 'Área', 'Descrição', 'Alterações', 'IP'],
    items.map((e) => [new Date(e.at).toLocaleString('pt-BR'), e.userName || 'Sistema', ACTION_LABELS[e.action] || e.action, e.entityLabel, e.summary, changesText(e.changes), e.ip || '']));
  http('/api/audit/events', { method: 'POST', body: { action: 'export', entity: 'reports', summary: `Registro de atividades exportado em CSV (${items.length} linhas)` } }).catch(() => {});
}

export function bindPrivacy() {
  onViewEnter('settings', () => loadAudit());
  $('#saveLgpdBtn').addEventListener('click', saveLgpd);
  $('#saveWarrantyBtn').addEventListener('click', saveWarranty);
  $('#privacyPolicyBtn').addEventListener('click', openPolicy);
  $('#auditSearch').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => loadAudit(), 300); });
  $('#auditEntity').addEventListener('change', () => loadAudit());
  $('#auditAction').addEventListener('change', () => loadAudit());
  $('#auditMore').addEventListener('click', () => loadAudit({ more: true }));
  $('#auditExport').addEventListener('click', exportAudit);
}
