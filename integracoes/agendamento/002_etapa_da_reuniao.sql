-- =============================================================================
-- Agendamento pessoal 002: a reunião sabe que etapa da casa ela cumpre (28/12/2026)
-- =============================================================================
-- STATUS: arquivo novo; aplicar depois da 001.
--
-- Por que: o KickOff Financeiro (e a "Reunião de rotinas e acordos") é uma etapa
-- da casa Financeira no Plan (casa_trilha_itens). Até aqui o Plan adivinhava a
-- reunião pelo título ("kick"), e os onboardings da Danielle se chamam
-- "Onboarding ETF Legacy - ...". Agora a reunião carrega a etapa:
--   - quem agenda pelo link já entra como a etapa do tipo (agenda_agendamento_tipos.casa/etapa_id);
--   - na agenda, a equipe marca a etapa de uma reunião (agenda_reuniao_definir_etapa).
--
-- Reunião marcada pela equipe vira também uma reserva "marcada pela equipe"
-- (convite_id nulo) do tipo daquela etapa. Assim a seção de agendamentos, a
-- função do Plan (agendamentos_das_empresas) e a página pública enxergam o
-- KickOff feito fora do link sem nenhuma regra nova: realizado encerra (o link
-- responde "já realizado"), cancelado ou faltou libera de novo.
--
-- O que o Plan faz com isso (concluir a etapa, linha do tempo, esteira) fica no
-- repositório do Plan (bsc-legacy, 20261228b).
--
-- Tudo com RLS ligado, sem policies, só service_role, como as outras agenda_*.
-- Idempotente: pode rodar de novo.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. A etapa da reunião
-- ---------------------------------------------------------------------------
create table if not exists public.agenda_reuniao_etapa (
  meeting_id uuid primary key references public.meetings(id) on delete cascade,
  casa text not null check (casa in ('financeira')),
  etapa_id int not null check (etapa_id > 0),
  -- agendamento: veio do link; equipe: marcada na agenda; carga: do passado.
  origem text not null check (origem in ('agendamento', 'equipe', 'carga')),
  marcado_por uuid references public.users(id) on delete set null,
  marcado_em timestamptz not null default now()
);
create index if not exists agenda_reuniao_etapa_etapa_idx on public.agenda_reuniao_etapa (casa, etapa_id);

alter table public.agenda_reuniao_etapa enable row level security;
revoke all on public.agenda_reuniao_etapa from anon, authenticated;
grant all on public.agenda_reuniao_etapa to service_role;

-- A etapa existe na trilha da casa (tabela do Plan; fora do banco do Plan, como
-- nos testes, a conferência fica com a função que marca).
do $$
begin
  if to_regclass('public.casa_trilha_itens') is not null
     and not exists (select 1 from pg_constraint where conname = 'agenda_reuniao_etapa_trilha_fk') then
    alter table public.agenda_reuniao_etapa
      add constraint agenda_reuniao_etapa_trilha_fk foreign key (casa, etapa_id)
      references public.casa_trilha_itens (casa, etapa_id);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. O tipo de agendamento diz que etapa ele cumpre
-- ---------------------------------------------------------------------------
alter table public.agenda_agendamento_tipos
  add column if not exists casa text check (casa is null or casa in ('financeira')),
  add column if not exists etapa_id int check (etapa_id is null or etapa_id > 0);
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'agenda_agendamento_tipos_etapa_ck') then
    alter table public.agenda_agendamento_tipos
      add constraint agenda_agendamento_tipos_etapa_ck check ((casa is null) = (etapa_id is null));
  end if;
end $$;
-- Um tipo por etapa: a reunião marcada na agenda sabe de qual tipo é a reserva.
create unique index if not exists agenda_agendamento_tipos_etapa_key
  on public.agenda_agendamento_tipos (casa, etapa_id) where casa is not null;

-- O KickOff Financeiro é a etapa 1 da casa Financeira.
update public.agenda_agendamento_tipos
   set casa = 'financeira', etapa_id = 1
 where codigo = 'kickoff_financeiro' and casa is null;

