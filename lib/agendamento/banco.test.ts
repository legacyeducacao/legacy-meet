// Agendamento pessoal pelo link (integracoes/agendamento/001_agendamento.sql) num
// Postgres em memória (PGlite), com as migrations reais de que ele depende.
// Nada aqui fala com o banco de produção.
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BASE_DO_PLAN, sqlDoRepo } from '../kickoff/bancoDeTeste';

const HOST = '1b000000-0000-4000-8000-000000000001'; // quem conduz (Danielle)
const GESTOR = '1b000000-0000-4000-8000-000000000002'; // tem agendamento.manage
const ADMIN = '1b000000-0000-4000-8000-000000000003';
const OUTRO = '1b000000-0000-4000-8000-000000000004'; // equipe sem permissão
const EXECUTOR_PLAN = '1b000000-0000-4000-8000-000000000005';
const CLIENTE_LOGIN = '1b000000-0000-4000-8000-000000000006';
const CS_LOGIN = '1b000000-0000-4000-8000-000000000007';
const TIPO = '3b000000-0000-4000-8000-000000000001';
const TIPO_FAIXA = '3b000000-0000-4000-8000-000000000002';
const TIPO_REPETE = '3b000000-0000-4000-8000-000000000003';
const BASE = 'https://agenda.legacy.com.br';
const CODIGO = /^[a-hj-km-np-z2-9]{12}$/;

let db: PGlite;
type Erro = { message: string; code?: string };
async function falha(sql: string, params: unknown[] = []): Promise<Erro> {
  try {
    await db.query(sql, params);
  } catch (e) {
    return { message: (e as Error).message, code: (e as { code?: string }).code };
  }
  throw new Error('era para falhar: ' + sql);
}
const um = async <T>(sql: string, params: unknown[] = []) =>
  (await db.query<T>(sql, params)).rows[0];

let empresas = 0;
async function novaEmpresa(nome = 'Empresa'): Promise<string> {
  empresas += 1;
  const id = `0f000000-0000-4000-8000-${String(empresas).padStart(12, '0')}`;
  await db.query('insert into public.client_tenants (id, name) values ($1, $2)', [
    id,
    `${nome} ${empresas}`,
  ]);
  return id;
}

/** Horário alinhado em :00 UTC, `dias` à frente, na hora UTC pedida. */
let deslocamento = 0;
function horario(dias: number, horaUtc = 15, minuto = 0): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + dias);
  d.setUTCHours(horaUtc, minuto, 0, 0);
  return d.toISOString();
}
/** Um horário livre novo a cada chamada (cada teste usa o seu). */
function horarioLivre(): string {
  deslocamento += 1;
  // 2 a 25 dias à frente, em horas espaçadas de 2 em 2 (o intervalo de 15 min
  // não encosta). 19h UTC fica para os testes que escolhem o horário.
  const horas = [11, 13, 15, 17, 21];
  if (deslocamento > 24 * horas.length) throw new Error('acabaram os horários de teste');
  return horario(2 + (deslocamento % 24), horas[Math.floor(deslocamento / 24) % horas.length]);
}

type Convite = { codigo: string; link: string; reutilizado: boolean; expira_em: string };
// Por padrão o link é da Danielle (HOST), gerado por quem gerencia.
const gerar = async (tenant: string, usuario = GESTOR, tipo = TIPO, host: string | null = HOST) =>
  (
    await um<{ r: Convite }>(
      'select public.agenda_agendamento_convite_gerar($1, $2, $3, $4, $5) as r',
      [tipo, tenant, BASE, usuario, host],
    )
  ).r;

type Pagina = {
  status: string;
  empresa?: { nome: string };
  tipo?: { nome: string; duracao_min: number };
  anfitriao?: { nome: string; foto: string | null };
  situacao?: string;
  reserva?: Record<string, unknown> | null;
  interno?: Record<string, unknown>;
};
const abrir = async (codigo: string, origem = 'ip:teste') =>
  (
    await um<{ r: Pagina }>('select public.agenda_agendamento_publico_convite($1, $2) as r', [
      codigo,
      origem,
    ])
  ).r;

type Reservado = {
  status: string;
  mensagem?: string;
  reserva_id?: string;
  reserva?: Record<string, unknown>;
  criar?: Record<string, unknown> | null;
};
const reservar = async (
  codigo: string,
  inicio: string | null,
  p: {
    nome?: string;
    email?: string | null;
    telefone?: string | null;
    buffer?: number;
    origem?: string;
  } = {},
) =>
  (
    await um<{ r: Reservado }>(
      'select public.agenda_agendamento_publico_reservar($1, $2, $3, $4, $5, $6, $7) as r',
      [
        codigo,
        inicio,
        p.nome ?? 'Maria Cliente',
        p.email === undefined ? 'maria@cliente.com.br' : p.email,
        p.telefone ?? null,
        p.buffer ?? 15,
        p.origem ?? 'ip:teste',
      ],
    )
  ).r;

let salas = 0;
/** Cria a reunião como o servidor faria e liga à reserva. */
async function criarReuniao(reservaId: string): Promise<string> {
  const dados = (
    await um<{
      r: { tenant_id: string; host_id: string; inicio: string; fim: string; titulo: string };
    }>('select public._agenda_agendamento_dados_reuniao($1) as r', [reservaId])
  ).r;
  salas += 1;
  const m = await um<{ id: string }>(
    `insert into public.meetings (tenant_id, host_id, title, scheduled_start_at, scheduled_end_at, room_name)
     values ($1, $2, $3, $4, $5, $6) returning id`,
    [dados.tenant_id, dados.host_id, dados.titulo, dados.inicio, dados.fim, `meet_ag_${salas}`],
  );
  await db.query('select public.agenda_agendamento_ligar_reuniao($1, $2)', [reservaId, m.id]);
  return m.id;
}

/** Empresa com link e um agendamento já ligado a reunião. */
async function empresaAgendada(tipo = TIPO) {
  const tenant = await novaEmpresa();
  const c = await gerar(tenant, GESTOR, tipo);
  const inicio = horarioLivre();
  const r = await reservar(c.codigo, inicio);
  expect(r.status).toBe('ok');
  const meeting = await criarReuniao(r.reserva_id!);
  return { tenant, codigo: c.codigo, link: c.link, reserva: r.reserva_id!, meeting, inicio };
}

/** Roda como o usuário logado do Plan. */
async function comoPlan<T>(login: string | null, fn: () => Promise<T>): Promise<T> {
  await db.exec(
    `set role authenticated; select set_config('request.jwt.claim.sub', '${login ?? ''}', false);`,
  );
  try {
    return await fn();
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
  }
}
type LinhaPlan = {
  tenant_id: string;
  tipo: string;
  situacao: string;
  inicio: string | null;
  conduz: string | null;
  reuniao_id: string | null;
  link_sala: string | null;
  link_agendamento: string | null;
  atualizado_em: string | null;
};
const doPlan = async (login: string, tenants: string[] | null, tipo = 'kickoff_financeiro') =>
  comoPlan(
    login,
    async () =>
      (
        await db.query<LinhaPlan>('select * from public.agendamentos_das_empresas($1, $2)', [
          tipo,
          tenants,
        ])
      ).rows,
  );

