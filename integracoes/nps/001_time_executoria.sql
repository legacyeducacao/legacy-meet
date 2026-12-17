-- Time da Executoria (NPS por time). Vazio = automático: quem está marcado
-- no Legacy Plan como executor financeiro (users.executor_financeiro) é da
-- Executoria Financeira; os demais executores (role EXECUTOR) são da
-- Executoria de Gestão; o resto fica sem time. O valor salvo aqui manda.
alter table public.meet_user_profile
  add column if not exists time_executoria text
  constraint meet_user_profile_time_executoria_ck check (time_executoria in ('gestao', 'financeira', 'cs', 'nenhum'));

comment on column public.meet_user_profile.time_executoria is
  'Time da Executoria: gestao, financeira, cs ou nenhum. NULL = automático (financeira pelo Plan, gestao para executores).';
