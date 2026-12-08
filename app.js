/* =========================================================
   ÓticaFlow — application logic (demo data + interactions)
   ========================================================= */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- Date helpers ---------- */
const DAY = 86400000;
const today = new Date(); today.setHours(12, 0, 0, 0);
function addDays(n, base = today) { const d = new Date(base); d.setDate(d.getDate() + n); return d; }
function iso(d) { const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; }
function fromIso(s) { return new Date(String(s) + 'T12:00:00'); }
function shiftIso(s, n) { return iso(addDays(n, fromIso(s))); }
function diffDays(s) { return Math.round((fromIso(s) - today) / DAY); }
function fmt(s) { return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short' }).format(fromIso(s)).replace('.', ''); }
function fmtFull(s) { return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' }).format(fromIso(s)); }
function relLabel(s) { const n = diffDays(s); if (n === 0) return 'Hoje'; if (n === 1) return 'Amanhã'; if (n > 1) return `Em ${n} dias`; if (n === -1) return 'Ontem'; return `Atrasado ${Math.abs(n)}d`; }
function money(v) { return 'R$ ' + v.toLocaleString('pt-BR'); }

/* ---------- Seed data ---------- */
const avatarTones = ['avatar-blue', 'avatar-violet', 'avatar-teal', 'avatar-amber', 'avatar-rose'];
function initials(name) { return name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase(); }
function toneFor(i) { return avatarTones[i % avatarTones.length]; }

function seedClients() {
  const rows = [
    ['Mariana Costa', '(11) 98877-1234', 'São Paulo, SP', 'Lentes de contato', 'Acuvue Oasys 6 meses', -170, 47, 64, -163, 'whatsapp'],
    ['Rafael Mendes', '(21) 99741-8820', 'Rio de Janeiro, RJ', 'Óculos de grau', 'Titânio + progressivas', -360, null, -2, -353, 'sms'],
    ['Camila Ferreira', '(11) 98120-4477', 'São Paulo, SP', 'Lentes de contato', 'Biofinity 6 meses', -160, 52, 90, -153, 'whatsapp'],
    ['João Paulo Alves', '(11) 98765-0091', 'São Paulo, SP', 'Óculos de sol', 'Wayfarer polarizada', -45, null, 300, -38, 'whatsapp'],
    ['Beatriz Lima', '(31) 99188-2043', 'Belo Horizonte, MG', 'Lentes de contato', 'Acuvue Vita', -178, 40, 31, -171, 'whatsapp'],
    ['Lucas Souza', '(11) 98444-1122', 'São Paulo, SP', 'Óculos de grau', 'Armação nórdica + anti-reflexo', -200, null, 12, -193, 'sms'],
    ['Fernanda Rocha', '(41) 99633-7710', 'Curitiba, PR', 'Lentes de contato', 'Dailies Total 1', -25, 150, 200, -18, 'whatsapp'],
    ['Gustavo Martins', '(11) 99001-3388', 'São Paulo, SP', 'Óculos de grau', 'Metal leve + lentes digitais', -120, null, 45, -113, 'whatsapp']
  ];
  return rows.map((r, i) => ({
    id: 'c' + (i + 1), name: r[0], phone: r[1], city: r[2], type: r[3], product: r[4],
    purchaseDate: iso(addDays(r[5])), lensEnd: r[6] !== null ? iso(addDays(r[6])) : '',
    rxExpiry: iso(addDays(r[7])), deliveryDate: iso(addDays(r[8])), channel: r[9], tone: toneFor(i)
  }));
}

function seedAlerts() {
  return [
    { id: 'a1', clientId: 'c1', message: 'O grau novo está me incomodando um pouco — sinto dor de cabeça.', ago: 'há 18 min', priority: 'alta' },
    { id: 'a2', clientId: 'c2', message: 'A haste do meu óculos ficou torta de novo.', ago: 'há 46 min', priority: 'alta' },
    { id: 'a3', clientId: 'c5', message: 'As lentes estão secando rápido demais. Trocaram o modelo?', ago: 'há 1h 12min', priority: 'media' }
  ];
}

const seedAutomations = [
  { id: 'repurchase', title: 'Reposição de lentes', desc: 'Avisa 30 dias antes de o ciclo acabar e oferece a reposição com um clique.', icon: 'i-refresh', tone: 'blue', trigger: '30 dias antes do fim', steps: ['Ciclo terminando', 'SMS / WhatsApp', 'Link 1 clique', 'Nova compra'], result: 'R$ 9.820 recuperados', on: true },
  { id: 'rx', title: 'Renovação de receita', desc: 'Lembra o cliente 30 dias antes do vencimento e agenda o novo exame.', icon: 'i-calendar', tone: 'cyan', trigger: '30 dias antes do vencimento', steps: ['Receita vencendo', 'Mensagem', 'Agendamento', 'Exame feito'], result: 'R$ 5.140 recuperados', on: true },
  { id: 'checkin', title: 'Check-in de adaptação', desc: 'Pergunta como foi a adaptação ao novo grau 7 dias após a entrega.', icon: 'i-alert', tone: 'red', trigger: '7 dias após a entrega', steps: ['Entrega', 'Pergunta', 'Resposta', 'Alerta ou indicação'], result: 'R$ 4.280 em estornos evitados', on: true },
  { id: 'spa', title: 'Spa dos Óculos', desc: 'Convida para limpeza ultrassônica, ajuste e troca de plaquetas grátis.', icon: 'i-sparkles', tone: 'green', trigger: 'A cada 4 ou 6 meses', steps: ['4–6 meses', 'Convite', 'Visita à loja', 'Oportunidade de venda'], result: 'R$ 7.310 em vendas extras', on: true },
  { id: 'referral', title: 'Gatilho de indicação', desc: 'Após elogio, dispara avaliação no Google e cupom para indicar alguém.', icon: 'i-gift', tone: 'violet', trigger: 'Após resposta positiva', steps: ['Check-in positivo', 'Google Review', 'Cupom', 'Novo cliente'], result: '327 avaliações 5★', on: true }
];

const seedTemplates = [
  { id: 'repurchase', name: 'Reposição de lentes', automation: 'reposicao', channel: 'whatsapp', body: 'Olá, {{nome}}! Tudo bem?\n\nSuas lentes {{produto}} chegam ao fim em {{data}}. Quer garantir o seu kit sem ficar sem? É só clicar abaixo que separamos tudo para você.', links: [{ label: 'Pedir reposição em 1 clique', url: 'oticsflow.com/r/repo' }] },
  { id: 'rx', name: 'Renovação de receita', automation: 'renovacao', channel: 'whatsapp', body: 'Olá, {{nome}}!\n\nSua receita vence em {{data}}. Já podemos agendar seu novo exame de vista com a nossa equipe. Escolha o melhor horário:', links: [{ label: 'Reagendar exame', url: 'oticsflow.com/r/exame' }] },
  { id: 'checkin', name: 'Check-in de 7 dias', automation: 'checkin', channel: 'whatsapp', body: 'Oi, {{nome}}! Já se passaram 7 dias desde que você retirou seu {{produto}}.\n\nComo está se adaptando ao novo grau? Responda com 😊 se estiver ótimo ou 😕 se algo incomodou —nós queremos saber antes de qualquer coisa.', links: [{ label: 'Falar com a ótica', url: 'oticsflow.com/r/atendimento' }] },
  { id: 'spa', name: 'Convite Spa dos Óculos', automation: 'spa', channel: 'whatsapp', body: 'Oi, {{nome}}! Que tal um Spa dos Óculos? ✨\n\nLimpeza ultrassônica, ajuste de hastes e plaquetas novas — por nossa conta. Reserve seu horário:', links: [{ label: 'Agendar meu Spa grátis', url: 'oticsflow.com/r/spa' }] },
  { id: 'referral', name: 'Indicação + Google', automation: 'indicacao', channel: 'whatsapp', body: '{{nome}}, que bom que você gostou! ⭐\n\nAvalie a Ótica Flow no Google e presenteie um amigo com R$ 80 OFF na primeira compra dele.', links: [{ label: 'Avaliar no Google', url: 'oticsflow.com/r/google' }, { label: 'Pegar meu cupom', url: 'oticsflow.com/r/cupom' }] }
];
function allTemplates() { return [...seedTemplates, ...(state?.customTemplates || [])]; }
function currentBrand() { return state?.brand?.name || 'ÓticaFlow'; }

const seedDispatches = [
  { id: 'd1', client: 'Mariana Costa', automation: 'Reposição de lentes', channel: 'WhatsApp', when: '09:42', result: 'Respondido', revenue: 'R$ 142' },
  { id: 'd2', client: 'Rafael Mendes', automation: 'Check-in 7 dias', channel: 'SMS', when: '09:10', result: 'Alerta criado', revenue: '—' },
  { id: 'd3', client: 'Beatriz Lima', automation: 'Renovação de receita', channel: 'WhatsApp', when: '08:36', result: 'Agendado', revenue: 'R$ 189' },
  { id: 'd4', client: 'Camila Ferreira', automation: 'Spa dos Óculos', channel: 'WhatsApp', when: 'Ontem, 17:20', result: 'Clicou', revenue: 'R$ 260' },
  { id: 'd5', client: 'Gustavo Martins', automation: 'Indicação + Google', channel: 'WhatsApp', when: 'Ontem, 15:04', result: 'Avaliou 5★', revenue: 'R$ 320' },
  { id: 'd6', client: 'Lucas Souza', automation: 'Reposição de lentes', channel: 'SMS', when: 'Ontem, 11:15', result: 'Entregue', revenue: '—' }
];

const spaSeed = [
  { id: 's1', time: '09:00', name: 'Camila Ferreira', detail: 'Limpeza + ajuste de hastes', status: 'Confirmado' },
  { id: 's2', time: '10:30', name: 'Gustavo Martins', detail: 'Troca de plaquetas', status: 'Confirmado' },
  { id: 's3', time: '14:00', name: 'João Paulo Alves', detail: 'Limpeza ultrassônica', status: 'Confirmado' },
  { id: 's4', time: '16:30', name: 'Fernanda Rocha', detail: 'Ajuste + limpeza', status: 'A confirmar' }
];

const positiveSeed = [
  { name: 'Gustavo Martins', product: 'Metal leve + lentes digitais', when: 'há 2 horas', action: 'Avaliou 5★ e gerou cupom' },
  { name: 'João Paulo Alves', product: 'Wayfarer polarizada', when: 'ontem', action: 'Avaliou 5★ no Google' },
  { name: 'Fernanda Rocha', product: 'Dailies Total 1', when: 'há 2 dias', action: 'Indicou uma amiga' }
];

const carouselItems = [
  { img: 'assets/frames-duo.jpg', tag: 'MAIS VENDIDO', name: 'Armação Metallic Duo', meta: 'Unissex • Titânio', price: 'R$ 489', product: 'Óculos de grau' },
  { img: 'assets/sunglasses.jpg', tag: 'NOVA COLEÇÃO', name: 'Solar Class Polarizada', meta: 'UV400 • Unissex', price: 'R$ 629', product: 'Óculos de sol' },
  { img: 'assets/contact-lenses.jpg', tag: 'ASSINATURA', name: 'Kit Lentes 6 Meses', meta: 'Acuvue Oasys • 3 un.', price: 'R$ 238', product: 'Lentes de contato' },
  { img: 'assets/frames-metal.jpg', tag: 'PREMIUM', name: 'Armação Rose Gold', meta: 'Metal leve • Feminino', price: 'R$ 559', product: 'Óculos de grau' },
  { img: 'assets/contact-care.jpg', tag: 'CUIDADOS', name: 'Kit Solução + Estojo', meta: 'Higiene diária', price: 'R$ 89', product: 'Lentes de contato' },
  { img: 'assets/display.jpg', tag: 'NA LOJA', name: 'Coleção Essencial', meta: 'Mais de 200 modelos', price: 'A partir de R$ 329', product: 'Óculos de grau' }
];

const productRows = [
  ['Acuvue Oasys 6 meses', 'Lentes de contato', '148', '44%', 'R$ 7.420'],
  ['Armação Titânio + progressivas', 'Óculos de grau', '92', '36%', 'R$ 5.180'],
  ['Biofinity 6 meses', 'Lentes de contato', '74', '41%', 'R$ 3.260'],
  ['Wayfarer polarizada', 'Óculos de sol', '61', '29%', 'R$ 2.140'],
  ['Kit solução + estojo', 'Cuidados', '43', '52%', 'R$ 740']
];

const referralRows = [
  ['Gustavo Martins', 'Marina Martins', '08/12/2026', 'Resgatado', 'R$ 549'],
  ['Fernanda Rocha', 'Aline Rocha', '06/12/2026', 'Resgatado', 'R$ 469'],
  ['João Paulo Alves', 'Diego Alves', '03/12/2026', 'Cupom enviado', '—'],
  ['Camila Ferreira', 'Sofia Ferreira', '29/11/2026', 'Resgatado', 'R$ 629']
];

/* ---------- State + persistence ---------- */
const STORAGE_KEY = 'oticaflow_state_v1';
function loadState() {
  const fresh = {
    clients: seedClients(), alerts: seedAlerts(), automations: seedAutomations,
    dispatches: seedDispatches, spa: spaSeed, sent: 342, revenue: 18740,
    customTemplates: [], brand: { name: 'ÓticaFlow', logo: '' }
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fresh;
    const saved = JSON.parse(raw);
    return {
      ...fresh, ...saved,
      brand: { ...fresh.brand, ...(saved.brand || {}) },
      customTemplates: saved.customTemplates || [],
      automations: fresh.automations.map((a) => ({ ...a, on: saved.automations?.find((x) => x.id === a.id)?.on ?? a.on }))
    };
  } catch (_) { return fresh; }
}
let state = loadState();
function saveState() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (_) { /* file:// storage may be unavailable */ }
}

/* ---------- Generic UI helpers ---------- */
function toast(msg, type = 'success') {
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.innerHTML = `<span class="toast-icon"><svg class="icon"><use href="#i-${type === 'error' ? 'x' : type === 'info' ? 'info' : 'check'}"></use></svg></span><span>${esc(msg)}</span>`;
  $('#toasts').appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transform = 'translateX(20px)'; el.style.transition = '.25s'; setTimeout(() => el.remove(), 260); }, 3600);
}
function openModal(id) { $('#modalBackdrop').classList.add('open'); $$('.modal').forEach((m) => m.classList.remove('open')); $('#' + id).classList.add('open'); }
function closeModal() { $('#modalBackdrop').classList.remove('open'); $$('.modal').forEach((m) => m.classList.remove('open')); }
function switchView(view) {
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + view));
  $$('.nav-item').forEach((n) => n.classList.toggle('active', n.dataset.view === view));
  const labels = { dashboard: 'Visão geral', clients: 'Clientes', automations: 'Automações', alerts: 'Alertas de atendimento', spa: 'Spa dos Óculos', referrals: 'Indicações', reports: 'Relatórios', settings: 'Configurações' };
  $('#crumb').textContent = labels[view] || 'Visão geral';
  $('#sidebar').classList.remove('open'); $('#sidebarOverlay').classList.remove('show');
  if (location.hash.slice(1) !== view) history.replaceState(null, '', '#' + view);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => toast('Copiado para a área de transferência')).catch(() => fallbackCopy(text));
  } else fallbackCopy(text);
}
function fallbackCopy(text) {
  const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); toast('Copiado para a área de transferência'); } catch (_) { toast('Não foi possível copiar', 'error'); }
  ta.remove();
}

