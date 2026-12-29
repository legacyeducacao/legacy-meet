-- =============================================================================
-- Agendamento pelo link · 003: o link é de quem gera
--
-- O tipo vira modelo da reunião (nome, duração, regras, etapa do Plan), da
-- equipe toda. Quem conduz passa a ser do LINK: quem gera conduz (ou quem
-- gerencia escolhe outra pessoa). O cliente vê a agenda de quem conduz o link.
--
--   - agenda_agendamento_tipos.host_id vira opcional: "quem conduz por padrão"
--     (só para os links antigos, que não guardavam quem conduz).
--   - agenda_agendamento_convites.host_id: quem conduz o link. Nulo = link
--     antigo, vale o do tipo.
--   - Um link em vigor por empresa e tipo, como antes: gerar com outra pessoa
--     troca o link (o antigo para de abrir), e a empresa nunca tem dois
--     agendamentos do mesmo tipo.
--   - Gerar link: qualquer pessoa da equipe gera o próprio; para outra pessoa,
--     só admin ou quem gerencia agendamentos. Trocar e desligar: quem conduz o
--     link, quem conduz o tipo, admin ou quem gerencia.
--   - O painel mostra quem conduz cada empresa e a carteira de quem pediu.
--
-- Depende de 001 e 002. Idempotente.
-- =============================================================================

alter table public.agenda_agendamento_tipos alter column host_id drop not null;

alter table public.agenda_agendamento_convites
  add column if not exists host_id uuid references public.users(id);

