import { describe, expect, it } from 'vitest';
import { reunioesSemResultado, type LinhaParaPendencia } from './pendencias';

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