/* ---------- Client computations ---------- */
function clientEvents(c) {
  const out = [];
  if (c.lensEnd) out.push({ type: 'Reposição de lentes', date: shiftIso(c.lensEnd, -30), icon: 'i-refresh', tone: 'blue' });
  if (c.rxExpiry) out.push({ type: 'Renovação de receita', date: shiftIso(c.rxExpiry, -30), icon: 'i-calendar', tone: 'cyan' });
  if (c.deliveryDate) out.push({ type: 'Check-in de adaptação', date: shiftIso(c.deliveryDate, 7), icon: 'i-message', tone: 'violet' });
  return out;
}
function nextEvent(c) {
  const evs = clientEvents(c).sort((a, b) => a.date.localeCompare(b.date));
  return evs.find((e) => diffDays(e.date) >= 0) || evs[evs.length - 1] || null;
}
function clientStatus(c) {
  if (state.alerts.some((a) => a.clientId === c.id)) return { key: 'attention', label: 'Atenção', cls: 'badge-danger' };
  const ev = nextEvent(c);
  if (ev && diffDays(ev.date) <= 14) return { key: 'soon', label: 'Agendar', cls: 'badge-warn' };
  return { key: 'ok', label: 'Em dia', cls: 'badge-success' };
}
function findClient(id) { return state.clients.find((c) => c.id === id); }

