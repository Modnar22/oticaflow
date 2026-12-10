/* Documentos e endereços brasileiros: CPF (validação e máscara), CEP (máscara e busca no ViaCEP). */

export const onlyDigits = (v) => String(v ?? '').replace(/\D/g, '');

export function isValidCpf(v) {
  const d = onlyDigits(v);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  for (const size of [9, 10]) {
    let sum = 0;
    for (let i = 0; i < size; i++) sum += Number(d[i]) * (size + 1 - i);
    if (((sum * 10) % 11) % 10 !== Number(d[size])) return false;
  }
  return true;
}

export function formatCpf(v) {
  const d = onlyDigits(v).slice(0, 11);
  return d.replace(/^(\d{3})(\d)/, '$1.$2').replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d{1,2})$/, '.$1-$2');
}

/* CPF para exibir em listas: só os 3 primeiros e os 2 últimos dígitos. */
export function maskCpf(v) {
  const d = onlyDigits(v);
  return d.length === 11 ? `${d.slice(0, 3)}.•••.•••-${d.slice(9)}` : '';
}

export function formatCep(v) {
  const d = onlyDigits(v).slice(0, 8);
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
}

/* Busca o endereço do CEP no ViaCEP (serviço público e gratuito). Só o CEP é enviado.
   Resolve { street, district, city, uf } ou null (CEP inexistente, sem internet ou demora > 5 s). */
export async function lookupCep(cep) {
  const d = onlyDigits(cep);
  if (d.length !== 8 || typeof fetch !== 'function') return null;
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 5000) : null;
  try {
    const res = await fetch(`https://viacep.com.br/ws/${d}/json/`, { signal: ctrl?.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!res.ok) return null;
    const j = await res.json();
    if (!j || j.erro) return null;
    return { street: j.logradouro || '', district: j.bairro || '', city: j.localidade || '', uf: j.uf || '' };
  } catch (_) {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/* Endereço em uma linha, para fichas e impressões. */
export function addressLine(c) {
  if (!c) return '';
  const first = [c.street, c.number].filter(Boolean).join(', ');
  const parts = [first, c.complement, c.district, [c.city, c.uf].filter(Boolean).join(' / '), c.cep ? `CEP ${formatCep(c.cep)}` : ''];
  return parts.filter(Boolean).join(' — ');
}

/* Idade a partir de AAAA-MM-DD (ou ''). */
export function ageFrom(iso, today = new Date()) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  let age = today.getFullYear() - y;
  if (today.getMonth() + 1 < m || (today.getMonth() + 1 === m && today.getDate() < d)) age--;
  return age >= 0 ? age : '';
}
