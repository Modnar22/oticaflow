/* Temas de cores predefinidos — paletas para personalizar o sistema por empresa.
   Cada tema harmoniza fundo, superfícies, texto (fonte) e cor primária.
   Fonte única da verdade: as variáveis CSS de cada tema vivem aqui e são aplicadas
   em <html> (estilos inline vencem qualquer stylesheet) + atributo data-theme.
   O id escolhido também é cacheado em localStorage para aplicar sem "piscar" no boot. */
const CACHE_KEY = 'oticaflow_theme';

export const THEMES = [
  {
    id: 'azul',
    name: 'Azul executivo',
    desc: 'Padrão do ÓticaFlow — neutro e corporativo',
    vars: {
      '--bg': '#f5f7fb', '--surface': '#ffffff', '--surface-2': '#f8fafc',
      '--line': '#e7ecf3', '--line-strong': '#d9e1ec',
      '--ink': '#0f172a', '--ink-2': '#334155', '--muted': '#475569', '--muted-2': '#5b6b80',
      '--primary': '#2563eb', '--primary-dark': '#1d4ed8', '--primary-soft': '#eff5ff',
      '--primary-2': '#06b6d4', '--primary-rgb': '37, 99, 235',
      '--sidebar': '#0b1220', '--sidebar-2': '#111c30'
    }
  },
  {
    id: 'verde',
    name: 'Verde esmeralda',
    desc: 'Saúde, visão e bem-estar',
    vars: {
      '--bg': '#f3faf6', '--surface': '#ffffff', '--surface-2': '#f7fbf9',
      '--line': '#e2f0e9', '--line-strong': '#cfe6dc',
      '--ink': '#0e1f19', '--ink-2': '#2c4a40', '--muted': '#3f5a50', '--muted-2': '#557268',
      '--primary': '#059669', '--primary-dark': '#047857', '--primary-soft': '#ecfdf5',
      '--primary-2': '#14b8a6', '--primary-rgb': '5, 150, 105',
      '--sidebar': '#0a1f18', '--sidebar-2': '#103025'
    }
  },
  {
    id: 'vinho',
    name: 'Vinho',
    desc: 'Clássico, elegante e sofisticado',
    vars: {
      '--bg': '#fdf6f7', '--surface': '#ffffff', '--surface-2': '#fdf9fa',
      '--line': '#f6e8eb', '--line-strong': '#eed4da',
      '--ink': '#2a1017', '--ink-2': '#4c2733', '--muted': '#694853', '--muted-2': '#83626c',
      '--primary': '#9f1239', '--primary-dark': '#881337', '--primary-soft': '#fff1f3',
      '--primary-2': '#e11d48', '--primary-rgb': '159, 18, 57',
      '--sidebar': '#2a0b14', '--sidebar-2': '#3b101d'
    }
  },
  {
    id: 'ambar',
    name: 'Âmbar',
    desc: 'Quente, acolhedor e premium',
    vars: {
      '--bg': '#fffbf2', '--surface': '#ffffff', '--surface-2': '#fdfaf3',
      '--line': '#f6ead6', '--line-strong': '#eeddc0',
      '--ink': '#2c1e0c', '--ink-2': '#4d3a1e', '--muted': '#64502f', '--muted-2': '#7d6845',
      '--primary': '#b45309', '--primary-dark': '#92400e', '--primary-soft': '#fffbeb',
      '--primary-2': '#f59e0b', '--primary-rgb': '180, 83, 9',
      '--sidebar': '#261a08', '--sidebar-2': '#36250d'
    }
  },
  {
    id: 'roxo',
    name: 'Violeta',
    desc: 'Moderno, criativo e marcante',
    vars: {
      '--bg': '#f8f7fd', '--surface': '#ffffff', '--surface-2': '#faf9fe',
      '--line': '#ece9f7', '--line-strong': '#ded9ef',
      '--ink': '#1f1736', '--ink-2': '#413765', '--muted': '#4f4670', '--muted-2': '#675e89',
      '--primary': '#7c3aed', '--primary-dark': '#6d28d9', '--primary-soft': '#f5f3ff',
      '--primary-2': '#a78bfa', '--primary-rgb': '124, 58, 237',
      '--sidebar': '#160f30', '--sidebar-2': '#211845'
    }
  },
  {
    id: 'grafite',
    name: 'Grafite',
    desc: 'Sóbrio e monocromático',
    vars: {
      '--bg': '#f6f7f9', '--surface': '#ffffff', '--surface-2': '#f7f8fa',
      '--line': '#e9eaee', '--line-strong': '#dadee3',
      '--ink': '#171a1f', '--ink-2': '#3b424b', '--muted': '#4a5059', '--muted-2': '#636a74',
      '--primary': '#334155', '--primary-dark': '#1e293b', '--primary-soft': '#f1f5f9',
      '--primary-2': '#64748b', '--primary-rgb': '51, 65, 85',
      '--sidebar': '#111316', '--sidebar-2': '#1b1e22'
    }
  }
];

export function themeById(id) { return THEMES.find((t) => t.id === id) || THEMES[0]; }
export function currentThemeId() { return document.documentElement.dataset.theme || 'azul'; }

/* Aplica o tema no documento e cacheia a escolha (evita tema errado no boot). */
export function applyTheme(id) {
  const t = themeById(id);
  const el = document.documentElement;
  Object.entries(t.vars).forEach(([name, value]) => el.style.setProperty(name, value));
  el.dataset.theme = t.id;
  try { localStorage.setItem(CACHE_KEY, t.id); } catch (err) { /* armazenamento indisponível */ }
  return t.id;
}

/* Tema cacheado deste navegador (lido antes do estado carregar). */
export function cachedTheme() {
  try { return localStorage.getItem(CACHE_KEY) || 'azul'; } catch (err) { return 'azul'; }
}

/* Cor resolvida do tema ativo (para gráficos em SVG, que não usam var() em atributos). */
export function themeColor(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
