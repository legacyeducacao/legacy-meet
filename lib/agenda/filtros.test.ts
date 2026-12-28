import { describe, expect, it } from 'vitest';
import { KICKOFF_TIPO } from '@/lib/kickoff/regras';
import {
  normalizarBusca,
  passaNoTipo,
  seloDoEvento,
  soEste,
  textoDeBusca,
  tiposDisponiveis,
} from './filtros';

const kf = { etapa: { casa: 'financeira' as const, etapaId: 1 } };
const rotinas = { etapa: { casa: 'financeira' as const, etapaId: 6 } };
const impulsao = { tipoEvento: KICKOFF_TIPO, etapa: null };
const comum = { etapa: null };

describe('passaNoTipo', () => {
  it('KickOff Financeiro é só a etapa 1; casa Financeira é qualquer etapa', () => {
    expect([kf, rotinas, impulsao, comum].map((e) => passaNoTipo(e, 'kickoff_financeiro'))).toEqual(
      [true, false, false, false],
    );
    expect([kf, rotinas, impulsao, comum].map((e) => passaNoTipo(e, 'casa_financeira'))).toEqual([
      true,
      true,
      false,
      false,
    ]);
    expect([kf, rotinas, impulsao, comum].map((e) => passaNoTipo(e, 'kickoff_impulsao'))).toEqual([
      false,
      false,
      true,
      false,
    ]);
    expect([kf, rotinas, impulsao, comum].every((e) => passaNoTipo(e, 'todas'))).toBe(true);
  });
});

describe('tiposDisponiveis', () => {
  it('a Financeira só para a Executoria, os Kickoffs Impulsão só para quem gerencia', () => {
    expect(tiposDisponiveis({ financeira: true, impulsao: false }).map((t) => t.id)).toEqual([
      'todas',
      'kickoff_financeiro',
      'casa_financeira',
    ]);
    expect(tiposDisponiveis({ financeira: false, impulsao: false }).map((t) => t.id)).toEqual([
      'todas',
    ]);
  });
});

describe('selo e busca', () => {
  it('a reunião com etapa ganha selo; a comum, não', () => {
    expect(seloDoEvento(kf)).toEqual({ curto: 'KF', nome: 'KickOff Financeiro' });
    expect(seloDoEvento(rotinas)?.curto).toBe('Fin');
    expect(seloDoEvento(comum)).toBeNull();
  });

  it('a busca acha pela etapa mesmo com outro título, sem ligar para acento', () => {
    const ev = {
      titulo: 'Alinhamento AGILLY',
      cliente: 'Agilly',
      rotulo: null,
      executorNome: 'Danielle',
      ...kf,
    };
    expect(textoDeBusca(ev).includes(normalizarBusca('kickoff financeiro'))).toBe(true);
    expect(
      textoDeBusca({ ...ev, ...rotinas }).includes(normalizarBusca('Reunião de rotinas')),
    ).toBe(true);
    expect(textoDeBusca({ ...ev, etapa: null }).includes('kickoff')).toBe(false);
  });
});

describe('soEste', () => {
  it('esconde todos os outros calendários', () => {
    expect(soEste('legado', ['impulsao', 'legado', 'feriados'])).toEqual(['impulsao', 'feriados']);
  });
});
