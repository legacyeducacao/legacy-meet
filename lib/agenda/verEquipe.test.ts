import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CurrentUser } from '@/lib/auth';

// A agenda de colegas em listarReunioes: completa para a liderança, "Ocupado"
// para os demais. Banco em memória; nada toca o Supabase.
type Linha = Record<string, unknown>;
const state = vi.hoisted(() => ({
  tabelas: {} as Record<string, Linha[]>,
  /** Tabelas que "não existem" (migration não aplicada). */
  semTabela: new Set<string>(),
}));

vi.mock('@/lib/supabase/admin', () => {
  type Filtro = (r: Linha) => boolean;
  const consulta = (tabela: string) => {
    const filtros: Filtro[] = [];
    const linhas = () => (state.tabelas[tabela] ?? []).filter((r) => filtros.every((f) => f(r)));
    const resposta = () =>
      state.semTabela.has(tabela)
        ? {
            data: null,
            error: { code: 'PGRST205', message: `Could not find the table 'public.${tabela}'` },
          }
        : { data: linhas(), error: null };
    const q = {
      select: () => q,
      eq: (c: string, v: unknown) => (filtros.push((r) => r[c] === v), q),
      neq: (c: string, v: unknown) => (filtros.push((r) => r[c] !== v), q),
      in: (c: string, vs: unknown[]) => (filtros.push((r) => vs.includes(r[c])), q),
      is: (c: string, v: unknown) => (filtros.push((r) => (r[c] ?? null) === v), q),
      not: (c: string, _op: string, v: unknown) => (filtros.push((r) => (r[c] ?? null) !== v), q),
      gt: (c: string, v: string) => (filtros.push((r) => String(r[c]) > v), q),
      gte: (c: string, v: string) => (filtros.push((r) => String(r[c]) >= v), q),
      lt: (c: string, v: string) => (filtros.push((r) => String(r[c]) < v), q),
      lte: (c: string, v: string) => (filtros.push((r) => String(r[c]) <= v), q),
      order: () => q,
      limit: () => q,
      maybeSingle: async () => {
        const r = resposta();
        return { data: r.data?.[0] ?? null, error: r.error };
      },
      then: (resolve: (v: unknown) => unknown) => resolve(resposta()),
    };
    return q;
  };
  return { createAdminSupabase: () => ({ from: consulta }) };
});

import { listarReunioes } from '@/lib/agenda/servidor';
import { PERMISSAO_VER_AGENDA_EQUIPE } from '@/lib/kickoff/regras';
import { podeVerAgendaDaEquipe } from './verEquipe';

const CLIENTE = '22222222-2222-4222-8222-222222222222';
const mk = (over: Partial<CurrentUser>): CurrentUser => ({
  id: 'eu',
  email: 'eu@legacyeducacaocorp.com.br',
  name: 'Eu',
  role: 'EXECUTOR',
  isStaff: true,
  isAdmin: false,
  sector: 'executoria',
  ...over,
});
const comum = mk({});
const lideranca = mk({ capacidades: [PERMISSAO_VER_AGENDA_EQUIPE] });
const admin = mk({ isAdmin: true });

const reuniao = (id: string, o: Linha = {}): Linha => ({
  id,
  title: `Reunião ${id}`,
  host_id: 'colega',
  status: 'scheduled',
  scheduled_start_at: '2026-12-01T17:00:00.000Z',
  scheduled_end_at: '2026-12-01T18:00:00.000Z',
  room_name: `meet_${id}`,
  recording_enabled: true,
  auto_transcribe: true,
  recurrence_parent_id: null,
  tenant_id: CLIENTE,
  users: { name: 'Colega' },
  client_tenants: { name: 'Cliente', produto: 'legado_tradicional' },
  meet_meeting_sector: { sector: 'executoria', onboarding: false },
  meet_meeting_hosts: [],
  ...o,
});

