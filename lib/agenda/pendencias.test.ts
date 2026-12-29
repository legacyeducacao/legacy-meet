import { describe, expect, it } from 'vitest';
import {
  financeiraSemExecutora,
  reunioesSemResultado,
  type LinhaParaPendencia,
} from './pendencias';

const AGORA = new Date('2026-12-29T15:00:00Z');
const linha = (p: Partial<LinhaParaPendencia>): LinhaParaPendencia => ({
  id: 'r',
  title: 'KickOff',
  status: 'scheduled',
  scheduled_start_at: '2026-12-28T13:00:00Z',
  scheduled_end_at: '2026-12-28T14:00:00Z',
  cliente: 'Padaria',
  ...p,
});

describe('reunioesSemResultado', () => {
  it('só as que já terminaram, como agendada, na última semana e sem kickoff do Impulsão', () => {
    const r = reunioesSemResultado(
      [
        linha({ id: 'ok' }),
        linha({
          id: 'mais-nova',
          scheduled_start_at: '2026-12-29T10:00:00Z',
          scheduled_end_at: null,
        }),
        linha({ id: 'realizada', status: 'ended' }),
        linha({ id: 'noshow', status: 'no_show' }),
        linha({
          id: 'em-curso',
          scheduled_start_at: '2026-12-29T14:30:00Z',
          scheduled_end_at: '2026-12-29T15:30:00Z',
        }),
        linha({
          id: 'velha',
          scheduled_start_at: '2026-12-20T13:00:00Z',
          scheduled_end_at: '2026-12-20T14:00:00Z',
        }),
        linha({ id: 'kickoff' }),
      ],
      new Set(['kickoff']),
      AGORA,
    );
    expect(r.map((x) => x.id)).toEqual(['mais-nova', 'ok']);
    expect(r[1]).toEqual({
      id: 'ok',
      titulo: 'KickOff',
      cliente: 'Padaria',
      inicio: '2026-12-28T13:00:00.000Z',
    });
  });

  it('sem título vira "Reunião"', () => {
    expect(reunioesSemResultado([linha({ title: '  ' })], new Set(), AGORA)[0].titulo).toBe(
      'Reunião',
    );
  });
});

describe('financeiraSemExecutora', () => {
  it('só as próximas da Financeira, agendadas, sem ninguém convidado; da mais próxima à mais distante', () => {
    const r = financeiraSemExecutora(
      [
        linha({ id: 'longe', scheduled_start_at: '2027-01-20T13:00:00Z', scheduled_end_at: null }),
        linha({ id: 'perto', scheduled_start_at: '2026-12-30T13:00:00Z', scheduled_end_at: null }),
        linha({
          id: 'com-executora',
          scheduled_start_at: '2026-12-31T13:00:00Z',
          scheduled_end_at: null,
        }),
        linha({
          id: 'nao-financeira',
          scheduled_start_at: '2026-12-31T13:00:00Z',
          scheduled_end_at: null,
        }),
        linha({ id: 'passou' }),
        linha({ id: 'cancelada', status: 'canceled', scheduled_start_at: '2026-12-31T13:00:00Z' }),
        linha({
          id: 'alem-de-60-dias',
          scheduled_start_at: '2027-03-30T13:00:00Z',
          scheduled_end_at: null,
        }),
      ],
      new Set(['longe', 'perto', 'com-executora', 'passou', 'cancelada', 'alem-de-60-dias']),
      new Set(['com-executora']),
      AGORA,
    );
    expect(r.map((x) => x.id)).toEqual(['perto', 'longe']);
  });
});
