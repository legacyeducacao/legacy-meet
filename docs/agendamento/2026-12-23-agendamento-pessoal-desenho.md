# Agendamento pessoal no Legacy Meet (começando pelo kickoff da Executoria Financeira): desenho

Status: **aprovado em 23/12/2026** com os padrões da seção 11. Fase 1 pronta (migration e regras, com testes); nada aplicado em produção. O que a implementação ajustou está na seção 12.

## 1. O que existe hoje (levantamento de 23/12/2026, só leitura)

- **O kickoff da Executoria Financeira é marcado pelo Google Agenda** (página de agendamento da Danielle) e depois recriado à mão no Meet como reunião comum.
- **No Meet, desde 17/11/2026:** 28 reuniões do time Financeiro com "onboarding" ou "kickoff" no título (22 realizadas, 4 ainda "agendadas" com data passada, 2 canceladas).
  - Título livre, sem padrão: o mais comum é "Onboarding ETF Legacy – <cliente>".
  - Todas ligadas à empresa cliente, setor Executoria.
  - Só 1 das 28 com o interruptor "Reunião de onboarding" ligado; as outras entram no ExecScore.
- **As reuniões da Danielle:** 60 minutos (23 de 25), sempre gravadas, em dias úteis entre 9h30 e 17h. Ela não tem expediente nem bloqueios próprios no Meet: hoje valeria o padrão da empresa (seg a sex, 8h–12h e 13h–18h).
- **Não existe no código** um tipo "kickoff financeiro" nem um registro de "feito ou não feito" por empresa. Só dá para descobrir pelo título.
- **No Plan, 21/12/2026:** a "jornada das casas" (`casa_trilha_itens`, `client_casa_progresso`), começando pela Executoria Financeira, com 8 etapas na seção `onboarding`. O progresso só aceita `concluido` ou `pulado`, não "agendado". O catálogo das etapas fica no código do Plan.
- O kickoff individual da CS está no mesmo formato: cerca de 124 reuniões comuns com "kickoff" no título.

## 2. Decisões (23/12/2026)

1. **Link por empresa.** Cada empresa recebe um link próprio (código), como no Kickoff Impulsão. A empresa é decidida pelo servidor, nunca escolhida ou digitada pelo visitante.
2. **Disponibilidade só da agenda do Meet:** expediente, bloqueios, feriados e as reuniões da pessoa. O Google não é consultado.
3. **O Meet expõe, o Plan lê.** O Meet oferece uma função com a situação de cada empresa. O Meet não escreve nas tabelas do Plan (`client_casa_progresso`).
4. **Genérico.** Um "tipo de agendamento" configurável (quem conduz, duração, antecedência...). O primeiro é o kickoff financeiro da Danielle.
5. **Sem Zoom.** A reunião acontece na sala do Meet, com gravação e transcrição como qualquer reunião.

## 3. Como funciona

**Equipe:**

1. Na seção nova **Agendamentos** (`/agenda/agendamentos`), escolhe o tipo ("Kickoff Financeiro"), busca a empresa e gera o link. Se a empresa já tiver um link em vigor, ele é reaproveitado.
2. Envia o link ao cliente por fora do sistema (como hoje).
3. Acompanha a situação de cada empresa: link gerado, agendado para X, realizado, faltou, cancelado.

**Cliente** (sem login), em `<KICKOFF_PUBLIC_BASE_URL>/agendar/<código>`:

1. Vê o nome da empresa, quem conduz (nome e foto pública), o título e a duração da reunião.
2. Escolhe um horário livre (Mês, Semana ou Dia, como na página do Impulsão).
3. Informa o participante principal: nome, **e-mail obrigatório**, WhatsApp opcional.
4. Na confirmação, vê data, horário e o **link da sala do Meet** (`/rooms/<sala>`). Recebe também o convite do Google Agenda no e-mail informado.
5. Reabrindo o mesmo link, vê o agendamento feito.

**O que acontece ao confirmar:**

- A reunião nasce na agenda da pessoa que conduz:
  - empresa = o cliente; setor Executoria;
  - título padrão (ex.: "Kickoff Financeiro · <Empresa>");
  - gravação e transcrição ligadas;
  - marcada como onboarding (fora do ExecScore).
- Fica guardado o registro do agendamento daquela empresa, com histórico.
- Sem nenhuma outra ação:
  - aparece na agenda da Danielle no Meet;
  - aparece no Google Agenda dela (convite, como as reuniões de hoje);
  - aparece na agenda do cliente no Plan (`agenda_do_cliente()` já devolve qualquer reunião da empresa);
  - aparece na situação lida pela esteira.
