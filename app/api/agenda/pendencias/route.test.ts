import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  user: null as null | { id: string; isStaff: boolean },
  podeLinks: true,
  acompanhados: [] as unknown[],
  linhas: [] as unknown[],
}));

// Cadeia do supabase: qualquer método devolve a cadeia; o await dá as linhas.
const cadeia = (): unknown =>
  new Proxy(
    {},
    {
      get: (_t, p) =>
        p === 'then'
          ? (ok: (v: unknown) => void) => ok({ data: state.linhas, error: null })
          : () => cadeia(),
    },
  );

vi.mock('@/lib/auth', () => ({ getCurrentUser: async () => state.user }));
vi.mock('@/lib/agenda/servidor', () => ({ podeUsarAgendaNova: async () => true }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminSupabase: () => ({ from: () => cadeia() }) }));
vi.mock('@/lib/kickoff/servidor', () => ({ sessoesDeKickoff: async () => new Map() }));
vi.mock('@/lib/agendamento/rota', () => ({ podeVerAgendamentos: async () => state.podeLinks }));
vi.mock('@/lib/agendamento/equipe', () => ({
  acompanhamento: async (_u: unknown, de: unknown) => {
    state.acompanhados.push(de);
    return {
      ok: true,
      dados: [
        { situacao: 'faltou', link: null, linkExpirado: true, inicio: null, atualizadoEm: null },
      ],
    };
  },
}));

import { GET } from './route';

beforeEach(() => {
  state.user = { id: 'eu', isStaff: true };
  state.podeLinks = true;
  state.acompanhados = [];
  state.linhas = [];
});

describe('GET /api/agenda/pendencias', () => {
  it('fora da equipe: 403', async () => {
    state.user = { id: 'x', isStaff: false };
    expect((await GET()).status).toBe(403);
  });

  it('links sempre da própria pessoa (mesmo para quem gerencia)', async () => {
    const j = await (await GET()).json();
    expect(state.acompanhados).toEqual(['eu']);
    expect(j).toEqual({ semResultado: [], links: 1, semExecutora: [], semEtapa: [] });
  });

  it('sem acesso aos links: links null', async () => {
    state.podeLinks = false;
    expect((await (await GET()).json()).links).toBeNull();
    expect(state.acompanhados).toEqual([]);
  });

  it('lista as reuniões sem resultado da pessoa', async () => {
    const ontem = new Date(Date.now() - 86_400_000);
    state.linhas = [
      {
        id: 'r1',
        title: 'KickOff',
        status: 'scheduled',
        scheduled_start_at: ontem.toISOString(),
        scheduled_end_at: new Date(ontem.getTime() + 3_600_000).toISOString(),
        client_tenants: { name: 'Padaria' },
      },
    ];
    const j = await (await GET()).json();
    expect(j.semResultado).toEqual([
      { id: 'r1', titulo: 'KickOff', cliente: 'Padaria', inicio: ontem.toISOString() },
    ]);
  });
});
