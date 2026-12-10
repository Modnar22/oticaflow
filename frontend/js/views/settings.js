/* Configurações: identidade visual, idioma, parâmetros dos indicadores, garantia e LGPD. */
import { $, esc } from '../core/dom.js';
import { api } from '../data/api.js';
import { state } from '../data/state.js';
import { currentBrand, currentLogo, us } from '../domain/session.js';
import { LANGS, setLang, t, translateStatic } from '../core/i18n.js';
import { resizeImage } from '../ui/files.js';
import { applyTheme, THEMES } from '../ui/theme.js';
import { toast, toastError } from '../ui/toast.js';
import { renderPreview, renderDispatches } from './automations.js';
import { renderFunnel, renderKpis } from './dashboard.js';
import { renderReports } from './reports.js';
import { bindPrivacy, renderPrivacy } from './privacy.js';
import { applyBrand } from './shell.js';

let pendingLogo = null;
const METRIC_FIELDS = { setRevenuePrevious: 'revenuePrevious', setSentPrevious: 'sentPrevious', setReturnPrevious: 'returnPrevious', setMonthlyLimit: 'monthlyLimit' };

function renderMetricsSettings() {
  const settings = us();
  Object.entries(METRIC_FIELDS).forEach(([id, key]) => { const el = $('#' + id); if (el) el.value = settings[key] || 0; });
}
/* Botões seletor de tema: mini-prévia (fundo, texto e cor) + nome. */
function renderThemeList() {
  const wrap = $('#themeList');
  if (!wrap) return;
  const active = us().theme || 'azul';
  wrap.innerHTML = THEMES.map((th) => {
    const v = th.vars;
    return `<button type="button" class="theme-option" data-theme="${th.id}" aria-pressed="${th.id === active}" title="${esc(t('Tema {nome}', { nome: th.name }))}">
      <span class="theme-swatch" style="--sw-bg:${v['--bg']};--sw-sidebar:${v['--sidebar']};--sw-ink:${v['--ink']};--sw-muted:${v['--muted']};--sw-primary:${v['--primary']}">
        <i class="sw-side"></i><i class="sw-ink"></i><i class="sw-muted"></i><i class="sw-btn"></i>
      </span>
      <strong>${esc(th.name)}</strong><small>${esc(th.desc)}</small>
    </button>`;
  }).join('');
}
async function chooseTheme(id) {
  const before = us().theme || 'azul';
  applyTheme(id);            // aplica na hora (feedback visual imediato)
  try { await api.settings.update({ theme: id }); }
  catch (err) { applyTheme(before); renderThemeList(); toastError(err); return; }
  renderThemeList();
  renderPreview(); renderDispatches(); renderKpis();
  renderFunnel(); renderReports();   // gráficos usam a cor do tema
  toast(t('Tema "{nome}" aplicado', { nome: THEMES.find((th) => th.id === id)?.name || id }));
}
/* Botões seletor de idioma: badge (PT/EN/ES) + nome. */
function renderLangList() {
  const wrap = $('#langList');
  if (!wrap) return;
  const active = us().lang || 'pt';
  wrap.innerHTML = LANGS.map((l) => `<button type="button" class="lang-option" data-lang="${l.id}" aria-pressed="${l.id === active}" title="${esc(l.label)}">
      <span class="lang-badge">${l.badge}</span>
      <span><strong>${esc(l.label)}</strong><small>${esc(l.sub)}</small></span>
    </button>`).join('');
}
async function chooseLang(id) {
  const before = us().lang || 'pt';
  setLang(id);                // aplica o idioma em todo o documento
  translateStatic(document.body);
  renderLangList();
  try { await api.settings.update({ lang: id }); }
  catch (err) { setLang(before); translateStatic(document.body); renderLangList(); toastError(err); return; }
  window.dispatchEvent(new CustomEvent('oticaflow:lang-changed'));   // shell + views re-renderizam no novo idioma
  toast(t('Idioma alterado para {nome}', { nome: LANGS.find((l) => l.id === id)?.label || id }));
}
export function renderSettings() {
  $('#brandNameInput').value = currentBrand();
  renderMetricsSettings(); renderThemeList(); renderLangList(); renderPrivacy();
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
export function bindSettings() {
  $('#logoInput').addEventListener('change', (e) => processLogo(e.target.files[0]));
  $('#removeLogo').addEventListener('click', () => {
    pendingLogo = '';
    $('#logoPreviewWrap').innerHTML = '<svg class="icon"><use href="#i-upload"></use></svg>';
    toast('Logotipo removido — salve para aplicar', 'info');
  });
  $('#saveBrand').addEventListener('click', saveBrand);
  $('#saveMetricsBtn').addEventListener('click', saveMetrics);
  bindPrivacy();
  $('#themeList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-theme]');
    if (btn) chooseTheme(btn.dataset.theme);
  });
  $('#langList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-lang]');
    if (btn && btn.dataset.lang !== (us().lang || 'pt')) chooseLang(btn.dataset.lang);
  });
}
