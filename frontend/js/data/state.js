/* Cache em memória lido pelas telas (render síncrono).
   Modo demo: é o próprio estado salvo em localStorage.
   Modo servidor: carregado da API no login e atualizado após cada mutação. */
export let state = null;
export function setState(next) { state = next; }

/* mode: 'demo' | 'server'. user: usuário da sessão no servidor (com access). */
export const runtime = { mode: 'demo', user: null, health: null };
export function isServer() { return runtime.mode === 'server'; }
