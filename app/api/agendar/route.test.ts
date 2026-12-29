import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// Rotas PÚBLICAS do agendamento pessoal. O servidor é simulado: aqui se testa a
// casca HTTP (origem, cabeçalhos, 503). O servidor está em lib/agendamento/servidor.test.ts.
const state = vi.hoisted(() => ({
  abrir: [] as Array<{ codigo: unknown; origem: string; contar?: boolean }>,
  reservar: [] as Array<{ codigo: unknown; origem: string; corpo: Record<string, unknown> }>,
  resposta: null as unknown,
  usuario: null as null | { isStaff: boolean },
}));

vi.mock('@/lib/auth', () => ({ getCurrentUser: async () => state.usuario }));
vi.mock('@/lib/agendamento/dependencias', () => ({ dependenciasPadrao: () => ({}) }));
vi.mock('@/lib/agendamento/servidor', () => ({
  abrirAgendamento: async (
    _d: unknown,
    codigo: unknown,
    origem: string,
    opcoes?: { contarAbertura?: boolean },
  ) => {
    state.abrir.push({ codigo, origem, contar: opcoes?.contarAbertura });
    return state.resposta;
  },
  reservarPeloLink: async (
    _d: unknown,
    codigo: unknown,
    origem: string,
    corpo: Record<string, unknown>,
  ) => {
    state.reservar.push({ codigo, origem, corpo });
    return state.resposta;
  },
}));

import { GET } from './[codigo]/route';
import { POST } from './[codigo]/reservar/route';

const CODIGO = 'abcdefghjkmn';
const params = { params: Promise.resolve({ codigo: CODIGO }) };
const get = (ip = '203.0.113.7') =>
  GET(
    new NextRequest(`https://meet.example/api/agendar/${CODIGO}`, {
      headers: { 'cf-connecting-ip': ip },
    }),
    params,
  );
const post = (body: unknown) =>
  POST(
    new NextRequest(`https://meet.example/api/agendar/${CODIGO}/reservar`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.7' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    params,
  );

beforeEach(() => {
  state.abrir = [];
  state.reservar = [];
  state.usuario = null;
  state.resposta = { status: 'convite_invalido' };
  vi.unstubAllEnvs();
  process.env.KICKOFF_ORIGEM_SECRET = 'segredo-de-teste-com-mais-de-32-caracteres';
});

describe('GET /api/agendar/[codigo]', () => {
  it('repassa o código e a origem em hash (nunca o IP), sem cache e sem indexação', async () => {
    state.resposta = { status: 'ok', situacao: 'disponivel' };
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok', situacao: 'disponivel' });
    expect(state.abrir[0].codigo).toBe(CODIGO);
    expect(state.abrir[0].origem).toMatch(/^ip:[0-9a-f]{32}$/);
    expect(state.abrir[0].origem).not.toContain('203.0.113.7');
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(res.headers.get('x-robots-tag')).toContain('noindex');
  });

  it('conta a abertura só quando quem abre não é da equipe', async () => {
    await get();
    state.usuario = { isStaff: false };
    await get();
    state.usuario = { isStaff: true };
    await get();
    expect(state.abrir.map((x) => x.contar)).toEqual([true, true, false]);
  });

  it('falha técnica: 503 com mensagem genérica', async () => {
    state.resposta = null;
    const res = await get();
    expect(res.status).toBe(503);
    expect((await res.json()).status).toBe('erro');
  });

  it('sem a chave da origem em produção: fecha a rota', async () => {
    delete process.env.KICKOFF_ORIGEM_SECRET;
    vi.stubEnv('NODE_ENV', 'production');
    const res = await get();
    expect(res.status).toBe(503);
    expect(state.abrir).toEqual([]);
  });
});

describe('POST /api/agendar/[codigo]/reservar', () => {
  it('passa só horário e participante; empresa no corpo é ignorada', async () => {
    state.resposta = { status: 'ok' };
    const res = await post({
      inicio: '2027-01-05T12:30:00Z',
      nome: 'Maria',
      email: 'm@x.com',
      telefone: null,
      tenantId: 'outra',
      host: 'x',
    });
    expect(res.status).toBe(200);
    expect(state.reservar[0].corpo).toEqual({
      inicio: '2027-01-05T12:30:00Z',
      nome: 'Maria',
      email: 'm@x.com',
      telefone: null,
    });
  });

  it('corpo inválido não quebra; falha técnica responde 503', async () => {
    state.resposta = null;
    const res = await post('{nao é json');
    expect(res.status).toBe(503);
    expect(state.reservar[0].corpo).toEqual({
      inicio: undefined,
      nome: undefined,
      email: undefined,
      telefone: undefined,
    });
  });
});
