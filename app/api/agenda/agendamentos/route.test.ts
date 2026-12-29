import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { CurrentUser } from '@/lib/auth';

// Rotas da seção da equipe. Banco simulado: aqui se testa quem entra e o que vai
// para as funções do banco. As regras do banco estão em lib/agendamento/banco.test.ts.
const DANI = '1b000000-0000-4000-8000-000000000001';
const TIPO = '3b000000-0000-4000-8000-000000000001';
const EMPRESA = '0f000000-0000-4000-8000-000000000001';
const RESERVA = '5b000000-0000-4000-8000-000000000001';
const MEETING = '6b000000-0000-4000-8000-000000000001';

const state = vi.hoisted(() => ({
  user: null as CurrentUser | null,
  tipos: [] as Array<Record<string, unknown>> | null,
  rpc: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  respostaRpc: {} as Record<string, unknown>,
  updates: [] as Array<{ tabela: string; valores: Record<string, unknown> }>,
}));

vi.mock('@/lib/agenda/rota', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/agenda/rota')>()),
  usuarioAgenda: async () => {
    const { NextResponse } = await import('next/server');
    return state.user?.isStaff
      ? { user: state.user }
      : { res: new NextResponse('Não autorizado', { status: 403 }) };
  },
}));
vi.mock('@/lib/meetingHosts', () => ({
  listTeamMembers: async () => [{ id: DANI, name: 'Danielle', email: 'd@x', sector: 'executoria' }],
}));
vi.mock('@/lib/calendar', () => ({ deleteCalendarEvent: async () => undefined }));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: () => undefined,
}));

function consulta(tabela: string) {
  const q = {
    _valores: null as Record<string, unknown> | null,
    select: () => q,
    order: async () => ({
      data: state.tipos,
      error: state.tipos ? null : { code: '42P01', message: 'não existe' },
    }),
    eq: () => q,
    ilike: () => q,
    limit: async () => ({ data: [{ id: EMPRESA, name: 'Padaria' }], error: null }),
    maybeSingle: async () => ({
      data: tabela === 'agenda_agendamento_tipos' ? (state.tipos?.[0] ?? null) : null,
      error: null,
    }),
    update: (v: Record<string, unknown>) => {
      state.updates.push({ tabela, valores: v });
      q._valores = v;
      return q;
    },
    insert: async (v: Record<string, unknown>) => {
      state.updates.push({ tabela, valores: v });
      return { error: null };
    },
    then: (ok: (r: { data: unknown; error: null }) => unknown) =>
      ok({ data: [{ id: MEETING }], error: null }),
  };
  return q;
}
vi.mock('@/lib/supabase/admin', () => ({
  createAdminSupabase: () => ({
    from: (t: string) => consulta(t),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      state.rpc.push({ fn, args });
      return { data: state.respostaRpc[fn] ?? null, error: null };
    },
  }),
}));

import { GET, POST } from './route';

const mk = (over: Partial<CurrentUser>): CurrentUser => ({
  id: 'u',
  email: 'u@legacyeducacaocorp.com.br',
  name: 'U',
  role: 'EXECUTOR',
  isStaff: true,
  isAdmin: false,
  sector: 'executoria',
  capacidades: [],
  ...over,
});
const LINHA_TIPO = {
  id: TIPO,
  codigo: 'kickoff_financeiro',
  nome: 'Kickoff Financeiro',
  host_id: DANI,
  duracao_min: 60,
  passo_min: 30,
  antecedencia_horas: 12,
  horizonte_dias: 30,
  faixa_inicio: null,
  faixa_fim: null,
  titulo: 'Kickoff Financeiro · {empresa}',
  gravar: true,
  transcrever: true,
  onboarding: true,
  uma_vez_por_empresa: true,
  validade_convite_dias: 90,
  ativo: true,
  host: { name: 'Danielle' },
};
const get = (q = '') => GET(new NextRequest(`https://meet.example/api/agenda/agendamentos${q}`));
const post = (corpo: unknown) =>
  POST(
    new NextRequest('https://meet.example/api/agenda/agendamentos', {
      method: 'POST',
      body: JSON.stringify(corpo),
      headers: { 'content-type': 'application/json' },
    }),
  );

beforeEach(() => {
  state.user = null;
  state.tipos = [LINHA_TIPO];
  state.rpc = [];
  state.respostaRpc = {};
  state.updates = [];
  vi.unstubAllEnvs();
  process.env.KICKOFF_PUBLIC_BASE_URL = 'https://agenda.legacy.com.br';
});

