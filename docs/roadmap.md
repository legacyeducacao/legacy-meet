# Roadmap do Meet

Itens decididos para depois. Cada um diz o problema, o impacto e o caminho.

## Convidados de fora no evento do Google criado depois

Registrado em 29/12/2026, no code review antes de publicar a branch `fix/review-do-dia`.

**Problema.** Ao criar uma reunião, os convidados de fora (`guestEmails`) seguem direto para o Google e não ficam salvos no banco. Às vezes o evento do Google não sai na criação: o Google falhou, ou a reunião foi criada sem convidados. Nesses casos, quando alguém é convidado depois (`garantirEventoGoogle`, em `lib/eventoGoogle.ts`), o evento novo leva a pessoa anfitriã, as anfitriãs adicionais, o e-mail da empresa e quem reservou pelo link. Os convidados de fora ficam sem convite, e a tela ainda mostra "Convite enviado".

**Impacto.** É raro, porque exige que a criação no Google tenha falhado ou não tenha acontecido. Quando acontece, o convidado de fora não recebe nada e ninguém fica sabendo.

**Caminho.**
1. Guardar os convidados de fora com a reunião. Pode ser uma tabela própria, por exemplo `meet_meeting_convidados(meeting_id, email)`, ou uma coluna em `meet_meeting_sector`. É uma migration nova em `integracoes/agendamento/`, aplicada em produção.
2. Gravar esses e-mails em `criarReunioes` (`lib/meetingsCore.ts`) e incluí-los nos convidados de `garantirEventoGoogle`.
3. Como alternativa mínima, sem mudar o banco: quando o evento é criado depois, trocar o aviso por "convite enviado à equipe e à empresa", para não prometer o que não aconteceu.
