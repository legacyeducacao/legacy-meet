import { describe, expect, it } from 'vitest';
import type { ContextoAgenda } from '@/lib/agenda-engine';
import {
  expedienteNaFaixa,
  horarioOferecido,
  horariosDoLink,
  paraVisitante,
  porDia,
  regrasDoInterno,
  type RegrasDoTipo,
} from './regras';

const FUSO = 'America/Sao_Paulo';
// Segunda, 4/1/2027, 9h em São Paulo (12h UTC).
const AGORA = new Date('2027-01-04T12:00:00Z');
const sp = (dataHora: string) => new Date(`${dataHora}:00-03:00`);
const hora = (d: Date) =>
  d.toLocaleTimeString('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit' });
const doDia = (hs: Date[], data: string) =>
  hs.filter((h) => h.toLocaleDateString('sv-SE', { timeZone: FUSO }) === data).map(hora);

const REGRAS: RegrasDoTipo = {
  duracaoMin: 60,
  passoMin: 30,
  antecedenciaHoras: 12,
  horizonteDias: 30,
  faixaInicio: null,
  faixaFim: null,
};

function ctx(extra: Partial<ContextoAgenda> = {}): ContextoAgenda {
  return {
    fuso: FUSO,
    // Expediente da Danielle: dias úteis, 9h30 às 17h.
    expediente: [1, 2, 3, 4, 5].map((d) => ({ diaSemana: d, inicio: '09:30', fim: '17:00' })),
    bloqueios: [],
    eventos: [],
    feriados: [],
    regras: { bufferMin: 15, maxReunioesDia: 8, maxHorasDia: 6 },
    ...extra,
  };
}

describe('horários do link', () => {
  it('respeitam a antecedência: o primeiro é no dia seguinte, no começo do expediente', () => {
    const hs = horariosDoLink(ctx(), REGRAS, [], AGORA);
    expect(doDia(hs, '2027-01-04')).toEqual([]); // 12h de antecedência: hoje não
    const terca = doDia(hs, '2027-01-05');
    expect(terca[0]).toBe('09:30');
    expect(terca[terca.length - 1]).toBe('16:00'); // termina às 17h
    expect(terca).toHaveLength(14);
  });

  it('horizonte longo ou passo curto: oferecem até o último dia, sem corte', () => {
    // 4/1/2027 + 180 dias = sábado, 3/7: a sexta, 2/7, é o último dia útil.
    const longo = horariosDoLink(ctx(), { ...REGRAS, horizonteDias: 180 }, [], AGORA);
    expect(doDia(longo, '2027-07-02')).toHaveLength(14);
    const curto = horariosDoLink(ctx(), { ...REGRAS, horizonteDias: 180, passoMin: 5 }, [], AGORA);
    expect(doDia(curto, '2027-07-02')).toHaveLength(79); // 9h30 a 16h, de 5 em 5 min
    expect(
      horarioOferecido(
        sp('2027-07-02T15:55'),
        ctx(),
        { ...REGRAS, horizonteDias: 180, passoMin: 5 },
        [],
        AGORA,
      ),
    ).toBe(true);
  }, 30_000); // caso extremo (~52 mil candidatos): sozinho leva < 1 s, mas a suíte cheia em paralelo passa dos 5 s padrão

  it('respeitam o horizonte e pulam o fim de semana', () => {
    const hs = horariosDoLink(ctx(), { ...REGRAS, horizonteDias: 7 }, [], AGORA);
    expect(Math.max(...hs.map((h) => h.getTime()))).toBeLessThanOrEqual(
      AGORA.getTime() + 7 * 86_400_000,
    );
    expect(doDia(hs, '2027-01-09')).toEqual([]); // sábado
    expect(doDia(hs, '2027-01-10')).toEqual([]); // domingo
    expect(doDia(hs, '2027-01-08')).toHaveLength(14); // sexta inteira
    expect(doDia(hs, '2027-01-11')).toEqual([]); // a janela acaba segunda às 9h, antes do expediente
  });

  it('reunião de quem conduz ocupa o horário com o intervalo dos dois lados', () => {
    const eventos = [{ id: 'm1', inicio: sp('2027-01-05T11:00'), fim: sp('2027-01-05T12:00') }];
    const terca = doDia(horariosDoLink(ctx({ eventos }), REGRAS, [], AGORA), '2027-01-05');
    expect(terca).toContain('09:30'); // termina 10h30, +15 = 10h45
    expect(terca).not.toContain('10:00'); // encostaria no intervalo
    expect(terca).not.toContain('11:30');
    expect(terca).not.toContain('12:00'); // 12h + 15 min de intervalo
    expect(terca).toContain('12:30');
  });

  it('reserva pendente (sem reunião ainda) também ocupa', () => {
    const pendentes = [{ id: 'r1', inicio: sp('2027-01-05T14:00'), fim: sp('2027-01-05T15:00') }];
    const terca = doDia(horariosDoLink(ctx(), REGRAS, pendentes, AGORA), '2027-01-05');
    expect(terca).not.toContain('14:00');
    expect(terca).toContain('15:30');
  });

  it('bloqueio e limite diário valem como na agenda', () => {
    const bloqueios = [{ id: 'b1', inicio: sp('2027-01-06T00:00'), fim: sp('2027-01-07T00:00') }];
    const cheio = Array.from({ length: 8 }, (_, i) => ({
      id: `q${i}`,
      inicio: sp(`2027-01-07T0${i}:00`),
      fim: sp(`2027-01-07T0${i}:30`),
    }));
    const hs = horariosDoLink(ctx({ bloqueios, eventos: cheio }), REGRAS, [], AGORA);
    expect(doDia(hs, '2027-01-06')).toEqual([]); // quarta bloqueada
    expect(doDia(hs, '2027-01-07')).toEqual([]); // quinta já tem 8 reuniões
    expect(doDia(hs, '2027-01-08')).not.toEqual([]);
  });

  it('feriado fica de fora', () => {
    const feriados = [{ data: '2027-01-05', nome: 'Teste', escopo: 'nacional' as const }];
    const hs = horariosDoLink(ctx({ feriados }), REGRAS, [], AGORA);
    expect(doDia(hs, '2027-01-05')).toEqual([]);
  });

  it('faixa própria do tipo recorta o expediente', () => {
    const regras = { ...REGRAS, faixaInicio: '09:00', faixaFim: '12:00' };
    expect(doDia(horariosDoLink(ctx(), regras, [], AGORA), '2027-01-05')).toEqual([
      '09:30',
      '10:00',
      '10:30',
      '11:00',
    ]);
  });

  it('confere o horário pedido ao minuto', () => {
    expect(horarioOferecido(sp('2027-01-05T09:30'), ctx(), REGRAS, [], AGORA)).toBe(true);
    expect(horarioOferecido(sp('2027-01-05T09:45'), ctx(), REGRAS, [], AGORA)).toBe(false);
    expect(horarioOferecido(sp('2027-01-04T15:00'), ctx(), REGRAS, [], AGORA)).toBe(false);
    expect(horarioOferecido(new Date('x'), ctx(), REGRAS, [], AGORA)).toBe(false);
  });
});