let CLIENTE_EMPRESA = '';

beforeAll(async () => {
  db = new PGlite();
  await db.exec(BASE_DO_PLAN);
  await db.exec('alter table public.users add column avatar_url text, add column email text');
  await db.exec(
    'alter table public.client_tenants add column executor_id uuid, add column executor_financeiro_id uuid',
  );
  await db.exec(sqlDoRepo('integracoes/agenda/001_agenda.sql'));
  await db.exec(sqlDoRepo('integracoes/agenda/003_agenda_cliente.sql'));
  await db.exec(sqlDoRepo('integracoes/kickoff/001_kickoff_m1.sql'));
  await db.exec(sqlDoRepo('integracoes/comercial/004_permissao_ver_todas_gravacoes.sql'));
  await db.exec(sqlDoRepo('integracoes/agendamento/001_agendamento.sql'));
  CLIENTE_EMPRESA = await novaEmpresa('Cliente do Plan');
  await db.exec(`
    insert into auth.users (id) values ('${HOST}'), ('${GESTOR}'), ('${ADMIN}'), ('${OUTRO}'),
      ('${EXECUTOR_PLAN}'), ('${CLIENTE_LOGIN}'), ('${CS_LOGIN}');
    insert into public.users (id, name, role, email, avatar_url, tenant_id) values
      ('${HOST}', 'Danielle Zippel Dias', 'EXECUTOR', 'danielle@legacy.com.br',
       'https://abcdefgh.supabase.co/storage/v1/object/public/avatars/d.jpg', null),
      ('${GESTOR}', 'Gestora', 'EXECUTOR', 'gestora@legacy.com.br', null, null),
      ('${ADMIN}', 'Admin', 'MASTER', 'admin@legacy.com.br', null, null),
      ('${OUTRO}', 'Outro', 'EXECUTOR', 'outro@legacy.com.br', 'https://outro.site/foto.jpg', null),
      ('${EXECUTOR_PLAN}', 'Executor do Plan', 'EXECUTOR', 'exec@legacy.com.br', null, null),
      ('${CLIENTE_LOGIN}', 'Cliente', 'CLIENT', 'cliente@empresa.com.br', null, '${CLIENTE_EMPRESA}'),
      ('${CS_LOGIN}', 'CS', 'CUSTOMER_SUCCESS', 'cs@legacy.com.br', null, null);
    insert into public.meet_user_profile (user_id, is_admin, sector, capacidades) values
      ('${HOST}', false, 'executoria', '{}'),
      ('${GESTOR}', false, 'executoria', '{agendamento.manage}'),
      ('${ADMIN}', true, 'ambos', '{}'),
      ('${OUTRO}', false, 'executoria', '{kickoff_impulsao.manage}');
    insert into public.agenda_agendamento_tipos (id, codigo, nome, host_id, titulo) values
      ('${TIPO}', 'kickoff_financeiro', 'Kickoff Financeiro', '${HOST}', 'Kickoff Financeiro · {empresa}');
    insert into public.agenda_agendamento_tipos (id, codigo, nome, host_id, faixa_inicio, faixa_fim, antecedencia_horas, horizonte_dias) values
      ('${TIPO_FAIXA}', 'com_faixa', 'Com faixa', '${GESTOR}', '09:00', '12:00', 24, 10);
    insert into public.agenda_agendamento_tipos (id, codigo, nome, host_id, uma_vez_por_empresa) values
      ('${TIPO_REPETE}', 'repete', 'Repete', '${ADMIN}', false);
  `);
  // 002 depois dos tipos: ela marca o kickoff_financeiro como etapa 1 da Financeira.
  await db.exec(sqlDoRepo('integracoes/agendamento/002_etapa_da_reuniao.sql'));
  await db.exec(sqlDoRepo('integracoes/agendamento/003_link_de_quem_gera.sql'));
  await db.exec(sqlDoRepo('integracoes/agendamento/004_acompanhamento.sql'));
  await db.exec(sqlDoRepo('integracoes/agendamento/005_ver_agenda_da_equipe.sql'));
}, 60_000);

afterAll(async () => {
  await db?.close();
});

describe('migration', () => {
  it('a permissão nova entra na lista; as antigas continuam valendo e uma inventada não', async () => {
    await db.query(
      "update public.meet_user_profile set capacidades = '{agendamento.manage,gravacoes.ver_todas,kickoff_impulsao.manage,agenda.ver_equipe}' where user_id = $1",
      [OUTRO],
    );
    const e = await falha(
      "update public.meet_user_profile set capacidades = '{agendamento.tudo}' where user_id = $1",
      [OUTRO],
    );
    expect(e.code).toBe('23514');
    await db.query(
      "update public.meet_user_profile set capacidades = '{kickoff_impulsao.manage}' where user_id = $1",
      [OUTRO],
    );
  });

  it('roda de novo sem erro (idempotente)', async () => {
    await db.exec(sqlDoRepo('integracoes/agendamento/001_agendamento.sql'));
    // Em produção 001 não roda de novo; aqui, as que vêm depois voltam por cima.
    await db.exec(sqlDoRepo('integracoes/agendamento/002_etapa_da_reuniao.sql'));
    await db.exec(sqlDoRepo('integracoes/agendamento/003_link_de_quem_gera.sql'));
    await db.exec(sqlDoRepo('integracoes/agendamento/004_acompanhamento.sql'));
    await db.exec(sqlDoRepo('integracoes/agendamento/005_ver_agenda_da_equipe.sql'));
  });

  it('as tabelas e as funções do link ficam fechadas para anon e authenticated', async () => {
    for (const papel of ['anon', 'authenticated']) {
      await db.exec(`set role ${papel}`);
      try {
        expect((await falha('select * from public.agenda_agendamento_reservas')).code).toBe(
          '42501',
        );
        expect((await falha('select * from public.agenda_agendamento_convites')).code).toBe(
          '42501',
        );
        expect(
          (await falha("select public.agenda_agendamento_publico_convite('x', 'y')")).code,
        ).toBe('42501');
        expect(
          (
            await falha(
              "select public.agenda_agendamento_publico_reservar('x', now(), 'a', 'b', null, 0, 'y')",
            )
          ).code,
        ).toBe('42501');
        expect(
          (
            await falha(
              'select public.agenda_agendamento_ligar_reuniao(gen_random_uuid(), gen_random_uuid())',
            )
          ).code,
        ).toBe('42501');
      } finally {
        await db.exec('reset role');
      }
    }
    await db.exec('set role anon');
    try {
      expect(
        (await falha("select * from public.agendamentos_das_empresas('kickoff_financeiro')")).code,
      ).toBe('42501');
    } finally {
      await db.exec('reset role');
    }
  });
});

