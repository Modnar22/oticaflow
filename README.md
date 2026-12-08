# ÓticaFlow

Sistema de gestão e relacionamento para óticas, com foco em **receita recorrente**. Interface web responsiva, com dados de demonstração e interações funcionais — sem backend necessário.

## Como abrir

Abra `index.html` no navegador. Opcionalmente, sirva a pasta com qualquer servidor estático:

```bash
python -m http.server 8765
# http://localhost:8765/index.html
```

As telas também podem ser acessadas diretamente por URL, por exemplo `index.html#automations`, `#alerts`, `#spa` etc.

## O que está implementado

### 1. Motor de recompra e renovação automática
- Cadastro de clientes com produto, data da compra, fim do ciclo das lentes, validade da receita e canal preferido (WhatsApp no Brasil / SMS nos EUA).
- Cálculo automático dos disparos: 30 dias antes do fim das lentes e 30 dias antes do vencimento da receita.
- Links de reagendamento e reposição em 1 clique simulados no **Simulador de mensagem** (com preview em celular).
- Dashboard com receita recuperada no mês, lembretes enviados, taxa de retorno e clientes em atenção.

### 2. Pós-venda em três etapas
- **Check-in de adaptação (7 dias):** respostas com desconforto geram alertas vermelhos no painel, com ações de ligar/resolver.
- **Spa dos Óculos (4–6 meses):** convite para limpeza ultrassônica, ajuste e troca de plaquetas, com agenda e oportunidade de upsell.
- **Gatilho de indicação:** após resposta positiva, envia link de avaliação no Google e cupom digital personalizado para indicar amigos.

### 3. Gestão e relatórios
- Tabela de clientes com busca, filtros, detalhes e exportação CSV.
- Automações com ligadores para ativar/pausar cada gatilho.
- Histórico de disparos, indic recentes, relatórios de receita, canais e produtos.
- Preferências salvas no `localStorage` do navegador.

## Arquivos

- `index.html` — estrutura das telas e componentes
- `styles.css` — design system e responsividade
- `app.js` — dados de demonstração, cálculos, renderização e interações
- `assets/` — fotos de óculos e produtos usadas no banner, carrossel e telas

> Os dados são demonstrativos. Para produção, conecte `app.js` a uma API, integre Twilio (SMS) e WhatsApp Business API (ou provedor homologado) e configure um gateway de pagamento para os links de 1 clique.
