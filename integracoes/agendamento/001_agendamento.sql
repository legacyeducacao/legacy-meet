-- Agendamento pessoal pelo link (piloto: kickoff financeiro da Danielle).
-- Projeto legacy-plan (eddfdgefrwjxfafkkzls). ADITIVA e idempotente.
--
-- STATUS: APLICADA em produção em 23/12/2026, em 5 partes (agendamento_001_parte1
-- a parte5); as funções em produção conferem com este arquivo.
-- Depende de: agenda 001 (agenda_gravacoes_duracao), kickoff 001 (coluna
-- meet_user_profile.capacidades) e comercial 004 (lista atual de permissões).
--
-- Como funciona:
--   - um TIPO de agendamento diz quem conduz, a duração, o passo dos horários,
--     a antecedência, o horizonte e como a reunião nasce (título, gravação,
--     onboarding). Começa com 'kickoff_financeiro';
--   - a equipe gera um CONVITE por empresa e tipo (código de 12 caracteres). O
--     link guardado no convite já sai com o endereço oficial que o servidor
--     passou ao gerar;
--   - o cliente abre o link, escolhe um horário e confirma. O servidor do Meet:
--       1. confere o horário com o motor da agenda (expediente, bloqueios,
--          feriados, limites, co-anfitrião), fora do banco;
--       2. chama agenda_agendamento_publico_reservar: trava por empresa e por
--          quem conduz, confere de novo o que pode mudar no mesmo segundo
--          (reuniões e reservas dela, com o intervalo), e grava a reserva;
--       3. cria a reunião pelo caminho de sempre (criarReunioes) e liga a
--          reunião à reserva (agenda_agendamento_ligar_reuniao). Se a criação
--          falhar, agenda_agendamento_reserva_falhou cancela a reserva;
--   - a SITUAÇÃO vem da reunião ligada, sem cópia: mover, cancelar ou marcar
--     no-show na agenda já muda o que o Plan vê;
--   - o Plan lê pela função agendamentos_das_empresas (usuário logado); a seção
--     da equipe no Meet, por agenda_agendamento_painel (servidor).
--
-- O visitante nunca fala com o banco: as rotas públicas (servidor, service_role)
-- chamam estas funções e repassam a origem (hash do IP). Nada de tabela é
-- liberado para anon/authenticated.

-- ---------------------------------------------------------------------------
-- 1. Permissão nova: gerenciar agendamentos (gerar links, cancelar reservas)
-- ---------------------------------------------------------------------------
alter table public.meet_user_profile drop constraint if exists meet_user_profile_capacidades_ck;
alter table public.meet_user_profile add constraint meet_user_profile_capacidades_ck
  check (capacidades <@ array['kickoff_impulsao.manage', 'gravacoes.ver_todas', 'agendamento.manage']::text[]);

