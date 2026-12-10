/* i18n — 3 idiomas: português (origem), inglês e espanhol.
   A chave de tradução é o próprio texto em português (pt é o fallback: sem entrada, nada muda).
   - t(texto, vars): traduz texto dinâmico com interpolação {chave}.
   - translateStatic(): varre o DOM e traduz textos e atributos estáticos,
     guardando o original de cada nó para poder voltar ao português.
   - startI18n(): faz a varredura inicial e mantém tudo traduzido após
     re-renders (MutationObserver com debounce — converge sem laço). */
import EN from '../i18n/en.js';
import ES from '../i18n/es.js';

const DICTS = { en: EN, es: ES };
const CACHE_KEY = 'oticaflow_lang';

export const LANGS = [
  { id: 'pt', label: 'Português', sub: 'Brasil', badge: 'PT', htmlLang: 'pt-BR', locale: 'pt-BR' },
  { id: 'en', label: 'English', sub: 'United States', badge: 'EN', htmlLang: 'en', locale: 'en-US' },
  { id: 'es', label: 'Español', sub: 'España', badge: 'ES', htmlLang: 'es', locale: 'es-ES' }
];

let lang = 'pt';

export function getLang() { return lang; }
export function locale() { return langMeta(lang).locale; }
export function langMeta(id) { return LANGS.find((l) => l.id === id) || LANGS[0]; }

/* Aplica o idioma no documento e cacheia a escolha (evita idioma errado no boot). */
export function setLang(id) {
  const meta = langMeta(id);
  lang = DICTS[meta.id] ? meta.id : 'pt';
  document.documentElement.lang = langMeta(lang).htmlLang;
  try { localStorage.setItem(CACHE_KEY, lang); } catch (err) { /* armazenamento indisponível */ }
  return lang;
}
export function cachedLang() {
  try { return localStorage.getItem(CACHE_KEY) || 'pt'; } catch (err) { return 'pt'; }
}

function lookup(pt) {
  const dict = DICTS[lang];
  return dict && dict[pt] != null ? dict[pt] : pt;
}

/* Traduz um texto (chave em português) aplicando as variáveis {chave}. */
export function t(pt, vars) {
  let s = lookup(String(pt == null ? '' : pt));
  if (vars) {
    Object.entries(vars).forEach(([k, v]) => { s = s.split('{' + k + '}').join(String(v)); });
  }
  return s;
}

/* ---------- varredura do DOM ---------- */
const TEXT_ORIG = new WeakMap();   // nó de texto -> { orig: texto base (pt), last: última saída nossa }
const ATTR_ORIG = new WeakMap();   // elemento -> { atributo: { orig, last } }
const ATTRS = ['placeholder', 'title', 'alt', 'aria-label', 'label'];
const SKIP_TAGS = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, CODE: 1, TEXTAREA: 1 };

/* Se o app escreveu um valor novo desde a nossa última saída, o original passa a ser
   o texto atual (senão reescreveríamos o valor antigo por cima da atualização). */
function translateValue(store, current, apply) {
  const lead = /^\s*/.exec(current)[0];
  const trail = /\s*$/.exec(current)[0];
  if (store.last !== null && current !== store.last) store.orig = current;
  const next = lead + lookup(store.orig.trim()) + trail;
  if (next !== current) { apply(next); store.last = next; }
  else store.last = current;
}

function applyText(node) {
  const current = node.nodeValue;
  let store = TEXT_ORIG.get(node);
  if (!store) { store = { orig: current, last: null }; TEXT_ORIG.set(node, store); }
  translateValue(store, current, (next) => { node.nodeValue = next; });
}

function applyAttr(el, name) {
  const current = el.getAttribute(name);
  if (current == null) return;
  let holder = ATTR_ORIG.get(el);
  if (!holder) { holder = {}; ATTR_ORIG.set(el, holder); }
  let store = holder[name];
  if (!store) { store = { orig: current, last: null }; holder[name] = store; }
  translateValue(store, current, (next) => { el.setAttribute(name, next); });
}

export function translateStatic(root) {
  const scope = root || document.body;
  if (!scope || !scope.querySelectorAll) return;
  const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const parent = node.parentElement;
    if (!parent || SKIP_TAGS[parent.tagName]) continue;
    if (!node.nodeValue || !node.nodeValue.trim()) continue;
    applyText(node);
  }
  scope.querySelectorAll('*').forEach((el) => {
    if (SKIP_TAGS[el.tagName]) return;
    ATTRS.forEach((name) => { if (el.hasAttribute(name)) applyAttr(el, name); });
  });
}

let started = false;
/* Varredura inicial + observer: qualquer re-render é traduzido em seguida. */
export function startI18n() {
  translateStatic(document.body);
  if (started || typeof MutationObserver === 'undefined') return;
  started = true;
  let timer = 0;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => translateStatic(document.body), 60);
  };
  const obs = new MutationObserver(schedule);
  obs.observe(document.body, {
    subtree: true, childList: true, characterData: true,
    attributes: true, attributeFilter: ATTRS
  });
}