-- Quem conduz o link (o do tipo, para os links antigos).
create or replace function public._agenda_agendamento_host_do_convite(p_convite_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(c.host_id, t.host_id)
    from public.agenda_agendamento_convites c
    join public.agenda_agendamento_tipos t on t.id = c.tipo_id
   where c.id = p_convite_id
$$;

-- Admin do Meet ou quem tem agendamento.manage.
create or replace function public._agenda_agendamento_gerencia(p_usuario uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.meet_user_profile p
                  where p.user_id = p_usuario and (p.is_admin or 'agendamento.manage' = any (p.capacidades)))
$$;

-- Pode gerar um link do tipo conduzido por p_host? A própria pessoa, ou quem gerencia.
create or replace function public._agenda_agendamento_exigir_link(p_tipo_id uuid, p_host uuid, p_usuario uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_usuario is null then
    raise exception 'Faça login para gerar o link.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.agenda_agendamento_tipos t where t.id = p_tipo_id) then
    raise exception 'Tipo de agendamento não encontrado.' using errcode = 'P0002';
  end if;
  if p_host is null or not exists (select 1 from public.users u where u.id = p_host) then
    raise exception 'Quem conduz: pessoa não encontrada.' using errcode = '23503';
  end if;
  if p_host <> p_usuario and not public._agenda_agendamento_gerencia(p_usuario) then
    raise exception 'Só admin ou quem gerencia agendamentos gera link para outra pessoa conduzir.' using errcode = '42501';
  end if;
end $$;

-- Pode trocar ou desligar o link em vigor da empresa? Quem conduz o link, quem
-- conduz o tipo, admin ou quem gerencia.
create or replace function public._agenda_agendamento_exigir_dono_do_link(p_tipo_id uuid, p_tenant_id uuid, p_usuario uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_usuario is null then
    raise exception 'Faça login para gerenciar os agendamentos.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.agenda_agendamento_tipos t where t.id = p_tipo_id) then
    raise exception 'Tipo de agendamento não encontrado.' using errcode = 'P0002';
  end if;
  if public._agenda_agendamento_gerencia(p_usuario)
     or exists (select 1 from public.agenda_agendamento_tipos t where t.id = p_tipo_id and t.host_id = p_usuario)
     or exists (select 1 from public.agenda_agendamento_convites c
                 where c.tipo_id = p_tipo_id and c.tenant_id = p_tenant_id and c.revogado_em is null
                   and public._agenda_agendamento_host_do_convite(c.id) = p_usuario)
  then
    return;
  end if;
  raise exception 'Só quem conduz este link, admin ou quem gerencia agendamentos pode fazer isso.' using errcode = '42501';
end $$;

-- ---------------------------------------------------------------------------
-- Convites com quem conduz
-- ---------------------------------------------------------------------------

drop function if exists public._agenda_agendamento_convite_novo(uuid, uuid, text, int, uuid);
create or replace function public._agenda_agendamento_convite_novo(
  p_tipo_id uuid, p_tenant_id uuid, p_base text, p_validade_dias int, p_usuario uuid, p_host uuid)
returns public.agenda_agendamento_convites
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.agenda_agendamento_convites%rowtype;
  v_codigo text;
  v_base text := rtrim(btrim(coalesce(p_base, '')), '/');
begin
  if v_base !~ '^https://[^[:space:]?#]+$' then
    raise exception 'Endereço oficial do agendamento inválido (precisa de https://).' using errcode = '22023';
  end if;
  if p_validade_dias is null or p_validade_dias not between 1 and 365 then
    raise exception 'A validade do convite deve ser de 1 a 365 dias.' using errcode = '22023';
  end if;
  for i in 1..5 loop
    begin
      v_codigo := public._agenda_agendamento_codigo();
      insert into public.agenda_agendamento_convites (codigo, tipo_id, tenant_id, link, criado_por, expira_em, host_id)
      values (v_codigo, p_tipo_id, p_tenant_id, v_base || '/agendar/' || v_codigo, p_usuario,
              now() + make_interval(days => p_validade_dias), p_host)
      returning * into v_c;
      return v_c;
    exception when unique_violation then
      if exists (select 1 from public.agenda_agendamento_convites
                  where tipo_id = p_tipo_id and tenant_id = p_tenant_id and revogado_em is null) then
        raise exception 'Esta empresa já tem um link em vigor.' using errcode = '23505';
      end if;
    end;
  end loop;
  raise exception 'Não foi possível gerar o link. Tente de novo.' using errcode = 'P0001';
end $$;

create or replace function public._agenda_agendamento_convite_json(v_c public.agenda_agendamento_convites, p_reutilizado boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('codigo', v_c.codigo, 'link', v_c.link, 'criado_em', v_c.criado_em,
                            'expira_em', v_c.expira_em, 'reutilizado', p_reutilizado,
                            'host_id', public._agenda_agendamento_host_do_convite(v_c.id),
                            'conduz', (select u.name from public.users u
                                        where u.id = public._agenda_agendamento_host_do_convite(v_c.id)))
$$;

-- Devolve o link em vigor da empresa (se for de quem vai conduzir) ou cria um.
-- O em vigor de outra pessoa, ou expirado, é desligado e trocado.
-- p_host nulo = quem gera conduz.
drop function if exists public.agenda_agendamento_convite_gerar(uuid, uuid, text, uuid);
create or replace function public.agenda_agendamento_convite_gerar(
  p_tipo_id uuid, p_tenant_id uuid, p_base text, p_usuario uuid, p_host uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.agenda_agendamento_convites%rowtype;
  v_t public.agenda_agendamento_tipos%rowtype;
  v_host uuid := coalesce(p_host, p_usuario);
begin
  perform public._agenda_agendamento_exigir_link(p_tipo_id, v_host, p_usuario);
  if p_tenant_id is null or not exists (select 1 from public.client_tenants c where c.id = p_tenant_id) then
    raise exception 'Empresa não encontrada.' using errcode = 'P0002';
  end if;
  perform public._agenda_agendamento_travar(p_tipo_id, p_tenant_id, null);
  select * into v_t from public.agenda_agendamento_tipos where id = p_tipo_id;
  if not v_t.ativo then
    raise exception 'Este tipo de agendamento está desligado.' using errcode = '22023';
  end if;

  select * into v_c from public.agenda_agendamento_convites
   where tipo_id = p_tipo_id and tenant_id = p_tenant_id and revogado_em is null for update;
  if v_c.id is not null and v_c.expira_em > now()
     and public._agenda_agendamento_host_do_convite(v_c.id) = v_host then
    return public._agenda_agendamento_convite_json(v_c, true);
  end if;
  if v_c.id is not null then
    perform public._agenda_agendamento_convite_revogar_vigente(p_tipo_id, p_tenant_id,
      case when v_c.expira_em <= now() then 'Expirado' else 'Trocado: outra pessoa conduz' end, p_usuario);
  end if;
  v_c := public._agenda_agendamento_convite_novo(p_tipo_id, p_tenant_id, p_base, v_t.validade_convite_dias, p_usuario, v_host);
  return public._agenda_agendamento_convite_json(v_c, false);
end $$;

-- Troca o link: o antigo para de abrir na hora e nasce outro, com quem conduzia.
drop function if exists public.agenda_agendamento_convite_reemitir(uuid, uuid, text, text, uuid);
create or replace function public.agenda_agendamento_convite_reemitir(
  p_tipo_id uuid, p_tenant_id uuid, p_base text, p_motivo text, p_usuario uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.agenda_agendamento_convites%rowtype;
  v_t public.agenda_agendamento_tipos%rowtype;
  v_host uuid;
begin
  perform public._agenda_agendamento_exigir_dono_do_link(p_tipo_id, p_tenant_id, p_usuario);
  if p_tenant_id is null or not exists (select 1 from public.client_tenants c where c.id = p_tenant_id) then
    raise exception 'Empresa não encontrada.' using errcode = 'P0002';
  end if;
  perform public._agenda_agendamento_travar(p_tipo_id, p_tenant_id, null);
  select * into v_t from public.agenda_agendamento_tipos where id = p_tipo_id;
  if not v_t.ativo then
    raise exception 'Este tipo de agendamento está desligado.' using errcode = '22023';
  end if;
  select public._agenda_agendamento_host_do_convite(c.id) into v_host
    from public.agenda_agendamento_convites c
   where c.tipo_id = p_tipo_id and c.tenant_id = p_tenant_id and c.revogado_em is null;
  v_host := coalesce(v_host, v_t.host_id, p_usuario);
  perform public._agenda_agendamento_convite_revogar_vigente(p_tipo_id, p_tenant_id,
    coalesce(nullif(btrim(coalesce(p_motivo, '')), ''), 'Reemitido'), p_usuario);
  v_c := public._agenda_agendamento_convite_novo(p_tipo_id, p_tenant_id, p_base, v_t.validade_convite_dias, p_usuario, v_host);
  return public._agenda_agendamento_convite_json(v_c, false);
end $$;

-- Desliga o link em vigor, sem criar outro.
create or replace function public.agenda_agendamento_convite_revogar(p_tipo_id uuid, p_tenant_id uuid, p_motivo text, p_usuario uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n int;
begin
  perform public._agenda_agendamento_exigir_dono_do_link(p_tipo_id, p_tenant_id, p_usuario);
  perform public._agenda_agendamento_travar(p_tipo_id, p_tenant_id, null);
  v_n := public._agenda_agendamento_convite_revogar_vigente(p_tipo_id, p_tenant_id, p_motivo, p_usuario);
  if v_n = 0 then
    raise exception 'Esta empresa não tem link em vigor.' using errcode = 'P0002';
  end if;
  return jsonb_build_object('revogados', v_n);
end $$;

-- ---------------------------------------------------------------------------
-- Página do cliente e reserva: a agenda de quem conduz o link
-- ---------------------------------------------------------------------------

create or replace function public.agenda_agendamento_publico_convite(p_codigo text, p_origem text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_aberto jsonb := public._agenda_agendamento_convite_aberto(p_codigo, p_origem);
  v_t public.agenda_agendamento_tipos%rowtype;
  v_tenant uuid;
  v_host uuid;
  v_reserva uuid;
  v_sit text;
  v_situacao text;
  v_nome text;
begin
  if v_aberto->>'status' <> 'ok' then
    return jsonb_build_object('status', v_aberto->>'status');
  end if;
  v_tenant := (v_aberto->>'tenant_id')::uuid;
  select * into v_t from public.agenda_agendamento_tipos where id = (v_aberto->>'tipo_id')::uuid;
  v_host := public._agenda_agendamento_host_do_convite((v_aberto->>'convite_id')::uuid);
  if v_host is null then
    return jsonb_build_object('status', 'indisponivel');
  end if;

  v_reserva := public._agenda_agendamento_reserva_ativa(v_t.id, v_tenant);
  v_sit := case when v_reserva is null then null else public._agenda_agendamento_situacao(v_reserva) end;
  if v_sit = 'cancelado' and exists (select 1 from public.agenda_agendamento_reservas r
                                      where r.id = v_reserva and r.reuniao_ligada_em is null) then
    v_reserva := null;
    v_sit := null;
  end if;
  v_situacao := case
    when v_sit = 'agendado' then 'agendado'
    when v_sit = 'realizado' and v_t.uma_vez_por_empresa then 'realizado'
    else 'disponivel' end;

  if (v_aberto->>'expirado')::boolean and v_situacao = 'disponivel' then
    perform public._agenda_agendamento_limite_contar('origem:' || coalesce(nullif(btrim(p_origem), ''), '?'), 10, interval '15 minutes');
    return jsonb_build_object('status', 'convite_expirado');
  end if;
  if not v_t.ativo and v_situacao = 'disponivel' then
    return jsonb_build_object('status', 'indisponivel');
  end if;

  select coalesce(nullif(btrim(c.name), ''), 'Sua empresa') into v_nome from public.client_tenants c where c.id = v_tenant;
  return jsonb_build_object(
    'status', 'ok',
    'empresa', jsonb_build_object('nome', v_nome),
    'tipo', jsonb_build_object('nome', v_t.nome, 'duracao_min', v_t.duracao_min),
    'anfitriao', public._agenda_agendamento_anfitriao(v_host),
    'situacao', v_situacao,
    'reserva', case when v_reserva is null then null else public._agenda_agendamento_publico_reserva(v_reserva) end,
    'interno', jsonb_build_object(
      'tipo_id', v_t.id, 'tenant_id', v_tenant, 'host_id', v_host,
      'duracao_min', v_t.duracao_min, 'passo_min', v_t.passo_min,
      'antecedencia_horas', v_t.antecedencia_horas, 'horizonte_dias', v_t.horizonte_dias,
      'faixa_inicio', v_t.faixa_inicio, 'faixa_fim', v_t.faixa_fim));
end $$;

create or replace function public.agenda_agendamento_publico_reservar(
  p_codigo text,
  p_inicio timestamptz,
  p_nome text,
  p_email text,
  p_telefone text,
  p_buffer_min int,
  p_origem text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_aberto jsonb := public._agenda_agendamento_convite_aberto(p_codigo, p_origem);
  v_convite uuid;
  v_tenant uuid;
  v_host uuid;
  v_t public.agenda_agendamento_tipos%rowtype;
  v_p record;
  v_atual public.agenda_agendamento_reservas%rowtype;
  v_sit text;
  v_fim timestamptz;
  v_buffer interval;
  v_local time;
  v_nova uuid;
begin
  if v_aberto->>'status' <> 'ok' then
    return jsonb_build_object('status', v_aberto->>'status');
  end if;
  if (v_aberto->>'expirado')::boolean then
    perform public._agenda_agendamento_limite_contar('origem:' || coalesce(nullif(btrim(p_origem), ''), '?'), 10, interval '15 minutes');
    return jsonb_build_object('status', 'convite_expirado');
  end if;
  v_convite := (v_aberto->>'convite_id')::uuid;
  v_tenant := (v_aberto->>'tenant_id')::uuid;

  if public._agenda_agendamento_limite_estourado('reserva:' || v_convite, 10, interval '15 minutes') then
    return jsonb_build_object('status', 'muitas_tentativas');
  end if;
  perform public._agenda_agendamento_limite_contar('reserva:' || v_convite, 10, interval '15 minutes');

  begin
    select * into v_p from public._agenda_agendamento_participante(p_nome, p_email, p_telefone);
  exception when sqlstate '22023' then
    return jsonb_build_object('status', 'dados_invalidos', 'mensagem', sqlerrm);
  end;

  select * into v_t from public.agenda_agendamento_tipos where id = (v_aberto->>'tipo_id')::uuid;
  v_host := public._agenda_agendamento_host_do_convite(v_convite);
  if v_host is null then
    return jsonb_build_object('status', 'indisponivel');
  end if;
  perform public._agenda_agendamento_travar(v_t.id, v_tenant, v_host);
  select * into v_t from public.agenda_agendamento_tipos where id = v_t.id;
  perform public._agenda_agendamento_limpar_pendentes(v_t.id, v_tenant, v_host);

  select * into v_atual from public.agenda_agendamento_reservas
   where id = public._agenda_agendamento_reserva_ativa(v_t.id, v_tenant) for update;
  if v_atual.id is not null then
    v_sit := public._agenda_agendamento_situacao(v_atual.id);
    if v_sit = 'agendado' then
      if v_atual.convite_id = v_convite and v_atual.inicio = p_inicio then
        return jsonb_build_object('status', 'ok', 'reserva_id', v_atual.id,
          'reserva', public._agenda_agendamento_publico_reserva(v_atual.id),
          'criar', null);
      end if;
      return jsonb_build_object('status', 'ja_agendado', 'reserva', public._agenda_agendamento_publico_reserva(v_atual.id));
    end if;
    if v_sit = 'realizado' and v_t.uma_vez_por_empresa then
      return jsonb_build_object('status', 'ja_realizado');
    end if;
  end if;

  if not v_t.ativo then
    return jsonb_build_object('status', 'indisponivel');
  end if;

  v_fim := p_inicio + make_interval(mins => v_t.duracao_min);
  v_local := (p_inicio at time zone 'America/Sao_Paulo')::time;
  if p_inicio is null
     or p_inicio < now() + make_interval(hours => v_t.antecedencia_horas)
     or p_inicio > now() + make_interval(days => v_t.horizonte_dias)
     or (extract(epoch from p_inicio)::bigint % (v_t.passo_min * 60)) <> 0
     or (v_t.faixa_inicio is not null and (
           v_local < v_t.faixa_inicio::time
           or (v_fim at time zone 'America/Sao_Paulo')::time > v_t.faixa_fim::time
           or (v_fim at time zone 'America/Sao_Paulo')::date <> (p_inicio at time zone 'America/Sao_Paulo')::date))
  then
    return jsonb_build_object('status', 'horario_indisponivel');
  end if;

  v_buffer := make_interval(mins => greatest(coalesce(p_buffer_min, 0), 0));
  if exists (
       select 1 from public.meetings m
        where m.host_id = v_host and m.status in ('scheduled', 'live')
          and m.scheduled_start_at < v_fim + v_buffer
          and coalesce(m.scheduled_end_at, m.scheduled_start_at + interval '1 hour') > p_inicio - v_buffer)
     or exists (
       select 1 from public.agenda_agendamento_reservas r
        where r.host_id = v_host and r.status = 'ativa' and r.meeting_id is null and r.reuniao_ligada_em is null
          and r.inicio < v_fim + v_buffer and r.fim > p_inicio - v_buffer)
  then
    return jsonb_build_object('status', 'horario_indisponivel');
  end if;

  if v_atual.id is not null then
    update public.agenda_agendamento_reservas set status = 'encerrada', atualizado_em = now() where id = v_atual.id;
    perform public._agenda_agendamento_registrar(v_atual.id, 'encerrada', null, true, 'Agendado de novo pelo link (' || v_sit || ')');
  end if;

  insert into public.agenda_agendamento_reservas
    (tipo_id, tenant_id, convite_id, host_id, inicio, fim, participante_nome, participante_email, participante_telefone)
  values
    (v_t.id, v_tenant, v_convite, v_host, p_inicio, v_fim, v_p.nome, v_p.email, v_p.telefone)
  returning id into v_nova;
  perform public._agenda_agendamento_registrar(v_nova, 'criada', null, true, 'Agendado pela empresa, pelo link');

  return jsonb_build_object('status', 'ok', 'reserva_id', v_nova,
    'reserva', public._agenda_agendamento_publico_reserva(v_nova),
    'criar', public._agenda_agendamento_dados_reuniao(v_nova));
end $$;

-- ---------------------------------------------------------------------------
-- Painel: quem conduz cada empresa e a carteira de quem pediu
-- ---------------------------------------------------------------------------

drop function if exists public.agenda_agendamento_painel(uuid, uuid[]);
create or replace function public.agenda_agendamento_painel(
  p_tipo_id uuid, p_incluir uuid[] default null, p_carteira_de uuid default null)
returns table (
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
  link_expira_em timestamptz,
  atualizado_em timestamptz,
  conduz_id uuid,
  conduz text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_tipo public.agenda_agendamento_tipos%rowtype;
  v_dono uuid;
begin
  select * into v_tipo from public.agenda_agendamento_tipos t where t.id = p_tipo_id;
  if v_tipo.id is null then
    raise exception 'Tipo de agendamento não encontrado.' using errcode = 'P0002';
  end if;
  if cardinality(coalesce(p_incluir, '{}')) > 200 then
    raise exception 'Peça no máximo 200 empresas por vez.' using errcode = '22023';
  end if;
  v_dono := coalesce(p_carteira_de, v_tipo.host_id);

  return query
  with carteira as (
    select c.id from public.client_tenants c
     where v_dono is not null and (c.executor_id = v_dono or c.executor_financeiro_id = v_dono)
  ),
  alvo as (
    select id from carteira
    union select r.tenant_id from public.agenda_agendamento_reservas r where r.tipo_id = v_tipo.id
    union select cv.tenant_id from public.agenda_agendamento_convites cv where cv.tipo_id = v_tipo.id and cv.revogado_em is null
    union select a.id from unnest(coalesce(p_incluir, '{}')) as a(id)
  ),
  ultima as (
    select distinct on (r.tenant_id) r.*
      from public.agenda_agendamento_reservas r
     where r.tipo_id = v_tipo.id and r.tenant_id in (select id from alvo)
       and not (r.reuniao_ligada_em is null and (r.status = 'cancelada'
                or (r.status = 'ativa' and r.criado_em < now() - interval '15 minutes')))
     order by r.tenant_id, r.criado_em desc, r.id desc
  ),
  convite as (
    select cv.tenant_id, cv.link, cv.criado_em, cv.expira_em,
           public._agenda_agendamento_host_do_convite(cv.id) as host
      from public.agenda_agendamento_convites cv
     where cv.tipo_id = v_tipo.id and cv.revogado_em is null and cv.tenant_id in (select id from alvo)
  )
  select c.id,
         coalesce(nullif(btrim(c.name), ''), 'Empresa'),
         c.id in (select id from carteira),
         case when u.id is not null then public._agenda_agendamento_situacao(u.id)
              when cv.tenant_id is not null and cv.expira_em > now() then 'link_enviado'
              else 'sem_link' end,
         case when u.id is not null then coalesce(m.scheduled_start_at, u.inicio) end,
         case when u.id is not null then coalesce(m.scheduled_end_at, m.scheduled_start_at + interval '1 hour', u.fim) end,
         m.id,
         u.id,
         u.status = 'ativa',
         u.convite_id is not null,
         u.participante_nome,
         u.participante_email,
         u.participante_telefone,
         cv.link,
         cv.expira_em,
         greatest(u.atualizado_em, cv.criado_em),
         h.id,
         h.name
    from public.client_tenants c
    left join ultima u on u.tenant_id = c.id
    left join public.meetings m on m.id = u.meeting_id
    left join convite cv on cv.tenant_id = c.id
    -- Quem conduz: o da reunião marcada; sem reunião valendo, o do link em vigor.
    left join public.users h on h.id = case
      when u.id is not null and public._agenda_agendamento_situacao(u.id) = 'agendado' then coalesce(m.host_id, u.host_id)
      else coalesce(cv.host, m.host_id, u.host_id) end
   where c.id in (select id from alvo)
   order by coalesce(m.scheduled_start_at, u.inicio) nulls last, c.name;
end $$;

-- O convite continua só podendo ser revogado: quem conduz também não muda.
create or replace function public._agenda_agendamento_convites_imutavel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'Convites de agendamento não se apagam: revogue o convite.' using errcode = '42501';
  end if;
  if old.revogado_em is not null then
    raise exception 'Convite revogado não muda.' using errcode = '22023';
  end if;
  if (new.id, new.codigo, new.tipo_id, new.tenant_id, new.link, new.criado_por, new.criado_em, new.expira_em, new.host_id)
       is distinct from (old.id, old.codigo, old.tipo_id, old.tenant_id, old.link, old.criado_por, old.criado_em, old.expira_em, old.host_id)
     or new.revogado_em is null then
    raise exception 'Convite só pode ser revogado.' using errcode = '42501';
  end if;
  return new;
end $$;

-- Cancelar o agendamento de uma empresa: quem conduz a reunião, quem conduz o
-- tipo, admin ou quem gerencia.
create or replace function public.agenda_agendamento_cancelar(p_reserva_id uuid, p_motivo text, p_usuario uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_r public.agenda_agendamento_reservas%rowtype;
  v_motivo text := left(nullif(btrim(coalesce(p_motivo, '')), ''), 500);
begin
  select * into v_r from public.agenda_agendamento_reservas where id = p_reserva_id;
  if v_r.id is null then
    raise exception 'Reserva não encontrada.' using errcode = 'P0002';
  end if;
  if p_usuario is null then
    raise exception 'Faça login para gerenciar os agendamentos.' using errcode = '42501';
  end if;
  if not (public._agenda_agendamento_gerencia(p_usuario)
          or v_r.host_id = p_usuario
          or exists (select 1 from public.meetings m where m.id = v_r.meeting_id and m.host_id = p_usuario)
          or exists (select 1 from public.agenda_agendamento_tipos t where t.id = v_r.tipo_id and t.host_id = p_usuario)) then
    raise exception 'Só quem conduz esta reunião, admin ou quem gerencia agendamentos pode cancelar.' using errcode = '42501';
  end if;
  perform public._agenda_agendamento_travar(v_r.tipo_id, v_r.tenant_id, null);
  select * into v_r from public.agenda_agendamento_reservas where id = p_reserva_id for update;
  if v_r.status <> 'ativa' then
    raise exception 'Esta reserva não está valendo.' using errcode = '22023';
  end if;
  if v_motivo is null then
    raise exception 'Informe o motivo do cancelamento.' using errcode = '22023';
  end if;
  update public.agenda_agendamento_reservas
     set status = 'cancelada', cancelado_em = now(), cancelado_por = p_usuario,
         motivo_cancelamento = v_motivo, atualizado_em = now()
   where id = p_reserva_id;
  perform public._agenda_agendamento_registrar(p_reserva_id, 'cancelada', p_usuario, false, v_motivo);
  return jsonb_build_object('status', 'ok', 'meeting_id', v_r.meeting_id);
end $$;

-- ---------------------------------------------------------------------------
-- Permissões (só o servidor do Meet)
-- ---------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'public._agenda_agendamento_host_do_convite(uuid)',
    'public._agenda_agendamento_gerencia(uuid)',
    'public._agenda_agendamento_exigir_link(uuid, uuid, uuid)',
    'public._agenda_agendamento_exigir_dono_do_link(uuid, uuid, uuid)',
    'public._agenda_agendamento_convite_novo(uuid, uuid, text, int, uuid, uuid)',
    'public._agenda_agendamento_convite_json(public.agenda_agendamento_convites, boolean)',
    'public.agenda_agendamento_convite_gerar(uuid, uuid, text, uuid, uuid)',
    'public.agenda_agendamento_convite_reemitir(uuid, uuid, text, text, uuid)',
    'public.agenda_agendamento_convite_revogar(uuid, uuid, text, uuid)',
    'public.agenda_agendamento_publico_convite(text, text)',
    'public.agenda_agendamento_publico_reservar(text, timestamptz, text, text, text, int, text)',
    'public.agenda_agendamento_painel(uuid, uuid[], uuid)',
    'public.agenda_agendamento_cancelar(uuid, text, uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

-- Rollback (manual): os links novos guardam host_id; para voltar ao 001,
-- recrie as funções de 001 (seções 4, 6 e 7b) e rode
--   alter table public.agenda_agendamento_tipos alter column host_id set not null;
-- (só depois de dar quem conduz a todo tipo sem host).
