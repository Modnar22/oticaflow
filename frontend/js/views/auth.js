/* Acesso: primeiro acesso (demo e servidor), login/logout no servidor e importação dos dados do navegador. */
import { $ } from '../core/dom.js';
import { api } from '../data/api.js';
import { readSavedState } from '../data/migrate.js';
import { isServer, runtime } from '../data/state.js';
import { forceCloseModal, openModal } from '../ui/modal.js';
import { toast, toastError } from '../ui/toast.js';

const IMPORT_OFFERED_KEY = 'oticaflow_import_offered_v1';
let hooks = { onAuthenticated: async () => {}, onDemoOnboarded: () => {} };

/* ---------- Tela de login ---------- */
export function showLogin(message = '') {
  document.body.classList.add('auth-locked');
  $('#authScreen').hidden = false;
  const err = $('#loginError');
  err.textContent = message;
  err.hidden = !message;
  setTimeout(() => $('#loginForm').email.focus(), 30);
}
function hideLogin() {
  $('#authScreen').hidden = true;
  document.body.classList.remove('auth-locked');
}
async function submitLogin(e) {
  e.preventDefault();
  const f = e.target;
  const email = f.email.value.trim(), password = f.password.value;
  const err = $('#loginError');
  if (!email || !password) { err.textContent = 'Informe e-mail e senha.'; err.hidden = false; return; }
  const btn = f.querySelector('button[type="submit"]');
  btn.disabled = true; btn.classList.add('is-loading');
  try {
    const { user } = await api.auth.login(email, password);
    f.password.value = '';
    err.hidden = true;
    await hooks.onAuthenticated(user);
    hideLogin();
  } catch (ex) {
    err.textContent = ex.status === 401 ? 'E-mail ou senha incorretos. Confira os dados e tente novamente.' : (ex.message || 'Não foi possível entrar.');
    err.hidden = false;
    f.password.select();
  } finally {
    btn.disabled = false; btn.classList.remove('is-loading');
  }
}

/* ---------- Primeiro acesso ---------- */
export function showOnboarding() {
  const server = isServer();
  const f = $('#onboardForm');
  f.email.required = server;
  ['shopName', 'password', 'password2'].forEach((n) => { f[n].required = server; });
  $('#onboardSub').textContent = server
    ? 'Crie o acesso de administrador da loja. Depois você poderá cadastrar a equipe com senha e nível de acesso.'
    : 'Crie seu perfil para personalizar o sistema. Você poderá cadastrar outros usuários depois.';
  $('#onboardSubmit').lastChild.textContent = server ? ' Criar acesso e entrar' : ' Começar a usar';
  if (server) { document.body.classList.add('auth-locked'); $('#authScreen').hidden = false; $('#authScreen').classList.add('setup'); }
  openModal('onboardModal');
}
function onboardError(msg) {
  const el = $('#onboardError');
  el.textContent = msg;
  el.hidden = !msg;
  if (msg) toast(msg, 'error');
}
async function submitOnboarding(e) {
  e.preventDefault();
  const f = e.target;
  const name = f.name.value.trim(), unit = f.unit.value.trim();
  if (!name || !unit) { onboardError('Informe nome e unidade'); return; }
  if (!isServer()) {
    onboardError('');
    await api.onboardLocal({ name, role: f.role.value.trim(), unit, email: f.email.value.trim() });
    forceCloseModal();
    hooks.onDemoOnboarded();
    toast(`Bem-vindo(a), ${name}!`);
    return;
  }
  const data = { name, role: f.role.value.trim() || 'Gerente da ótica', unit, email: f.email.value.trim(), shopName: f.shopName.value.trim(), password: f.password.value };
  if (!data.email) { onboardError('Informe o e-mail: ele será usado para entrar.'); return; }
  if (!data.shopName) { onboardError('Informe o nome da ótica.'); return; }
  if (data.password.length < 8) { onboardError('A senha deve ter pelo menos 8 caracteres.'); return; }
  if (data.password !== f.password2.value) { onboardError('As senhas não conferem.'); return; }
  onboardError('');
  const btn = $('#onboardSubmit');
  btn.disabled = true;
  try {
    const { user } = await api.auth.setup(data);
    f.password.value = ''; f.password2.value = '';
    forceCloseModal();
    $('#authScreen').classList.remove('setup');
    await hooks.onAuthenticated(user);
    hideLogin();
    toast(`Bem-vindo(a), ${name}! Sua ótica está pronta.`);
  } catch (ex) {
    onboardError(ex.message || 'Não foi possível concluir o primeiro acesso.');
  } finally { btn.disabled = false; }
}

/* ---------- Sair ---------- */
export async function logout() {
  try { await api.auth.logout(); } catch (err) { toastError(err); return; }
  // Recarrega para limpar o cache em memória e o estado das integrações da sessão anterior.
  location.reload();
}

/* ---------- Importação dos dados do navegador (uma única oferta) ---------- */
function importSummary(saved) {
  const n = (k) => (Array.isArray(saved[k]) ? saved[k].length : 0);
  const parts = [[n('clients'), 'cliente', 'clientes'], [n('products'), 'produto', 'produtos'], [n('purchases'), 'compra', 'compras'], [n('spa'), 'atendimento do Spa', 'atendimentos do Spa']]
    .filter(([v]) => v > 0).map(([v, one, many]) => `${v} ${v === 1 ? one : many}`);
  return parts.length ? parts.join(', ') : 'configurações e preferências';
}
export function offerImportIfNeeded() {
  let offered = false;
  try { offered = localStorage.getItem(IMPORT_OFFERED_KEY) === '1'; } catch (_) { offered = true; }
  const saved = readSavedState();
  if (offered || !saved) return;
  try { localStorage.setItem(IMPORT_OFFERED_KEY, '1'); } catch (_) { /* sem persistência */ }
  $('#importSummary').textContent = importSummary(saved);
  openModal('importModal');
}
async function runImport() {
  const saved = readSavedState();
  if (!saved) { forceCloseModal(); return; }
  const btn = $('#importConfirm');
  btn.disabled = true;
  try {
    const res = await api.importLocal(saved);
    await hooks.onAuthenticated(runtime.user, { silent: true });
    forceCloseModal();
    const total = Object.values(res.imported || {}).reduce((a, b) => a + b, 0);
    const skipped = Object.values(res.skipped || {}).reduce((a, b) => a + b, 0);
    toast(`Importação concluída: ${total} registro(s) enviados ao servidor${skipped ? ` (${skipped} ignorado(s) por dados inválidos)` : ''}.`);
  } catch (err) { toastError(err); } finally { btn.disabled = false; }
}

export function bindAuth(h) {
  hooks = { ...hooks, ...h };
  $('#loginForm').addEventListener('submit', submitLogin);
  $('#onboardForm').addEventListener('submit', submitOnboarding);
  $('#importConfirm').addEventListener('click', runImport);
  window.addEventListener('oticaflow:session-expired', () => {
    if (isServer() && $('#authScreen').hidden) showLogin('Sua sessão expirou. Entre novamente.');
  });
}