/* ---------- Render: dashboard ---------- */
function renderKpis() {
  $('#kpiRecovered').textContent = money(state.revenue);
  $('#kpiSent').textContent = String(state.sent);
  $('#kpiRisk').textContent = String(state.alerts.length);
  $('#navAlertsCount').textContent = String(state.alerts.length);
  $('#navClientsCount').textContent = String(state.clients.length);
  $('#alertOpenCount').textContent = String(state.alerts.length);
  $('#alertBadge').textContent = String(state.alerts.length);
  const active = state.automations.filter((a) => a.on).length;
  $('#autoStatus').textContent = active + ' ativas';
  $('#sideCardText').textContent = `${active} automações ativas monitorando ${(3482).toLocaleString('pt-BR')} clientes.`;
  $('#sideCardFoot').textContent = `${Math.min(99, Math.round(state.sent / 500 * 100))}% do limite de disparos do mês`;
  $('#sideCardProgress').style.width = Math.min(98, Math.round(state.sent / 500 * 100)) + '%';
}

function brandMarkup() {
  return state.brand.logo ? `<img src="${esc(state.brand.logo)}" alt="Logotipo" />` : '<svg class="icon"><use href="#i-eye"></use></svg>';
}
function applyBrand() {
  const name = currentBrand();
  const parts = name.trim().split(/\s+/);
  const last = parts.pop() || 'ÓticaFlow';
  const rest = parts.join(' ');
  $('#brandMark').innerHTML = brandMarkup();
  $('#brandWordmark').innerHTML = `${esc(rest)}${rest ? ' ' : ''}<span>${esc(last)}</span>`;
  $('#brandCrumb').textContent = name;
  $('#couponBrand').textContent = name;
  $('#previewMark').innerHTML = brandMarkup();
  $('#previewName').textContent = name;
  document.title = `${name} — Gestão inteligente para óticas`;
  if ($('#phoneTitle')) $('#phoneTitle').textContent = name;
}
function renderSettings() {
  $('#brandNameInput').value = currentBrand();
  $('#logoPreviewWrap').innerHTML = state.brand.logo
    ? `<img src="${esc(state.brand.logo)}" alt="Prévia da logo" />`
    : '<svg class="icon"><use href="#i-upload"></use></svg>';
}