describe('apoio', () => {
  it('expediente na faixa: recorta e descarta o que sobra vazio', () => {
    expect(
      expedienteNaFaixa(
        [
          { diaSemana: 1, inicio: '08:00', fim: '12:00' },
          { diaSemana: 1, inicio: '13:00', fim: '18:00' },
        ],
        '10:00',
        '12:30',
      ),
    ).toEqual([{ diaSemana: 1, inicio: '10:00', fim: '12:00' }]);
    expect(
      expedienteNaFaixa([{ diaSemana: 2, inicio: '08:00', fim: '12:00' }], null, null),
    ).toHaveLength(1);
  });

  it('agrupa por dia com a hora local', () => {
    const dias = porDia(
      [sp('2027-01-05T09:30'), sp('2027-01-05T10:00'), sp('2027-01-06T21:30')],
      FUSO,
    );
    expect(dias.map((d) => d.data)).toEqual(['2027-01-05', '2027-01-06']);
    expect(dias[0].horarios).toEqual([
      { inicio: '2027-01-05T12:30:00.000Z', hora: '09:30' },
      { inicio: '2027-01-05T13:00:00.000Z', hora: '10:00' },
    ]);
    expect(dias[1].horarios[0].hora).toBe('21:30');
  });

  it('regras do "interno" com padrão para o que vier faltando', () => {
    expect(
      regrasDoInterno({ duracao_min: 45, passo_min: 15, faixa_inicio: '09:00', faixa_fim: 'x' }),
    ).toEqual({
      duracaoMin: 45,
      passoMin: 15,
      antecedenciaHoras: 12,
      horizonteDias: 30,
      faixaInicio: '09:00',
      faixaFim: null,
    });
  });

  it('o visitante nunca recebe ids nem regras de cálculo', () => {
    expect(
      paraVisitante({
        status: 'ok',
        situacao: 'disponivel',
        interno: { tenant_id: 'x' },
        criar: {},
        reserva_id: 'r',
      }),
    ).toEqual({
      status: 'ok',
      situacao: 'disponivel',
    });
  });
});
