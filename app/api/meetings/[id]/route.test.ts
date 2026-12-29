import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { CurrentUser } from '@/lib/auth';

// Convidar alguém para a reunião (coHostIds) e o convite do Google: com
// evento, acrescenta o convidado; sem evento, cria o evento com todos; e a
// tela fica sabendo se o convite saiu.
const state = vi.hoisted(() => ({
  user: null as CurrentUser | null,
  eventId: null as string | null,
  hosts: [] as string[],
  garantir: { situacao: 'criado', eventId: 'evt-novo' } as Record<string, unknown>,
  garantirChamadas: 0,
  mudancas: [] as Array<{ eventId: string; add: string[]; remove: string[] }>,
  falhaGoogle: false,
}));

vi.mock('@/lib/auth', async (orig) => ({
  ...(await orig<typeof import('@/lib/auth')>()),
  getCurrentUser: async () => state.user,
}));
vi.mock('@/lib/kickoff/servidor', () => ({
  ehSessaoDeKickoff: async () => false,
  SO_PELA_AGENDA: 'só pela agenda',
}));
vi.mock('@/lib/execscore', () => ({ syncForaDoScore: async () => {} }));
vi.mock('@/lib/meetingHosts', async (orig) => ({
  ...(await orig<typeof import('@/lib/meetingHosts')>()),
  listTeamMembers: async () => [
    { id: 'dani', name: 'Dani', email: 'dani@legacyeducacaocorp.com.br' },
    { id: 'jessica', name: 'Jessica', email: 'jessica@legacyeducacaocorp.com.br' },
  ],
}));
vi.mock('@/lib/eventoGoogle', () => ({
  garantirEventoGoogle: async () => (state.garantirChamadas++, state.garantir),
}));
vi.mock('@/lib/calendar', () => ({
  updateCalendarEvent: async () => {},
  changeCalendarAttendees: async (eventId: string, c: { add: string[]; remove: string[] }) => {
    if (state.falhaGoogle) throw new Error('calendar_attendees_failed 500: x');
    state.mudancas.push({ eventId, ...c });
  },
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminSupabase: () => ({
    from(table: string) {
      const q: Record<string, unknown> = {
        select: () => q,
        eq: () => q,
        in: () => q,
        delete: () => q,
        insert: async (rows: Array<{ user_id: string }>) => {
          state.hosts.push(...rows.map((r) => r.user_id));
          return { error: null };
        },
        maybeSingle: async () => {
          if (table === 'meetings') return { data: { host_id: 'dani' }, error: null };
          if (table === 'meet_meeting_sector')
            return { data: { calendar_event_id: state.eventId }, error: null };
          return { data: null, error: null };
        },
        then: (resolve: (v: unknown) => unknown) =>
          resolve({
            data: table === 'meet_meeting_hosts' ? state.hosts.map((user_id) => ({ user_id })) : [],
            error: null,
          }),
      };
      return q;
    },
  }),
}));

import { PATCH } from './route';

const dani: CurrentUser = {
  id: 'dani',
  email: 'dani@legacyeducacaocorp.com.br',
  name: 'Dani',
  role: 'EXECUTOR',
  isStaff: true,
  isAdmin: false,
  sector: 'executoria',
};
const convidar = async (coHostIds: string[]) => {
  const res = await PATCH(
    new NextRequest('http://x/api/meetings/m1', {
      method: 'PATCH',
      body: JSON.stringify({ coHostIds }),
    }),
    { params: Promise.resolve({ id: 'm1' }) },
  );
  return { status: res.status, corpo: (await res.json()) as { ok: boolean; google?: string } };
};

beforeEach(() => {
  state.user = dani;
  state.eventId = null;
  state.hosts = [];
  state.garantir = { situacao: 'criado', eventId: 'evt-novo' };
  state.garantirChamadas = 0;
  state.mudancas = [];
  state.falhaGoogle = false;
});

describe('convidar para a reunião e o Google Agenda', () => {
  it('com evento: acrescenta a convidada no evento e avisa que o convite saiu', async () => {
    state.eventId = 'evt-1';
    const r = await convidar(['jessica']);
    expect(r).toEqual({ status: 200, corpo: { ok: true, google: 'enviado' } });
    expect(state.mudancas).toEqual([
      { eventId: 'evt-1', add: ['jessica@legacyeducacaocorp.com.br'], remove: [] },
    ]);
    expect(state.garantirChamadas).toBe(0);
  });

  it('sem evento: cria o evento já com todos (sem mexer de novo na lista)', async () => {
    const r = await convidar(['jessica']);
    expect(r.corpo).toEqual({ ok: true, google: 'enviado' });
    expect(state.garantirChamadas).toBe(1);
    expect(state.mudancas).toEqual([]);
  });

  it('sem evento, mas outro apareceu no meio-tempo: acrescenta a convidada nele', async () => {
    state.garantir = { situacao: 'ja_tinha', eventId: 'evt-2' };
    const r = await convidar(['jessica']);
    expect(r.corpo.google).toBe('enviado');
    expect(state.mudancas[0]).toMatchObject({
      eventId: 'evt-2',
      add: ['jessica@legacyeducacaocorp.com.br'],
    });
  });

  it('o Google falha: a pessoa entra na reunião e a tela fica sabendo', async () => {
    state.eventId = 'evt-1';
    state.falhaGoogle = true;
    const r = await convidar(['jessica']);
    expect(r).toEqual({ status: 200, corpo: { ok: true, google: 'falhou' } });
    expect(state.hosts).toEqual(['jessica']);
  });

  it('Comercial ou reunião que já passou: sem Google', async () => {
    state.garantir = { situacao: 'sem_google' };
    expect((await convidar(['jessica'])).corpo).toEqual({ ok: true, google: 'sem_google' });
  });
});
