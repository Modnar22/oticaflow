/* Ponto de entrada. Detecta o servidor (GET /api/health, 1,5 s):
   - disponível  -> store.http (primeiro acesso, login, dados da API);
   - indisponível -> store.local (modo demo em localStorage, como antes). */
import { api, useStore } from './data/api.js';
import { localStore } from './data/store.local.js';
import { detectServer, httpStore } from './data/store.http.js';
import { runtime, state } from './data/state.js';
import { us } from './domain/session.js';
import { cachedLang, setLang, startI18n, translateStatic } from './core/i18n.js';
import { bindModals } from './ui/modal.js';
import { bindNavigation, switchView } from './ui/nav.js';
import { initSidebar } from './ui/sidebar.js';
import { bindSupport } from './ui/support.js';
import { applyTheme, cachedTheme } from './ui/theme.js';
import { toast } from './ui/toast.js';
import { bindAlerts } from './views/alerts.js';
import { bindAuth, offerImportIfNeeded, showLogin, showOnboarding } from './views/auth.js';
import { bindAutomations } from './views/automations.js';
import { bindClients } from './views/clients.js';
import { bindOrders } from './views/orders.js';
import { bindCash } from './views/cash.js';
import { bindBirthdays } from './views/birthdays.js';
import { bindCampaigns } from './views/campaigns.js';
import { bindDashboard, renderDashAlerts, renderKpis } from './views/dashboard.js';
import { bindInventory } from './views/inventory.js';
import { bindReferrals } from './views/referrals.js';
import { onIntegrationsChanged, renderAll } from './views/render.js';
import { bindReports } from './views/reports.js';
import { bindSettings, renderSettings } from './views/settings.js';
import { applyBrand, applyMode, applyUser, bindShell, updateGreeting } from './views/shell.js';
import { bindSpa } from './views/spa.js';
import { bindUsers } from './views/users.js';

const integrations = () => window.OticaIntegrations || null;

// Tema e idioma cacheados aplicados já no carregamento do módulo (antes do boot e do primeiro paint do app).
applyTheme(cachedTheme());
setLang(cachedLang());
startI18n();   // varredura inicial + mantém o DOM traduzido após re-renders

function bindAll() {
  initSidebar();
  bindNavigation();
  bindModals();
  bindShell();
  bindDashboard();
  bindClients();
  bindOrders();
  bindCash();
  bindBirthdays();
  bindCampaigns();
  bindInventory();
  bindAutomations();
  bindAlerts();
  bindSpa();
  bindReferrals();
  bindReports();
  bindSettings();
  bindUsers();
  bindSupport();
  bindAuth({ onAuthenticated: enterServerApp, onDemoOnboarded: refreshShell });
  window.addEventListener('oticaflow:integrations-changed', () => { if (state) onIntegrationsChanged(); });
  window.addEventListener('oticaflow:lang-changed', () => { refreshShell(); renderKpis(); translateStatic(document.body); });
}

function refreshShell() {
  setLang(us().lang || 'pt');  // idioma do perfil (fonte: configurações)
  applyTheme(us().theme);      // tema do perfil (fonte: configurações)
  applyMode(); applyUser(); applyBrand(); renderSettings(); renderAll();
}

let started = false;
function startApp() {
  refreshShell();
  document.body.classList.remove('booting');
  if (started) return;
  started = true;
  setInterval(() => { updateGreeting(); renderDashAlerts(); }, 60000);
  const initialView = location.hash.slice(1);
  if (initialView) switchView(initialView, { push: false, scroll: false });
}

/* Após login/setup (ou importação): carrega tudo da API e redesenha. */
async function enterServerApp(user, { silent = false } = {}) {
  runtime.user = user;
  await api.load(user);
  // As integrações passam a usar a sessão (status real dos canais no servidor).
  if (integrations()?.reconnect) await integrations().reconnect();
  startApp();
  if (!silent) setTimeout(offerImportIfNeeded, 400);
}

async function bootServer() {
  useStore(httpStore);
  applyMode();
  let status;
  try { status = await api.auth.status(); } catch (err) {
    document.body.classList.remove('booting');
    showLogin(err.message || 'Não foi possível falar com o servidor.');
    return;
  }
  document.body.classList.remove('booting');
  if (status.needsSetup) { showOnboarding(); return; }
  if (!status.user) { showLogin(); return; }
  try { await enterServerApp(status.user); } catch (err) { showLogin(err.message); }
}

async function bootDemo() {
  useStore(localStore);
  await api.load();
  startApp();
  if (!state.onboarded) setTimeout(() => showOnboarding(), 300);
}

async function boot() {
  const healthPromise = detectServer(1500);
  // O módulo de integrações (script clássico) reaproveita a mesma detecção.
  integrations()?.setHooks?.({ toast, switchView });
  integrations()?.start?.(healthPromise);
  bindAll();
  const health = await healthPromise;
  runtime.health = health;
  if (health.ok) await bootServer();
  else await bootDemo();
}

boot().catch((err) => {
  document.body.classList.remove('booting');
  console.error(err);
  toast('Falha ao iniciar o ÓticaFlow. Recarregue a página.', 'error');
});