describe('links por empresa', () => {
  it('gera um código de 12 caracteres com o link oficial; pedir de novo devolve o mesmo', async () => {
    const e = await novaEmpresa();
    const c = await gerar(e);
    expect(c.codigo).toMatch(CODIGO);
    expect(c.link).toBe(`${BASE}/agendar/${c.codigo}`);
    expect(c.reutilizado).toBe(false);
    expect(await gerar(e)).toMatchObject({ codigo: c.codigo, reutilizado: true });
    const dias = (Date.parse(c.expira_em) - Date.now()) / 86_400_000;
    expect(dias).toBeGreaterThan(89);
    expect(dias).toBeLessThan(91);
  });

  it('a própria pessoa, admin e quem gerencia geram o link de quem conduz; para outra pessoa, só quem gerencia', async () => {
    const e = await novaEmpresa();
    for (const u of [HOST, ADMIN, GESTOR]) expect((await gerar(e, u)).codigo).toMatch(CODIGO);
    expect(
      (
        await falha('select public.agenda_agendamento_convite_gerar($1, $2, $3, $4, $5)', [
          TIPO,
          e,
          BASE,
          OUTRO,
          HOST,
        ])
      ).code,
    ).toBe('42501');
    // A equipe sem permissão gera o próprio link: ela conduz.
    const meu = await gerar(await novaEmpresa(), OUTRO, TIPO, null);
    expect(meu).toMatchObject({ reutilizado: false, host_id: OUTRO });
    expect(
      (
        await falha('select public.agenda_agendamento_convite_gerar($1, $2, $3, $4)', [
          TIPO,
          e,
          BASE,
          null,
        ])
      ).code,
    ).toBe('42501');
  });

  it('endereço sem https é recusado', async () => {
    const e = await novaEmpresa();
    for (const base of ['http://agenda.legacy.com.br', '', 'https://x.com/?a=1']) {
      expect(
        (
          await falha('select public.agenda_agendamento_convite_gerar($1, $2, $3, $4)', [
            TIPO,
            e,
            base,
            GESTOR,
          ])
        ).code,
      ).toBe('22023');
    }
  });

  it('reemitir troca o código (o antigo deixa de abrir); revogar desliga', async () => {
    const e = await novaEmpresa();
    const antigo = (await gerar(e)).codigo;
    const novo = (
      await um<{ r: Convite }>(
        "select public.agenda_agendamento_convite_reemitir($1, $2, $3, 'Vazou', $4) as r",
        [TIPO, e, BASE, GESTOR],
      )
    ).r.codigo;
    expect(novo).not.toBe(antigo);
    expect((await abrir(antigo)).status).toBe('convite_revogado');
    expect((await abrir(novo)).status).toBe('ok');
    await db.query("select public.agenda_agendamento_convite_revogar($1, $2, 'Saiu', $3)", [
      TIPO,
      e,
      GESTOR,
    ]);
    expect((await abrir(novo)).status).toBe('convite_revogado');
    expect(
      (
        await falha("select public.agenda_agendamento_convite_revogar($1, $2, 'De novo', $3)", [
          TIPO,
          e,
          GESTOR,
        ])
      ).code,
    ).toBe('P0002');
  });

  it('convite não se apaga nem muda', async () => {
    const e = await novaEmpresa();
    await gerar(e);
    expect(
      (await falha('delete from public.agenda_agendamento_convites where tenant_id = $1', [e]))
        .code,
    ).toBe('42501');
    expect(
      (
        await falha(
          "update public.agenda_agendamento_convites set expira_em = now() + interval '900 days' where tenant_id = $1",
          [e],
        )
      ).code,
    ).toBe('42501');
  });

  it('link da mesma empresa em outro tipo é outro link', async () => {
    const e = await novaEmpresa();
    const a = await gerar(e, GESTOR, TIPO);
    const b = await gerar(e, GESTOR, TIPO_REPETE, ADMIN);
    expect(a.codigo).not.toBe(b.codigo);
  });
});

describe('página pública', () => {
  it('mostra empresa, tipo e quem conduz, e só passa os dados de cálculo em "interno"', async () => {
    const e = await novaEmpresa('Padaria');
    const p = await abrir((await gerar(e)).codigo);
    expect(p).toMatchObject({
      status: 'ok',
      empresa: { nome: expect.stringMatching(/^Padaria/) },
      tipo: { nome: 'Kickoff Financeiro', duracao_min: 60 },
      anfitriao: {
        nome: 'Danielle Zippel Dias',
        foto: 'https://abcdefgh.supabase.co/storage/v1/object/public/avatars/d.jpg',
      },
      situacao: 'disponivel',
      reserva: null,
      interno: {
        tipo_id: TIPO,
        tenant_id: e,
        host_id: HOST,
        passo_min: 30,
        antecedencia_horas: 12,
        horizonte_dias: 30,
      },
    });
  });

  it('código errado conta tentativa; 10 erros em 15 minutos bloqueiam a origem, até com código certo', async () => {
    const e = await novaEmpresa();
    const certo = (await gerar(e)).codigo;
    for (let i = 0; i < 10; i++)
      expect((await abrir('abcdefghjkmn', 'ip:martelo')).status).toBe('convite_invalido');
    expect((await abrir(certo, 'ip:martelo')).status).toBe('muitas_tentativas');
    expect((await abrir(certo, 'ip:outra')).status).toBe('ok');
  });

  it('convite vencido sem agendamento não abre; com agendamento, abre para consultar', async () => {
    const livre = await novaEmpresa();
    const c1 = await gerar(livre);
    const marcada = await empresaAgendada();
    await db.exec(`set session_replication_role = replica;
      update public.agenda_agendamento_convites set expira_em = now() - interval '1 minute', criado_em = now() - interval '91 days'
       where codigo in ('${c1.codigo}', '${marcada.codigo}');
      set session_replication_role = default;`);
    expect((await abrir(c1.codigo, 'ip:vencido')).status).toBe('convite_expirado');
    expect(await abrir(marcada.codigo, 'ip:vencido')).toMatchObject({
      status: 'ok',
      situacao: 'agendado',
    });
    expect((await reservar(c1.codigo, horarioLivre(), { origem: 'ip:vencido' })).status).toBe(
      'convite_expirado',
    );
  });

  it('tipo desligado não aceita agendamento novo', async () => {
    const e = await novaEmpresa();
    const c = await gerar(e, GESTOR, TIPO_REPETE, ADMIN);
    await db.query('update public.agenda_agendamento_tipos set ativo = false where id = $1', [
      TIPO_REPETE,
    ]);
    try {
      expect((await abrir(c.codigo)).status).toBe('indisponivel');
      expect((await reservar(c.codigo, horarioLivre())).status).toBe('indisponivel');
    } finally {
      await db.query('update public.agenda_agendamento_tipos set ativo = true where id = $1', [
        TIPO_REPETE,
      ]);
    }
  });
});

