import { describe, expect, it } from 'vitest';
import { KICKOFF_TIPO } from '@/lib/kickoff/regras';
import {
  calendarioDoFiltro,
  nomeDoFiltro,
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
  const todos = [kf, rotinas, impulsao, comum];
  it('cada opção pega só o que é dela; Kickoffs junta os dois kickoffs', () => {
    expect(todos.map((e) => passaNoTipo(e, 'kickoff_financeiro'))).toEqual([
      true,
      false,
      false,
      false,
    ]);
    expect(todos.map((e) => passaNoTipo(e, 'kickoff_impulsao'))).toEqual([
      false,
      false,
      true,
      false,
    ]);
    expect(todos.map((e) => passaNoTipo(e, 'kickoffs'))).toEqual([true, false, true, false]);
    expect(todos.map((e) => passaNoTipo(e, 'rotinas_financeira'))).toEqual([
      false,
      true,
      false,
      false,
    ]);
    expect(todos.every((e) => passaNoTipo(e, 'todas'))).toBe(true);
  });
});

describe('tiposDisponiveis', () => {
  const ids = (p: { financeira: boolean; impulsao: boolean }) =>
    tiposDisponiveis(p).map((t) => t.id);
  it('a Financeira para a Executoria; o Impulsão para quem vê as sessões', () => {
    expect(ids({ financeira: true, impulsao: true })).toEqual([
      'todas',
      'kickoffs',
      'kickoff_financeiro',
      'kickoff_impulsao',
      'rotinas_financeira',
    ]);
    expect(ids({ financeira: false, impulsao: true })).toEqual([
      'todas',
      'kickoffs',
      'kickoff_impulsao',
    ]);
    expect(ids({ financeira: false, impulsao: false })).toEqual(['todas']);
  });
  it('o aviso de filtro usa o nome completo', () => {
    expect(nomeDoFiltro('kickoff_financeiro')).toBe('KickOff Financeiro');
    expect(nomeDoFiltro('rotinas_financeira')).toBe('Reunião de rotinas e acordos');
  });
});

describe('calendarioDoFiltro', () => {
  it('as sessões de KickOff Impulsão seguem o produto Impulsão', () => {
    expect(calendarioDoFiltro('kickoff')).toBe('impulsao');
    expect(calendarioDoFiltro('legado')).toBe('legado');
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
