/* Configurações: identidade visual, parâmetros dos indicadores e resumo das integrações. */
import { $, esc } from '../core/dom.js';
import { api } from '../data/api.js';
import { state } from '../data/state.js';
import { CHANNEL_LABELS } from '../domain/catalog.js';
import { integrationOn } from '../domain/channels.js';
import { currentBrand, currentLogo, us } from '../domain/session.js';
import { resizeImage } from '../ui/files.js';
import { goIntegrations } from '../ui/nav.js';
import { toast, toastError } from '../ui/toast.js';
import { renderPreview, renderDispatches } from './automations.js';
import { renderKpis } from './dashboard.js';
import { applyBrand } from './shell.js';

let pendingLogo = null;
const INTEGRATION_META = {
  whatsapp: ['wa', 'i-message', 'Envio de lembretes no Brasil'],
  sms: ['sms', 'i-phone', 'SMS com link curto (EUA)'],
  google: ['google', 'i-star', 'Avaliações e link de review'],
  payments: ['pay', 'i-zap', 'Link de reposição em 1 clique']
};
const METRIC_FIELDS = { setRevenuePrevious: 'revenuePrevious', setSentPrevious: 'sentPrevious', setReturnPrevious: 'returnPrevious', setMonthlyLimit: 'monthlyLimit' };

/* Resumo de integrações (estado vem de integrationOn). */
export function renderIntegrationSummary() {
  const wrap = $('#integrationSummary');
  if (!wrap) return;
  const demo = !window.OticaIntegrations;
  wrap.innerHTML = Object.keys(INTEGRATION_META).map((k) => {
    const on = integrationOn(k);
    const [cls, icon, desc] = INTEGRATION_META[k];
    return `<div class="integration-item"><span class="integration-icon ${cls}"><svg class="icon"><use href="#${icon}"></use></svg></span><div><strong>${esc(CHANNEL_LABELS[k])}</strong><p>${esc(desc)}</p></div>
      <span class="badge ${on ? 'badge-success' : 'badge-neutral'}">${on ? 'Conectado' : 'Não conectado'}</span>
      ${demo ? `<button class="btn btn-sm btn-ghost" type="button" data-demo-integration="${k}" aria-pressed="${on}">${on ? 'Desligar (demo)' : 'Simular conexão'}</button>` : ''}</div>`;
  }).join('');
  const note = $('#integrationSummaryNote');
  if (note) note.textContent = demo
    ? 'Módulo de integrações não carregado: os botões acima só simulam a conexão neste navegador (modo demonstração).'
    : 'O status vem da tela Integrações. Envios usam apenas canais conectados.';
}
function renderMetricsSettings() {
  const settings = us();
  Object.entries(METRIC_FIELDS).forEach(([id, key]) => { const el = $('#' + id); if (el) el.value = settings[key] || 0; });
}
export function renderSettings() {
  $('#brandNameInput').value = currentBrand();
  renderIntegrationSummary(); renderMetricsSettings();
  const logo = currentLogo();
  $('#logoPreviewWrap').innerHTML = logo
    ? `<img src="${esc(logo)}" alt="Prévia da logo" />`
    : '<svg class="icon"><use href="#i-upload"></use></svg>';
}

async function processLogo(file) {
  if (!file) return;
  if (!file.type.startsWith('image/')) { toast('Escolha um arquivo de imagem', 'error'); return; }
  try {
    const img = await resizeImage(file, { max: 128, square: true, type: 'image/png', background: null });
    pendingLogo = img.dataUrl;
    $('#logoPreviewWrap').innerHTML = `<img src="${pendingLogo}" alt="Prévia da logo" />`;
    toast('Logo redimensionada para 128 × 128 px');
  } catch (err) { toastError(err); }
}
async function saveBrand() {
  const name = $('#brandNameInput').value.trim();
  if (!name) { toast('Informe o nome da ótica ou clínica', 'error'); return; }
  try {
    await api.settings.update({ brand: { name, logo: pendingLogo !== null ? pendingLogo : currentLogo() } });
  } catch (err) { toastError(err); return; }
  pendingLogo = null;
  applyBrand(); renderSettings(); renderPreview();
  toast('Identidade visual atualizada');
}
async function saveMetrics() {
  const patch = {
    revenuePrevious: Math.max(0, Number($('#setRevenuePrevious').value) || 0),
    sentPrevious: Math.max(0, Number($('#setSentPrevious').value) || 0),
    returnPrevious: Math.min(100, Math.max(0, Number($('#setReturnPrevious').value) || 0)),
    monthlyLimit: Math.max(1, Number($('#setMonthlyLimit').value) || 500)
  };
  try { await api.settings.update(patch); } catch (err) { toastError(err); return; }
  renderMetricsSettings(); renderKpis(); renderDispatches(); renderPreview(); toast('Parâmetros salvos');
}
/* Sem o módulo de integrações, a conexão só é simulada (modo demo). */
function toggleDemoIntegration(key) {
  state.integrations[key] = !state.integrations[key];
  api.persist();
  window.dispatchEvent(new CustomEvent('oticaflow:integrations-changed'));
  toast(`${CHANNEL_LABELS[key]}: ${state.integrations[key] ? 'conexão simulada (demo)' : 'desconectado'}`, 'info');
}

export function bindSettings() {
  $('#logoInput').addEventListener('change', (e) => processLogo(e.target.files[0]));
  $('#removeLogo').addEventListener('click', () => {
    pendingLogo = '';
    $('#logoPreviewWrap').innerHTML = '<svg class="icon"><use href="#i-upload"></use></svg>';
    toast('Logotipo removido — salve para aplicar', 'info');
  });
  $('#saveBrand').addEventListener('click', saveBrand);
  $('#manageIntegrations').addEventListener('click', goIntegrations);
  $('#integrationSummary').addEventListener('click', (e) => {
    const b = e.target.closest('[data-demo-integration]');
    if (b && !window.OticaIntegrations) toggleDemoIntegration(b.dataset.demoIntegration);
  });
  $('#saveMetricsBtn').addEventListener('click', saveMetrics);
}
