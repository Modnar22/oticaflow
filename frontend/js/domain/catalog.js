/* Catálogo fixo do produto: automações, templates padrão, categorias e rótulos. */
export const AUTOMATION_DEFS = [
  { id: 'repurchase', title: 'Reposição de lentes', desc: 'Avisa 30 dias antes de o ciclo acabar e oferece a reposição com um clique.', icon: 'i-refresh', tone: 'blue', trigger: '30 dias antes do fim', steps: ['Ciclo terminando', 'WhatsApp', 'Link 1 clique', 'Nova compra'] },
  { id: 'rx', title: 'Renovação de receita', desc: 'Lembra o cliente 30 dias antes do vencimento e agenda o novo exame.', icon: 'i-calendar', tone: 'cyan', trigger: '30 dias antes do vencimento', steps: ['Receita vencendo', 'Mensagem', 'Agendamento', 'Exame feito'] },
  { id: 'checkin', title: 'Check-in de adaptação', desc: 'Pergunta como foi a adaptação ao novo grau 7 dias após a entrega.', icon: 'i-alert', tone: 'red', trigger: '7 dias após a entrega', steps: ['Entrega', 'Pergunta', 'Resposta', 'Alerta ou indicação'] },
  { id: 'spa', title: 'Spa dos Óculos', desc: 'Convida para limpeza ultrassônica, ajuste e troca de plaquetas grátis.', icon: 'i-sparkles', tone: 'green', trigger: '4 a 6 meses após a compra', steps: ['4–6 meses', 'Convite', 'Visita à loja', 'Oportunidade de venda'] },
  { id: 'referral', title: 'Gatilho de indicação', desc: 'Após elogio, envia o link de avaliação no Google e o cupom para indicar alguém.', icon: 'i-gift', tone: 'violet', trigger: 'Após resposta positiva', steps: ['Check-in positivo', 'Google Review', 'Cupom', 'Novo cliente'] },
  { id: 'ready', title: 'Óculos prontos', desc: 'Avisa o cliente pelo WhatsApp assim que a ordem de serviço fica pronta para retirada.', icon: 'i-check-circle', tone: 'green', trigger: 'Venda muda para "pronto"', steps: ['Laboratório', 'Montagem', 'Pronto', 'Aviso no WhatsApp'], transactional: true },
  { id: 'birthday', title: 'Aniversário', desc: 'Manda os parabéns no dia do aniversário, com um mimo para usar na ótica.', icon: 'i-gift', tone: 'violet', trigger: 'No dia do aniversário', steps: ['Aniversário', 'Parabéns no WhatsApp', 'Cupom', 'Visita à loja'] }
];

export const SEED_TEMPLATES = [
  { id: 'repurchase', name: 'Reposição de lentes', automation: 'reposicao', channel: 'whatsapp', body: 'Olá, {{nome}}! Tudo bem?\n\nSuas lentes {{produto}} chegam ao fim em {{data}}. Quer garantir o seu kit sem ficar sem? É só clicar abaixo que separamos tudo para você.', links: [{ label: 'Pedir reposição em 1 clique', url: 'oticaflow.com/r/repo', kind: 'payment' }] },
  { id: 'rx', name: 'Renovação de receita', automation: 'renovacao', channel: 'whatsapp', body: 'Olá, {{nome}}!\n\nSua receita vence em {{data}}. Já podemos agendar seu novo exame de vista com a nossa equipe. Escolha o melhor horário:', links: [{ label: 'Reagendar exame', url: 'oticaflow.com/r/exame' }] },
  { id: 'checkin', name: 'Check-in de 7 dias', automation: 'checkin', channel: 'whatsapp', body: 'Oi, {{nome}}! Já se passaram 7 dias desde que você retirou seu {{produto}}.\n\nComo está se adaptando ao novo grau? Responda com 😊 se estiver ótimo ou 😕 se algo incomodou —nós queremos saber antes de qualquer coisa.', links: [{ label: 'Falar com a ótica', url: 'oticaflow.com/r/atendimento' }] },
  { id: 'spa', name: 'Convite Spa dos Óculos', automation: 'spa', channel: 'whatsapp', body: 'Oi, {{nome}}! Que tal um Spa dos Óculos? ✨\n\nLimpeza ultrassônica, ajuste de hastes e plaquetas novas — por nossa conta. Reserve seu horário:', links: [{ label: 'Agendar meu Spa grátis', url: 'oticaflow.com/r/spa' }] },
  { id: 'referral', name: 'Indicação + Google', automation: 'indicacao', channel: 'whatsapp', body: '{{nome}}, que bom que você gostou! ⭐\n\nAvalie a Ótica Flow no Google e presenteie um amigo com R$ 80 OFF na primeira compra dele.', links: [{ label: 'Avaliar no Google', url: 'oticaflow.com/r/google', kind: 'google' }, { label: 'Pegar meu cupom', url: 'oticaflow.com/r/cupom' }] },
  { id: 'ready', name: 'Óculos prontos', automation: 'ready', channel: 'whatsapp', body: 'Olá, {{nome}}! Boa notícia: seus óculos estão prontos para retirada na Ótica Flow 🎉\n\nOrdem de serviço nº {{os}}.{{saldo}}\n\nTe esperamos!', links: [], transactional: true },
  { id: 'birthday', name: 'Feliz aniversário', automation: 'aniversario', channel: 'whatsapp', body: 'Feliz aniversário, {{nome}}! 🎂\n\nA equipe da Ótica Flow deseja um dia incrível. Para comemorar, você tem 10% de desconto em óculos de sol ou de grau até o fim do mês. É só mostrar esta mensagem na loja.', links: [] }
];