describe('reserva pelo link', () => {
  it('grava com o horário e devolve o que o servidor precisa para criar a reunião', async () => {
    const e = await novaEmpresa('Mercado');
    const c = await gerar(e);
    const inicio = horarioLivre();
    const r = await reservar(c.codigo, inicio, { telefone: '(11) 99999-0000' });
    expect(r.status).toBe('ok');
    expect(r.criar).toMatchObject({
      tenant_id: e,
      host_id: HOST,
      host_email: 'danielle@legacy.com.br',
      titulo: expect.stringMatching(/^Kickoff Financeiro · Mercado/),
      gravar: true,
      transcrever: true,
      onboarding: true,
      participante_email: 'maria@cliente.com.br',
    });
    expect(Date.parse(r.criar!.fim as string) - Date.parse(inicio)).toBe(60 * 60_000);
    expect(r.reserva).toMatchObject({
      situacao: 'agendado',
      participante: 'Maria Cliente',
      link_sala: null,
    });
    const h = await db.query<{ evento: string; pelo_link: boolean }>(
      'select evento, pelo_link from public.agenda_agendamento_historico where reserva_id = $1',
      [r.reserva_id],
    );
    expect(h.rows).toEqual([{ evento: 'criada', pelo_link: true }]);
  });

  it('dados do participante são conferidos (e-mail obrigatório)', async () => {
    const c = await gerar(await novaEmpresa());
    expect(await reservar(c.codigo, horarioLivre(), { email: null })).toMatchObject({
      status: 'dados_invalidos',
      mensagem: 'Informe seu e-mail.',
    });
    expect((await reservar(c.codigo, horarioLivre(), { nome: 'A' })).status).toBe(
      'dados_invalidos',
    );
    expect((await reservar(c.codigo, horarioLivre(), { telefone: 'abc' })).status).toBe(
      'dados_invalidos',
    );
  });

  it('fora das regras do tipo: antecedência, horizonte e passo', async () => {
    const c = await gerar(await novaEmpresa());
    const daqui = (min: number) =>
      new Date(Math.ceil((Date.now() + min * 60_000) / 1_800_000) * 1_800_000).toISOString();
    expect((await reservar(c.codigo, daqui(60))).status).toBe('horario_indisponivel'); // menos de 12h
    expect((await reservar(c.codigo, horario(40))).status).toBe('horario_indisponivel'); // além de 30 dias
    expect((await reservar(c.codigo, horario(3, 15, 10))).status).toBe('horario_indisponivel'); // fora do passo de 30
    expect((await reservar(c.codigo, null)).status).toBe('horario_indisponivel');
  });

  it('faixa própria do tipo, na hora de São Paulo', async () => {
    const e = await novaEmpresa();
    const c = await gerar(e, GESTOR, TIPO_FAIXA, GESTOR);
    // 12h UTC = 9h em SP (dentro); 14h30 UTC = 11h30 SP (passa das 12h com 60 min).
    expect((await reservar(c.codigo, horario(3, 14, 30))).status).toBe('horario_indisponivel');
    expect((await reservar(c.codigo, horario(3, 11))).status).toBe('horario_indisponivel'); // 8h SP
    expect((await reservar(c.codigo, horario(3, 12))).status).toBe('ok');
  });

  it('horário ocupado por reunião de quem conduz (com o intervalo) não é aceito', async () => {
    const inicio = horario(4, 19);
    await db.query(
      `insert into public.meetings (tenant_id, host_id, title, scheduled_start_at, scheduled_end_at, room_name)
       values ($1, $2, 'Outra reunião', $3::timestamptz, $3::timestamptz + interval '1 hour', 'meet_ocupa')`,
      [CLIENTE_EMPRESA, HOST, inicio],
    );
    const c = await gerar(await novaEmpresa());
    expect((await reservar(c.codigo, inicio)).status).toBe('horario_indisponivel');
    // Logo depois: colado no fim, com 15 min de intervalo, não pode; sem intervalo, pode.
    const colado = new Date(Date.parse(inicio) + 3_600_000).toISOString();
    expect((await reservar(c.codigo, colado, { buffer: 15 })).status).toBe('horario_indisponivel');
    expect((await reservar(c.codigo, colado, { buffer: 0 })).status).toBe('ok');
  });

  it('reunião cancelada de quem conduz não ocupa', async () => {
    const inicio = horario(5, 19);
    await db.query(
      `insert into public.meetings (tenant_id, host_id, title, scheduled_start_at, scheduled_end_at, room_name, status)
       values ($1, $2, 'Cancelada', $3::timestamptz, $3::timestamptz + interval '1 hour', 'meet_cancelada', 'canceled')`,
      [CLIENTE_EMPRESA, HOST, inicio],
    );
    expect((await reservar((await gerar(await novaEmpresa())).codigo, inicio)).status).toBe('ok');
  });

  it('duas empresas no mesmo horário: a segunda volta indisponível, mesmo antes de a reunião existir', async () => {
    const inicio = horario(6, 19);
    const a = await reservar((await gerar(await novaEmpresa())).codigo, inicio);
    expect(a.status).toBe('ok');
    expect((await reservar((await gerar(await novaEmpresa())).codigo, inicio)).status).toBe(
      'horario_indisponivel',
    );
  });

  it('pedido repetido no mesmo horário devolve a mesma reserva; outro horário diz que já está agendado', async () => {
    const c = await gerar(await novaEmpresa());
    const inicio = horarioLivre();
    const a = await reservar(c.codigo, inicio);
    const b = await reservar(c.codigo, inicio);
    expect(b).toMatchObject({ status: 'ok', reserva_id: a.reserva_id });
    expect(b.criar).toBeNull(); // só o primeiro pedido cria a reunião
    await criarReuniao(a.reserva_id!);
    const depois = await reservar(c.codigo, inicio);
    expect(depois).toMatchObject({ status: 'ok', reserva_id: a.reserva_id, criar: null });
    const outro = await reservar(c.codigo, horarioLivre());
    expect(outro.status).toBe('ja_agendado');
    expect((outro.reserva as { situacao: string }).situacao).toBe('agendado');
  });

  it('a reunião ligada passa a valer: link da sala e horário movido pela agenda', async () => {
    const a = await empresaAgendada();
    const p = await abrir(a.codigo);
    expect(p.situacao).toBe('agendado');
    expect((p.reserva as { link_sala: string }).link_sala).toMatch(/\/rooms\/meet_ag_\d+$/);
    // A equipe move a reunião na agenda: a página mostra o horário novo.
    // (para um dia que os outros testes não usam)
    const novo = horario(28, 19);
    await db.query(
      "update public.meetings set scheduled_start_at = $2, scheduled_end_at = $2::timestamptz + interval '1 hour' where id = $1",
      [a.meeting, novo],
    );
    const movida = (await abrir(a.codigo)).reserva as { starts_at: string };
    expect(Date.parse(movida.starts_at)).toBe(Date.parse(novo));
  });

  it('ligar reunião: só uma vez, só da mesma empresa', async () => {
    const a = await empresaAgendada();
    const outra = await um<{ id: string }>(
      `insert into public.meetings (tenant_id, host_id, title, scheduled_start_at, scheduled_end_at, room_name)
       values ($1, $2, 'x', now() + interval '3 days', now() + interval '3 days 1 hour', 'meet_x') returning id`,
      [a.tenant, OUTRO], // outro anfitrião: não ocupa a agenda de quem conduz
    );
    expect(
      (await falha('select public.agenda_agendamento_ligar_reuniao($1, $2)', [a.reserva, outra.id]))
        .code,
    ).toBe('22023');
    // Repetir a mesma ligação não é erro.
    await db.query('select public.agenda_agendamento_ligar_reuniao($1, $2)', [
      a.reserva,
      a.meeting,
    ]);

    const e = await novaEmpresa();
    const r = await reservar((await gerar(e)).codigo, horarioLivre());
    expect(
      (
        await falha('select public.agenda_agendamento_ligar_reuniao($1, $2)', [
          r.reserva_id,
          outra.id,
        ])
      ).code,
    ).toBe('P0002');
  });

  it('se a reunião não pôde ser criada, a reserva cai e o horário volta', async () => {
    const inicio = horario(7, 19);
    const c = await gerar(await novaEmpresa());
    const r = await reservar(c.codigo, inicio);
    await db.query("select public.agenda_agendamento_reserva_falhou($1, 'Google fora do ar')", [
      r.reserva_id,
    ]);
    expect((await abrir(c.codigo)).situacao).toBe('disponivel');
    expect((await reservar((await gerar(await novaEmpresa())).codigo, inicio)).status).toBe('ok');
  });

  it('reserva esquecida sem reunião há mais de 15 minutos é cancelada na próxima tentativa', async () => {
    const inicio = horario(8, 19);
    const c = await gerar(await novaEmpresa());
    const r = await reservar(c.codigo, inicio);
    await db.query(
      "update public.agenda_agendamento_reservas set criado_em = now() - interval '20 minutes' where id = $1",
      [r.reserva_id],
    );
    expect((await reservar((await gerar(await novaEmpresa())).codigo, inicio)).status).toBe('ok');
    expect(
      (
        await um<{ status: string }>(
          'select status from public.agenda_agendamento_reservas where id = $1',
          [r.reserva_id],
        )
      ).status,
    ).toBe('cancelada');
  });

  it('muitos pedidos pelo mesmo link: 10 em 15 minutos', async () => {
    const c = await gerar(await novaEmpresa());
    for (let i = 0; i < 10; i++)
      await reservar(c.codigo, horario(3, 15, 10), { origem: `ip:${i}` });
    expect((await reservar(c.codigo, horarioLivre(), { origem: 'ip:nova' })).status).toBe(
      'muitas_tentativas',
    );
  });
});