- **Lembretes:** como é uma reunião da Executoria com a empresa real, a ponte `comunidade_ponte` a manda para o Hub, que dispara os lembretes anti-no-show por WhatsApp e e-mail, como nas outras reuniões. (No Impulsão isso foi desligado, porque a reunião era da empresa organizadora.)

## 4. Diferenças em relação ao Kickoff Impulsão

| | Kickoff Impulsão | Agendamento pessoal (kickoff financeiro) |
|---|---|---|
| Formato | Sessão coletiva, até 5 empresas | 1:1, uma empresa por reunião |
| Horários | Sessões criadas antes na agenda | Calculados da disponibilidade da pessoa (`horariosLivres()`) |
| Empresa da reunião | A organizadora ("Customer Success") | O próprio cliente |
| Sala | Zoom (sala recorrente, inscrição individual) | Sala do Meet (`/rooms/<sala>`) |
| Gravação, transcrição, resumo | Não | Sim, como qualquer reunião |
| Presença | Manual ou pelo relatório do Zoom | Pela própria reunião: encerrada ou gravada = realizada; no-show marcado na agenda = faltou |
| Lembretes do Hub | Desligados | Ligados (pela ponte, sem mudança) |
| Plan | A empresa não vê a sessão | Aparece na agenda do cliente e na situação da esteira |

O que é reaproveitado do Impulsão:

- o padrão de convite por código (alfabeto, validade, revogar e reemitir);
- o limite de tentativas pela origem (HMAC do IP com `KICKOFF_ORIGEM_SECRET`);
- `KICKOFF_PUBLIC_BASE_URL`;
- o calendário público e o formulário em duas etapas;
- a regra "só o servidor fala com o banco".

## 5. Modelo (migration nova, `integracoes/agendamento/001_agendamento.sql`)

Tudo com RLS ligado, sem policies, só `service_role`, como as outras tabelas `agenda_*`. Nenhuma tabela existente muda. A situação lida pelo Plan sai por uma função (seção 8).

| Tabela | O que guarda |
|---|---|
| `agenda_agendamento_tipos` | O tipo: código (`kickoff_financeiro`), nome, quem conduz (`host_id`), duração, passo dos horários, antecedência mínima, horizonte, faixa de horário opcional (ex.: só 9h–17h), título padrão, gravar/transcrever/onboarding, `uma_vez_por_empresa`, ativo |
| `agenda_agendamento_convites` | Código de 12 caracteres, tipo, empresa (`client_tenants.id`), quem e quando criou, validade, revogação. Um convite em vigor por empresa e tipo. Não se apaga; só se revoga |
| `agenda_agendamento_reservas` | Tipo, empresa, convite, participante (nome, e-mail, telefone), horário pedido, `meeting_id` (a reunião criada), estado (`ativa`, `cancelada`), quem e quando criou ou cancelou |
| `agenda_agendamento_historico` | Só inclusão: `criada`, `cancelada`, `remarcada`, `participante_alterado`, com usuário ou "pelo link" e horário |
| `agenda_agendamento_limite_publico` | Tentativas por origem e por convite, em janela de 15 minutos |

**De onde vem a situação.** Data, horário, anfitrião e estado vêm da reunião, sem cópia. Se a equipe mover a reunião na agenda, a situação acompanha.

| Situação | Quando |
|---|---|
| `agendado` | Reserva ativa, reunião `scheduled` ou `live` |
| `realizado` | Reunião `ended` ou com gravação (a mesma regra do painel da agenda) |
| `faltou` | Reunião marcada como no-show na agenda |
| `cancelado` | Reserva cancelada ou reunião cancelada na agenda |

**Uma vez por empresa** (quando o tipo pede): a empresa só agenda de novo se o último agendamento foi cancelado ou se ela faltou. Realizado encerra. A conferência é feita dentro da função, com trava por empresa e tipo. Ela não depende de gatilho em `public.meetings`, porque mudar o estado da reunião na agenda já muda a situação.

## 6. Disponibilidade e concorrência

- **Horários oferecidos:** `horariosLivres()` do motor da agenda (`lib/agenda-engine/disponibilidade.ts`). Considera:
  - o expediente da pessoa (ou o padrão da empresa);
  - os bloqueios;
  - os feriados;
  - o buffer e os limites diários;
  - todas as reuniões não canceladas em que ela é anfitriã;
  - as reservas ativas ainda sem reunião.

  Por cima disso, o tipo aplica a antecedência mínima, o horizonte e a faixa de horário.
