# Agendamentos pelo link no Legacy Plan

O Legacy Meet é o dono dos agendamentos pelo link: o link de cada empresa, o horário escolhido e a reunião. O primeiro é o kickoff financeiro, conduzido pela Danielle. O Plan só lê, por uma função do banco (Supabase `eddfdgefrwjxfafkkzls`) chamada com o usuário logado no Plan. É a mesma forma de `agenda_do_cliente()` ([docs/agenda/integracao-plan-cliente.md](../agenda/integracao-plan-cliente.md)).

**Disponível em produção desde 23/12/2026.** A migration é [integracoes/agendamento/001_agendamento.sql](../../integracoes/agendamento/001_agendamento.sql).

## A função: `agendamentos_das_empresas(p_tipo, p_tenants)`

```ts
// Equipe (EXECUTOR ou MASTER): as empresas que a tela mostra.
const { data, error } = await supabase.rpc('agendamentos_das_empresas', {
  p_tipo: 'kickoff_financeiro',
  p_tenants: ['<client_tenants.id>', '...'], // até 1000 por chamada
});

// Cliente (CLIENT ou COLLABORATOR): sempre a própria empresa; p_tenants é ignorado.
const { data } = await supabase.rpc('agendamentos_das_empresas', { p_tipo: 'kickoff_financeiro' });
```

`p_tipo` é o código do tipo de agendamento. Hoje só existe `kickoff_financeiro`. Um código que não existe volta lista vazia.

Uma linha por empresa pedida que existe em `client_tenants`. Empresas inexistentes ficam de fora.

| coluna | tipo | observação |
|---|---|---|
| `tenant_id` | uuid | `client_tenants.id` |
| `tipo` | text | o mesmo `p_tipo` |
| `situacao` | text | ver a tabela abaixo |
| `inicio`, `fim` | timestamptz | da reunião (se a equipe mover, o novo horário), em UTC; mostrar em `America/Sao_Paulo`. Nulos em `sem_link` e `link_enviado` |
| `conduz` | text | nome de quem conduz a reunião (`Equipe Legacy` se não tiver nome). Nulo sem agendamento |
| `reuniao_id` | uuid | `meetings.id`. É o mesmo `reuniao_id` de `agenda_do_cliente()`, para cruzar |
| `link_sala` | text | link para entrar na reunião. Só vem com a reunião marcada (`agendado`). Nos segundos em que o Meet ainda cria a reunião depois da escolha do horário, a linha já é `agendado`, com o horário escolhido, mas sem `reuniao_id` nem `link_sala` |
| `link_agendamento` | text | o link de agendamento em vigor da empresa. **Só para a equipe**: para o cliente vem sempre nulo |
| `atualizado_em` | timestamptz | última mudança conhecida (agendamento, link ou histórico). Pode ser nulo em `sem_link` |

## O que cada situação quer dizer

| situação | quando | o que a empresa pode fazer pelo link |
|---|---|---|
| `sem_link` | a empresa nunca recebeu link, ou o link foi desligado ou venceu sem agendamento | nada: a equipe precisa gerar o link |
| `link_enviado` | tem link em vigor e ainda não marcou | escolher um horário |
| `agendado` | marcou e a reunião está de pé | ver o horário e entrar pela sala |
| `realizado` | a reunião aconteceu: encerrada ou com gravação (mesma regra da agenda) | nada: o kickoff financeiro vale uma vez por empresa |
| `faltou` | a equipe marcou "o cliente não compareceu" na agenda | marcar de novo pelo mesmo link |
| `cancelado` | a reunião foi cancelada, pela seção de agendamentos ou direto na agenda | marcar de novo pelo mesmo link |

Vale sempre o agendamento mais recente da empresa. Se ela faltou e marcou de novo, a linha mostra o novo (`agendado`).

A situação vem da própria reunião do Meet, sem cópia. Se a equipe mover a reunião, cancelar ou marcar falta na agenda, a próxima chamada já mostra a mudança. Não há aviso em tempo real: chame a função ao abrir a tela e evite guardar o resultado por muito tempo.

## Quem vê o quê

- **`CLIENT` e `COLLABORATOR`** com `users.tenant_id`: só a linha da própria empresa, sem `link_agendamento`.
- **`EXECUTOR` e `MASTER`:** as empresas pedidas em `p_tenants`, com `link_agendamento`. Sem `p_tenants`, a lista volta vazia. Com mais de 1000, a função recusa (`22023`): divida em lotes.
- **Qualquer outro papel, ou sem login:** a função recusa com permissão negada (`42501`). Isso é diferente de `agenda_do_cliente()`, que volta lista vazia: trate o erro na tela.

Não sai nada além do que está na tabela: nem e-mail, nem telefone do participante, nem motivo de cancelamento.

## Sugestão para a esteira

- **Etapa do kickoff financeiro:** mostrar a situação, a data em `agendado` e o botão do `link_sala` para o cliente.
- **Para a equipe:** o `link_agendamento` com um botão "Copiar link", quando a situação é `link_enviado`, `faltou` ou `cancelado`.
- **Concluir a etapa:** é decisão do Plan. O Meet não escreve em `client_casa_progresso`. Se o Plan quiser, `realizado` pode marcar a etapa como concluída, e as outras situações a deixam em aberto.

## Onde está a definição

`agendamentos_das_empresas` em [integracoes/agendamento/001_agendamento.sql](../../integracoes/agendamento/001_agendamento.sql), seção 7, com testes em [lib/agendamento/banco.test.ts](../../lib/agendamento/banco.test.ts).

O Plan não deve ler as tabelas `agenda_agendamento_*` direto: elas têm RLS fechado e só o servidor do Meet as acessa. Se precisar de outro campo, peça ao time do Meet para ajustar a função.

## A etapa da reunião (002) e o que o Plan faz com ela

Desde [002_etapa_da_reuniao.sql](../../integracoes/agendamento/002_etapa_da_reuniao.sql), toda reunião do Meet pode dizer que etapa da casa Financeira ela cumpre, em `agenda_reuniao_etapa`. Hoje há duas etapas, a 1 (KickOff) e a 6 (rotinas e acordos). O nome da reunião deixa de importar.

- **Marcada pelo link:** o agendamento grava a etapa do tipo (`kickoff_financeiro` → etapa 1), com origem `agendamento`.
- **Marcada pela equipe:** no detalhe da reunião, na agenda, aparece o campo "Etapa da casa Financeira". Quem vê o campo: a dupla financeira do cliente e quem pode alterar a reunião. Marcar a etapa 1 cria uma reserva "marcada pela equipe". Assim, o painel de agendamentos também a conta, e a empresa não fica com dois KickOffs agendados.
- **Carga de 28/12/2026:** os 9 KickOffs que já tinham acontecido foram marcados com origem `carga`.

No Plan, a migration `20261228b_reunioes_da_casa_financeira.sql` faz duas coisas:
- **Conclui a etapa sozinha.** Isso acontece quando a reunião termina ou ganha gravação. A data é a de quando ela aconteceu, o autor é "Legacy Meet", e a linha do tempo anota "Reunião realizada: …". Se a equipe já concluiu ou pulou a etapa, nada muda.
- **Mostra mais na `esteira_do_cliente`.** Ela devolve todas as reuniões da casa (com `etapa`, `financeira` e `gravada`) e o objeto `kickoff_financeiro`, que vem de `_agenda_agendamento_da_empresa`. É com isso que a linha do tempo mostra "Link enviado" e "Cliente agendou".