-- ---------------------------------------------------------------------------
-- 3. Reserva ligada a uma reunião -> a reunião ganha a etapa do tipo
-- ---------------------------------------------------------------------------
create or replace function public._agenda_reserva_marca_etapa()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.meeting_id is not null and old.meeting_id is null then
    insert into public.agenda_reuniao_etapa (meeting_id, casa, etapa_id, origem, marcado_por)
    select new.meeting_id, t.casa, t.etapa_id, 'agendamento', new.criado_por
      from public.agenda_agendamento_tipos t
     where t.id = new.tipo_id and t.casa is not null
    on conflict (meeting_id) do nothing;
  end if;
  return null;
end $$;

drop trigger if exists agenda_reserva_marca_etapa on public.agenda_agendamento_reservas;
create trigger agenda_reserva_marca_etapa
  after update of meeting_id on public.agenda_agendamento_reservas
  for each row execute function public._agenda_reserva_marca_etapa();

-- ---------------------------------------------------------------------------
-- 4. Etapa marcada (ou desmarcada) na agenda -> reserva "marcada pela equipe"
-- ---------------------------------------------------------------------------
create or replace function public._agenda_reuniao_etapa_sincronizar()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m record;
  v_t public.agenda_agendamento_tipos%rowtype;
  v_atual public.agenda_agendamento_reservas%rowtype;
  v_sit text;
  v_id uuid;
  v_empresa text;
  v_email text;