- **Na confirmação, tudo é conferido de novo no servidor**, depois de pegar uma trava por anfitrião no banco (`pg_advisory_xact_lock`). Dois clientes no mesmo horário: só um leva; o outro volta ao calendário com o aviso, e os dados digitados ficam.
- **Ordem da gravação:**
  1. a função do banco reserva o horário (trava, confere e insere a reserva);
  2. o servidor cria a reunião pelo caminho de sempre (`criarReunioes()`, com convite no Google);
  3. a função liga a reunião à reserva.

  Se a criação falhar, a reserva é cancelada, com o motivo no histórico.
- **Limite conhecido:** a equipe criando uma reunião pela agenda no mesmo segundo não pega essa trava. A agenda continua validando conflito ao salvar, e a reserva aparece como reunião assim que é ligada. É uma janela de poucos segundos, aceitável no começo.

## 7. Telas

- **Página pública** `/agendar/[codigo]`, sem login, `noindex`, `no-referrer`. O middleware libera `/agendar/*` e `/api/agendar/*`. Estados: carregando, link inválido/substituído/expirado, sem horários, horário que lotou ao confirmar, já agendado, realizado.
- **Seção da equipe** `/agenda/agendamentos`:
  - por tipo: gerar, copiar, reemitir e revogar link por empresa;
  - lista de empresas com a situação;
  - histórico;
  - cancelar ou remarcar em nome do cliente.

  Quem pode: admin, a pessoa que conduz o tipo e quem tiver a permissão nova `agendamento.manage`.
- **Configuração do tipo** (admin e a própria pessoa): duração, antecedência, horizonte, faixa de horário. A Danielle configura o expediente e os bloqueios dela em **Minha disponibilidade**, que já existe.

## 8. Contrato com o Plan

Função nova, no mesmo estilo de `agenda_do_cliente()`, chamada pelo Plan com o usuário logado:

```ts
const { data } = await supabase.rpc('agendamentos_das_empresas', {
  p_tipo: 'kickoff_financeiro',
  p_tenants: ['<uuid>', '...'], // opcional para cliente (sempre a própria empresa)
});
```

| coluna | observação |
|---|---|
| `tenant_id` | |
| `tipo` | `kickoff_financeiro` |
| `situacao` | `sem_link`, `link_enviado`, `agendado`, `realizado`, `faltou`, `cancelado` |
| `inicio`, `fim` | da reunião (UTC) |
| `conduz` | nome de quem conduz |
| `reuniao_id` | `meetings.id`, para cruzar com `agenda_do_cliente()` |
| `link_sala` | só quando `agendado` |
| `link_agendamento` | o link do convite em vigor, **só para a equipe** |
| `atualizado_em` | última mudança |

Quem vê:

- `CLIENT` e `COLLABORATOR` só veem a própria empresa, sem o link de agendamento;
- `EXECUTOR` e `MASTER` veem as empresas pedidas;
- sem login, permissão negada.

A esteira do Plan decide como mostrar cada situação. Marcar a etapa como concluída continua sendo do Plan, se e quando ele quiser usar `realizado`.

## 9. Fora desta primeira versão

- Ler o Google Agenda (decisão 2).
- O cliente remarcar ou cancelar sozinho pelo link (seção 11).
- Envio automático do link por e-mail ou WhatsApp.
- Levar o kickoff individual da CS para cá: o modelo já permite, mas fica para depois do piloto.

## 10. Fases

| Fase | Entrega | Mexe em produção? |
|---|---|---|
| 1 | Migration + regras puras + testes no PGlite (convite, reserva, concorrência, uma vez por empresa, situação) | Não (arquivo só) |
| 2 | Rotas públicas e página `/agendar/[codigo]`, criação da reunião pelo caminho de sempre | Não (código) |
| 3 | Seção da equipe e configuração do tipo | Não (código) |
| 4 | Função `agendamentos_das_empresas` + guia para o time do Plan (`docs/agendamento/integracao-plan.md`) | Não (arquivo só) |
| 5 | Aplicar a migration (com autorização), criar o tipo da Danielle, ela configurar o expediente, piloto com uma empresa | **Sim** |

## 11. Pontos para decidir (com o padrão proposto)

| Ponto | Padrão proposto |
|---|---|
| Duração | 60 min (o que ela usa hoje) |
| Antecedência mínima pelo link | 12 horas |
| Horizonte | 30 dias à frente |
| Horários de quanto em quanto | 30 min (:00 e :30) |
| Faixa do tipo | Sem faixa própria: vale o expediente dela |
| Título | "Kickoff Financeiro · <Empresa>" |
| Gravar e transcrever | Sim |
| Fora do ExecScore (onboarding) | Sim |
| Uma vez por empresa | Sim (pode agendar de novo se cancelou ou faltou) |
| Cliente remarcar ou cancelar sozinho | Não na primeira versão: fala com a equipe |
| Validade do link | 90 dias (como no Impulsão) |
| Convite do Google para o cliente | Sim, no e-mail informado |