function renderBars(range = '8 semanas') {
  const data = range === '8 semanas'
    ? [980, 1420, 1180, 1860, 1640, 2280, 2050, 2740]
    : [420, 560, 480, 720, 610, 880, 940, 1210];
  const labels = range === '8 semanas' ? ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8'] : ['01', '05', '09', '13', '17', '21', '25', '30'];
  const max = Math.max(...data);
  $('#barsChart').innerHTML = data.map((v, i) => `<div class="bar-col"><div class="bar ${i === data.length - 1 ? 'current' : ''}" style="height:${Math.round(v / max * 100)}%" title="${money(v)}"></div><span class="bar-label">${labels[i]}</span></div>`).join('');
}

function renderFunnel() {
  const rows = [
    ['Lembretes entregues', 342, 100, '#3b82f6'],
    ['Mensagens lidas', 281, 82, '#06b6d4'],
    ['Cliques no link', 169, 49, '#8b5cf6'],
    ['Agendamentos', 132, 39, '#10b981']
  ];
  $('#funnel').innerHTML = rows.map(([label, value, pct, color]) => `<div class="funnel-row"><div class="funnel-row-top"><span>${label}</span><b>${value}</b></div><div class="funnel-bar"><span style="width:${pct}%;background:linear-gradient(90deg,${color}99,${color})"></span></div></div>`).join('');
}

