/* Usuário ativo, configurações dele e visibilidade dos registros. */
import { runtime, state } from '../data/state.js';
import { defaultUserSettings } from '../data/seed.js';
import { AUTOMATION_DEFS, SEED_TEMPLATES } from './catalog.js';

export function us(userId = state?.currentUserId) {
  if (!state) return defaultUserSettings();
  state.userSettings = state.userSettings || {};
  if (!state.userSettings[userId]) state.userSettings[userId] = defaultUserSettings();
  return state.userSettings[userId];
}

/* Demo: isolamento estrito por perfil. Servidor: os dados são da loja (o servidor já isola por loja). */
export function mine(rec) {
  if (!rec) return false;
  return runtime.mode === 'server' ? true : rec.ownerUserId === state.currentUserId;
}
export function owned(list) { return (list || []).filter(mine); }

export function currentBrand() { return us()?.brand?.name || 'ÓticaFlow'; }
export function currentLogo() { return us()?.brand?.logo || ''; }
export function currentUser() { return state.users.find((u) => u.id === state.currentUserId) || state.users[0] || { name: 'Usuário', role: '', unit: '' }; }
export function isAdmin() { return runtime.mode !== 'server' || runtime.user?.access === 'admin'; }

export function automationList() { const on = us().automations || {}; return AUTOMATION_DEFS.map((a) => ({ ...a, on: on[a.id] !== false })); }
export function isAutomationOn(id) { return us().automations?.[id] !== false; }
export function automationTitle(id) { return AUTOMATION_DEFS.find((a) => a.id === id)?.title || id; }
export function allTemplates() { return [...SEED_TEMPLATES, ...(state?.customTemplates || [])]; }
