-- =============================================================================
-- Agendamento pelo link · 004: acompanhamento
--
-- A tela "Links de agendamento" deixa de listar a carteira inteira por tipo e
-- passa a mostrar, de todos os tipos juntos, as empresas que têm link ou
-- agendamento, com o que cada uma precisa.
--
--   - agenda_agendamento_aberturas: quando o cliente abriu o link (primeira e
--     última vez e quantas vezes). Só data e contagem, nada da pessoa. Aberturas
--     a menos de 30 minutos da anterior não contam de novo (recarregar a página).
--   - agenda_agendamento_registrar_abertura(codigo): o servidor chama ao abrir a
--     página pública com sucesso.
--   - agenda_agendamento_acompanhar(conduz): uma linha por empresa e tipo com
--     link em vigor ou agendamento; com conduz, só as que a pessoa conduz ou
--     que são da carteira dela.
--   - agenda_agendamento_historia(tipo, empresa): o que aconteceu, em ordem:
--     link gerado/desligado, primeira abertura e os passos do agendamento.
--
-- Depende de 001, 002 e 003. Idempotente.
-- =============================================================================

create table if not exists public.agenda_agendamento_aberturas (
  convite_id uuid primary key references public.agenda_agendamento_convites(id) on delete cascade,
  primeira_em timestamptz not null default now(),
  ultima_em timestamptz not null default now(),
  vezes int not null default 1 check (vezes >= 1)
);
alter table public.agenda_agendamento_aberturas enable row level security;
revoke all on public.agenda_agendamento_aberturas from anon, authenticated;
grant all on public.agenda_agendamento_aberturas to service_role;