beforeEach(() => {
  state.semTabela = new Set();
  state.tabelas = {
    meetings: [
      reuniao('minha', { host_id: 'eu', users: { name: 'Eu' } }),
      reuniao('do-colega'),
      reuniao('convidada', { meet_meeting_hosts: [{ user_id: 'eu' }] }),
      reuniao('financeira', { 'agenda_reuniao_etapa.casa': 'financeira' }),
    ],
    meet_meeting_hosts: [{ meeting_id: 'convidada', user_id: 'eu' }],
    agenda_reuniao_etapa: [{ meeting_id: 'financeira', casa: 'financeira', etapa_id: 1 }],
    users: [
      {
        id: 'eu',
        name: 'Eu',
        role: 'EXECUTOR',
        executor_financeiro: false,
        meet_user_profile: null,
      },
    ],
  };
});

const de = new Date('2026-11-30T03:00:00.000Z');
const ate = new Date('2026-12-07T03:00:00.000Z');
const ver = (u: CurrentUser) => listarReunioes(u, ['eu', 'colega'], de, ate);
const por = (lista: Awaited<ReturnType<typeof listarReunioes>>) =>
  new Map(lista.map((e) => [e.id, e]));

describe('quem vê a agenda completa dos colegas', () => {
  it('admin e quem tem a permissão; os demais não', () => {
    expect(podeVerAgendaDaEquipe(admin)).toBe(true);
    expect(podeVerAgendaDaEquipe(lideranca)).toBe(true);
    expect(podeVerAgendaDaEquipe(comum)).toBe(false);
    expect(podeVerAgendaDaEquipe(null)).toBe(false);
  });
});

describe('agenda de colega em listarReunioes', () => {
  it('sem a permissão: a reunião do colega vira "Ocupado", sem título, cliente nem sala', async () => {
    const m = por(await ver(comum));
    expect(m.has('do-colega')).toBe(false);
    const o = m.get('ocupado:do-colega')!;
    expect(o).toEqual({
      id: 'ocupado:do-colega',
      tipo: 'bloqueio',
      titulo: 'Ocupado',
      inicio: '2026-12-01T17:00:00.000Z',
      fim: '2026-12-01T18:00:00.000Z',
      diaInteiro: false,
      calendario: 'bloqueios',
      executorId: 'colega',
      executorNome: 'Colega',
      podeEditar: false,
    });
    // A Financeira também vira "Ocupado" para quem não é da equipe dela.
    expect(m.has('ocupado:financeira')).toBe(true);
  });

  it('sem a permissão: as próprias e aquelas em que foi convidada continuam completas', async () => {
    const m = por(await ver(comum));
    expect(m.get('minha')).toMatchObject({
      titulo: 'Reunião minha',
      cliente: 'Cliente',
      roomName: 'meet_minha',
    });
    expect(m.get('convidada')).toMatchObject({
      titulo: 'Reunião convidada',
      cliente: 'Cliente',
      roomName: 'meet_convidada',
    });
  });

  it('com a permissão: vê tudo do colega, menos o link da sala', async () => {
    const c = por(await ver(lideranca)).get('do-colega')!;
    expect(c).toMatchObject({ tipo: 'reuniao', titulo: 'Reunião do-colega', cliente: 'Cliente' });
    expect(c.roomName).toBeUndefined();
  });

  it('admin vê tudo, com o link da sala', async () => {
    expect(por(await ver(admin)).get('do-colega')).toMatchObject({
      titulo: 'Reunião do-colega',
      roomName: 'meet_do-colega',
    });
  });

  it('Executoria Financeira sem a permissão: a da Financeira completa, as outras "Ocupado"', async () => {
    state.tabelas.users = [
      {
        id: 'eu',
        name: 'Eu',
        role: 'EXECUTOR',
        executor_financeiro: true,
        meet_user_profile: null,
      },
    ];
    const m = por(await ver(comum));
    expect(m.get('financeira')).toMatchObject({ titulo: 'Reunião financeira', cliente: 'Cliente' });
    expect(m.get('financeira')!.roomName).toBeUndefined();
    expect(m.has('ocupado:do-colega')).toBe(true);
  });
});
