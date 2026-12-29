import { describe, expect, it } from 'vitest';
import type { EventoDTO } from '@/lib/agenda/tipos';
import { agendaDoDia, podeEntrar, proximosDias } from './hoje';

const ev = (id: string, inicio: string, fim: string, o: Partial<EventoDTO> = {}): EventoDTO => ({
  id,
  tipo: 'reuniao',
  titulo: id,
  inicio,
  fim,
  calendario: 'legado',
  status: 'scheduled',
  roomName: `meet_${id}`,
  executorId: 'eu',
  podeEditar: false,
  ...o,
});
// Dia em UTC basta para o teste.
const dia = (iso: string) => iso.slice(0, 10);
const agora = new Date('2026-12-29T15:00:00.000Z');

describe('agendaDoDia', () => {
  it('as de hoje que ainda não terminaram, em ordem; a em andamento entra', () => {
    const r = agendaDoDia(
      [
        ev('tarde', '2026-12-29T18:00:00.000Z', '2026-12-29T19:00:00.000Z'),
        ev('andamento', '2026-12-29T14:30:00.000Z', '2026-12-29T15:30:00.000Z', { status: 'live' }),
        ev('acabou', '2026-12-29T12:00:00.000Z', '2026-12-29T13:00:00.000Z'),
        ev('cancelada', '2026-12-29T17:00:00.000Z', '2026-12-29T18:00:00.000Z', {
          status: 'canceled',
        }),
        ev('bloqueio', '2026-12-29T16:00:00.000Z', '2026-12-29T17:00:00.000Z', {
          tipo: 'bloqueio',
        }),
        ev('amanha', '2026-12-30T12:00:00.000Z', '2026-12-30T13:00:00.000Z'),
      ],
      agora,
      dia,
    );
    expect(r.hoje.map((e) => e.id)).toEqual(['andamento', 'tarde']);
    expect(r.proxima).toBeNull();
  });
  it('nada mais hoje: a próxima reunião de outro dia', () => {
    const r = agendaDoDia(
      [ev('amanha', '2026-12-30T12:00:00.000Z', '2026-12-30T13:00:00.000Z')],
      agora,
      dia,
    );
    expect(r.hoje).toEqual([]);
    expect(r.proxima?.id).toBe('amanha');
    expect(agendaDoDia([], agora, dia)).toEqual({ hoje: [], proxima: null });
  });
});

describe('podeEntrar', () => {
  it('em andamento ou até 15 minutos antes, e só com sala', () => {
    expect(podeEntrar(ev('a', '2026-12-29T15:10:00.000Z', '2026-12-29T16:00:00.000Z'), agora)).toBe(
      true,
    );
    expect(podeEntrar(ev('b', '2026-12-29T15:30:00.000Z', '2026-12-29T16:00:00.000Z'), agora)).toBe(
      false,
    );
    expect(
      podeEntrar(
        ev('c', '2026-12-29T14:00:00.000Z', '2026-12-29T16:00:00.000Z', { status: 'live' }),
        agora,
      ),
    ).toBe(true);
    expect(
      podeEntrar(
        ev('d', '2026-12-29T15:05:00.000Z', '2026-12-29T16:00:00.000Z', { roomName: undefined }),
        agora,
      ),
    ).toBe(false);
  });
});

describe('proximosDias', () => {
  it('a partir de amanhã, agrupado por dia, até o limite', () => {
    const r = proximosDias(
      [
        ev('hoje', '2026-12-29T18:00:00.000Z', '2026-12-29T19:00:00.000Z'),
        ev('b', '2026-12-30T14:00:00.000Z', '2026-12-30T15:00:00.000Z'),
        ev('a', '2026-12-30T12:00:00.000Z', '2026-12-30T13:00:00.000Z'),
        ev('cancelada', '2026-12-30T16:00:00.000Z', '2026-12-30T17:00:00.000Z', {
          status: 'canceled',
        }),
        ev('c', '2027-01-02T12:00:00.000Z', '2027-01-02T13:00:00.000Z'),
        ev('fora', '2027-01-03T12:00:00.000Z', '2027-01-03T13:00:00.000Z'),
      ],
      agora,
      dia,
      3,
    );
    expect(r.map((d) => [d.dia, d.eventos.map((e) => e.id)])).toEqual([
      ['2026-12-30', ['a', 'b']],
      ['2027-01-02', ['c']],
    ]);
  });
});
