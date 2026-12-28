import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { CurrentUser } from '@/lib/auth';

const DANI = 'dani';
const HOST = 'executor-gestao';
const state = vi.hoisted(() => ({
  user: null as CurrentUser | null,
  reuniao: null as Record<string, unknown> | null,
  empresa: null as Record<string, unknown> | null,
  rpc: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  erroRpc: null as { code: string; message: string } | null,
}));

vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()),
  getCurrentUser: async () => state.user,
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminSupabase: () => ({
    from(tabela: string) {
      if (tabela === 'client_tenants') {
        return { select: () => ({ in: async () => ({ data: state.empresa ? [state.empresa] : [], error: null }) }) };
      }
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.reuniao, error: null }) }) }) };
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      state.rpc.push({ fn, args });
      return { data: { status: 'ok' }, error: state.erroRpc };
    },
  }),
}));

import { POST } from './route';

const mk = (over: Partial<CurrentUser>): CurrentUser => ({
  id: 'u', email: 'u@legacyeducacaocorp.com.br', name: 'U', role: 'EXECUTOR',
  isStaff: true, isAdmin: false, sector: 'executoria', ...over,
});
const marcar = (corpo: unknown) =>
  POST(new NextRequest('https://meet.example/api/agenda/eventos/m1/etapa', { method: 'POST', body: JSON.stringify(corpo) }), {
    params: Promise.resolve({ id: 'm1' }),
  });

beforeEach(() => {
  state.user = mk({ id: DANI });
  state.reuniao = { id: 'm1', host_id: HOST, tenant_id: 't1', meet_meeting_sector: { sector: 'executoria' }, meet_meeting_hosts: [] };
  state.empresa = { id: 't1', casa_financeira_ativa: true, executor_financeiro_id: 'jessica', coordenador_financeiro_id: DANI };
  state.rpc = [];
  state.erroRpc = null;
});

describe('POST /api/agenda/eventos/[id]/etapa', () => {
  it('a coordenadora financeira marca o KickOff numa reunião de outro anfitrião; e desmarca', async () => {
    const r = await marcar({ casa: 'financeira', etapaId: 1 });
    expect(r.status).toBe(200);
    expect(state.rpc[0]).toEqual({
      fn: 'agenda_reuniao_definir_etapa',
      args: { p_meeting_id: 'm1', p_casa: 'financeira', p_etapa_id: 1, p_usuario: DANI },
    });
    expect((await marcar({ casa: null })).status).toBe(200);
    expect(state.rpc[1].args).toMatchObject({ p_casa: null, p_etapa_id: null });
  });

  it('quem não responde pela reunião nem pela casa não marca; etapa fora da lista é inválida', async () => {
    state.user = mk({ id: 'outro' });
    expect((await marcar({ casa: 'financeira', etapaId: 1 })).status).toBe(403);
    state.user = mk({ id: HOST });
    expect((await marcar({ casa: 'financeira', etapaId: 3 })).status).toBe(400);
    expect((await marcar({ casa: 'gestao', etapaId: 1 })).status).toBe(400);
    expect((await marcar({ casa: 'financeira', etapaId: 6 })).status).toBe(200);
    expect(state.rpc).toHaveLength(1);
  });

  it('casa Financeira desligada ou reunião fora da Executoria: recusa com o motivo', async () => {
    state.empresa = { ...state.empresa, casa_financeira_ativa: false };
    const r = await marcar({ casa: 'financeira', etapaId: 1 });
    expect(r.status).toBe(400);
    expect(await r.text()).toMatch(/casa Financeira não está ligada/);
    state.empresa = { ...state.empresa, casa_financeira_ativa: true };
    state.reuniao = { ...state.reuniao, meet_meeting_sector: { sector: 'comercial' } };
    expect((await marcar({ casa: 'financeira', etapaId: 1 })).status).toBe(400);
    expect(state.rpc).toHaveLength(0);
  });

  it('o banco recusa (já tem KickOff agendado pelo link): devolve a mensagem dele', async () => {
    state.erroRpc = { code: '22023', message: 'Esta empresa já tem Kickoff Financeiro agendado para 05/01 às 10:00.' };
    const r = await marcar({ casa: 'financeira', etapaId: 1 });
    expect(r.status).toBe(409);
    expect(await r.text()).toMatch(/já tem Kickoff Financeiro agendado/);
  });
});