-- O cliente abriu o link (página pública carregada com sucesso).
create or replace function public.agenda_agendamento_registrar_abertura(p_codigo text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.agenda_agendamento_aberturas as a (convite_id)
  select c.id from public.agenda_agendamento_convites c
   where c.codigo = lower(btrim(coalesce(p_codigo, ''))) and c.revogado_em is null
  on conflict (convite_id) do update
     set vezes = a.vezes + case when a.ultima_em < now() - interval '30 minutes' then 1 else 0 end,
         ultima_em = now()
$$;

-- Empresas com link em vigor ou agendamento, de todos os tipos.
create or replace function public.agenda_agendamento_acompanhar(p_conduz uuid default null)
returns table (
  tipo_id uuid,
  tipo_nome text,
  etapa_id int,
  tenant_id uuid,
  empresa text,
  da_carteira boolean,
  situacao text,
  inicio timestamptz,
  fim timestamptz,
  reuniao_id uuid,
  reserva_id uuid,
  reserva_ativa boolean,
  pelo_link boolean,
  participante_nome text,
  participante_email text,
  participante_telefone text,
  link text,
  link_criado_em timestamptz,
  link_expira_em timestamptz,
  aberturas int,
  primeira_abertura timestamptz,
  ultima_abertura timestamptz,
  conduz_id uuid,
  conduz text,
  atualizado_em timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  return query
  with alvo as (
    select cv.tipo_id, cv.tenant_id from public.agenda_agendamento_convites cv where cv.revogado_em is null
    union
    select r.tipo_id, r.tenant_id from public.agenda_agendamento_reservas r
     where not (r.reuniao_ligada_em is null and (r.status = 'cancelada'
                or (r.status = 'ativa' and r.criado_em < now() - interval '15 minutes')))
  ),
  linhas as (
    select a.tipo_id as t_id, a.tenant_id as e_id, u.*, cv.id as cv_id, cv.link as cv_link,
           cv.criado_em as cv_criado, cv.expira_em as cv_expira,
           case when cv.id is null then null else public._agenda_agendamento_host_do_convite(cv.id) end as cv_host,
           m.id as m_id, m.host_id as m_host, m.scheduled_start_at as m_ini, m.scheduled_end_at as m_fim,
           case when u.id is null then null else public._agenda_agendamento_situacao(u.id) end as sit
      from alvo a
      left join lateral (
        select r.* from public.agenda_agendamento_reservas r
         where r.tipo_id = a.tipo_id and r.tenant_id = a.tenant_id
           and not (r.reuniao_ligada_em is null and (r.status = 'cancelada'
                    or (r.status = 'ativa' and r.criado_em < now() - interval '15 minutes')))
         order by r.criado_em desc, r.id desc
         limit 1
      ) u on true
      left join public.meetings m on m.id = u.meeting_id
      left join public.agenda_agendamento_convites cv
        on cv.tipo_id = a.tipo_id and cv.tenant_id = a.tenant_id and cv.revogado_em is null
  )
  select l.t_id,
         t.nome,
         t.etapa_id,
         l.e_id,
         coalesce(nullif(btrim(c.name), ''), 'Empresa'),
         coalesce(p_conduz is not null and (c.executor_id = p_conduz or c.executor_financeiro_id = p_conduz), false),
         case when l.id is not null then l.sit
              when l.cv_id is not null and l.cv_expira > now() then 'link_enviado'
              else 'sem_link' end,
         case when l.id is not null then coalesce(l.m_ini, l.inicio) end,
         case when l.id is not null then coalesce(l.m_fim, l.m_ini + interval '1 hour', l.fim) end,
         l.m_id,
         l.id,
         l.status = 'ativa',
         l.convite_id is not null,
         l.participante_nome,
         l.participante_email,
         l.participante_telefone,
         l.cv_link,
         l.cv_criado,
         l.cv_expira,
         coalesce(ab.vezes, 0),
         ab.primeira_em,
         ab.ultima_em,
         h.id,
         h.name,
         greatest(l.atualizado_em, l.cv_criado, ab.ultima_em)
    from linhas l
    join public.agenda_agendamento_tipos t on t.id = l.t_id
    join public.client_tenants c on c.id = l.e_id
    left join public.agenda_agendamento_aberturas ab on ab.convite_id = l.cv_id
    -- Quem conduz: o da reunião marcada; sem reunião valendo, o do link em vigor.
    left join public.users h on h.id = case
      when l.id is not null and l.sit = 'agendado' then coalesce(l.m_host, l.host_id)
      else coalesce(l.cv_host, l.m_host, l.host_id) end
   where p_conduz is null
      or h.id = p_conduz
      or c.executor_id = p_conduz
      or c.executor_financeiro_id = p_conduz
   order by coalesce(l.m_ini, l.inicio) nulls last, c.name;
end $$;

-- O que aconteceu com o agendamento de uma empresa num tipo, do mais novo ao mais antigo.
create or replace function public.agenda_agendamento_historia(p_tipo_id uuid, p_tenant_id uuid)
returns table (em timestamptz, evento text, detalhe text, por text, pelo_link boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select * from (
    select cv.criado_em, 'link_gerado'::text,
           'Conduz: ' || coalesce((select u.name from public.users u
                                    where u.id = public._agenda_agendamento_host_do_convite(cv.id)), '—'),
           (select u.name from public.users u where u.id = cv.criado_por), false
      from public.agenda_agendamento_convites cv
     where cv.tipo_id = p_tipo_id and cv.tenant_id = p_tenant_id
    union all
    select cv.revogado_em, 'link_desligado', cv.motivo_revogacao,
           (select u.name from public.users u where u.id = cv.revogado_por), false
      from public.agenda_agendamento_convites cv
     where cv.tipo_id = p_tipo_id and cv.tenant_id = p_tenant_id and cv.revogado_em is not null
    union all
    select ab.primeira_em, 'link_aberto',
           case when ab.vezes > 1 then 'Aberto ' || ab.vezes || ' vezes; a última em '
                  || to_char(ab.ultima_em at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI') end,
           null, true
      from public.agenda_agendamento_aberturas ab
      join public.agenda_agendamento_convites cv on cv.id = ab.convite_id
     where cv.tipo_id = p_tipo_id and cv.tenant_id = p_tenant_id
    union all
    select hi.em, 'reserva_' || hi.evento, hi.detalhe,
           (select u.name from public.users u where u.id = hi.por), hi.pelo_link
      from public.agenda_agendamento_historico hi
      join public.agenda_agendamento_reservas r on r.id = hi.reserva_id
     where r.tipo_id = p_tipo_id and r.tenant_id = p_tenant_id
  ) x (em, evento, detalhe, por, pelo_link)
  order by em desc
  limit 100
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.agenda_agendamento_registrar_abertura(text)',
    'public.agenda_agendamento_acompanhar(uuid)',
    'public.agenda_agendamento_historia(uuid, uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

-- Rollback (manual): drop das 3 funções e da tabela agenda_agendamento_aberturas.
