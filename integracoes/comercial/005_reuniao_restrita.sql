-- Reunião restrita: a gravação, a transcrição e o resumo ficam só com os
-- anfitriões (dono e adicionais) e os admins, em qualquer setor. Quem é do
-- mesmo setor e quem tem "Ver todas as gravações" deixa de ver. ExecScore,
-- NPS e o arquivo no Drive seguem como nas outras reuniões.
-- Ticket LGC-000100 (Joel Rodrigues, 1:1 no Meet). Decisão do usuário em 18/12/2026.
-- Rodar ANTES de publicar o código que lê a coluna.
alter table public.meet_meeting_sector
  add column if not exists restrita boolean not null default false;