## 12. Andamento

### Fase 1 (23/12/2026): migration e regras

- **Migration:** [integracoes/agendamento/001_agendamento.sql](../../integracoes/agendamento/001_agendamento.sql). **Não aplicada.** Depende da agenda 001, do kickoff 001 e do comercial 004 (já aplicadas).
- **Regras puras:** [lib/agendamento/regras.ts](../../lib/agendamento/regras.ts). Calculam os horários do link com o motor da agenda e tiram do que vai ao visitante os ids e as regras de cálculo.
- **Testes:** [lib/agendamento/banco.test.ts](../../lib/agendamento/banco.test.ts) (35, PGlite com as migrations reais) e [lib/agendamento/regras.test.ts](../../lib/agendamento/regras.test.ts) (12).

O que mudou em relação ao desenho:

- **O link fica gravado no convite.** O banco não conhece o endereço oficial (`KICKOFF_PUBLIC_BASE_URL`): o servidor passa o endereço ao gerar e o link completo fica no convite. Assim a função do Plan devolve `link_agendamento` pronto.
- **Estado `encerrada` na reserva.** Quando a empresa agenda de novo depois de faltar, de ter a reunião cancelada na agenda ou de ter feito a reunião num tipo que permite repetir, a reserva anterior fica `encerrada`, e a nova passa a valer. Uma reserva valendo por empresa e tipo.
- **O intervalo entre reuniões entra na conferência do banco.** O servidor calcula o intervalo de quem conduz (mínimo da empresa ou o da pessoa) e passa à função, que confere sobreposição com esse intervalo, sob trava.
- **Reserva sem reunião por mais de 15 minutos é cancelada** na próxima tentativa (servidor que caiu entre gravar a reserva e criar a reunião). Assim o horário não fica preso.
- **Cancelar pela equipe** marca a reserva e devolve a reunião, que o servidor cancela pelo caminho de sempre da agenda.
- **Permissão nova `agendamento.manage`** entra na lista de permissões do perfil do Meet. Também podem gerir o tipo quem o conduz e o admin.
- **Co-anfitrião:** a conferência no banco olha as reuniões em que a pessoa é dona. As reuniões em que ela é anfitriã adicional entram na conferência do servidor (motor da agenda com co-anfitrião).


### Fase 2 (23/12/2026): página e rotas públicas

- **Página:** `/agendar/<código>` ([app/agendar/[codigo]/page.tsx](../../app/agendar/[codigo]/page.tsx), [components/agendamento/AgendamentoPessoal.tsx](../../components/agendamento/AgendamentoPessoal.tsx)). Reaproveita o calendário e a moldura do Impulsão: no agendamento pessoal, o calendário não mostra vagas e o cabeçalho traz o nome do tipo.
- **Rotas:** `GET /api/agendar/<código>` e `POST /api/agendar/<código>/reservar`. São públicas no middleware e usam a mesma origem em hash (`KICKOFF_ORIGEM_SECRET`) e os mesmos cabeçalhos do Impulsão.
- **Servidor:** [lib/agendamento/servidor.ts](../../lib/agendamento/servidor.ts). Calcula os horários com o contexto da agenda de quem conduz, incluindo as reuniões em que ela é co-anfitriã. Confere o horário pedido antes de ir ao banco e passa o intervalo dela à reserva. Cria a reunião com `criarReunioes()`, com convite no Google para quem conduz, para a empresa e para o e-mail informado, e liga a reunião à reserva. Se a reunião não for criada, a reserva cai. Se ela for criada mas não puder ser ligada, a reunião é cancelada e a reserva cai.
- **Pedido repetido** (clique duplo) devolve a mesma reserva e não cria uma segunda reunião: só o primeiro pedido cria.
- **Testes:**
  - [lib/agendamento/servidor.test.ts](../../lib/agendamento/servidor.test.ts) (12);
  - [app/api/agendar/route.test.ts](../../app/api/agendar/route.test.ts) (5);
  - middleware ([lib/kickoff/middlewarePublico.test.ts](../../lib/kickoff/middlewarePublico.test.ts), 2 novos).
- **Não verificado:** a página não foi aberta no navegador. O app local fala com o banco de produção, onde a migration ainda não existe, então a página só mostraria o erro.

### Fase 3 (23/12/2026): seção da equipe

