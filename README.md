# ÓticaFlow

Sistema de gestão e relacionamento para óticas, com foco em **receita recorrente**: reposição de lentes,
renovação de receita, check-in de adaptação, Spa dos Óculos e indicações, com envios por WhatsApp.

O mesmo front-end funciona em dois modos, escolhidos automaticamente ao abrir a página:

| | **Modo servidor** | **Modo demo** |
|---|---|---|
| Quando | `GET /api/health` responde em até 1,5 s | servidor indisponível (ex.: `http.server`) |
| Dados | banco SQLite do servidor (`backend/data/`) | `localStorage` deste navegador |
| Acesso | primeiro acesso com senha, login, "Sair" no menu do usuário | perfil local sem senha |
| Selo | "Servidor local • dados salvos no banco" | "Modo demo (dados salvos neste navegador)" |

## Como rodar

### Modo servidor (recomendado) — Windows

**Jeito mais fácil:** dê dois cliques em `Iniciar-OticaFlow.bat` (ou `Iniciar-OticaFlow-Demo.bat` para integrações simuladas). A janela fica aberta enquanto o sistema roda; feche-a para parar. Se algo der errado, a mensagem fica na tela e é salva em `scripts\run-log.txt`.

Requisito: Python 3.10+. Se não estiver instalado, o script oferece instalar pelo `winget`; ou baixe em [python.org](https://www.python.org/downloads/) e marque *Add python.exe to PATH*.

```powershell
# na pasta do projeto
powershell -ExecutionPolicy Bypass -File scripts\run.ps1
# opções: -Demo (integrações simuladas, sem internet)  -Port 8800  -Lan  -NoBrowser
```

Abra **http://localhost:8765**. Na primeira vez o script cria `backend\.venv` e instala as dependências.
Linux/macOS: `scripts/run.sh` (`--demo`, `--port`, `--lan`, `--no-browser`). Detalhes da API, variáveis de
ambiente, webhooks e segurança em [`backend/README.md`](backend/README.md).

### Modo demo (sem servidor)

```bash
python scripts/serve_demo.py          # http://localhost:8080
# ou: cd frontend && python -m http.server 8080
```

O front usa módulos ES (`<script type="module">`), que os navegadores **não executam** quando
`frontend/index.html` é aberto direto do disco (`file://`). Nesse caso a página mostra um aviso explicando como
abrir. `serve_demo.py` força o MIME `text/javascript` (no Windows o registro às vezes mapeia `.js` para
`text/plain`, o que também impede os módulos).

Testes do servidor: `cd backend && .venv/bin/python -m pytest -q` (Windows: `.venv\Scripts\python -m pytest -q`).

## Arquitetura

```
frontend/
  index.html, styles.css, assets/
  css/integrations.css
  js/
    main.js               boot: detecta o servidor, escolhe o store, liga as telas
    integrations.js       tela de Integrações (módulo autocontido; expõe window.OticaIntegrations)
    file-notice.js        aviso quando aberto via file://
    core/                 dom.js, dates.js, format.js, ids.js (crypto.randomUUID)
    data/
      api.js              interface assíncrona: api.clients.list/get/create/update/remove (idem products,
                          dispatches, alerts, checkins, referrals, offers, spa, templates, purchases),
                          api.settings, api.automations, api.users, api.auth, api.messages.send,
                          api.payments.link, api.importLocal
      state.js            cache em memória lido pelas telas (render síncrono) + modo atual
      store.local.js      implementação em localStorage (modo demo)
      store.http.js       implementação com fetch em /api (cookie + X-Requested-With: OticaFlow)
      seed.js, migrate.js dados de demonstração e migração do estado salvo (v1 → v3)
    domain/               catalog, session (usuário/configurações), events (eventos do cliente),
                          metrics (KPIs), channels (integrações), messaging (envio demo/servidor)
    ui/                   toast, modal, nav (troca de tela), sidebar, files (CSV, cópia, imagens)
    views/                uma por tela: dashboard, clients, inventory, automations, alerts, spa,
                          referrals, reports, settings, users, auth, shell (moldura), render (hub)
backend/                  FastAPI + SQLite (ver backend/README.md)
scripts/                  run.ps1, run.sh, serve_demo.py
```

As telas leem o cache (`state`) de forma síncrona e fazem toda escrita por `api.*`, que atualiza o cache depois
que o store confirma. No modo servidor o cache é carregado da API no login e após a importação; os KPIs
continuam calculados no front a partir desses dados.

## O que funciona em cada modo

**Nos dois modos:** clientes (cadastro, edição, exclusão, ficha com histórico, compra registrada, retorno),
inventário com foto, automações on/off, simulador com templates personalizados, check-ins (negativo gera
alerta), alertas, Spa dos Óculos (agenda, confirmação, venda gerada), indicações, ofertas/cupons, relatórios,
exportação CSV, busca global, notificações, identidade visual e parâmetros dos indicadores.

**Cliente e produto sempre por lista (nos dois modos).** Nenhum formulário pede para digitar cliente ou produto:
- *Produto* (cadastro de cliente, compra registrada, produto da oferta) é uma lista dos produtos **ativos** do
  Inventário, em ordem alfabética e agrupada por categoria. O registro guarda `productId` e mantém `product`/descrição
  com o nome (exibição e compatibilidade). No cadastro de cliente, o produto ajusta o *Tipo de compra* e, para
  lentes com duração no nome ("6 meses", "mensal", "semestral"...), sugere o *Fim do ciclo das lentes*.
- *Cliente* (agendamento do Spa, check-in, quem indicou, simulador) é uma lista dos clientes cadastrados, em ordem
  alfabética. O Spa guarda `clientId` + `name`.
- *Amigo indicado* é normalmente uma pessoa nova: o nome continua em texto, mas há a lista "…ou amigo que já é
  cliente" (`friendClientId`), que preenche o nome.
- Registro antigo com valor que não está na lista (ex.: produto digitado antes desta versão) aparece como
  "(não cadastrado) valor" já selecionado, e salvar não perde o dado; produto desativado aparece como "(inativo)".
- Lista vazia: opção "Nenhum produto/cliente cadastrado" e um atalho que abre o cadastro.
- O servidor recusa `productId`/`friendClientId` de outra loja (422) e a importação do navegador remapeia esses ids
  (e liga agendamentos antigos do Spa ao cliente pelo nome).

**Envio manual pelo WhatsApp (wa.me), nos dois modos.** Na ficha do cliente e no simulador, o botão
**Abrir no WhatsApp** monta a mensagem final (mesmo texto do simulador, com variáveis e links), converte o telefone
para dígitos com DDI (10–11 dígitos ganham `55`; número com `+` mantém o DDI) e abre
`https://wa.me/<número>?text=...` em nova aba; você só aperta "enviar" no WhatsApp. O disparo é registrado no
histórico (canal WhatsApp, automação correspondente, "enviado manualmente", valor 0). Não exige integração, mas
respeita automação pausada e limite mensal (no servidor, `POST /api/dispatches` com `provider: "wa.me"` também
recusa com 409). Sem telefone válido o botão fica desabilitado com a dica. Sem WhatsApp integrado, ele vira a ação
principal e o aviso de envio bloqueado oferece "Abrir no WhatsApp".

**Só no modo servidor**
- Primeiro acesso cria o administrador da loja (nome, cargo, unidade, e-mail, nome da ótica, senha e
  confirmação). Depois: tela de login (erro em pt-BR) e **Sair** no menu do usuário.
- Equipe: o administrador cria usuários com senha e nível de acesso (administrador, gerente, atendente).
  Gerente/atendente não veem a gestão de usuários; atendente não altera integrações.
- Dados da loja compartilhados por toda a equipe (no demo, cada perfil vê só os próprios registros).
- Envios (simulador, "Enviar lembrete agora" e convite do Spa) chamam `POST /api/messages/send`; recusas do
  servidor (canal não conectado, automação pausada, limite mensal — HTTP 409) aparecem no toast com o atalho
  certo. Com pagamentos conectado, o link "1 clique" vira um link real de `POST /api/payments/links` (valor do
  produto do inventário correspondente); o pagamento confirmado vira compra e receita.
- Fotos de produto e logotipo vão para `/api/uploads`.
- Se este navegador tiver dados de uso anterior (modo demo), o app oferece **uma vez** "Importar dados deste
  navegador para o servidor" (`POST /api/import/localstorage`).

**Só no modo demo:** troca de perfil sem senha ("Ativar perfil"); integrações simuladas na tela de Integrações
(nenhum segredo é salvo); um disparo é apenas um registro local.

## Roteiro de demonstração para o cliente

1. Dê dois cliques em `Iniciar-OticaFlow-Demo.bat` (integrações simuladas, sem internet) e abra http://localhost:8765.
2. **Primeiro acesso:** preencha nome, unidade, e-mail, nome da ótica e senha. Mostre o selo "Servidor local"
   e a marca da ótica no menu.
3. **Clientes:** cadastre uma cliente com lentes de contato (produto escolhido na lista do Inventário, data da compra, fim do ciclo, validade da
   receita). Mostre os eventos calculados (reposição 30 dias antes, renovação, check-in 7 dias) e a ficha.
4. **Envio bloqueado:** clique em "Enviar lembrete agora" — o servidor recusa porque o WhatsApp não está
   conectado; o aviso leva direto a Integrações ou oferece **Abrir no WhatsApp** (envio manual pelo wa.me, que
   fica registrado no histórico).
5. **Integrações:** configure o WhatsApp (dados fictícios) e "Salvar e testar"; conecte também o Mercado Pago.
   Volte ao simulador, escolha "Reposição de lentes" e envie: a mensagem sai com link de pagamento.
6. **Receita:** no aviso "Link de pagamento incluído na mensagem", clique em "Abrir link", depois em "Simular
   pagamento" e recarregue o ÓticaFlow: a compra aparece no histórico da cliente e na receita recuperada.
7. **Pós-venda:** registre um check-in negativo (vira alerta vermelho), um atendimento do Spa com venda e uma
   indicação; mostre Relatórios e a exportação CSV.
8. **Equipe e segurança:** crie um atendente com senha em "Usuários e acessos", saia e entre como ele —
   ele vê os dados da loja, mas não gerencia usuários nem integrações. Mostre `/docs` (API documentada; abre só para um administrador logado).

## Limitações conhecidas

- Abrir `frontend/index.html` direto do disco não funciona (módulos ES); use `serve_demo.py` ou o servidor.
- No modo demo tudo fica no `localStorage` (limite de ~5 MB, inclusive fotos) e não há senha.
- Os disparos automáticos por data (reposição, renovação, check-in) são calculados e exibidos, mas ainda não
  há agendador no servidor enviando-os sozinho: os envios são manuais (lembrete, simulador, convite do Spa).
- Avaliações do Google dependem da sincronização da integração do Google Business.

`CONTRATO-INTEGRACOES.md` descreve o contrato entre o front-end, o módulo de integrações e o servidor.