describe('acesso à seção', () => {
  it('toda a equipe vê o catálogo (tipos ligados) e não cria tipo; fora da equipe, não entra', async () => {
    state.user = mk({ id: DANI });
    const r = await get();
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.tipos.map((t: { codigo: string }) => t.codigo)).toEqual(['kickoff_financeiro']);
    expect(j).toMatchObject({ podeCriarTipo: false, gerencia: false, meId: DANI, equipe: [] });

    state.user = mk({ id: 'outro' });
    const outro = await get();
    expect(outro.status).toBe(200);
    expect((await outro.json()).tipos).toHaveLength(1);
    state.tipos = [{ ...LINHA_TIPO, ativo: false }];
    expect((await (await get()).json()).tipos).toEqual([]);
    state.user = mk({ id: DANI, isStaff: false });
    expect((await get()).status).toBe(403);
  });

  it('admin vê tudo, pode criar tipo e recebe a equipe para escolher quem conduz', async () => {
    state.user = mk({ isAdmin: true });
    const j = await (await get()).json();
    expect(j).toMatchObject({
      podeCriarTipo: true,
      gerencia: true,
      equipe: [{ id: DANI, nome: 'Danielle' }],
      endereco: { ok: true },
    });
  });

  it('sem a migration: quem gerencia vê o motivo (503); os outros, 403', async () => {
    state.tipos = null;
    state.user = mk({ capacidades: ['agendamento.manage'] });
    const r = await get();
    expect(r.status).toBe(503);
    expect(await r.text()).toMatch(/integracoes\/agendamento\/001/);
    state.user = mk({ id: DANI });
    expect((await get()).status).toBe(403);
  });
});

describe('empresas do tipo', () => {
  it('"marcado pela equipe" só quando há reserva (sem reserva o banco devolve pelo_link false)', async () => {
    state.user = mk({ id: DANI });
    const base = { da_carteira: true, inicio: null, fim: null, reuniao_id: null, link: null };
    state.respostaRpc.agenda_agendamento_painel = [
      {
        ...base,
        tenant_id: 't1',
        empresa: 'Sem link',
        situacao: 'sem_link',
        reserva_id: null,
        pelo_link: false,
      },
      {
        ...base,
        tenant_id: 't2',
        empresa: 'Pela equipe',
        situacao: 'agendado',
        reserva_id: 'r2',
        pelo_link: false,
      },
      {
        ...base,
        tenant_id: 't3',
        empresa: 'Pelo link',
        situacao: 'agendado',
        reserva_id: 'r3',
        pelo_link: true,
      },
    ];
    const j = await (await get(`?tipo=${TIPO}`)).json();
    expect(j.empresas.map((e: { peloLink: boolean | null }) => e.peloLink)).toEqual([
      null,
      false,
      true,
    ]);
  });
});

describe('ações', () => {
  it('gerar link usa o endereço oficial e o usuário da sessão', async () => {
    state.user = mk({ id: DANI });
    state.respostaRpc.agenda_agendamento_convite_gerar = {
      codigo: 'abcdefghjkmn',
      link: 'https://agenda.legacy.com.br/agendar/abcdefghjkmn',
      expira_em: '2027-03-01',
      reutilizado: false,
    };
    const r = await post({ acao: 'gerar', tipoId: TIPO, tenantId: EMPRESA, usuario: 'outro' });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({
      ok: true,
      link: 'https://agenda.legacy.com.br/agendar/abcdefghjkmn',
      reutilizado: false,
    });
    expect(state.rpc[0]).toEqual({
      fn: 'agenda_agendamento_convite_gerar',
      args: {
        p_tipo_id: TIPO,
        p_tenant_id: EMPRESA,
        p_base: 'https://agenda.legacy.com.br',
        p_usuario: DANI,
        p_host: DANI,
      },
    });
  });

  it('o link é de quem gera; só quem gerencia gera para outra pessoa conduzir', async () => {
    state.respostaRpc.agenda_agendamento_convite_gerar = {
      codigo: 'c',
      link: 'l',
      expira_em: 'e',
      reutilizado: false,
    };
    const HYGOR = '0d000000-0000-4000-8000-000000000001';
    state.user = mk({ id: HYGOR });
    expect((await post({ acao: 'gerar', tipoId: TIPO, tenantId: EMPRESA })).status).toBe(200);
    expect(state.rpc[0].args).toMatchObject({ p_usuario: HYGOR, p_host: HYGOR });
    expect(
      (await post({ acao: 'gerar', tipoId: TIPO, tenantId: EMPRESA, hostId: DANI })).status,
    ).toBe(403);
    state.user = mk({ id: HYGOR, isAdmin: true });
    state.rpc = [];
    expect(
      (await post({ acao: 'gerar', tipoId: TIPO, tenantId: EMPRESA, hostId: DANI })).status,
    ).toBe(200);
    expect(state.rpc[0].args).toMatchObject({ p_usuario: HYGOR, p_host: DANI });
  });

  it('quem não gerencia vê no painel só as suas empresas', async () => {
    const HYGOR = '0d000000-0000-4000-8000-000000000001';
    const base = { inicio: null, fim: null, reuniao_id: null, link: null, situacao: 'sem_link' };
    state.respostaRpc.agenda_agendamento_painel = [
      { ...base, tenant_id: 't1', empresa: 'Da carteira', da_carteira: true },
      { ...base, tenant_id: 't2', empresa: 'Minha', da_carteira: false, conduz_id: HYGOR },
      { ...base, tenant_id: 't3', empresa: 'Da Dani', da_carteira: false, conduz_id: DANI },
    ];
    state.user = mk({ id: HYGOR });
    const j = await (await get(`?tipo=${TIPO}&de=${DANI}`)).json();
    expect(j.empresas.map((e: { empresa: string }) => e.empresa)).toEqual(['Da carteira', 'Minha']);
    expect(state.rpc[0].args.p_carteira_de).toBe(HYGOR);
    state.user = mk({ id: HYGOR, isAdmin: true });
    state.rpc = [];
    expect((await (await get(`?tipo=${TIPO}&de=${DANI}`)).json()).empresas).toHaveLength(3);
    expect(state.rpc[0].args.p_carteira_de).toBe(DANI);
  });

  it('sem o endereço oficial, gerar é recusado antes do banco', async () => {
    delete process.env.KICKOFF_PUBLIC_BASE_URL;
    state.user = mk({ id: DANI });
    const r = await post({ acao: 'gerar', tipoId: TIPO, tenantId: EMPRESA });
    expect(r.status).toBe(503);
    expect(state.rpc).toEqual([]);
  });

  it('cancelar marca a reserva e cancela a reunião pelo caminho da agenda', async () => {
    state.user = mk({ id: DANI });
    state.respostaRpc.agenda_agendamento_cancelar = { status: 'ok', meeting_id: MEETING };
    const r = await post({
      acao: 'cancelar',
      reservaId: RESERVA,
      motivo: 'Cliente pediu',
      origem: 'cliente',
    });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, reuniaoCancelada: true });
    expect(state.rpc[0]).toEqual({
      fn: 'agenda_agendamento_cancelar',
      args: { p_reserva_id: RESERVA, p_motivo: 'Cliente pediu', p_usuario: DANI },
    });
    expect(state.updates).toContainEqual({ tabela: 'meetings', valores: { status: 'canceled' } });
    expect(state.updates).toContainEqual({
      tabela: 'agenda_cancelamentos',
      valores: { meeting_id: MEETING, origem: 'cliente', usuario_id: DANI },
    });
  });

  it('tipo desligado não gera link; ação desconhecida é 400', async () => {
    state.user = mk({ id: 'outro', capacidades: ['kickoff_impulsao.manage'] });
    state.tipos = [{ ...LINHA_TIPO, ativo: false }];
    expect((await post({ acao: 'gerar', tipoId: TIPO, tenantId: EMPRESA })).status).toBe(422);
    state.tipos = [LINHA_TIPO];
    state.user = mk({ id: DANI });
    expect((await post({ acao: 'apagar' })).status).toBe(400);
    expect((await post({ acao: 'gerar', tipoId: 'x', tenantId: EMPRESA })).status).toBe(400);
  });
});