describe('situação vinda da reunião', () => {
  it('faltou: a empresa pode agendar de novo; a anterior fica encerrada', async () => {
    const a = await empresaAgendada();
    await db.query("update public.meetings set status = 'no_show' where id = $1", [a.meeting]);
    const p = await abrir(a.codigo);
    expect(p.situacao).toBe('disponivel');
    expect((p.reserva as { situacao: string }).situacao).toBe('faltou');
    const nova = await reservar(a.codigo, horarioLivre());
    expect(nova.status).toBe('ok');
    expect(
      (
        await um<{ status: string }>(
          'select status from public.agenda_agendamento_reservas where id = $1',
          [a.reserva],
        )
      ).status,
    ).toBe('encerrada');
  });

  it('reunião cancelada na agenda: volta a ficar disponível', async () => {
    const a = await empresaAgendada();
    await db.query("update public.meetings set status = 'canceled' where id = $1", [a.meeting]);
    expect((await abrir(a.codigo)).situacao).toBe('disponivel');
    expect((await reservar(a.codigo, horarioLivre())).status).toBe('ok');
  });

  it('realizada (encerrada ou com gravação): uma vez por empresa encerra', async () => {
    const a = await empresaAgendada();
    await db.query("update public.meetings set status = 'ended' where id = $1", [a.meeting]);
    expect((await abrir(a.codigo)).situacao).toBe('realizado');
    expect((await reservar(a.codigo, horarioLivre())).status).toBe('ja_realizado');

    const b = await empresaAgendada();
    await db.query(
      "insert into public.agenda_gravacoes_duracao (recording_id, meeting_id, room_name, duracao_seg) values ('g1', $1, 'x', 3000)",
      [b.meeting],
    );
    expect((await abrir(b.codigo)).situacao).toBe('realizado');
  });

  it('tipo que repete: realizada não impede um agendamento novo', async () => {
    const a = await empresaAgendada(TIPO_REPETE);
    await db.query("update public.meetings set status = 'ended' where id = $1", [a.meeting]);
    expect((await abrir(a.codigo)).situacao).toBe('disponivel');
    expect((await reservar(a.codigo, horarioLivre())).status).toBe('ok');
  });

  it('cancelar pela equipe: exige permissão e motivo, e devolve a reunião para o servidor cancelar', async () => {
    const a = await empresaAgendada();
    expect(
      (await falha("select public.agenda_agendamento_cancelar($1, 'x', $2)", [a.reserva, OUTRO]))
        .code,
    ).toBe('42501');
    expect(
      (await falha("select public.agenda_agendamento_cancelar($1, '  ', $2)", [a.reserva, HOST]))
        .code,
    ).toBe('22023');
    const r = await um<{ r: { meeting_id: string } }>(
      "select public.agenda_agendamento_cancelar($1, 'Cliente pediu', $2) as r",
      [a.reserva, HOST],
    );
    expect(r.r.meeting_id).toBe(a.meeting);
    expect((await abrir(a.codigo)).situacao).toBe('disponivel');
    expect(
      (
        await falha("select public.agenda_agendamento_cancelar($1, 'De novo', $2)", [
          a.reserva,
          HOST,
        ])
      ).code,
    ).toBe('22023');
  });

  it('o histórico não muda nem se apaga', async () => {
    const a = await empresaAgendada();
    expect(
      (
        await falha('delete from public.agenda_agendamento_historico where reserva_id = $1', [
          a.reserva,
        ])
      ).code,
    ).toBe('42501');
    expect(
      (
        await falha(
          "update public.agenda_agendamento_historico set detalhe = 'x' where reserva_id = $1",
          [a.reserva],
        )
      ).code,
    ).toBe('42501');
  });
});