export const AUTOMATION_BY_TEMPLATE = { reposicao: 'repurchase', renovacao: 'rx', checkin: 'checkin', spa: 'spa', indicacao: 'referral', ready: 'ready', aniversario: 'birthday' };
export const AUTOMATION_KEYWORDS = { repurchase: 'Reposição', rx: 'Renovação', checkin: 'Check-in', spa: 'Spa', referral: 'Indicação', ready: 'Óculos prontos', birthday: 'Aniversário' };
export const PURCHASE_SOURCES = { repurchase: 'Reposição de lentes', rx: 'Renovação de receita', spa: 'Spa dos Óculos', referral: 'Indicação', birthday: 'Aniversário', payment: 'Pagamento online', other: 'Balcão / espontânea' };
export const CHANNEL_LABELS = { whatsapp: 'WhatsApp', google: 'Google Business', payments: 'Pagamentos' };
export const PRODUCT_CATEGORIES = ['Lentes de contato', 'Óculos de grau', 'Óculos de sol', 'Cuidados', 'Acessórios'];
export const CATEGORY_IMAGES = {
  'Lentes de contato': 'assets/contact-care.jpg',
  'Óculos de grau': 'assets/frames-duo.jpg',
  'Óculos de sol': 'assets/sunglasses.jpg',
  'Cuidados': 'assets/contact-care.jpg',
  'Acessórios': 'assets/display.jpg'
};
export const ACCESS_LABELS = { admin: 'Administrador', gerente: 'Gerente', atendente: 'Atendente' };

/* Avisos de serviço (não são marketing): saem mesmo para quem respondeu SAIR (LGPD). */
export const TRANSACTIONAL_AUTOMATIONS = new Set(AUTOMATION_DEFS.filter((a) => a.transactional).map((a) => a.id));
export const OPT_OUT_FOOTER = 'Para não receber mais mensagens, responda SAIR.';

/* Vendas / ordens de serviço */
export const ORDER_FLOW = ['aguardando', 'laboratorio', 'montagem', 'pronto', 'entregue'];
export const ORDER_STATUS = {
  aguardando: { label: 'Aguardando laboratório', short: 'Aguardando', cls: 'badge-neutral' },
  laboratorio: { label: 'No laboratório', short: 'Laboratório', cls: 'badge-info' },
  montagem: { label: 'Montagem', short: 'Montagem', cls: 'badge-warn' },
  pronto: { label: 'Pronto para retirada', short: 'Pronto', cls: 'badge-success' },
  entregue: { label: 'Entregue', short: 'Entregue', cls: 'badge-purple' },
  cancelado: { label: 'Cancelada', short: 'Cancelada', cls: 'badge-danger' }
};
export const ORDER_ITEM_KINDS = { armacao: 'Armação', lente: 'Lente', tratamento: 'Tratamento', servico: 'Serviço', outro: 'Outro' };
export const PAYMENT_METHODS = { dinheiro: 'Dinheiro', pix: 'Pix', credito: 'Cartão de crédito', debito: 'Cartão de débito', boleto: 'Boleto', crediario: 'Crediário da loja', outro: 'Outro' };