function renderAreaChart() {
  const values = [980, 1420, 1180, 1860, 1640, 2280, 2050, 2740];
  const max = 3000, w = 600, h = 190, pad = 12;
  const pts = values.map((v, i) => [pad + i * (w - pad * 2) / (values.length - 1), h - pad - (v / max) * (h - pad * 2)]);
  const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  const area = line + ` L${w - pad} ${h} L${pad} ${h} Z`;
  $('#areaChart').innerHTML = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><defs><linearGradient id="areaGrad" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#3b82f6" stop-opacity=".28"/><stop offset="100%" stop-color="#3b82f6" stop-opacity="0"/></linearGradient></defs>
    ${[0.25, 0.5, 0.75].map((f) => `<line x1="${pad}" x2="${w - pad}" y1="${h * f}" y2="${h * f}" stroke="#e8eef6" stroke-dasharray="4 4"/>`).join('')}
    <path d="${area}" fill="url(#areaGrad)"/><path d="${line}" fill="none" stroke="#2563eb" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
    ${pts.map((p, i) => `<circle cx="${p[0]}" cy="${p[1]}" r="3.5" fill="#fff" stroke="#2563eb" stroke-width="2"><title>${money(values[i])}</title></circle>`).join('')}
    </svg>`;
}

function renderTimeline() {
  const events = [];
  state.clients.forEach((c) => clientEvents(c).forEach((e) => events.push({ ...e, client: c.name, days: diffDays(e.date) })));
  const upcoming = events.filter((e) => e.days >= -3 && e.days <= 70).sort((a, b) => a.days - b.days).slice(0, 5);
  $('#nextReminders').innerHTML = upcoming.map((e) => {
    const title = e.days < 0 ? `${e.type} — atrasado` : e.type;
    return `<div class="timeline-item"><span class="timeline-dot ${e.tone}"><svg class="icon"><use href="#${e.icon}"></use></svg></span><div class="timeline-body"><strong>${esc(title)}</strong><p>${esc(e.client)} • ${fmt(e.date)}</p><small>${e.days < 0 ? 'Disparo pendente' : 'Disparo automático agendado'}</small></div><span class="timeline-time">${relLabel(e.date)}</span></div>`;
  }).join('') || '<p style="padding:10px 0;color:var(--muted);font-size:11px">Nenhum disparo próximo.</p>';
}

function renderDashAlerts() {
  $('#dashAlerts').innerHTML = state.alerts.slice(0, 3).map((a) => {
    const c = findClient(a.clientId);
    return `<div class="alert-mini"><div class="avatar avatar-rose">${esc(initials(c?.name || '?'))}</div><div class="alert-mini-body"><strong>${esc(c?.name || 'Cliente')}</strong><p>“${esc(a.message)}”</p><small>${esc(a.ago)} • check-in 7 dias</small></div><button data-call="${a.id}">Ligar</button></div>`;
  }).join('') || '<div style="padding:14px;color:#047857;background:var(--green-soft);border-radius:10px;font-size:11px;font-weight:700">Nenhum alerta em aberto. Tudo em dia! 🎉</div>';
}

/* ---------- Render: clients ---------- */
function renderClients() {
  const q = ($('#clientSearch')?.value || '').toLowerCase().trim();
  const filter = $('#clientFilter')?.value || 'all';
  const list = state.clients.filter((c) => {
    const match = !q || c.name.toLowerCase().includes(q) || c.product.toLowerCase().includes(q) || c.phone.includes(q);
    const st = clientStatus(c).key;
    return match && (filter === 'all' || st === filter);
  });
  $('#clientsBody').innerHTML = list.map((c) => {
    const st = clientStatus(c), ev = nextEvent(c);
    const due = ev ? `<span class="reminder-date ${diffDays(ev.date) <= 0 ? 'late' : diffDays(ev.date) <= 7 ? 'soon' : ''}">${fmt(ev.date)}</span><small style="display:block;color:var(--muted-2)">${esc(ev.type)} • ${relLabel(ev.date)}</small>` : '—';
    return `<tr data-client="${c.id}" style="cursor:pointer">
      <td><div class="client-cell"><div class="avatar ${c.tone}">${esc(initials(c.name))}</div><div><strong>${esc(c.name)}</strong><small>${esc(c.city || '—')} • ${esc(c.channel === 'whatsapp' ? 'WhatsApp' : 'SMS')}</small></div></div></td>
      <td><strong style="color:var(--ink);font-size:11px">${esc(c.product)}</strong><small style="display:block;color:var(--muted);font-size:10px">${esc(c.type)}</small></td>
      <td>${fmt(c.purchaseDate)}</td><td>${fmt(c.rxExpiry)}</td><td>${due}</td>
      <td><span class="badge ${st.cls}">${st.label}</span></td>
      <td><button class="row-action" title="Ver detalhes"><svg class="icon"><use href="#i-chevron-right"></use></svg></button></td></tr>`;
  }).join('') || '<tr class="empty-row"><td colspan="7">Nenhum cliente encontrado com esses filtros.</td></tr>';
  $('#tableCount').textContent = list.length + (list.length === 1 ? ' cliente' : ' clientes');
  $('#statTotal').textContent = state.clients.length;
  $('#statLenses').textContent = state.clients.filter((c) => c.type === 'Lentes de contato').length;
  $('#statRx').textContent = state.clients.filter((c) => { const n = diffDays(shiftIso(c.rxExpiry, -30)); return n >= 0 && n <= 30; }).length;
  $('#statWa').textContent = state.clients.filter((c) => c.channel === 'whatsapp').length;
  renderKpis();
}

function openClientDetail(id) {
  const c = findClient(id); if (!c) return;
  $('#detailName').textContent = c.name;
  $('#detailSub').textContent = `${c.product} • ${c.city || '—'}`;
  const ev = nextEvent(c);
  const boxes = [
    ['Produto', c.product], ['Data da compra', fmtFull(c.purchaseDate)], ['Validade da receita', fmtFull(c.rxExpiry)],
    ['Fim do ciclo das lentes', c.lensEnd ? fmtFull(c.lensEnd) : 'Não aplicável'], ['Canal preferido', c.channel === 'whatsapp' ? 'WhatsApp' : 'SMS (EUA)'], ['Telefone', c.phone]
  ];
  $('#detailGrid').innerHTML = boxes.map(([label, value]) => `<div class="detail-box"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`).join('');
  const items = [
    { icon: 'i-check-circle', tone: 'green', title: 'Compra registrada', sub: fmtFull(c.purchaseDate), time: 'Concluído' },
    { icon: 'i-message', tone: 'violet', title: 'Check-in de adaptação (7 dias)', sub: 'Disparado automaticamente após a entrega', time: fmt(shiftIso(c.deliveryDate, 7)) },
    { icon: 'i-refresh', tone: 'blue', title: ev ? ev.type : 'Próxima compra', sub: ev ? 'Lembrete automático agendado' : 'Sem lembrete pendente', time: ev ? relLabel(ev.date) : '—' },
    { icon: 'i-gift', tone: 'violet', title: 'Oportunidade de indicação', sub: 'Disparada após avaliação positiva', time: 'A seguir' }
  ];
  $('#detailTimeline').innerHTML = items.map((i) => `<div class="timeline-item"><span class="timeline-dot ${i.tone}"><svg class="icon"><use href="#${i.icon}"></use></svg></span><div class="timeline-body"><strong>${esc(i.title)}</strong><p>${esc(i.sub)}</p></div><span class="timeline-time">${esc(i.time)}</span></div>`).join('');
  $('#detailSend').dataset.clientId = id;
  openModal('detailModal');
}

/* ---------- Render: automations & simulator ---------- */
function renderAutomations() {
  $('#automationGrid').innerHTML = state.automations.map((a) => `<div class="card auto-card ${a.on ? '' : 'off'}">
    <div class="auto-top"><span class="auto-icon ${a.tone}"><svg class="icon"><use href="#${a.icon}"></use></svg></span><button class="toggle ${a.on ? 'on' : ''}" data-toggle="${a.id}" aria-label="Ativar ou pausar"></button></div>
    <h3>${esc(a.title)}</h3><p>${esc(a.desc)}</p>
    <div class="auto-steps">${a.steps.map((s, i) => `${i ? '<span class="auto-step-arrow">›</span>' : ''}<span class="auto-step">${esc(s)}</span>`).join('')}</div>
    <div class="auto-foot"><span>Gatilho: <strong>${esc(a.trigger)}</strong></span><span class="badge badge-success" style="font-size:9px">${esc(a.result)}</span></div>
  </div>`).join('');
  $$('[data-toggle]').forEach((btn) => btn.addEventListener('click', () => {
    const a = state.automations.find((x) => x.id === btn.dataset.toggle);
    a.on = !a.on; saveState(); renderAutomations(); renderKpis();
    toast(`${a.title} ${a.on ? 'ativada' : 'pausada'}`, a.on ? 'success' : 'info');
  }));
}

function renderSimulator() {
  const tSel = $('#simTemplate'), cSel = $('#simClient');
  const oldT = tSel.value, oldC = cSel.value;
  const tpls = allTemplates();
  const options = (list) => list.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
  tSel.innerHTML = `<optgroup label="Padrão">${options(seedTemplates)}</optgroup>` +
    (state.customTemplates.length ? `<optgroup label="Personalizados">${options(state.customTemplates)}</optgroup>` : '');
  cSel.innerHTML = state.clients.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
  if (oldT && tpls.some((t) => t.id === oldT)) tSel.value = oldT;
  if (oldC && state.clients.some((c) => c.id === oldC)) cSel.value = oldC;
  renderPreview();
}

function renderPreview() {
  const tpls = allTemplates();
  const t = tpls.find((x) => x.id === $('#simTemplate').value) || tpls[0];
  const c = findClient($('#simClient').value) || state.clients[0];
  const channel = $('#simChannel .active')?.dataset.channel || 'whatsapp';
  const phone = $('#phoneMock');
  phone.classList.toggle('sms', channel === 'sms');
  $('#phoneTitle').textContent = currentBrand();
  $('#phoneStatus').textContent = channel === 'whatsapp' ? 'online • WhatsApp' : 'SMS • +55 11 4000-2200';
  const body = t.body.replaceAll('{{nome}}', c?.name.split(' ')[0] || ' cliente')
    .replaceAll('{{produto}}', c?.product || 'seu produto')
    .replaceAll('{{data}}', c?.lensEnd ? fmtFull(c.lensEnd) : c?.rxExpiry ? fmtFull(c.rxExpiry) : 'em breve')
    .replaceAll('Ótica Flow', currentBrand());
  const links = t.links.map((l) => `<a class="bubble-link" href="#" onclick="return false">${esc(l.label)}</a>`).join('');
  $('#phoneScreen').innerHTML = `<div class="bubble in">Oi! Tudo bem?<span class="bubble-meta">10:12</span></div>
    <div class="bubble out">${esc(body)}${links}<span class="bubble-meta">10:14 ✓✓</span></div>
    <div class="bubble in" style="opacity:.7">${t.id === 'checkin' ? 'Estou ótimo, obrigada! 😊' : 'Perfeito, obrigada!'}<span class="bubble-meta">10:16</span></div>`;
  $('#phoneScreen').scrollTop = $('#phoneScreen').scrollHeight;
}

function renderDispatches() {
  $('#dispatchBody').innerHTML = state.dispatches.map((d) => `<tr>
    <td><strong style="color:var(--ink)">${esc(d.client)}</strong></td><td>${esc(d.automation)}</td>
    <td>${d.channel === 'WhatsApp' ? '<span class="badge badge-success">WhatsApp</span>' : '<span class="badge badge-info">SMS</span>'}</td>
    <td>${esc(d.when)}</td><td>${esc(d.result)}</td><td><strong style="color:var(--ink)">${esc(d.revenue)}</strong></td></tr>`).join('');
  $('#dispatchCount').textContent = state.dispatches.length + ' disparos registrados';
}

/* ---------- Render: alerts, spa, referrals, reports ---------- */
function renderAlerts() {
  $('#alertsList').innerHTML = state.alerts.map((a) => {
    const c = findClient(a.clientId);
    return `<div class="alert-card"><div class="alert-card-head"><div class="avatar avatar-rose">${esc(initials(c?.name || '?'))}</div><div><strong>${esc(c?.name || 'Cliente')}</strong><small>${esc(c?.product || '')} • check-in de 7 dias</small></div><span class="badge badge-danger">${a.priority === 'alta' ? 'URGENTE' : 'ATENÇÃO'}</span></div>
      <div class="alert-quote">“${esc(a.message)}”</div>
      <div class="alert-card-foot"><small>Recebido ${esc(a.ago)} • ${c?.phone || ''}</small><div class="alert-actions"><button class="btn-resolve" data-resolve="${a.id}">Resolver</button><button class="btn-call" data-call="${a.id}"><svg class="icon"><use href="#i-phone"></use></svg> Ligar</button></div></div></div>`;
  }).join('') || '<div class="alerts-empty">Todos os alertas foram tratados. Excelente trabalho! 🎉</div>';
  $('#positiveList').innerHTML = positiveSeed.map((p) => `<div class="positive-item"><div class="avatar ${toneFor(positiveSeed.indexOf(p))}">${esc(initials(p.name))}</div><div><strong>${esc(p.name)}</strong><p>${esc(p.product)} • ${esc(p.when)}</p></div><span class="badge badge-success"><svg class="icon"><use href="#i-check"></use></svg> ${esc(p.action)}</span></div>`).join('');
  renderKpis(); renderDashAlerts();
}

function renderSpa() {
  const days = [['SEG', '07'], ['TER', '08'], ['QUA', '09'], ['QUI', '10'], ['SEX', '11'], ['SÁB', '12'], ['DOM', '13']];
  $('#weekStrip').innerHTML = days.map(([d, n]) => `<div class="week-day ${n === '08' ? 'today' : ''}"><span>${d}</span><strong>${n}</strong></div>`).join('');
  $('#spaList').innerHTML = state.spa.map((s) => `<div class="spa-item"><span class="spa-time">${esc(s.time)}</span><div><strong>${esc(s.name)}</strong><small>${esc(s.detail)}</small></div><span class="badge ${s.status === 'Confirmado' ? 'badge-success' : 'badge-warn'}">${esc(s.status)}</span></div>`).join('');
}

function renderReferrals() {
  $('#referralBody').innerHTML = referralRows.map((r) => `<tr><td><strong style="color:var(--ink)">${esc(r[0])}</strong></td><td>${esc(r[1])}</td><td>${esc(r[2])}</td><td><span class="badge ${r[3] === 'Resgatado' ? 'badge-success' : 'badge-info'}">${esc(r[3])}</span></td><td><strong style="color:var(--ink)">${esc(r[4])}</strong></td></tr>`).join('');
}

function renderProducts() {
  $('#productBody').innerHTML = productRows.map((r) => `<tr><td><strong style="color:var(--ink)">${esc(r[0])}</strong></td><td>${esc(r[1])}</td><td>${esc(r[2])}</td><td>${esc(r[3])}</td><td><strong style="color:var(--ink)">${esc(r[4])}</strong></td></tr>`).join('');
}

function renderNotifications() {
  const items = [
    ['i-alert', 'var(--red-soft)', 'var(--red)', 'Mariana Costa respondeu com desconforto no check-in.', 'há 18 min'],
    ['i-refresh', 'var(--primary-soft)', 'var(--primary)', 'Lembrete de reposição enviado para 42 clientes hoje.', 'há 1 hora'],
    ['i-star', 'var(--amber-soft)', 'var(--amber)', 'Gustavo Martins avaliou a ótica com 5 estrelas.', 'há 2 horas'],
    ['i-sparkles', 'var(--green-soft)', 'var(--green)', '3 agendamentos novos para o Spa dos Óculos.', 'há 3 horas']
  ];
  $('#notifList').innerHTML = items.map(([icon, bg, color, text, time]) => `<div class="notif-item"><span class="notif-icon" style="background:${bg};color:${color}"><svg class="icon"><use href="#${icon}"></use></svg></span><div><p>${text}</p><small>${time}</small></div></div>`).join('');
}

/* ---------- Carousel ---------- */
let carouselIndex = 0;
function renderCarousel() {
  $('#carouselTrack').innerHTML = carouselItems.map((it) => `<div class="slide"><div class="slide-img"><img src="${it.img}" alt="${esc(it.name)}" /><span class="slide-tag">${esc(it.tag)}</span></div><div class="slide-body"><strong>${esc(it.name)}</strong><small>${esc(it.meta)}</small><div class="slide-bottom"><span class="slide-price">${esc(it.price)}</span><button data-promo="${esc(it.product)}" title="Criar campanha"><svg class="icon"><use href="#i-send"></use></svg></button></div></div></div>`).join('');
  updateCarousel();
}
function perView() { const w = $('.carousel-window')?.clientWidth || 900; return Math.max(1, Math.floor((w + 14) / 252)); }
function updateCarousel() {
  const maxIndex = Math.max(0, carouselItems.length - perView());
  carouselIndex = Math.min(carouselIndex, maxIndex);
  $('#carouselTrack').style.transform = `translateX(-${carouselIndex * 252}px)`;
  $('#carouselDots').innerHTML = Array.from({ length: maxIndex + 1 }, (_, i) => `<button class="${i === carouselIndex ? 'active' : ''}" data-dot="${i}" aria-label="Slide ${i + 1}"></button>`).join('');
}

/* ---------- Actions ---------- */
function handleSendTest() {
  const t = allTemplates().find((x) => x.id === $('#simTemplate').value) || allTemplates()[0];
  const c = findClient($('#simClient').value) || state.clients[0];
  const channel = $('#simChannel .active')?.dataset.channel || 'whatsapp';
  state.sent += 1;
  state.revenue += 142;
  const bonus = Math.random() > .6 ? 'R$ 189' : '—';
  state.dispatches.unshift({ id: 'd' + Date.now(), client: c.name, automation: t.name, channel: channel === 'whatsapp' ? 'WhatsApp' : 'SMS', when: 'agora', result: 'Enviado • aguardando resposta', revenue: bonus });
  saveState(); renderKpis(); renderDispatches();
  toast(`Mensagem enviada para ${c.name} via ${channel === 'whatsapp' ? 'WhatsApp' : 'SMS'} • +R$ 142 recuperados`);
}

function exportCsv(filename, header, rows) {
  const csv = '\uFEFF' + [header, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast('Arquivo exportado com sucesso');
}

/* ---------- Template editor & brand settings ---------- */
let editingTemplateId = null;
let pendingLogo = null;

function fillTemplateForm(t, suffix = '') {
  const f = $('#templateForm');
  f.name.value = (t?.name || '') + suffix;
  f.automation.value = t?.automation || 'reposicao';
  f.body.value = t?.body || '';
  f.link1Label.value = t?.links?.[0]?.label || '';
  f.link1Url.value = t?.links?.[0]?.url || '';
  f.link2Label.value = t?.links?.[1]?.label || '';
  f.link2Url.value = t?.links?.[1]?.url || '';
}
function openTemplateModal(id) {
  editingTemplateId = id || null;
  $('#templateForm').reset();
  const t = id ? allTemplates().find((x) => x.id === id) : null;
  $('#templateModalTitle').textContent = t ? 'Editar template' : 'Novo template';
  fillTemplateForm(t);
  openModal('templateModal');
}
function saveTemplate(e) {
  e.preventDefault();
  const f = new FormData(e.target);
  const links = [];
  if (f.get('link1Label') && f.get('link1Url')) links.push({ label: f.get('link1Label').trim(), url: f.get('link1Url').trim() });
  if (f.get('link2Label') && f.get('link2Url')) links.push({ label: f.get('link2Label').trim(), url: f.get('link2Url').trim() });
  const tpl = {
    id: editingTemplateId || 't' + Date.now(), name: f.get('name').trim(),
    automation: f.get('automation'), body: f.get('body').trim(), links, custom: true
  };
  if (editingTemplateId) {
    const idx = state.customTemplates.findIndex((x) => x.id === editingTemplateId);
    if (idx >= 0) state.customTemplates[idx] = tpl; else state.customTemplates.push(tpl);
  } else state.customTemplates.push(tpl);
  saveState(); closeModal(); renderSimulator();
  $('#simTemplate').value = tpl.id; renderPreview();
  toast('Template salvo e selecionado no simulador');
}
function processLogo(file) {
  if (!file) return;
  if (!file.type.startsWith('image/')) { toast('Escolha um arquivo de imagem', 'error'); return; }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 128; canvas.height = 128;
    const ctx = canvas.getContext('2d');
    const scale = Math.min(128 / img.width, 128 / img.height);
    const w = img.width * scale, h = img.height * scale;
    ctx.drawImage(img, (128 - w) / 2, (128 - h) / 2, w, h);
    pendingLogo = canvas.toDataURL('image/png');
    $('#logoPreviewWrap').innerHTML = `<img src="${pendingLogo}" alt="Prévia da logo" />`;
    URL.revokeObjectURL(url);
    toast('Logo redimensionada para 128 × 128 px');
  };
  img.onerror = () => { URL.revokeObjectURL(url); toast('Não foi possível ler a imagem', 'error'); };
  img.src = url;
}

/* ---------- Wire events ---------- */
document.addEventListener('DOMContentLoaded', () => {
  renderKpis(); renderBars(); renderFunnel(); renderAreaChart(); renderTimeline(); renderDashAlerts();
  renderClients(); renderAutomations(); renderSimulator(); renderDispatches(); renderAlerts(); renderSpa(); renderReferrals(); renderProducts(); renderCarousel(); renderNotifications();
  applyBrand(); renderSettings();
  const initialView = location.hash.slice(1);
  if (initialView && $('#view-' + initialView)) switchView(initialView);

  // navigation
  $$('.nav-item, [data-goto]').forEach((el) => el.addEventListener('click', () => switchView(el.dataset.view || el.dataset.goto)));
  $('#menuBtn').addEventListener('click', () => { $('#sidebar').classList.add('open'); $('#sidebarOverlay').classList.add('show'); });
  $('#sidebarOverlay').addEventListener('click', () => { $('#sidebar').classList.remove('open'); $('#sidebarOverlay').classList.remove('show'); });
  $('#notifBtn').addEventListener('click', (e) => { e.stopPropagation(); $('#notifPanel').classList.toggle('open'); });
  document.addEventListener('click', (e) => { if (!$('#notifPanel').contains(e.target) && e.target !== $('#notifBtn')) $('#notifPanel').classList.remove('open'); });
  $('#markAllRead').addEventListener('click', () => { $('.notif-dot').style.display = 'none'; toast('Notificações marcadas como lidas', 'info'); });
  $('#globalSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') { $('#clientSearch').value = e.target.value; switchView('clients'); renderClients(); } });

  // modals
  $$('[data-action="new-client"]').forEach((b) => b.addEventListener('click', () => { $('#clientForm').reset(); openModal('clientModal'); }));
  $$('[data-close-modal]').forEach((b) => b.addEventListener('click', closeModal));
  $('#modalBackdrop').addEventListener('click', (e) => { if (e.target === $('#modalBackdrop')) closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

  // client form
  $('#clientForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const c = {
      id: 'c' + Date.now(), name: f.get('name').trim(), phone: f.get('phone').trim(), city: f.get('city').trim() || 'Não informado',
      type: f.get('type'), product: f.get('product').trim(), purchaseDate: f.get('purchaseDate'), rxExpiry: f.get('rxExpiry'),
      lensEnd: f.get('lensEnd') || '', deliveryDate: f.get('deliveryDate') || f.get('purchaseDate'), channel: f.get('channel'),
      tone: toneFor(state.clients.length)
    };
    state.clients.unshift(c); saveState(); closeModal(); renderClients(); renderKpis(); renderSimulator();
    toast(`${c.name} cadastrado(a). Automações já configuradas!`);
  });

  // clients table
  $$('#clientsBody tr[data-client]').forEach(() => {});
  $('#clientsBody').addEventListener('click', (e) => { const row = e.target.closest('tr[data-client]'); if (row) openClientDetail(row.dataset.client); });
  $('#detailSend').addEventListener('click', (e) => {
    const id = e.currentTarget.dataset.clientId;
    const c = findClient(id);
    state.sent += 1; state.revenue += 142;
    state.dispatches.unshift({ id: 'd' + Date.now(), client: c?.name || 'Cliente', automation: 'Lembrete manual', channel: c?.channel === 'sms' ? 'SMS' : 'WhatsApp', when: 'agora', result: 'Enviado • aguardando resposta', revenue: '—' });
    saveState(); closeModal(); renderClients(); renderKpis(); renderDispatches();
    toast(`Lembrete enviado para ${c?.name || 'cliente'} com link de 1 clique`);
  });
  $('#clientSearch').addEventListener('input', renderClients);
  $('#clientFilter').addEventListener('change', renderClients);
  $('#refreshClients').addEventListener('click', () => { renderClients(); toast('Base atualizada', 'info'); });
  $('#exportClients').addEventListener('click', () => exportCsv('clientes-oticaflow.csv', ['Nome', 'Telefone', 'Cidade', 'Produto', 'Compra', 'Receita', 'Canal'], state.clients.map((c) => [c.name, c.phone, c.city, c.product, fmtFull(c.purchaseDate), fmtFull(c.rxExpiry), c.channel])));

  // chart range
  $$('#chartRange button').forEach((b) => b.addEventListener('click', () => { $$('#chartRange button').forEach((x) => x.classList.remove('active')); b.classList.add('active'); renderBars(b.textContent); }));

  // carousel
  $('#carouselPrev').addEventListener('click', () => { carouselIndex = Math.max(0, carouselIndex - 1); updateCarousel(); });
  $('#carouselNext').addEventListener('click', () => { carouselIndex = Math.min(carouselItems.length - perView(), carouselIndex + 1); updateCarousel(); });
  $('#carouselDots').addEventListener('click', (e) => { const d = e.target.closest('[data-dot]'); if (d) { carouselIndex = +d.dataset.dot; updateCarousel(); } });
  window.addEventListener('resize', updateCarousel);
  $('#carouselTrack').addEventListener('click', (e) => { const b = e.target.closest('[data-promo]'); if (b) toast(`Campanha criada para ${b.dataset.promo}`, 'info'); });

  // simulator
  $('#simTemplate').addEventListener('change', renderPreview);
  $('#simClient').addEventListener('change', renderPreview);
  $$('#simChannel button').forEach((b) => b.addEventListener('click', () => { $$('#simChannel button').forEach((x) => x.classList.remove('active')); b.classList.add('active'); renderPreview(); }));
  $('#sendTest').addEventListener('click', handleSendTest);
  $('#newTemplate').addEventListener('click', () => openTemplateModal(null));
  $('#editTemplate').addEventListener('click', () => {
    const t = allTemplates().find((x) => x.id === $('#simTemplate').value);
    if (!t) return;
    if (t.custom) { openTemplateModal(t.id); return; }
    openTemplateModal(null);
    fillTemplateForm(t, ' (cópia)');
    toast('Template padrão aberto como cópia editável', 'info');
  });
  $('#deleteTemplate').addEventListener('click', () => {
    const t = allTemplates().find((x) => x.id === $('#simTemplate').value);
    if (!t) return;
    if (!t.custom) { toast('Templates padrão não podem ser excluídos — edite para criar uma cópia', 'error'); return; }
    if (!window.confirm(`Excluir o template "${t.name}"?`)) return;
    state.customTemplates = state.customTemplates.filter((x) => x.id !== t.id);
    saveState(); renderSimulator(); toast('Template excluído');
  });
  $('#templateForm').addEventListener('submit', saveTemplate);

  // brand settings
  $('#logoInput').addEventListener('change', (e) => processLogo(e.target.files[0]));
  $('#removeLogo').addEventListener('click', () => {
    pendingLogo = '';
    $('#logoPreviewWrap').innerHTML = '<svg class="icon"><use href="#i-upload"></use></svg>';
    toast('Logotipo removido — salve para aplicar', 'info');
  });
  $('#saveBrand').addEventListener('click', () => {
    const name = $('#brandNameInput').value.trim();
    if (!name) { toast('Informe o nome da ótica ou clínica', 'error'); return; }
    state.brand = { name, logo: pendingLogo !== null ? pendingLogo : state.brand.logo };
    pendingLogo = null;
    saveState(); applyBrand(); renderSettings(); renderPreview();
    toast('Identidade visual atualizada');
  });

  // alerts (event delegation for dynamically rendered buttons)
  document.addEventListener('click', (e) => {
    const call = e.target.closest('[data-call]');
    if (call) { const a = state.alerts.find((x) => x.id === call.dataset.call); toast(`Ligando para ${findClient(a?.clientId)?.name || 'cliente'}...`, 'info'); return; }
    const res = e.target.closest('[data-resolve]');
    if (res) { state.alerts = state.alerts.filter((x) => x.id !== res.dataset.resolve); saveState(); renderAlerts(); toast('Alerta marcado como resolvido'); }
  });

  // spa / referrals / reports
  $('#inviteSpa').addEventListener('click', () => { state.sent += 3; saveState(); renderKpis(); toast('Convites de Spa enviados para 3 clientes'); });
  $('#addSpaSlot').addEventListener('click', () => { const names = ['Marina Alves', 'Paulo Reis', 'Juliana Prado']; state.spa.push({ id: 's' + Date.now(), time: '11:30', name: names[state.spa.length % names.length], detail: 'Limpeza e ajuste', status: 'A confirmar' }); saveState(); renderSpa(); toast('Novo horário adicionado à agenda'); });
  $('#upsellBtn').addEventListener('click', () => { copyText('SOL15 — 15% OFF no segundo par'); });
  $('#copyCoupon').addEventListener('click', () => copyText('AMIGO80-ANA'));
  $('#copyReferralLink').addEventListener('click', () => copyText('https://oticsflow.com/r/ana'));
  $('#googleLink').addEventListener('click', () => window.open('https://www.google.com/maps', '_blank', 'noopener'));
  $('#downloadReport').addEventListener('click', () => exportCsv('relatorio-oticaflow.csv', ['Métrica', 'Valor'], [['Receita recuperada', money(state.revenue)], ['Lembretes enviados', state.sent], ['Taxa de retorno', '38,6%'], ['ROI', '11,4x']]));
});