begin
  -- Saiu (ou trocou de etapa): a reserva que a etapa tinha criado deixa de valer
  -- e some do painel, como se nunca tivesse existido.
  if tg_op in ('DELETE', 'UPDATE') then
    if tg_op = 'DELETE' or (new.casa, new.etapa_id) is distinct from (old.casa, old.etapa_id) then
      for v_id in
        update public.agenda_agendamento_reservas r
           set status = 'cancelada', meeting_id = null, reuniao_ligada_em = null,
               cancelado_em = now(), atualizado_em = now(),
               motivo_cancelamento = 'Etapa desmarcada na agenda'
         where r.meeting_id = old.meeting_id and r.convite_id is null and r.status = 'ativa'
        returning r.id
      loop
        perform public._agenda_agendamento_registrar(v_id, 'cancelada', null, false, 'Etapa desmarcada na agenda');
      end loop;
    end if;
    if tg_op = 'DELETE' then
      return null;
    end if;
    if (new.casa, new.etapa_id) is not distinct from (old.casa, old.etapa_id) then
      return null;
    end if;
  end if;

  -- Já é a reunião de uma reserva (veio do link): nada a criar.
  if exists (select 1 from public.agenda_agendamento_reservas r where r.meeting_id = new.meeting_id) then
    return null;
  end if;

  select * into v_t from public.agenda_agendamento_tipos t
   where t.casa = new.casa and t.etapa_id = new.etapa_id;
  if v_t.id is null then
    return null; -- etapa sem tipo de agendamento: só fica marcada
  end if;

  select m.id, m.tenant_id, m.host_id, m.scheduled_start_at, m.scheduled_end_at, m.status
    into v_m from public.meetings m where m.id = new.meeting_id;
  if v_m.tenant_id is null then
    raise exception 'A reunião precisa ser de uma empresa para cumprir uma etapa.' using errcode = '22023';
  end if;

  perform public._agenda_agendamento_travar(v_t.id, v_m.tenant_id, null);
  select * into v_atual from public.agenda_agendamento_reservas
   where id = public._agenda_agendamento_reserva_ativa(v_t.id, v_m.tenant_id) for update;
  if v_atual.id is not null then
    v_sit := public._agenda_agendamento_situacao(v_atual.id);
    if v_sit = 'agendado' and v_atual.meeting_id is distinct from new.meeting_id then
      raise exception 'Esta empresa já tem % agendado para %. Cancele aquele antes de marcar outra reunião.',
        v_t.nome, to_char(coalesce((select m.scheduled_start_at from public.meetings m where m.id = v_atual.meeting_id), v_atual.inicio)
                          at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI')
        using errcode = '22023';
    end if;
    update public.agenda_agendamento_reservas set status = 'encerrada', atualizado_em = now() where id = v_atual.id;
    perform public._agenda_agendamento_registrar(v_atual.id, 'encerrada', new.marcado_por, false,
      'Outra reunião marcada como ' || v_t.nome || ' na agenda (' || v_sit || ')');
  end if;

  select coalesce(nullif(btrim(c.name), ''), 'Empresa'), coalesce(lower(nullif(btrim(to_jsonb(c)->>'email'), '')), '')
    into v_empresa, v_email from public.client_tenants c where c.id = v_m.tenant_id;

  insert into public.agenda_agendamento_reservas
    (tipo_id, tenant_id, convite_id, host_id, inicio, fim, participante_nome, participante_email,
     meeting_id, reuniao_ligada_em, criado_por)
  values
    (v_t.id, v_m.tenant_id, null, coalesce(v_m.host_id, v_t.host_id), v_m.scheduled_start_at,
     greatest(coalesce(v_m.scheduled_end_at, v_m.scheduled_start_at + interval '1 hour'), v_m.scheduled_start_at + interval '1 minute'),
     left(case when char_length(v_empresa) < 2 then rpad(v_empresa, 2, '.') else v_empresa end, 200),
     left(v_email, 254), new.meeting_id, now(), new.marcado_por)
  returning id into v_id;
  perform public._agenda_agendamento_registrar(v_id, 'criada', new.marcado_por, false,
    case new.origem when 'carga' then 'Reunião do passado marcada como ' || v_t.nome
                    else 'Marcado na agenda pela equipe' end);
  return null;
end $$;

drop trigger if exists agenda_reuniao_etapa_sincronizar on public.agenda_reuniao_etapa;
create trigger agenda_reuniao_etapa_sincronizar
  after insert or update or delete on public.agenda_reuniao_etapa
  for each row execute function public._agenda_reuniao_etapa_sincronizar();

-- ---------------------------------------------------------------------------
-- 5. Marcar ou desmarcar a etapa de uma reunião (servidor do Meet, pela agenda)
-- ---------------------------------------------------------------------------
-- p_casa nulo = desmarcar. Quem pode mexer na reunião é conferido no servidor.
-- Devolve {"status": "ok", "casa", "etapa_id"}.
create or replace function public.agenda_reuniao_definir_etapa(p_meeting_id uuid, p_casa text, p_etapa_id int, p_usuario uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid;
  v_ligada boolean;
  v_existe boolean;
begin
  select m.tenant_id into v_tenant from public.meetings m where m.id = p_meeting_id for update;
  if not found then
    raise exception 'Reunião não encontrada.' using errcode = 'P0002';
  end if;

  if p_casa is null then
    delete from public.agenda_reuniao_etapa where meeting_id = p_meeting_id;
    return jsonb_build_object('status', 'ok', 'casa', null, 'etapa_id', null);
  end if;

  if p_casa <> 'financeira' or p_etapa_id is null then
    raise exception 'Etapa inválida.' using errcode = '22023';
  end if;
  -- A casa precisa estar ligada para a empresa (coluna do Plan; sem ela, não confere).
  select (to_jsonb(c)->>'casa_financeira_ativa')::boolean into v_ligada from public.client_tenants c where c.id = v_tenant;
  if v_ligada is false then
    raise exception 'A casa Financeira não está ligada para esta empresa no Plan.' using errcode = '22023';
  end if;
  if to_regclass('public.casa_trilha_itens') is not null then
    execute 'select exists (select 1 from public.casa_trilha_itens where casa = $1 and etapa_id = $2)'
      into v_existe using p_casa, p_etapa_id;
    if not v_existe then
      raise exception 'Etapa inválida.' using errcode = '22023';
    end if;
  end if;

  insert into public.agenda_reuniao_etapa (meeting_id, casa, etapa_id, origem, marcado_por)
  values (p_meeting_id, p_casa, p_etapa_id, 'equipe', p_usuario)
  on conflict (meeting_id) do update
    set casa = excluded.casa, etapa_id = excluded.etapa_id, origem = 'equipe',
        marcado_por = excluded.marcado_por, marcado_em = now()
    where (public.agenda_reuniao_etapa.casa, public.agenda_reuniao_etapa.etapa_id)
          is distinct from (excluded.casa, excluded.etapa_id);
  return jsonb_build_object('status', 'ok', 'casa', p_casa, 'etapa_id', p_etapa_id);
end $$;

-- ---------------------------------------------------------------------------
-- 6. O que aconteceu no agendamento de uma empresa (para a esteira do Plan)
-- ---------------------------------------------------------------------------
-- Mesma situação de agendamentos_das_empresas, para uma empresa, com as datas
-- de cada passo: {"tipo", "situacao", "inicio", "fim", "reuniao_id", "conduz",
-- "pelo_link", "link_enviado_em", "agendado_em", "atualizado_em"} ou null.
-- Só para outras funções do banco (a esteira do Plan confere quem lê).
create or replace function public._agenda_agendamento_da_empresa(p_tipo_codigo text, p_tenant_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with t as (select * from public.agenda_agendamento_tipos where codigo = p_tipo_codigo),
  u as (
    select r.* from public.agenda_agendamento_reservas r, t
     where r.tipo_id = t.id and r.tenant_id = p_tenant_id
       and not (r.reuniao_ligada_em is null and (r.status = 'cancelada'
                or (r.status = 'ativa' and r.criado_em < now() - interval '15 minutes')))
     order by r.criado_em desc, r.id desc
     limit 1
  ),
  cv as (
    select c.* from public.agenda_agendamento_convites c, t
     where c.tipo_id = t.id and c.tenant_id = p_tenant_id
     order by c.criado_em desc limit 1
  )
  select jsonb_build_object(
           'tipo', t.codigo,
           'situacao', case when u.id is not null then public._agenda_agendamento_situacao(u.id)
                            when cv.id is not null and cv.revogado_em is null and cv.expira_em > now() then 'link_enviado'
                            else 'sem_link' end,
           'inicio', case when u.id is not null then coalesce(m.scheduled_start_at, u.inicio) end,
           'fim', case when u.id is not null then coalesce(m.scheduled_end_at, m.scheduled_start_at + interval '1 hour', u.fim) end,
           'reuniao_id', m.id,
           'conduz', case when u.id is not null then coalesce(nullif(btrim(h.name), ''), 'Equipe Legacy') end,
           'pelo_link', case when u.id is not null then u.convite_id is not null end,
           'link_enviado_em', cv.criado_em,
           'agendado_em', u.criado_em,
           'atualizado_em', greatest(u.atualizado_em, cv.criado_em))
    from t
    left join u on true
    left join public.meetings m on m.id = u.meeting_id
    left join public.users h on h.id = coalesce(m.host_id, u.host_id)
    left join cv on true
$$;

-- ---------------------------------------------------------------------------
-- 7. Permissões
-- ---------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'public._agenda_reserva_marca_etapa()',
    'public._agenda_reuniao_etapa_sincronizar()',
    'public.agenda_reuniao_definir_etapa(uuid, text, int, uuid)',
    'public._agenda_agendamento_da_empresa(text, uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

commit;

-- =============================================================================
-- Passo de dado (rodado à parte em 28/12/2026): os KickOffs financeiros que já
-- aconteceram, feitos antes desta migration com títulos livres ("Onboarding ETF
-- Legacy - ..."). Para cada empresa com a casa Financeira ligada, a primeira
-- reunião de onboarding conduzida pela executora ou coordenadora financeira:
--
--   insert into public.agenda_reuniao_etapa (meeting_id, casa, etapa_id, origem)
--   select distinct on (m.tenant_id) m.id, 'financeira', 1, 'carga'
--     from public.meetings m join public.client_tenants c on c.id = m.tenant_id
--    where c.casa_financeira_ativa
--      and m.host_id in (c.executor_financeiro_id, c.coordenador_financeiro_id)
--      and m.status <> 'canceled' and m.title ilike '%onboarding%'
--    order by m.tenant_id, m.scheduled_start_at
--   on conflict (meeting_id) do nothing;
--
-- Rollback: delete from agenda_reuniao_etapa (o gatilho desfaz as reservas da
-- equipe); drop das funções e gatilhos acima; alter table agenda_agendamento_tipos
-- drop column casa, drop column etapa_id; drop table agenda_reuniao_etapa.
-- =============================================================================
