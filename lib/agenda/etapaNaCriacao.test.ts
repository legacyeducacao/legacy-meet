import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/admin', () => ({ createAdminSupabase: () => ({}) }));

import { etapaDaCriacao, reunioesQueCumprem } from './etapas';
import { etapaSugerida } from './tipos';
import { financeiraSemEtapa, DIAS_SEM_ETAPA } from './pendencias';

describe('etapa pedida ao criar a reunião', () => {
  it('sem etapa: nenhuma; etapa conhecida na Executoria: vale', () => {
    expect(etapaDaCriacao(undefined, 'executoria')).toBeNull();
    expect(etapaDaCriacao(null, 'executoria')).toBeNull();
    expect(etapaDaCriacao({ casa: 'financeira', etapaId: 1 }, 'executoria')).toEqual({
      casa: 'financeira',
      etapaId: 1,
    });
    expect(etapaDaCriacao({ casa: 'financeira', etapaId: 6 }, 'executoria')).toEqual({
      casa: 'financeira',
      etapaId: 6,
    });
  });
  it('etapa inventada ou fora da Executoria: inválida (a rota recusa antes de criar)', () => {
    expect(etapaDaCriacao({ casa: 'financeira', etapaId: 99 }, 'executoria')).toBeUndefined();
    expect(etapaDaCriacao({ casa: 'gestao', etapaId: 1 }, 'executoria')).toBeUndefined();
    expect(etapaDaCriacao({ casa: 'financeira', etapaId: 1 }, 'comercial')).toBeUndefined();
    expect(etapaDaCriacao({ casa: 'financeira', etapaId: 1 }, 'avulsa')).toBeUndefined();
  });
  it('numa série, o KickOff fica só na primeira; Rotinas em todas', () => {
    expect(reunioesQueCumprem(['a', 'b', 'c'], { casa: 'financeira', etapaId: 1 })).toEqual(['a']);
    expect(reunioesQueCumprem(['a', 'b', 'c'], { casa: 'financeira', etapaId: 6 })).toEqual([
      'a',
      'b',
      'c',
    ]);
  });
});

describe('etapa sugerida ao escolher o cliente', () => {
  it('só para a Financeira e cliente com a casa ligada: KickOff antes, Rotinas depois', () => {
    expect(etapaSugerida(true, { casaFinanceira: true })).toBe(1);
    expect(etapaSugerida(true, { casaFinanceira: true, kickoffFinanceiroFeito: true })).toBe(6);
    expect(etapaSugerida(false, { casaFinanceira: true })).toBeNull();
    expect(etapaSugerida(true, {})).toBeNull();
    expect(etapaSugerida(true, undefined)).toBeNull();
  });
});

describe('reuniões da Financeira sem etapa', () => {
  const agora = new Date('2026-12-29T15:00:00.000Z');
  const l = (id: string, inicio: string, status = 'ended') => ({
    id,
    title: `Reunião ${id}`,
    status,
    scheduled_start_at: inicio,
    scheduled_end_at: new Date(Date.parse(inicio) + 3_600_000).toISOString(),
    cliente: 'Cliente',
  });
  it('as da última semana que já terminaram, sem etapa, da mais recente para a mais antiga', () => {
    const r = financeiraSemEtapa(
      [
        l('velha', new Date(agora.getTime() - (DIAS_SEM_ETAPA + 1) * 86_400_000).toISOString()),
        l('ontem', '2026-12-28T13:00:00.000Z'),
        l('anteontem', '2026-12-27T13:00:00.000Z', 'scheduled'),
        l('agora', '2026-12-29T14:30:00.000Z', 'live'),
        l('com-etapa', '2026-12-28T15:00:00.000Z'),
        l('cancelada', '2026-12-28T16:00:00.000Z', 'canceled'),
        l('kickoff', '2026-12-28T17:00:00.000Z'),
      ],
      new Set(['com-etapa']),
      new Set(['kickoff']),
      agora,
    );
    expect(r.map((x) => x.id)).toEqual(['ontem', 'anteontem']);
  });
  it('cliente que já tem o KickOff Financeiro não cobra: o resto é acompanhamento', () => {
    const r = financeiraSemEtapa(
      [
        { ...l('ja-fez', '2026-12-28T13:00:00.000Z'), tenant_id: 'com-kickoff' },
        { ...l('falta', '2026-12-28T14:00:00.000Z'), tenant_id: 'sem-kickoff' },
      ],
      new Set(),
      new Set(),
      agora,
      new Set(['com-kickoff']),
    );
    expect(r.map((x) => x.id)).toEqual(['falta']);
  });
});