-- ---------------------------------------------------------------------------
-- 2. Tabelas
-- ---------------------------------------------------------------------------
create table if not exists public.agenda_agendamento_tipos (
  id uuid primary key default gen_random_uuid(),
  codigo text not null unique check (codigo ~ '^[a-z][a-z0-9_]{2,40}$'),
  nome text not null check (char_length(btrim(nome)) between 2 and 120),
  -- Quem conduz. Trocar vale para os próximos agendamentos; os feitos seguem
  -- com quem estiver na reunião.
  host_id uuid not null references public.users(id),
  duracao_min int not null default 60 check (duracao_min between 15 and 240),
  passo_min int not null default 30 check (passo_min between 5 and 120 and 1440 % passo_min = 0),
  antecedencia_horas int not null default 12 check (antecedencia_horas between 0 and 720),
  horizonte_dias int not null default 30 check (horizonte_dias between 1 and 180),
  -- Faixa própria do tipo (hora local de São Paulo), por cima do expediente.
  faixa_inicio text check (faixa_inicio is null or faixa_inicio ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  faixa_fim text check (faixa_fim is null or faixa_fim ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  -- {empresa} vira o nome da empresa.
  titulo text not null default '{empresa}' check (char_length(titulo) between 1 and 200),
  gravar boolean not null default true,
  transcrever boolean not null default true,
  onboarding boolean not null default true,
  -- Realizado encerra: a empresa não agenda de novo pelo link.
  uma_vez_por_empresa boolean not null default true,
  validade_convite_dias int not null default 90 check (validade_convite_dias between 1 and 365),
  ativo boolean not null default true,
  criado_por uuid,
  criado_em timestamptz not null default now(),
  atualizado_por uuid,
  atualizado_em timestamptz not null default now(),
  constraint agenda_agendamento_tipos_faixa_ck check (
    (faixa_inicio is null) = (faixa_fim is null) and (faixa_inicio is null or faixa_inicio < faixa_fim))
);

create table if not exists public.agenda_agendamento_convites (
  id uuid primary key default gen_random_uuid(),
  -- 12 caracteres de um alfabeto sem 0/o, 1/l/i (31 símbolos).
  codigo text not null unique check (codigo ~ '^[a-hj-km-np-z2-9]{12}$'),
  tipo_id uuid not null references public.agenda_agendamento_tipos(id) on delete restrict,
  tenant_id uuid not null references public.client_tenants(id) on delete restrict,
  -- Link completo, com o endereço oficial que o servidor tinha ao gerar.
  link text not null check (link ~ '^https://[^[:space:]?#]+/agendar/[a-hj-km-np-z2-9]{12}$'),
  criado_por uuid,
  criado_em timestamptz not null default now(),
  expira_em timestamptz not null,
  revogado_em timestamptz,
  revogado_por uuid,
  motivo_revogacao text check (motivo_revogacao is null or char_length(motivo_revogacao) <= 500),
  constraint agenda_agendamento_convites_validade_ck check (expira_em > criado_em),
  constraint agenda_agendamento_convites_link_ck check (right(link, 12) = codigo)
);
-- Um convite em vigor (não revogado) por empresa e tipo.
create unique index if not exists agenda_agendamento_convites_empresa_key
  on public.agenda_agendamento_convites (tipo_id, tenant_id) where revogado_em is null;

create table if not exists public.agenda_agendamento_reservas (
  id uuid primary key default gen_random_uuid(),
  tipo_id uuid not null references public.agenda_agendamento_tipos(id) on delete restrict,
  tenant_id uuid not null references public.client_tenants(id) on delete restrict,
  -- Nulo = feita pela equipe.
  convite_id uuid references public.agenda_agendamento_convites(id) on delete restrict,
  -- Quem conduzia e o horário pedido. Depois de ligada, valem os da reunião.
  host_id uuid not null references public.users(id),
  inicio timestamptz not null,
  fim timestamptz not null,
  participante_nome text not null check (char_length(participante_nome) between 2 and 200),
  participante_email text not null check (char_length(participante_email) <= 254),
  participante_telefone text,
  meeting_id uuid unique references public.meetings(id) on delete set null,
  reuniao_ligada_em timestamptz,
  -- ativa: vale (a situação sai da reunião); cancelada: desfeita aqui;
  -- encerrada: já passou (faltou, reunião cancelada na agenda ou realizada num
  -- tipo que permite repetir) e a empresa agendou de novo.
  status text not null default 'ativa' check (status in ('ativa', 'cancelada', 'encerrada')),
  motivo_cancelamento text check (motivo_cancelamento is null or char_length(motivo_cancelamento) <= 500),
  criado_por uuid,
  criado_em timestamptz not null default now(),
  cancelado_por uuid,
  cancelado_em timestamptz,
  atualizado_em timestamptz not null default now(),
  constraint agenda_agendamento_reservas_horario_ck check (fim > inicio),
  constraint agenda_agendamento_reservas_ligada_ck check (meeting_id is null or reuniao_ligada_em is not null)
);
-- Uma reserva valendo por empresa e tipo.
create unique index if not exists agenda_agendamento_reservas_empresa_key
  on public.agenda_agendamento_reservas (tipo_id, tenant_id) where status = 'ativa';
create index if not exists agenda_agendamento_reservas_host_idx
  on public.agenda_agendamento_reservas (host_id, inicio) where status = 'ativa' and meeting_id is null;

create table if not exists public.agenda_agendamento_historico (
  id bigint generated always as identity primary key,
  reserva_id uuid not null references public.agenda_agendamento_reservas(id) on delete cascade,
  evento text not null check (evento in ('criada', 'reuniao_ligada', 'cancelada', 'encerrada')),
  por uuid,
  pelo_link boolean not null default false,
  detalhe text check (detalhe is null or char_length(detalhe) <= 500),
  em timestamptz not null default now()
);
create index if not exists agenda_agendamento_historico_reserva_idx on public.agenda_agendamento_historico (reserva_id, em);

-- Limite de tentativas das rotas públicas (janela fixa por chave).
create table if not exists public.agenda_agendamento_limite_publico (
  chave text primary key,
  janela_inicio timestamptz not null,
  tentativas int not null
);

do $$
declare t text;
begin
  foreach t in array array[
    'agenda_agendamento_tipos', 'agenda_agendamento_convites', 'agenda_agendamento_reservas',
    'agenda_agendamento_historico', 'agenda_agendamento_limite_publico'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- Convite não se apaga nem muda; só pode ser revogado (uma vez).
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
  if (new.id, new.codigo, new.tipo_id, new.tenant_id, new.link, new.criado_por, new.criado_em, new.expira_em)
       is distinct from (old.id, old.codigo, old.tipo_id, old.tenant_id, old.link, old.criado_por, old.criado_em, old.expira_em)
     or new.revogado_em is null then
    raise exception 'Convite só pode ser revogado.' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists agenda_agendamento_convites_imutavel on public.agenda_agendamento_convites;
create trigger agenda_agendamento_convites_imutavel
  before update or delete on public.agenda_agendamento_convites
  for each row execute function public._agenda_agendamento_convites_imutavel();
drop trigger if exists agenda_agendamento_convites_sem_truncate on public.agenda_agendamento_convites;
create trigger agenda_agendamento_convites_sem_truncate
  before truncate on public.agenda_agendamento_convites
  for each statement execute function public._agenda_agendamento_convites_imutavel();

-- Histórico só recebe linhas novas.
create or replace function public._agenda_agendamento_historico_so_inclui()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'O histórico de agendamentos não muda nem se apaga.' using errcode = '42501';
end $$;

drop trigger if exists agenda_agendamento_historico_so_inclui on public.agenda_agendamento_historico;
create trigger agenda_agendamento_historico_so_inclui
  before update or delete on public.agenda_agendamento_historico
  for each row execute function public._agenda_agendamento_historico_so_inclui();

-- ---------------------------------------------------------------------------
-- 3. Regras internas
-- ---------------------------------------------------------------------------

-- Código do convite: 12 bytes aleatórios de gen_random_uuid (pg_strong_random),
-- só das posições sem bits fixos de versão/variante (0-5 e 9-14).
create or replace function public._agenda_agendamento_codigo()
returns text
language sql
volatile
set search_path = ''
as $$
  select string_agg(substr('abcdefghjkmnpqrstuvwxyz23456789', 1 + (get_byte(x.b, i) % 31), 1), '' order by o)
    from (select decode(replace(gen_random_uuid()::text, '-', ''), 'hex') as b) x,
         unnest(array[0, 1, 2, 3, 4, 5, 9, 10, 11, 12, 13, 14]) with ordinality as p(i, o)
$$;

create or replace function public._agenda_agendamento_limite_estourado(p_chave text, p_limite int, p_janela interval)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.agenda_agendamento_limite_publico l
     where l.chave = p_chave and l.janela_inicio > now() - p_janela and l.tentativas >= p_limite)
$$;

-- Conta uma tentativa na janela da chave. True = chegou ao limite.
create or replace function public._agenda_agendamento_limite_contar(p_chave text, p_limite int, p_janela interval)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n int;
begin
  delete from public.agenda_agendamento_limite_publico where janela_inicio < now() - interval '1 day';
  insert into public.agenda_agendamento_limite_publico as l (chave, janela_inicio, tentativas)
  values (p_chave, now(), 1)
  on conflict (chave) do update
     set tentativas = case when l.janela_inicio <= now() - p_janela then 1 else l.tentativas + 1 end,
         janela_inicio = case when l.janela_inicio <= now() - p_janela then now() else l.janela_inicio end
  returning tentativas into v_n;
  return v_n >= p_limite;
end $$;

-- Quem pode gerir um tipo: admin do Meet, quem conduz o tipo ou quem tem a
-- permissão agendamento.manage.
create or replace function public._agenda_agendamento_exigir_gestor(p_tipo_id uuid, p_usuario uuid)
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
  if not (
    exists (select 1 from public.agenda_agendamento_tipos t where t.id = p_tipo_id and t.host_id = p_usuario)
    or exists (select 1 from public.meet_user_profile p
                where p.user_id = p_usuario and (p.is_admin or 'agendamento.manage' = any (p.capacidades)))
  ) then
    raise exception 'Só quem conduz este agendamento, admin ou quem gerencia agendamentos pode fazer isso.' using errcode = '42501';
  end if;
end $$;

-- Travas da transação, sempre nesta ordem: empresa+tipo, depois quem conduz.
create or replace function public._agenda_agendamento_travar(p_tipo_id uuid, p_tenant_id uuid, p_host_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_tenant_id is not null then
    perform pg_advisory_xact_lock(hashtext('agendamento:empresa:' || p_tipo_id || ':' || p_tenant_id));
  end if;
  if p_host_id is not null then
    perform pg_advisory_xact_lock(hashtext('agendamento:host:' || p_host_id));
  end if;
end $$;

-- Mesmas validações do participante do kickoff (e-mail obrigatório).
create or replace function public._agenda_agendamento_participante(p_nome text, p_email text, p_telefone text)
returns table (nome text, email text, telefone text)
language plpgsql
immutable
set search_path = ''
as $$
begin
  nome := nullif(btrim(coalesce(p_nome, '')), '');
  email := lower(nullif(btrim(coalesce(p_email, '')), ''));
  telefone := nullif(btrim(coalesce(p_telefone, '')), '');
  if nome is null or char_length(nome) < 2 or char_length(nome) > 200 then
    raise exception 'Informe seu nome (2 a 200 caracteres).' using errcode = '22023';
  end if;
  if email is null then
    raise exception 'Informe seu e-mail.' using errcode = '22023';
  end if;
  if char_length(email) > 254 or email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'E-mail inválido.' using errcode = '22023';
  end if;
  if telefone is not null and (telefone !~ '^\+?[0-9 ().-]+$'
       or char_length(regexp_replace(telefone, '[^0-9]', '', 'g')) not between 8 and 15) then
    raise exception 'Telefone/WhatsApp inválido (8 a 15 dígitos).' using errcode = '22023';
  end if;
  return next;
end $$;

-- Situação de uma reserva, lida da reunião ligada.
--   agendado | realizado | faltou | cancelado
create or replace function public._agenda_agendamento_situacao(p_reserva_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when r.status = 'cancelada' then 'cancelado'
    -- Ligada e a reunião sumiu (apagada): não vale mais.
    when r.meeting_id is null and r.reuniao_ligada_em is not null then 'cancelado'
    -- Sem reunião há mais de 15 minutos: a criação não terminou (servidor caiu).
    -- Já não vale, mesmo antes da limpeza que roda na próxima reserva.
    when r.meeting_id is null and r.status = 'ativa' and r.criado_em < now() - interval '15 minutes' then 'cancelado'
    when r.meeting_id is null then 'agendado'
    when m.status = 'canceled' then 'cancelado'
    when m.status = 'no_show' then 'faltou'
    when m.status = 'ended'
      or exists (select 1 from public.agenda_gravacoes_duracao g where g.meeting_id = m.id) then 'realizado'
    else 'agendado' end
    from public.agenda_agendamento_reservas r
    left join public.meetings m on m.id = r.meeting_id
   where r.id = p_reserva_id
$$;

create or replace function public._agenda_agendamento_registrar(p_reserva_id uuid, p_evento text, p_por uuid, p_pelo_link boolean, p_detalhe text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.agenda_agendamento_historico (reserva_id, evento, por, pelo_link, detalhe)
  values (p_reserva_id, p_evento, p_por, coalesce(p_pelo_link, false), left(nullif(btrim(coalesce(p_detalhe, '')), ''), 500))
$$;

-- Reserva que ficou sem reunião (o servidor caiu entre gravar e criar a
-- reunião) não segura o horário para sempre: depois de 15 minutos é cancelada.
create or replace function public._agenda_agendamento_limpar_pendentes(p_tipo_id uuid, p_tenant_id uuid, p_host_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  for v_id in
    update public.agenda_agendamento_reservas r
       set status = 'cancelada', cancelado_em = now(), atualizado_em = now(),
           motivo_cancelamento = 'A reunião não foi criada a tempo'
     where r.status = 'ativa' and r.meeting_id is null and r.reuniao_ligada_em is null
       and r.criado_em < now() - interval '15 minutes'
       and ((r.tipo_id = p_tipo_id and r.tenant_id = p_tenant_id) or r.host_id = p_host_id)
    returning r.id
  loop
    perform public._agenda_agendamento_registrar(v_id, 'cancelada', null, false, 'A reunião não foi criada a tempo');
  end loop;
end $$;

-- Quem conduz: nome e foto do bucket público de avatares (outra foto fica de fora).
create or replace function public._agenda_agendamento_anfitriao(p_usuario uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when u.id is null then null else jsonb_build_object(
           'nome', coalesce(nullif(btrim(u.name), ''), 'Equipe Legacy'),
           'foto', case when u.avatar_url ~ '^https://[a-z0-9]+\.supabase\.co/storage/v1/object/public/avatars/[^?#[:space:]]+$'
                        then u.avatar_url end) end
    from (select p_usuario as id) x
    left join public.users u on u.id = x.id
$$;

-- Reserva da empresa no formato da página (sem ids internos).
create or replace function public._agenda_agendamento_publico_reserva(p_reserva_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
           'data', to_char(x.inicio at time zone 'America/Sao_Paulo', 'YYYY-MM-DD'),
           'inicio', to_char(x.inicio at time zone 'America/Sao_Paulo', 'HH24:MI'),
           'fim', to_char(x.fim at time zone 'America/Sao_Paulo', 'HH24:MI'),
           'starts_at', x.inicio,
           'participante', x.participante_nome,
           'situacao', public._agenda_agendamento_situacao(x.id),
           'link_sala', case when x.room_name is not null and x.m_status in ('scheduled', 'live')
                             then 'https://meet.legacyexecutoria.com.br/rooms/' || x.room_name end,
           'anfitriao', public._agenda_agendamento_anfitriao(x.host))
    from (
      select r.id, r.participante_nome, m.room_name, m.status::text as m_status,
             coalesce(m.scheduled_start_at, r.inicio) as inicio,
             coalesce(m.scheduled_end_at, m.scheduled_start_at + interval '1 hour', r.fim) as fim,
             coalesce(m.host_id, r.host_id) as host
        from public.agenda_agendamento_reservas r
        left join public.meetings m on m.id = r.meeting_id
       where r.id = p_reserva_id
    ) x
$$;

-- ---------------------------------------------------------------------------
-- 4. Funções públicas (chamadas só pelo servidor, com a origem do visitante)
-- ---------------------------------------------------------------------------

-- Abre o convite do link. Código errado ou revogado conta tentativa da origem;
-- com 10 em 15 minutos a origem fica bloqueada, inclusive para código certo.
create or replace function public._agenda_agendamento_convite_aberto(p_codigo text, p_origem text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_chave text := 'origem:' || coalesce(nullif(btrim(p_origem), ''), '?');
  v_c public.agenda_agendamento_convites%rowtype;
begin
  if public._agenda_agendamento_limite_estourado(v_chave, 10, interval '15 minutes') then
    return jsonb_build_object('status', 'muitas_tentativas');
  end if;
  select * into v_c from public.agenda_agendamento_convites where codigo = lower(btrim(coalesce(p_codigo, '')));
  if v_c.id is null or v_c.revogado_em is not null then
    perform public._agenda_agendamento_limite_contar(v_chave, 10, interval '15 minutes');
    return jsonb_build_object('status', case when v_c.id is null then 'convite_invalido' else 'convite_revogado' end);
  end if;
  return jsonb_build_object('status', 'ok', 'convite_id', v_c.id, 'tipo_id', v_c.tipo_id,
                            'tenant_id', v_c.tenant_id, 'expirado', v_c.expira_em <= now());
end $$;

-- Reserva que vale para a empresa no tipo (a ativa), ou nulo.
create or replace function public._agenda_agendamento_reserva_ativa(p_tipo_id uuid, p_tenant_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select r.id from public.agenda_agendamento_reservas r
   where r.tipo_id = p_tipo_id and r.tenant_id = p_tenant_id and r.status = 'ativa'
$$;

-- O que a página mostra:
--   {"status": "ok",
--    "empresa": {"nome"},
--    "tipo": {"nome", "duracao_min"},
--    "anfitriao": {"nome", "foto"},
--    "situacao": "disponivel" | "agendado" | "realizado",
--    "reserva": {...} | null,
--    "interno": {"tipo_id", "tenant_id", "host_id", "duracao_min", "passo_min",
--                "antecedencia_horas", "horizonte_dias", "faixa_inicio", "faixa_fim"}}
--   ou {"status": "convite_invalido" | "convite_revogado" | "convite_expirado"
--                 | "muitas_tentativas" | "indisponivel"}
-- "interno" é só para o servidor calcular os horários: nunca vai para o visitante.
-- Faltou ou cancelado voltam a "disponivel" (com reserva = a anterior, para
-- contexto). Convite expirado só abre se houver agendamento para consultar.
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

  v_reserva := public._agenda_agendamento_reserva_ativa(v_t.id, v_tenant);
  v_sit := case when v_reserva is null then null else public._agenda_agendamento_situacao(v_reserva) end;
  -- Reserva que nunca virou reunião (falha técnica) não aparece como anterior.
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
    'anfitriao', public._agenda_agendamento_anfitriao(v_t.host_id),
    'situacao', v_situacao,
    'reserva', case when v_reserva is null then null else public._agenda_agendamento_publico_reserva(v_reserva) end,
    'interno', jsonb_build_object(
      'tipo_id', v_t.id, 'tenant_id', v_tenant, 'host_id', v_t.host_id,
      'duracao_min', v_t.duracao_min, 'passo_min', v_t.passo_min,
      'antecedencia_horas', v_t.antecedencia_horas, 'horizonte_dias', v_t.horizonte_dias,
      'faixa_inicio', v_t.faixa_inicio, 'faixa_fim', v_t.faixa_fim));
end $$;

-- Reserva o horário escolhido pela empresa do convite. O servidor já conferiu o
-- horário no motor da agenda; aqui, com as travas, confere de novo o que pode
-- ter mudado no mesmo segundo e grava.
--   {"status": "ok", "reserva_id", "reserva": {...}, "criar": {...}}
--       criar = o que o servidor precisa para criar a reunião (só servidor);
--       pedido repetido no mesmo horário devolve a mesma reserva, sem "criar"
--       (só o primeiro pedido cria a reunião: nunca duas);
--   {"status": "ja_agendado", "reserva": {...}}   já tem outro horário marcado
--   {"status": "ja_realizado"}                     tipo de uma vez só, já feito
--   {"status": "horario_indisponivel"}             fora das regras ou ocupado
--   {"status": "dados_invalidos", "mensagem"}
--   {"status": "convite_invalido" | "convite_revogado" | "convite_expirado"
--             | "muitas_tentativas" | "indisponivel"}
-- p_buffer_min: intervalo entre reuniões de quem conduz, calculado pelo servidor
-- com as regras da agenda (mínimo da empresa ou o da pessoa).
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
  v_t public.agenda_agendamento_tipos%rowtype;
  v_p record;
  v_atual public.agenda_agendamento_reservas%rowtype;
  v_sit text;
  v_fim timestamptz;
  v_buffer interval;
  v_local time;
  v_nova uuid;
  v_empresa text;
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

  -- Quem tem o link não fica martelando: 10 pedidos em 15 minutos.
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
  perform public._agenda_agendamento_travar(v_t.id, v_tenant, v_t.host_id);
  -- Relê o tipo depois da trava (quem conduz pode ter mudado no meio).
  select * into v_t from public.agenda_agendamento_tipos where id = v_t.id;
  perform public._agenda_agendamento_limpar_pendentes(v_t.id, v_tenant, v_t.host_id);

  select * into v_atual from public.agenda_agendamento_reservas
   where id = public._agenda_agendamento_reserva_ativa(v_t.id, v_tenant) for update;
  if v_atual.id is not null then
    v_sit := public._agenda_agendamento_situacao(v_atual.id);
    if v_sit = 'agendado' then
      -- Clique duplo ou rede que reenviou: mesmo horário devolve a mesma reserva.
      if v_atual.convite_id = v_convite and v_atual.inicio = p_inicio then
        return jsonb_build_object('status', 'ok', 'reserva_id', v_atual.id,
          'reserva', public._agenda_agendamento_publico_reserva(v_atual.id),
          -- Sem "criar": quem fez o primeiro pedido é quem cria a reunião. Se ele
          -- caiu, a reserva se desfaz sozinha em 15 minutos.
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

  -- Regras do tipo.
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

  -- Ocupado agora, com o intervalo: reuniões de quem conduz e reservas dela que
  -- ainda não viraram reunião.
  v_buffer := make_interval(mins => greatest(coalesce(p_buffer_min, 0), 0));
  if exists (
       select 1 from public.meetings m
        where m.host_id = v_t.host_id and m.status in ('scheduled', 'live')
          and m.scheduled_start_at < v_fim + v_buffer
          and coalesce(m.scheduled_end_at, m.scheduled_start_at + interval '1 hour') > p_inicio - v_buffer)
     or exists (
       select 1 from public.agenda_agendamento_reservas r
        where r.host_id = v_t.host_id and r.status = 'ativa' and r.meeting_id is null and r.reuniao_ligada_em is null
          and r.inicio < v_fim + v_buffer and r.fim > p_inicio - v_buffer)
  then
    return jsonb_build_object('status', 'horario_indisponivel');
  end if;

  -- A anterior (faltou, cancelada na agenda ou realizada num tipo que repete)
  -- fica encerrada; a nova passa a valer.
  if v_atual.id is not null then
    update public.agenda_agendamento_reservas set status = 'encerrada', atualizado_em = now() where id = v_atual.id;
    perform public._agenda_agendamento_registrar(v_atual.id, 'encerrada', null, true, 'Agendado de novo pelo link (' || v_sit || ')');
  end if;

  insert into public.agenda_agendamento_reservas
    (tipo_id, tenant_id, convite_id, host_id, inicio, fim, participante_nome, participante_email, participante_telefone)
  values
    (v_t.id, v_tenant, v_convite, v_t.host_id, p_inicio, v_fim, v_p.nome, v_p.email, v_p.telefone)
  returning id into v_nova;
  perform public._agenda_agendamento_registrar(v_nova, 'criada', null, true, 'Agendado pela empresa, pelo link');

  return jsonb_build_object('status', 'ok', 'reserva_id', v_nova,
    'reserva', public._agenda_agendamento_publico_reserva(v_nova),
    'criar', public._agenda_agendamento_dados_reuniao(v_nova));
end $$;

-- ---------------------------------------------------------------------------
-- 5. Depois da reserva: ligar a reunião ou desfazer (só servidor)
-- ---------------------------------------------------------------------------

-- Tudo o que o servidor precisa para criar a reunião da reserva.
create or replace function public._agenda_agendamento_dados_reuniao(p_reserva_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
           'reserva_id', r.id,
           'tenant_id', r.tenant_id,
           'host_id', r.host_id,
           'host_email', au.email,
           'inicio', r.inicio,
           'fim', r.fim,
           'titulo', left(replace(t.titulo, '{empresa}', coalesce(nullif(btrim(c.name), ''), 'Empresa')), 200),
           'gravar', t.gravar,
           'transcrever', t.transcrever,
           'onboarding', t.onboarding,
           'participante_email', r.participante_email,
           'participante_nome', r.participante_nome)
    from public.agenda_agendamento_reservas r
    join public.agenda_agendamento_tipos t on t.id = r.tipo_id
    join public.client_tenants c on c.id = r.tenant_id
    left join public.users au on au.id = r.host_id
   where r.id = p_reserva_id
$$;

-- Liga a reunião criada à reserva. Só uma vez, só com reserva ativa e sem
-- reunião, e a reunião tem de ser da empresa da reserva.
create or replace function public.agenda_agendamento_ligar_reuniao(p_reserva_id uuid, p_meeting_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_r public.agenda_agendamento_reservas%rowtype;
begin
  select * into v_r from public.agenda_agendamento_reservas where id = p_reserva_id for update;
  if v_r.id is null then
    raise exception 'Reserva não encontrada.' using errcode = 'P0002';
  end if;
  if v_r.meeting_id = p_meeting_id then
    return jsonb_build_object('status', 'ok');
  end if;
  if v_r.status <> 'ativa' or v_r.meeting_id is not null or v_r.reuniao_ligada_em is not null then
    raise exception 'Esta reserva não aceita reunião (cancelada ou já ligada).' using errcode = '22023';
  end if;
  if not exists (select 1 from public.meetings m where m.id = p_meeting_id and m.tenant_id = v_r.tenant_id) then
    raise exception 'Reunião não encontrada para a empresa da reserva.' using errcode = 'P0002';
  end if;
  update public.agenda_agendamento_reservas
     set meeting_id = p_meeting_id, reuniao_ligada_em = now(), atualizado_em = now()
   where id = p_reserva_id;
  perform public._agenda_agendamento_registrar(p_reserva_id, 'reuniao_ligada', null, false, null);
  return jsonb_build_object('status', 'ok');
end $$;

-- A reunião não pôde ser criada: a reserva é cancelada e o horário volta.
create or replace function public.agenda_agendamento_reserva_falhou(p_reserva_id uuid, p_motivo text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_motivo text := left(coalesce(nullif(btrim(coalesce(p_motivo, '')), ''), 'Falha ao criar a reunião'), 500);
begin
  update public.agenda_agendamento_reservas
     set status = 'cancelada', cancelado_em = now(), atualizado_em = now(), motivo_cancelamento = v_motivo
   where id = p_reserva_id and status = 'ativa' and meeting_id is null and reuniao_ligada_em is null;
  if found then
    perform public._agenda_agendamento_registrar(p_reserva_id, 'cancelada', null, false, v_motivo);
  end if;
end $$;

-- A equipe cancela uma reserva. A reunião ligada é cancelada pelo servidor pelo
-- caminho de sempre da agenda (a situação já vem da reunião); esta função só
-- marca a reserva e devolve a reunião que o servidor deve cancelar.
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
  perform public._agenda_agendamento_exigir_gestor(v_r.tipo_id, p_usuario);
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
-- 6. Convites (equipe)
-- ---------------------------------------------------------------------------

create or replace function public._agenda_agendamento_convite_novo(p_tipo_id uuid, p_tenant_id uuid, p_base text, p_validade_dias int, p_usuario uuid)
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
      insert into public.agenda_agendamento_convites (codigo, tipo_id, tenant_id, link, criado_por, expira_em)
      values (v_codigo, p_tipo_id, p_tenant_id, v_base || '/agendar/' || v_codigo, p_usuario,
              now() + make_interval(days => p_validade_dias))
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

create or replace function public._agenda_agendamento_convite_revogar_vigente(p_tipo_id uuid, p_tenant_id uuid, p_motivo text, p_usuario uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n int;
begin
  with r as (
    update public.agenda_agendamento_convites
       set revogado_em = now(), revogado_por = p_usuario,
           motivo_revogacao = left(nullif(btrim(coalesce(p_motivo, '')), ''), 500)
     where tipo_id = p_tipo_id and tenant_id = p_tenant_id and revogado_em is null
    returning 1
  )
  select count(*) into v_n from r;
  return v_n;
end $$;

create or replace function public._agenda_agendamento_convite_json(v_c public.agenda_agendamento_convites, p_reutilizado boolean)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object('codigo', v_c.codigo, 'link', v_c.link, 'criado_em', v_c.criado_em,
                            'expira_em', v_c.expira_em, 'reutilizado', p_reutilizado)
$$;

-- Devolve o link em vigor da empresa ou cria um. Expirado é revogado e trocado.
-- p_base: endereço oficial (KICKOFF_PUBLIC_BASE_URL), conferido pelo servidor.
create or replace function public.agenda_agendamento_convite_gerar(p_tipo_id uuid, p_tenant_id uuid, p_base text, p_usuario uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.agenda_agendamento_convites%rowtype;
  v_t public.agenda_agendamento_tipos%rowtype;
begin
  perform public._agenda_agendamento_exigir_gestor(p_tipo_id, p_usuario);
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
  if v_c.id is not null and v_c.expira_em > now() then
    return public._agenda_agendamento_convite_json(v_c, true);
  end if;
  if v_c.id is not null then
    perform public._agenda_agendamento_convite_revogar_vigente(p_tipo_id, p_tenant_id, 'Expirado', p_usuario);
  end if;
  v_c := public._agenda_agendamento_convite_novo(p_tipo_id, p_tenant_id, p_base, v_t.validade_convite_dias, p_usuario);
  return public._agenda_agendamento_convite_json(v_c, false);
end $$;

-- Troca o link: o antigo para de abrir na hora e nasce outro.
create or replace function public.agenda_agendamento_convite_reemitir(p_tipo_id uuid, p_tenant_id uuid, p_base text, p_motivo text, p_usuario uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.agenda_agendamento_convites%rowtype;
  v_t public.agenda_agendamento_tipos%rowtype;
begin
  perform public._agenda_agendamento_exigir_gestor(p_tipo_id, p_usuario);
  if p_tenant_id is null or not exists (select 1 from public.client_tenants c where c.id = p_tenant_id) then
    raise exception 'Empresa não encontrada.' using errcode = 'P0002';
  end if;
  perform public._agenda_agendamento_travar(p_tipo_id, p_tenant_id, null);
  select * into v_t from public.agenda_agendamento_tipos where id = p_tipo_id;
  if not v_t.ativo then
    raise exception 'Este tipo de agendamento está desligado.' using errcode = '22023';
  end if;
  perform public._agenda_agendamento_convite_revogar_vigente(p_tipo_id, p_tenant_id,
    coalesce(nullif(btrim(coalesce(p_motivo, '')), ''), 'Reemitido'), p_usuario);
  v_c := public._agenda_agendamento_convite_novo(p_tipo_id, p_tenant_id, p_base, v_t.validade_convite_dias, p_usuario);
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
  perform public._agenda_agendamento_exigir_gestor(p_tipo_id, p_usuario);
  perform public._agenda_agendamento_travar(p_tipo_id, p_tenant_id, null);
  v_n := public._agenda_agendamento_convite_revogar_vigente(p_tipo_id, p_tenant_id, p_motivo, p_usuario);
  if v_n = 0 then
    raise exception 'Esta empresa não tem link em vigor.' using errcode = 'P0002';
  end if;
  return jsonb_build_object('revogados', v_n);
end $$;

-- ---------------------------------------------------------------------------
-- 7. Leitura pelo Plan (usuário logado)
-- ---------------------------------------------------------------------------

-- Situação de cada empresa num tipo, para a esteira do Plan.
--   CLIENT e COLLABORATOR: só a própria empresa (p_tenants é ignorado), sem o
--   link de agendamento. EXECUTOR e MASTER: as empresas pedidas (até 1000).
--   Outros papéis ou sem login: permissão negada.
-- situacao: sem_link | link_enviado | agendado | realizado | faltou | cancelado
--   (vale a reserva mais recente; sem reserva, o link em vigor e não vencido).
create or replace function public.agendamentos_das_empresas(p_tipo text, p_tenants uuid[] default null)
returns table (
  tenant_id uuid,
  tipo text,
  situacao text,
  inicio timestamptz,
  fim timestamptz,
  conduz text,
  reuniao_id uuid,
  link_sala text,
  link_agendamento text,
  atualizado_em timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_role text;
  v_tenant uuid;
  v_equipe boolean;
  v_alvo uuid[];
  v_tipo public.agenda_agendamento_tipos%rowtype;
begin
  select u.role, u.tenant_id into v_role, v_tenant from public.users u where u.id = auth.uid();
  if v_role in ('CLIENT', 'COLLABORATOR') and v_tenant is not null then
    v_equipe := false;
    v_alvo := array[v_tenant];
  elsif v_role in ('EXECUTOR', 'MASTER') then
    v_equipe := true;
    v_alvo := coalesce(p_tenants, '{}');
    if cardinality(v_alvo) > 1000 then
      raise exception 'Peça no máximo 1000 empresas por vez.' using errcode = '22023';
    end if;
  else
    raise exception 'Sem permissão para ver os agendamentos.' using errcode = '42501';
  end if;

  select * into v_tipo from public.agenda_agendamento_tipos t where t.codigo = p_tipo;
  if v_tipo.id is null then
    return;
  end if;

  return query
  with alvo as (
    select distinct a.id from unnest(v_alvo) as a(id)
     where exists (select 1 from public.client_tenants c where c.id = a.id)
  ),
  ultima as (
    select distinct on (r.tenant_id) r.*
      from public.agenda_agendamento_reservas r
     where r.tipo_id = v_tipo.id and r.tenant_id in (select id from alvo)
       -- A que nunca virou reunião (falha técnica) não conta: a empresa não cancelou nada.
       and not (r.reuniao_ligada_em is null and (r.status = 'cancelada'
                or (r.status = 'ativa' and r.criado_em < now() - interval '15 minutes')))
     order by r.tenant_id, r.criado_em desc, r.id desc
  ),
  convite as (
    select c.tenant_id, c.link, c.criado_em
      from public.agenda_agendamento_convites c
     where c.tipo_id = v_tipo.id and c.tenant_id in (select id from alvo)
       and c.revogado_em is null and c.expira_em > now()
  )
  select a.id,
         v_tipo.codigo,
         case when u.id is not null then public._agenda_agendamento_situacao(u.id)
              when cv.tenant_id is not null then 'link_enviado'
              else 'sem_link' end,
         case when u.id is not null then coalesce(m.scheduled_start_at, u.inicio) end,
         case when u.id is not null then coalesce(m.scheduled_end_at, m.scheduled_start_at + interval '1 hour', u.fim) end,
         case when u.id is not null then coalesce(nullif(btrim(h.name), ''), 'Equipe Legacy') end,
         m.id,
         case when m.status in ('scheduled', 'live') and u.status = 'ativa'
              then 'https://meet.legacyexecutoria.com.br/rooms/' || m.room_name end,
         case when v_equipe then cv.link end,
         greatest(u.atualizado_em, cv.criado_em,
                  (select max(hi.em) from public.agenda_agendamento_historico hi where hi.reserva_id = u.id))
    from alvo a
    left join ultima u on u.tenant_id = a.id
    left join public.meetings m on m.id = u.meeting_id
    left join public.users h on h.id = coalesce(m.host_id, u.host_id)
    left join convite cv on cv.tenant_id = a.id
   order by a.id;
end $$;

-- ---------------------------------------------------------------------------
-- 7b. Painel da equipe (só servidor; quem pode ver é conferido no Meet)
-- ---------------------------------------------------------------------------

-- Empresas de um tipo, para a seção da equipe: a carteira de quem conduz
-- (executor ou executor financeiro), as que já têm link ou agendamento no tipo e
-- as pedidas em p_incluir. Mesma situação da função do Plan, com os dados do
-- participante e do link.
create or replace function public.agenda_agendamento_painel(p_tipo_id uuid, p_incluir uuid[] default null)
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
  atualizado_em timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_tipo public.agenda_agendamento_tipos%rowtype;
begin
  select * into v_tipo from public.agenda_agendamento_tipos t where t.id = p_tipo_id;
  if v_tipo.id is null then
    raise exception 'Tipo de agendamento não encontrado.' using errcode = 'P0002';
  end if;
  if cardinality(coalesce(p_incluir, '{}')) > 200 then
    raise exception 'Peça no máximo 200 empresas por vez.' using errcode = '22023';
  end if;

  return query
  with carteira as (
    select c.id from public.client_tenants c
     where c.executor_id = v_tipo.host_id or c.executor_financeiro_id = v_tipo.host_id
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
       -- A que nunca virou reunião (falha técnica) não conta: a empresa não cancelou nada.
       and not (r.reuniao_ligada_em is null and (r.status = 'cancelada'
                or (r.status = 'ativa' and r.criado_em < now() - interval '15 minutes')))
     order by r.tenant_id, r.criado_em desc, r.id desc
  ),
  convite as (
    select cv.tenant_id, cv.link, cv.criado_em, cv.expira_em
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
         greatest(u.atualizado_em, cv.criado_em)
    from public.client_tenants c
    left join ultima u on u.tenant_id = c.id
    left join public.meetings m on m.id = u.meeting_id
    left join convite cv on cv.tenant_id = c.id
   where c.id in (select id from alvo)
   order by coalesce(m.scheduled_start_at, u.inicio) nulls last, c.name;
end $$;

-- ---------------------------------------------------------------------------
-- 8. Permissões das funções
-- ---------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'public._agenda_agendamento_convites_imutavel()',
    'public._agenda_agendamento_historico_so_inclui()',
    'public._agenda_agendamento_codigo()',
    'public._agenda_agendamento_limite_estourado(text, int, interval)',
    'public._agenda_agendamento_limite_contar(text, int, interval)',
    'public._agenda_agendamento_exigir_gestor(uuid, uuid)',
    'public._agenda_agendamento_travar(uuid, uuid, uuid)',
    'public._agenda_agendamento_participante(text, text, text)',
    'public._agenda_agendamento_situacao(uuid)',
    'public._agenda_agendamento_registrar(uuid, text, uuid, boolean, text)',
    'public._agenda_agendamento_limpar_pendentes(uuid, uuid, uuid)',
    'public._agenda_agendamento_publico_reserva(uuid)',
    'public._agenda_agendamento_convite_aberto(text, text)',
    'public._agenda_agendamento_reserva_ativa(uuid, uuid)',
    'public.agenda_agendamento_publico_convite(text, text)',
    'public.agenda_agendamento_publico_reservar(text, timestamptz, text, text, text, int, text)',
    'public._agenda_agendamento_dados_reuniao(uuid)',
    'public.agenda_agendamento_ligar_reuniao(uuid, uuid)',
    'public.agenda_agendamento_reserva_falhou(uuid, text)',
    'public.agenda_agendamento_cancelar(uuid, text, uuid)',
    'public._agenda_agendamento_anfitriao(uuid)',
    'public._agenda_agendamento_convite_novo(uuid, uuid, text, int, uuid)',
    'public._agenda_agendamento_convite_revogar_vigente(uuid, uuid, text, uuid)',
    'public._agenda_agendamento_convite_json(public.agenda_agendamento_convites, boolean)',
    'public.agenda_agendamento_convite_gerar(uuid, uuid, text, uuid)',
    'public.agenda_agendamento_convite_reemitir(uuid, uuid, text, text, uuid)',
    'public.agenda_agendamento_convite_revogar(uuid, uuid, text, uuid)',
    'public.agenda_agendamento_painel(uuid, uuid[])'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

revoke all on function public.agendamentos_das_empresas(text, uuid[]) from public, anon;
grant execute on function public.agendamentos_das_empresas(text, uuid[]) to authenticated, service_role;
