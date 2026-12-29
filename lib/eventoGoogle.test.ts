import { beforeEach, describe, expect, it, vi } from 'vitest';

// Reunião que ficou sem evento no Google: o evento nasce com todos os
// envolvidos. Banco e Google falsos.
type Linha = Record<string, unknown>;
const state = vi.hoisted(() => ({
  tabelas: {} as Record<string, Linha[]>,
  semTabela: new Set<string>(),
  criados: [] as Array<{ summary: string; attendees: string[]; startISO: string; endISO: string }>,
  apagados: [] as string[],
  falhas: [] as Error[],
  /** Simula a criação de segundo plano gravando um evento antes deste. */
  outroGravaAntes: null as string | null,
}));

vi.mock('@/lib/supabase/admin', () => {
  type Filtro = (r: Linha) => boolean;
  const consulta = (tabela: string) => {
    const filtros: Filtro[] = [];
    let mudanca: Linha | null = null;
    const linhas = () => (state.tabelas[tabela] ?? []).filter((r) => filtros.every((f) => f(r)));
    const resposta = () => {
      if (state.semTabela.has(tabela)) return { data: null, error: { message: 'sem tabela' } };
      if (mudanca) {
        if (state.outroGravaAntes && tabela === 'meet_meeting_sector') {
          for (const r of state.tabelas[tabela]) r.calendar_event_id = state.outroGravaAntes;
          state.outroGravaAntes = null;
        }
        const alvo = linhas();
        for (const r of alvo) Object.assign(r, mudanca);
        return { data: alvo, error: null };
      }
      return { data: linhas(), error: null };
    };
    const q = {
      select: () => q,
      update: (v: Linha) => ((mudanca = v), q),
      eq: (c: string, v: unknown) => (filtros.push((r) => r[c] === v), q),
      in: (c: string, vs: unknown[]) => (filtros.push((r) => vs.includes(r[c])), q),
      is: (c: string, v: unknown) => (filtros.push((r) => (r[c] ?? null) === v), q),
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
vi.mock('@/lib/calendar', () => ({
  createCalendarEvent: async (i: {
    summary: string;
    attendees: string[];
    startISO: string;
    endISO: string;
  }) => {
    const f = state.falhas.shift();
    if (f) throw f;
    state.criados.push(i);
    return `evt-${state.criados.length}`;
  },
  deleteCalendarEvent: async (id: string) => {
    state.apagados.push(id);
  },
}));

import { garantirEventoGoogle } from './eventoGoogle';
import { comNovaTentativa } from './meetingsCore';

const AGORA = new Date('2026-12-29T12:00:00.000Z');
const TENANT = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  state.semTabela = new Set();
  state.criados = [];
  state.apagados = [];
  state.falhas = [];
  state.outroGravaAntes = null;
  state.tabelas = {
    meetings: [
      {
        id: 'm1',
        title: 'Kickoff Financeiro · Empresa',
        host_id: 'dani',
        status: 'scheduled',
        scheduled_start_at: '2027-01-05T13:00:00.000Z',
        scheduled_end_at: '2027-01-05T14:00:00.000Z',
        room_name: 'meet_m1',
        tenant_id: TENANT,
      },
    ],
    meet_meeting_sector: [{ meeting_id: 'm1', sector: 'executoria', calendar_event_id: null }],
    meet_meeting_hosts: [{ meeting_id: 'm1', user_id: 'jessica' }],
    users: [
      { id: 'dani', email: 'dani@legacyeducacaocorp.com.br' },
      { id: 'jessica', email: 'jessica@legacyeducacaocorp.com.br' },
    ],
    agenda_agendamento_reservas: [
      { meeting_id: 'm1', participante_email: 'quem.marcou@cliente.com' },
    ],
    client_tenants: [{ id: TENANT, email: 'contato@cliente.com' }],
  };
});

describe('garantirEventoGoogle', () => {
  it('cria o evento com quem conduz, as executoras, quem marcou e a empresa, e grava na reunião', async () => {
    const g = await garantirEventoGoogle('m1', AGORA);
    expect(g).toEqual({ situacao: 'criado', eventId: 'evt-1' });
    expect(state.criados[0]).toMatchObject({
      summary: 'Kickoff Financeiro · Empresa',
      startISO: '2027-01-05T13:00:00.000Z',
      endISO: '2027-01-05T14:00:00.000Z',
    });
    expect([...state.criados[0].attendees].sort()).toEqual(
      [
        'dani@legacyeducacaocorp.com.br',
        'jessica@legacyeducacaocorp.com.br',
        'quem.marcou@cliente.com',
        'contato@cliente.com',
      ].sort(),
    );
    expect(state.tabelas.meet_meeting_sector[0].calendar_event_id).toBe('evt-1');
  });

  it('já tem evento: não cria outro', async () => {
    state.tabelas.meet_meeting_sector[0].calendar_event_id = 'evt-antigo';
    expect(await garantirEventoGoogle('m1', AGORA)).toEqual({
      situacao: 'ja_tinha',
      eventId: 'evt-antigo',
    });
    expect(state.criados).toHaveLength(0);
  });

  it('Comercial, cancelada ou que já passou: sem Google', async () => {
    state.tabelas.meet_meeting_sector[0].sector = 'comercial';
    expect((await garantirEventoGoogle('m1', AGORA)).situacao).toBe('sem_google');
    state.tabelas.meet_meeting_sector[0].sector = 'executoria';
    state.tabelas.meetings[0].status = 'canceled';
    expect((await garantirEventoGoogle('m1', AGORA)).situacao).toBe('sem_google');
    state.tabelas.meetings[0].status = 'scheduled';
    expect((await garantirEventoGoogle('m1', new Date('2027-02-01T00:00:00.000Z'))).situacao).toBe(
      'sem_google',
    );
    expect(state.criados).toHaveLength(0);
  });

  it('sem a tabela de reservas (antes da migration) cria do mesmo jeito', async () => {
    state.semTabela.add('agenda_agendamento_reservas');
    expect((await garantirEventoGoogle('m1', AGORA)).situacao).toBe('criado');
    expect(state.criados[0].attendees).not.toContain('quem.marcou@cliente.com');
  });

  it('se outro evento foi gravado no meio-tempo, apaga o seu e fica com o que já estava', async () => {
    state.outroGravaAntes = 'evt-de-segundo-plano';
    expect(await garantirEventoGoogle('m1', AGORA)).toEqual({
      situacao: 'ja_tinha',
      eventId: 'evt-de-segundo-plano',
    });
    expect(state.apagados).toEqual(['evt-1']);
  });

  it('o Google recusa: falhou, sem quebrar', async () => {
    state.falhas = [new Error('calendar_insert_failed 403: forbidden')];
    expect((await garantirEventoGoogle('m1', AGORA)).situacao).toBe('falhou');
  });
});

describe('comNovaTentativa', () => {
  it('repete uma vez só no 429; 5xx (o evento pode ter saído) e outros erros não', async () => {
    let n = 0;
    const limite = () =>
      ++n === 1
        ? Promise.reject(new Error('calendar_insert_failed 429: x'))
        : Promise.resolve('ok');
    expect(await comNovaTentativa(limite, 0)).toBe('ok');
    expect(n).toBe(2);
    for (const status of ['503', '400']) {
      n = 0;
      const falha = () => (++n, Promise.reject(new Error(`calendar_insert_failed ${status}: x`)));
      await expect(comNovaTentativa(falha, 0)).rejects.toThrow(status);
      expect(n).toBe(1);
    }
  });
});
