import { describe, expect, it } from 'vitest';
import type { EventoDTO } from '@/lib/agenda/tipos';
import { agendaDoDia, podeEntrar, semana } from './hoje';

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

describe('semana', () => {
  it('à noite (já é amanhã em UTC) a coluna de amanhã continua sendo amanhã', () => {
    // 22h30 em Brasília = 01h30 UTC do dia seguinte.
    const noite = new Date('2026-12-30T01:30:00.000Z');
    const brasilia = (iso: string) =>
      new Date(Date.parse(iso) - 3 * 3_600_000).toISOString().slice(0, 10);
    const r = semana(
      [ev('amanha', '2026-12-30T14:00:00.000Z', '2026-12-30T15:00:00.000Z')],
      noite,
      brasilia,
      3,
    );
    expect(r.map((d) => [d.dia, d.eventos.map((e) => e.id)])).toEqual([
      ['2026-12-29', []],
      ['2026-12-30', ['amanha']],
      ['2026-12-31', []],
    ]);
  });

  it('uma coluna por dia a partir de hoje, com os dias livres vazios', () => {
    const r = semana(
      [
        ev('acabou', '2026-12-29T12:00:00.000Z', '2026-12-29T13:00:00.000Z'),
        ev('hoje', '2026-12-29T18:00:00.000Z', '2026-12-29T19:00:00.000Z'),
        ev('b', '2026-12-30T14:00:00.000Z', '2026-12-30T15:00:00.000Z'),
        ev('a', '2026-12-30T12:00:00.000Z', '2026-12-30T13:00:00.000Z'),
        ev('c', '2027-01-01T12:00:00.000Z', '2027-01-01T13:00:00.000Z'),
      ],
      agora,
      dia,
      4,
    );
    expect(r.map((d) => [d.dia, d.eventos.map((e) => e.id)])).toEqual([
      ['2026-12-29', ['hoje']],
      ['2026-12-30', ['a', 'b']],
      ['2026-12-31', []],
      ['2027-01-01', ['c']],
    ]);
  });
});
