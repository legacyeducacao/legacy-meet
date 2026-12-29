import { describe, expect, it } from 'vitest';
import { KICKOFF_TIPO } from '@/lib/kickoff/regras';
import {
  calendarioDoFiltro,
  ehKickoffLegado,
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
const legado = { etapa: null, kickoffLegado: true };

describe('passaNoTipo', () => {
  const todos = [kf, rotinas, impulsao, comum, legado];
  const so = (t: Parameters<typeof passaNoTipo>[1]) => todos.map((e) => passaNoTipo(e, t));
  it('cada opção pega só o que é dela; Kickoffs junta os três kickoffs', () => {
    expect(so('kickoff_legado')).toEqual([false, false, false, false, true]);
    expect(so('kickoff_financeiro')).toEqual([true, false, false, false, false]);
    expect(so('kickoff_impulsao')).toEqual([false, false, true, false, false]);
    expect(so('kickoffs')).toEqual([true, false, true, false, true]);
    expect(so('rotinas_financeira')).toEqual([false, true, false, false, false]);
    expect(so('todas').every(Boolean)).toBe(true);
  });
});

describe('tiposDisponiveis', () => {
  const ids = (p: { financeira: boolean; impulsao: boolean }) =>
    tiposDisponiveis(p).map((t) => t.id);
  it('o Legado para todos; a Financeira para a Executoria; o Impulsão para quem vê as sessões', () => {
    expect(ids({ financeira: true, impulsao: true })).toEqual([
      'todas',
      'kickoffs',
      'kickoff_legado',
      'kickoff_financeiro',
      'kickoff_impulsao',
      'rotinas_financeira',
    ]);
    expect(ids({ financeira: false, impulsao: true })).toEqual([
      'todas',
      'kickoffs',
      'kickoff_legado',
      'kickoff_impulsao',
    ]);
    expect(ids({ financeira: false, impulsao: false })).toEqual([
      'todas',
      'kickoffs',
      'kickoff_legado',
    ]);
  });
  it('o aviso de filtro usa o nome completo', () => {
    expect(nomeDoFiltro('kickoff_legado')).toBe('KickOff Legado');
    expect(nomeDoFiltro('kickoff_financeiro')).toBe('KickOff Financeiro');
    expect(nomeDoFiltro('rotinas_financeira')).toBe('Reunião de rotinas e acordos');
  });
});

describe('ehKickoffLegado', () => {
  const k = (p: Partial<Parameters<typeof ehKickoffLegado>[0]>) =>
    ehKickoffLegado({
      titulo: 'Kickoff AGILLY',
      produto: 'legado_tradicional',
      codigo: null,
      daFinanceira: false,
      ...p,
    });
  it('cliente do Legado com "kick" no título ou marcado pelo tipo KickOff Legado', () => {
    expect(k({})).toBe(true);
    expect(
      k({ produto: 'legado_novo', titulo: 'Reunião inicial', codigo: 'kickoff_legado_x7k2' }),
    ).toBe(true);
    expect(k({ titulo: 'Reunião inicial', codigo: 'kickoff_gestao_ab12' })).toBe(true);
    expect(k({ titulo: 'Reunião inicial', codigo: 'diagnostico_x1' })).toBe(false);
  });
  it('outro produto, sem produto ou da Financeira não é KickOff Legado', () => {
    for (const produto of ['impulsao_empresarial', 'in_company', 'executoria_financeira', null])
      expect(k({ produto })).toBe(false);
    expect(k({ daFinanceira: true })).toBe(false);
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