describe('acompanhamento', () => {
  const HYGOR = '0d000000-0000-4000-8000-000000000001';
  const linhaBanco = (p: Record<string, unknown>) => ({
    tipo_id: TIPO,
    tipo_nome: 'Kickoff Financeiro',
    tenant_id: EMPRESA,
    empresa: 'Padaria',
    situacao: 'link_enviado',
    aberturas: 2,
    link_expira_em: '2000-01-01T00:00:00Z',
    ...p,
  });

  it('quem não gerencia vê só as suas (o banco filtra por ela); quem gerencia escolhe a pessoa ou vê todas', async () => {
    state.respostaRpc.agenda_agendamento_acompanhar = [linhaBanco({})];
    state.user = mk({ id: HYGOR });
    const j = await (await get(`?acompanhar=1&de=${DANI}`)).json();
    expect(state.rpc[0]).toEqual({
      fn: 'agenda_agendamento_acompanhar',
      args: { p_conduz: HYGOR },
    });
    expect(j.empresas[0]).toMatchObject({ empresa: 'Padaria', aberturas: 2, linkExpirado: true });

    state.user = mk({ id: HYGOR, isAdmin: true });
    state.rpc = [];
    await get(`?acompanhar=1&de=${DANI}`);
    expect(state.rpc[0].args).toEqual({ p_conduz: DANI });
    state.rpc = [];
    await get('?acompanhar=1');
    expect(state.rpc[0].args).toEqual({ p_conduz: null });
  });

  it('a história de uma empresa fora do acompanhamento da pessoa é recusada', async () => {
    state.respostaRpc.agenda_agendamento_acompanhar = [];
    state.user = mk({ id: HYGOR });
    expect((await get(`?historia=1&tipo=${TIPO}&tenant=${EMPRESA}`)).status).toBe(403);
    state.respostaRpc.agenda_agendamento_acompanhar = [linhaBanco({})];
    state.respostaRpc.agenda_agendamento_historia = [
      {
        em: '2026-12-29T10:00:00Z',
        evento: 'link_gerado',
        detalhe: 'Conduz: Hygor',
        por: 'Hygor',
        pelo_link: false,
      },
    ];
    const r = await get(`?historia=1&tipo=${TIPO}&tenant=${EMPRESA}`);
    expect(r.status).toBe(200);
    expect((await r.json()).eventos[0]).toMatchObject({ evento: 'link_gerado', por: 'Hygor' });
  });
});