describe('leitura pelo Plan (agendamentos_das_empresas)', () => {
  it('equipe do Plan vê as empresas pedidas, com a situação e o link de agendamento', async () => {
    const semLink = await novaEmpresa();
    const comLink = await novaEmpresa();
    const link = (await gerar(comLink)).link;
    const marcada = await empresaAgendada();
    const faltou = await empresaAgendada();
    await db.query("update public.meetings set status = 'no_show' where id = $1", [faltou.meeting]);
    const feita = await empresaAgendada();
    await db.query("update public.meetings set status = 'ended' where id = $1", [feita.meeting]);

    const linhas = await doPlan(EXECUTOR_PLAN, [
      semLink,
      comLink,
      marcada.tenant,
      faltou.tenant,
      feita.tenant,
      '0f000000-0000-4000-8000-999999999999',
    ]);
    const por = Object.fromEntries(linhas.map((l) => [l.tenant_id, l]));
    expect(linhas).toHaveLength(5); // empresa que não existe fica de fora
    expect(por[semLink]).toMatchObject({
      situacao: 'sem_link',
      link_agendamento: null,
      inicio: null,
    });
    expect(por[comLink]).toMatchObject({ situacao: 'link_enviado', link_agendamento: link });
    expect(por[marcada.tenant]).toMatchObject({
      tipo: 'kickoff_financeiro',
      situacao: 'agendado',
      conduz: 'Danielle Zippel Dias',
      reuniao_id: marcada.meeting,
      link_agendamento: marcada.link,
      link_sala: expect.stringMatching(
        /^https:\/\/meet\.legacyexecutoria\.com\.br\/rooms\/meet_ag_/,
      ),
    });
    expect(por[faltou.tenant]).toMatchObject({ situacao: 'faltou', link_sala: null });
    expect(por[feita.tenant]).toMatchObject({ situacao: 'realizado', link_sala: null });
    expect(por[marcada.tenant].atualizado_em).toBeTruthy();
  });

  it('reserva que nunca virou reunião não aparece como agendada nem como cancelada', async () => {
    // Criação da reunião falhou: a reserva caiu sozinha.
    const falhou = await novaEmpresa();
    const c1 = await gerar(falhou);
    const r1 = await reservar(c1.codigo, horario(9, 19));
    await db.query("select public.agenda_agendamento_reserva_falhou($1, 'Google fora do ar')", [
      r1.reserva_id,
    ]);
    // Servidor caiu antes de criar a reunião: a reserva ficou parada há 20 minutos.
    const parada = await novaEmpresa();
    const c2 = await gerar(parada);
    const r2 = await reservar(c2.codigo, horario(10, 19));
    await db.query(
      "update public.agenda_agendamento_reservas set criado_em = now() - interval '20 minutes' where id = $1",
      [r2.reserva_id],
    );

    const por = Object.fromEntries(
      (await doPlan(EXECUTOR_PLAN, [falhou, parada])).map((l) => [l.tenant_id, l]),
    );
    expect(por[falhou]).toMatchObject({ situacao: 'link_enviado', inicio: null, reuniao_id: null });
    expect(por[parada]).toMatchObject({ situacao: 'link_enviado', inicio: null, reuniao_id: null });
    const painel = (
      await db.query<{ tenant_id: string; situacao: string }>(
        'select tenant_id, situacao from public.agenda_agendamento_painel($1, $2)',
        [TIPO, [falhou, parada]],
      )
    ).rows.filter((l) => l.tenant_id === falhou || l.tenant_id === parada);
    expect(painel.map((l) => l.situacao)).toEqual(['link_enviado', 'link_enviado']);

    // A página volta a oferecer horários, sem mostrar a reserva que não vingou.
    const p = await abrir(c2.codigo);
    expect(p).toMatchObject({ situacao: 'disponivel', reserva: null });
  });

  it('cliente vê só a própria empresa, sem o link de agendamento', async () => {
    const outra = await empresaAgendada();
    const link = (await gerar(CLIENTE_EMPRESA)).link;
    expect(link).toBeTruthy();
    const linhas = await doPlan(CLIENTE_LOGIN, [outra.tenant]);
    expect(linhas).toEqual([
      expect.objectContaining({
        tenant_id: CLIENTE_EMPRESA,
        situacao: 'link_enviado',
        link_agendamento: null,
      }),
    ]);
  });

  it('outro papel ou sem login: permissão negada; tipo que não existe: nada', async () => {
    await expect(doPlan(CS_LOGIN, [CLIENTE_EMPRESA])).rejects.toMatchObject({ code: '42501' });
    await expect(
      comoPlan(null, () =>
        db.query("select * from public.agendamentos_das_empresas('kickoff_financeiro')"),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    expect(await doPlan(EXECUTOR_PLAN, [CLIENTE_EMPRESA], 'nao_existe')).toEqual([]);
  });
});

describe('painel da equipe (agenda_agendamento_painel)', () => {
  type LinhaPainel = {
    tenant_id: string;
    empresa: string;
    da_carteira: boolean;
    situacao: string;
    reserva_id: string | null;
    reserva_ativa: boolean | null;
    pelo_link: boolean | null;
    participante_email: string | null;
    link: string | null;
    reuniao_id: string | null;
  };
  const painel = async (incluir: string[] | null = null) =>
    (
      await db.query<LinhaPainel>('select * from public.agenda_agendamento_painel($1, $2)', [
        TIPO,
        incluir,
      ])
    ).rows;

  it('traz a carteira de quem conduz, quem já tem link ou agendamento e as empresas pedidas', async () => {
    const carteira = await novaEmpresa('Da carteira');
    await db.query('update public.client_tenants set executor_financeiro_id = $1 where id = $2', [
      HOST,
      carteira,
    ]);
    const avulsa = await novaEmpresa('Avulsa');
    const marcada = await empresaAgendada();
    const linhas = await painel([avulsa]);
    const por = Object.fromEntries(linhas.map((l) => [l.tenant_id, l]));
    expect(por[carteira]).toMatchObject({ da_carteira: true, situacao: 'sem_link', link: null });
    expect(por[avulsa]).toMatchObject({ da_carteira: false, situacao: 'sem_link' });
    expect(por[marcada.tenant]).toMatchObject({
      situacao: 'agendado',
      reserva_id: marcada.reserva,
      reserva_ativa: true,
      pelo_link: true,
      participante_email: 'maria@cliente.com.br',
      link: marcada.link,
      reuniao_id: marcada.meeting,
    });
    // Empresa fora da carteira e sem nada no tipo não aparece se não for pedida.
    expect(por[CLIENTE_EMPRESA]?.situacao ?? 'link_enviado').toBe('link_enviado');
  });

  it('cancelada pela equipe aparece como cancelado; tipo que não existe é erro', async () => {
    const a = await empresaAgendada();
    await db.query("select public.agenda_agendamento_cancelar($1, 'Cliente pediu', $2)", [
      a.reserva,
      HOST,
    ]);
    const l = (await painel()).find((x) => x.tenant_id === a.tenant)!;
    expect(l).toMatchObject({ situacao: 'cancelado', reserva_ativa: false });
    const e = await falha('select * from public.agenda_agendamento_painel(gen_random_uuid())');
    expect(e.code).toBe('P0002');
  });

  it('fechado para anon e authenticated', async () => {
    await db.exec('set role authenticated');
    try {
      expect((await falha('select * from public.agenda_agendamento_painel($1)', [TIPO])).code).toBe(
        '42501',
      );
    } finally {
      await db.exec('reset role');
    }
  });
});

describe('etapa da reunião (002)', () => {
  type Etapa = { casa: string; etapa_id: number; origem: string };
  const etapaDe = async (meeting: string) =>
    um<Etapa>(
      'select casa, etapa_id, origem from public.agenda_reuniao_etapa where meeting_id = $1',
      [meeting],
    );
  let salasEtapa = 0;
  async function reuniaoDaEquipe(
    tenant: string,
    inicio: string,
    status = 'scheduled',
  ): Promise<string> {
    salasEtapa += 1;
    const fim = new Date(new Date(inicio).getTime() + 3_600_000).toISOString();
    return (
      await um<{ id: string }>(
        `insert into public.meetings (tenant_id, host_id, title, scheduled_start_at, scheduled_end_at, room_name, status)
         values ($1, $2, 'Onboarding ETF Legacy', $3, $4, $5, $6) returning id`,
        [tenant, HOST, inicio, fim, `meet_etapa_${salasEtapa}`, status],
      )
    ).id;
  }
  const definir = (meeting: string, casa: string | null, etapa: number | null) =>
    db.query('select public.agenda_reuniao_definir_etapa($1, $2, $3, $4)', [
      meeting,
      casa,
      etapa,
      HOST,
    ]);
  const situacaoNoPlan = async (tenant: string) => (await doPlan(EXECUTOR_PLAN, [tenant]))[0];
  const daEmpresa = async (tenant: string) =>
    (
      await um<{ r: Record<string, unknown> }>(
        "select public._agenda_agendamento_da_empresa('kickoff_financeiro', $1) as r",
        [tenant],
      )
    ).r;

  it('o KickOff Financeiro é a etapa 1 da Financeira; quem agenda pelo link já leva a etapa', async () => {
    expect(
      await um('select casa, etapa_id from public.agenda_agendamento_tipos where id = $1', [TIPO]),
    ).toEqual({ casa: 'financeira', etapa_id: 1 });
    const a = await empresaAgendada();
    expect(await etapaDe(a.meeting)).toMatchObject({
      casa: 'financeira',
      etapa_id: 1,
      origem: 'agendamento',
    });
    // Tipo sem etapa não marca nada.
    const b = await empresaAgendada(TIPO_REPETE);
    expect(await etapaDe(b.meeting)).toBeUndefined();
  });

  it('marcada na agenda vira "marcado pela equipe": painel, Plan e página enxergam', async () => {
    const tenant = await novaEmpresa('Feito fora do link');
    const meeting = await reuniaoDaEquipe(tenant, horario(-3), 'ended');
    await definir(meeting, 'financeira', 1);
    expect(await etapaDe(meeting)).toMatchObject({ origem: 'equipe' });

    const l = (
      await db.query<{
        situacao: string;
        pelo_link: boolean;
        reuniao_id: string;
        participante_nome: string;
      }>('select * from public.agenda_agendamento_painel($1, $2)', [TIPO, [tenant]])
    ).rows[0];
    expect(l).toMatchObject({ situacao: 'realizado', pelo_link: false, reuniao_id: meeting });
    expect(l.participante_nome).toMatch(/Feito fora do link/);
    expect(await situacaoNoPlan(tenant)).toMatchObject({
      situacao: 'realizado',
      reuniao_id: meeting,
    });
    expect(await daEmpresa(tenant)).toMatchObject({
      tipo: 'kickoff_financeiro',
      situacao: 'realizado',
      reuniao_id: meeting,
      pelo_link: false,
    });

    // Uma vez por empresa: o link responde "já realizado".
    const c = await gerar(tenant);
    expect((await abrir(c.codigo)).situacao).toBe('realizado');
    expect((await reservar(c.codigo, horarioLivre())).status).toBe('ja_realizado');
  });

  it('não deixa marcar outra reunião enquanto há um KickOff agendado pelo link', async () => {
    const a = await empresaAgendada();
    const outra = await reuniaoDaEquipe(a.tenant, horario(1, 12));
    const e = await falha('select public.agenda_reuniao_definir_etapa($1, $2, $3, $4)', [
      outra,
      'financeira',
      1,
      HOST,
    ]);
    expect(e.code).toBe('22023');
    expect(e.message).toMatch(/já tem Kickoff Financeiro agendado/);
    expect(await etapaDe(outra)).toBeUndefined();
  });

  it('desmarcar tira a reserva da equipe; faltou libera o link de novo', async () => {
    const tenant = await novaEmpresa('Desmarca');
    const meeting = await reuniaoDaEquipe(tenant, horario(4, 12));
    await definir(meeting, 'financeira', 1);
    expect((await situacaoNoPlan(tenant)).situacao).toBe('agendado');
    await definir(meeting, null, null);
    expect(await etapaDe(meeting)).toBeUndefined();
    expect((await situacaoNoPlan(tenant)).situacao).toBe('sem_link');

    const t2 = await novaEmpresa('Faltou');
    const m2 = await reuniaoDaEquipe(t2, horario(-2), 'no_show');
    await definir(m2, 'financeira', 1);
    expect((await situacaoNoPlan(t2)).situacao).toBe('faltou');
    const c = await gerar(t2);
    expect((await abrir(c.codigo)).situacao).toBe('disponivel');
  });

  it('confere a etapa e a empresa; fechado para anon e authenticated', async () => {
    const tenant = await novaEmpresa('Confere');
    const meeting = await reuniaoDaEquipe(tenant, horario(5, 12));
    expect(
      (
        await falha('select public.agenda_reuniao_definir_etapa($1, $2, $3, $4)', [
          meeting,
          'gestao',
          1,
          HOST,
        ])
      ).code,
    ).toBe('22023');
    expect(
      (
        await falha('select public.agenda_reuniao_definir_etapa(gen_random_uuid(), $1, 1, $2)', [
          'financeira',
          HOST,
        ])
      ).code,
    ).toBe('P0002');
    expect(await daEmpresa(tenant)).toMatchObject({
      situacao: 'sem_link',
      inicio: null,
      link_enviado_em: null,
    });
    await db.exec('set role authenticated');
    try {
      expect((await falha('select * from public.agenda_reuniao_etapa')).code).toBe('42501');
      expect(
        (
          await falha('select public.agenda_reuniao_definir_etapa($1, $2, 1, $3)', [
            meeting,
            'financeira',
            HOST,
          ])
        ).code,
      ).toBe('42501');
    } finally {
      await db.exec('reset role');
    }
  });

  it('roda de novo sem erro (idempotente)', async () => {
    await db.exec(sqlDoRepo('integracoes/agendamento/002_etapa_da_reuniao.sql'));
  });
});

describe('link de quem gera (003)', () => {
  it('quem gera conduz: a página mostra a pessoa e a reserva fica na agenda dela', async () => {
    const e = await novaEmpresa('Do Outro');
    const c = await gerar(e, OUTRO, TIPO, null);
    const p = await abrir(c.codigo);
    expect(p.status).toBe('ok');
    expect(p.interno).toMatchObject({ host_id: OUTRO });
    // Reunião da Danielle no horário não ocupa a agenda de quem gerou o link.
    const inicio = horario(6, 19);
    await db.query(
      `insert into public.meetings (tenant_id, host_id, title, scheduled_start_at, scheduled_end_at, room_name)
       values ($1, $2, 'Da Danielle', $3::timestamptz, $3::timestamptz + interval '1 hour', 'meet_dani_003')`,
      [CLIENTE_EMPRESA, HOST, inicio],
    );
    const r = await reservar(c.codigo, inicio);
    expect(r.status).toBe('ok');
    const { host_id } = await um<{ host_id: string }>(
      'select host_id from public.agenda_agendamento_reservas where id = $1',
      [(r as { reserva_id: string }).reserva_id],
    );
    expect(host_id).toBe(OUTRO);
  });

  it('a reunião de quem gerou ocupa o horário do link dele', async () => {
    const inicio = horario(7, 19);
    await db.query(
      `insert into public.meetings (tenant_id, host_id, title, scheduled_start_at, scheduled_end_at, room_name)
       values ($1, $2, 'Do Outro', $3::timestamptz, $3::timestamptz + interval '1 hour', 'meet_outro_003')`,
      [CLIENTE_EMPRESA, OUTRO, inicio],
    );
    const c = await gerar(await novaEmpresa(), OUTRO, TIPO, null);
    expect((await reservar(c.codigo, inicio)).status).toBe('horario_indisponivel');
  });

  it('outra pessoa gerar troca o link: o antigo para de abrir e o novo é de quem gerou', async () => {
    const e = await novaEmpresa();
    const daDani = await gerar(e);
    const doGestor = await gerar(e, GESTOR, TIPO, GESTOR);
    expect(doGestor.reutilizado).toBe(false);
    expect(doGestor.codigo).not.toBe(daDani.codigo);
    expect((await abrir(daDani.codigo)).status).toBe('convite_revogado');
    expect((await abrir(doGestor.codigo)).interno).toMatchObject({ host_id: GESTOR });
    // Pedir de novo com a mesma pessoa devolve o mesmo.
    expect((await gerar(e, GESTOR, TIPO, GESTOR)).reutilizado).toBe(true);
  });

  it('desligar: quem conduz o link pode; outra pessoa sem permissão, não', async () => {
    const e = await novaEmpresa();
    await gerar(e); // da Danielle
    expect(
      (
        await falha('select public.agenda_agendamento_convite_revogar($1, $2, $3, $4)', [
          TIPO,
          e,
          'x',
          OUTRO,
        ])
      ).code,
    ).toBe('42501');
    const meu = await novaEmpresa();
    await gerar(meu, OUTRO, TIPO, null);
    const r = await um<{ r: { revogados: number } }>(
      'select public.agenda_agendamento_convite_revogar($1, $2, $3, $4) as r',
      [TIPO, meu, 'teste', OUTRO],
    );
    expect(r.r.revogados).toBe(1);
  });

  it('quem conduz o link não muda depois de gerado', async () => {
    const e = await novaEmpresa();
    const c = await gerar(e, OUTRO, TIPO, null);
    expect(
      (
        await falha(
          'update public.agenda_agendamento_convites set host_id = $1 where codigo = $2',
          [HOST, c.codigo],
        )
      ).code,
    ).toBe('42501');
  });

  it('o painel mostra quem conduz cada empresa', async () => {
    const e = await novaEmpresa();
    await gerar(e, OUTRO, TIPO, null);
    const linha = await um<{ conduz_id: string; situacao: string }>(
      'select conduz_id, situacao from public.agenda_agendamento_painel($1, $2) where tenant_id = $3',
      [TIPO, [e], e],
    );
    expect(linha).toMatchObject({ conduz_id: OUTRO, situacao: 'link_enviado' });
  });

  it('tipo sem quem conduz por padrão (modelo): o link de quem gera funciona', async () => {
    await db.query(
      `insert into public.agenda_agendamento_tipos (id, codigo, nome, host_id)
       values ('3b000000-0000-4000-8000-0000000000aa', 'modelo_sem_host', 'Modelo', null)`,
    );
    const c = await gerar(await novaEmpresa(), OUTRO, '3b000000-0000-4000-8000-0000000000aa', null);
    expect((await abrir(c.codigo)).interno).toMatchObject({ host_id: OUTRO });
  });
});

type Acompanhada = {
  tipo_id: string;
  tipo_nome: string;
  tenant_id: string;
  situacao: string;
  aberturas: number;
  conduz_id: string | null;
  link_criado_em: string | null;
  da_carteira: boolean;
};
const acompanhar = async (conduz: string | null = null) =>
  (await db.query<Acompanhada>('select * from public.agenda_agendamento_acompanhar($1)', [conduz]))
    .rows;

describe('acompanhamento (004)', () => {
  it('a abertura do link conta uma vez a cada 30 minutos e some do link desligado', async () => {
    const e = await novaEmpresa('Abre');
    const c = await gerar(e);
    await db.query('select public.agenda_agendamento_registrar_abertura($1)', [c.codigo]);
    await db.query('select public.agenda_agendamento_registrar_abertura($1)', [
      c.codigo.toUpperCase(),
    ]);
    let l = (await acompanhar()).find((x) => x.tenant_id === e)!;
    expect(l).toMatchObject({ situacao: 'link_enviado', aberturas: 1, conduz_id: HOST });
    await db.query(
      "update public.agenda_agendamento_aberturas set ultima_em = now() - interval '1 hour' where convite_id = (select id from public.agenda_agendamento_convites where codigo = $1)",
      [c.codigo],
    );
    await db.query('select public.agenda_agendamento_registrar_abertura($1)', [c.codigo]);
    l = (await acompanhar()).find((x) => x.tenant_id === e)!;
    expect(l.aberturas).toBe(2);
    // Código desconhecido não grava nada (e não quebra).
    await db.query('select public.agenda_agendamento_registrar_abertura($1)', ['nao-existe']);
  });

  it('lista só empresas com link ou agendamento, de todos os tipos, com quem conduz', async () => {
    const semNada = await novaEmpresa('Sem nada');
    const a = await empresaAgendada();
    const rep = await gerar(await novaEmpresa('Repete'), ADMIN, TIPO_REPETE, ADMIN);
    const todas = await acompanhar();
    expect(todas.some((x) => x.tenant_id === semNada)).toBe(false);
    expect(todas.find((x) => x.tenant_id === a.tenant)).toMatchObject({
      situacao: 'agendado',
      conduz_id: HOST,
    });
    expect(todas.some((x) => x.tipo_id === TIPO_REPETE && x.link_criado_em)).toBe(true);
    expect(rep.codigo).toMatch(CODIGO);
  });

  it('com quem conduz: só as dela e as da carteira dela', async () => {
    const minha = await novaEmpresa('Do Outro');
    await gerar(minha, OUTRO, TIPO, null);
    const daCarteira = await novaEmpresa('Carteira');
    await db.query('update public.client_tenants set executor_id = $1 where id = $2', [
      OUTRO,
      daCarteira,
    ]);
    await gerar(daCarteira); // conduzida pela Danielle
    const lista = await acompanhar(OUTRO);
    expect(lista.find((x) => x.tenant_id === minha)).toMatchObject({
      conduz_id: OUTRO,
      da_carteira: false,
    });
    expect(lista.find((x) => x.tenant_id === daCarteira)).toMatchObject({
      conduz_id: HOST,
      da_carteira: true,
    });
    expect(lista.every((x) => x.conduz_id === OUTRO || x.da_carteira)).toBe(true);
  });

  it('a história junta link, abertura e agendamento, do mais novo ao mais antigo', async () => {
    const a = await empresaAgendada();
    await db.query('select public.agenda_agendamento_registrar_abertura($1)', [a.codigo]);
    const h = (
      await db.query<{ evento: string; em: string }>(
        'select * from public.agenda_agendamento_historia($1, $2)',
        [TIPO, a.tenant],
      )
    ).rows;
    const eventos = h.map((x) => x.evento);
    expect(eventos).toEqual(
      expect.arrayContaining([
        'link_gerado',
        'link_aberto',
        'reserva_criada',
        'reserva_reuniao_ligada',
      ]),
    );
    const datas = h.map((x) => Date.parse(x.em));
    expect([...datas].sort((x, y) => y - x)).toEqual(datas);
  });

  it('as funções novas ficam fechadas para anon e authenticated', async () => {
    for (const papel of ['anon', 'authenticated']) {
      await db.exec(`set role ${papel}`);
      try {
        for (const sql of [
          "select public.agenda_agendamento_registrar_abertura('x')",
          'select * from public.agenda_agendamento_acompanhar(null)',
          'select * from public.agenda_agendamento_aberturas',
        ]) {
          expect((await falha(sql)).code).toBe('42501');
        }
      } finally {
        await db.exec('reset role');
      }
    }
  });
});