- **Seção:** `/agenda/agendamentos` ([components/agendamento/equipe/AgendamentosEquipe.tsx](../../components/agendamento/equipe/AgendamentosEquipe.tsx)), com entrada por um ícone no alto da agenda.
  - Quem vê: admin, quem tem a permissão "Agendamentos" (tela de usuários) e quem conduz algum tipo. Para os outros, a seção não existe.
- **Empresas do tipo:**
  - quem aparece: a carteira de quem conduz (executor ou executor financeiro), as que já têm link ou agendamento no tipo e as buscadas na hora;
  - o que mostra de cada uma: situação, data da reunião e participante;
  - filtros por situação e por nome.
- **Ações:**
  - gerar o link, que já é copiado;
  - trocar e desligar o link;
  - cancelar a reunião, pelo mesmo caminho da agenda (registro do cancelamento e evento do Google apagado). Pelo mesmo link, a empresa pode marcar de novo.
- **Configuração do tipo:**
  - quem a seção deixa mudar: duração, passo, antecedência, horizonte, faixa, título, gravar, transcrever, onboarding, validade do link e ligado/desligado;
  - só o admin troca quem conduz e o "uma vez por empresa", e só o admin cria tipo.
- **Banco:** função nova `agenda_agendamento_painel(tipo, incluir)`, só do servidor, na mesma migration.
- **Permissão:** `agendamento.manage` entra na tela de usuários (coluna "Agendamentos"). Até a migration ser aplicada, o banco recusa ligar esse interruptor.
- **Rotas:**
  - `GET/POST /api/agenda/agendamentos`;
  - `POST/PATCH /api/agenda/agendamentos/tipos`;
  - `GET /api/agenda/agendamentos/empresas`.
- **Testes:**
  - [lib/agendamento/equipeRegras.test.ts](../../lib/agendamento/equipeRegras.test.ts) (8);
  - [app/api/agenda/agendamentos/route.test.ts](../../app/api/agenda/agendamentos/route.test.ts) (7);
  - painel no banco ([lib/agendamento/banco.test.ts](../../lib/agendamento/banco.test.ts), 3 novos).

### Fase 4 (23/12/2026): guia para o Plan

- [docs/agendamento/integracao-plan.md](integracao-plan.md): como ler `agendamentos_das_empresas` na esteira. Cobre quem vê o quê, as colunas, o que cada situação quer dizer, como cruzar com `agenda_do_cliente()` pelo `reuniao_id` e uma sugestão de tela.
- O guia deixa claro que concluir a etapa é decisão do Plan: o Meet não escreve em `client_casa_progresso`.
- Nenhuma mudança de código nesta fase.

### Fase 5 (23/12/2026): produção, em andamento

- **Migration aplicada** em produção em 5 partes (`agendamento_001_parte1` a `parte5`). Os corpos das 29 funções em produção conferem, por hash, com [integracoes/agendamento/001_agendamento.sql](../../integracoes/agendamento/001_agendamento.sql). As tabelas estão com RLS ligado e sem acesso para `anon` e `authenticated`.
- **Tipo criado:** `kickoff_financeiro` ("Kickoff Financeiro"), conduzido pela Danielle, com os padrões da seção 11 e o título "Kickoff Financeiro · {empresa}".
- **Conferido sem gravar nada:** `agendamentos_das_empresas` e o painel devolvem as 11 empresas da carteira dela, todas em `sem_link`.
- **Falta:**
  - levar o código desta branch para produção (as páginas `/agendar` e `/agenda/agendamentos` ainda não existem lá);
  - ~~conferir `KICKOFF_PUBLIC_BASE_URL` e `KICKOFF_ORIGEM_SECRET` no servidor~~: existem no EasyPanel (conferido em 28/12/2026; endereço `https://meet.legacyexecutoria.com.br`);
  - a Danielle configurar o expediente em Minha disponibilidade (hoje ela não tem nenhum, e vale o padrão do Meet, de segunda a sexta, das 8h às 12h e das 13h às 18h) e bloquear lá os compromissos que só estão no Google;
  - piloto com uma empresa.

### Code review (23/12/2026)

Quatro problemas encontrados e corrigidos, cada um com teste (commit b2d82f9):

- o servidor confere o horário no motor sempre que o pedido não é a repetição do mesmo horário, mesmo com a página em "agendado";
- o teto de horários acompanha o horizonte e o passo do tipo (antes era fixo em 800);
- reserva sem reunião há mais de 15 minutos deixa de valer, e a página volta a oferecer horários;
- reserva que nunca virou reunião não aparece como "cancelado" para o Plan e a equipe.

As 4 funções do banco foram reaplicadas em produção (`agendamento_001_correcao_reserva_sem_reuniao`); as 29 funções conferem com o arquivo.
