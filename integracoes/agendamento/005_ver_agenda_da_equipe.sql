-- Permissão nova: ver a agenda completa dos colegas (liderança).
-- Sem ela, a agenda de um colega mostra só os horários como "Ocupado".
alter table public.meet_user_profile drop constraint if exists meet_user_profile_capacidades_ck;
alter table public.meet_user_profile add constraint meet_user_profile_capacidades_ck
  check (capacidades <@ array['kickoff_impulsao.manage', 'gravacoes.ver_todas', 'agendamento.manage', 'agenda.ver_equipe']::text[]);
