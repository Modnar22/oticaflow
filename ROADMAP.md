# ÓticaFlow — Roadmap para virar o sistema principal da ótica

Objetivo: ser o sistema único de uma ótica brasileira (balcão, ordem de serviço, financeiro, fiscal),
mantendo como diferencial as automações que trazem o cliente de volta.

Legenda: `[x]` feito · `[ ]` a fazer · ⏸️ adiado (motivo ao lado)

---

## ✅ Base que já existe

- [x] Login com e-mail e senha (senha com bcrypt, bloqueio após tentativas erradas, cookie protegido, proteção CSRF)
- [x] Usuários com níveis de acesso (administrador, gerente, atendente)
- [x] Clientes: cadastro, ficha com histórico, busca, filtros, exportação CSV
- [x] Importação de clientes por planilha (CSV), com prévia, erros por linha e duplicados ignorados
- [x] Inventário com estoque, estoque mínimo e histórico de movimentações (baixa automática na venda)
- [x] Compras registradas (receita) e relatórios
- [x] Automações: reposição de lentes, renovação de receita, check-in de adaptação, Spa dos Óculos, indicação
- [x] WhatsApp: envio pela API oficial (integração) ou manual pelo wa.me, sem custo
- [x] Alertas de atendimento a partir de respostas negativas
- [x] Pagamentos brasileiros: link com Pix/cartão (Mercado Pago, Asaas)
- [x] Chaves de API e webhooks de saída
- [x] Uso na rede local da loja (vários computadores acessando o mesmo servidor)
- [x] Remoção das integrações americanas (Stripe, Twilio/SMS)
- [x] Depois de uma atualização, o navegador sempre carrega a versão nova das telas (sem misturar arquivos antigos)

## Etapa 0 — Fundação

- [x] Registro de ações (quem alterou o quê e quando) — em Configurações; só inclusão, CPF/senhas protegidos, exportação CSV
- [x] LGPD
  - [x] Consentimento para mensagens registrado no cadastro (quando e como foi dado)
  - [x] Opção de parar: cliente responde **SAIR** no WhatsApp e deixa de receber mensagens de marketing
  - [x] Rodapé "responda SAIR" nas mensagens de marketing
  - [x] Política de privacidade gerada com os dados da ótica (para revisão de um advogado)
  - [x] Exportação dos dados de um cliente (direito de acesso) com registro de quem exportou
  - [ ] Receita estruturada com acesso restrito e registrado (depende da receita estruturada, Etapa 1)
- ⏸️ Versão na internet (login de qualquer lugar, backup automático) — adiado: não há opção gratuita, prática e segura o bastante para dados reais de clientes
- ⏸️ Cobrança da mensalidade do ÓticaFlow (planos) — adiado: depende da versão na internet e de uma conta de recebimento (Asaas ou Mercado Pago)
- [ ] Trocar SQLite por PostgreSQL e guardar vendas/parcelas em tabelas próprias (antes da Etapa 2)

## Etapa 1 — O dia a dia do balcão

- [x] Cadastro completo do cliente: CPF (validado), data de nascimento, endereço com busca por CEP
- [x] Venda + ordem de serviço num fluxo só
  - [x] Itens (armação, lentes, tratamentos, serviço) e desconto
  - [x] Entrada e forma de pagamento; saldo a receber na retirada
  - [x] Etapas: aguardando laboratório → no laboratório → montagem → pronto → entregue (ou cancelada)
  - [x] Histórico de etapas (quem mudou e quando)
  - [x] Baixa de estoque na venda e devolução no cancelamento
  - [x] A venda atualiza o cadastro do cliente (produto, data da compra, entrega), alimentando as automações
  - [x] Impressão da ordem de serviço
- [x] Aviso **"seus óculos estão prontos"** pelo WhatsApp quando a venda passa para "pronto"
- [ ] Receita estruturada (graus de cada olho, adição, DNP, altura, médico, validade)
- [x] Venda gravada de uma vez no servidor (estoque, receita e cliente na mesma transação)
- [x] Edição dos itens de uma venda já criada (estoque e receita ajustados pela diferença)
- [x] Recibo e termo de garantia para imprimir (ou salvar em PDF) e enviar pelo WhatsApp
- [x] Caixa diário (abertura, fechamento conferido, sangria/suprimento, resumo por forma de pagamento)
- [ ] Cadastro rápido no balcão (só nome e telefone, completar depois)

## Etapa 2 — Financeiro e fiscal

- [ ] Crediário próprio / carnê (parcelas, juros, multa) + cobrança automática pelo WhatsApp
- [ ] Contas a receber e a pagar (laboratório, fornecedores)
- [ ] Comissão por vendedor
- [ ] Nota fiscal (NFC-e / NF-e) por um serviço emissor (exige certificado digital A1 e dados fiscais dos produtos)

## Etapa 3 — Estoque de ótica e redes

- [ ] Armações por referência, cor e tamanho; código de barras
- [ ] Lentes por faixa de grau; fornecedores; pedidos de compra
- [ ] Várias lojas: transferência de estoque e relatórios por loja e da rede
- [ ] Importação de produtos e de vendas do sistema antigo

## Diferenciais (ao longo das etapas)

- [x] Automação de aniversário (usa a data de nascimento; aniversariantes da semana no painel)
- [ ] Aviso de garantia vencendo e revisão anual da armação
- [ ] Cobrança de parcela atrasada pelo WhatsApp
- [ ] Painel "R$ X recuperados pelo ÓticaFlow"
- [ ] Conversas do WhatsApp dentro do sistema
- [ ] Primeiros passos guiados (importar base → conectar WhatsApp → ligar automações)
