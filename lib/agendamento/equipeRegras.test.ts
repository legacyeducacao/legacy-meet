import { describe, expect, it } from 'vitest';
import {
  gerenciaAgendamentos,
  podeGerirTipo,
  tiposVisiveis,
  validarMudancaDoTipo,
  validarTipoNovo,
} from './equipeRegras';

const DANI = '1b000000-0000-4000-8000-000000000001';
const u = (
  over: Partial<{ id: string; isStaff: boolean; isAdmin: boolean; capacidades: string[] }> = {},
) => ({
  id: 'x',
  isStaff: true,
  isAdmin: false,
  capacidades: [] as string[],
  ...over,
});

describe('quem gere', () => {
  it('admin e quem tem a permissão gerem todos; quem conduz, o seu; cliente do Plan, nenhum', () => {
    const tipo = { hostId: DANI };
    expect(podeGerirTipo(u({ isAdmin: true }), tipo)).toBe(true);
    expect(podeGerirTipo(u({ capacidades: ['agendamento.manage'] }), tipo)).toBe(true);
    expect(podeGerirTipo(u({ id: DANI }), tipo)).toBe(true);
    expect(podeGerirTipo(u({ capacidades: ['kickoff_impulsao.manage'] }), tipo)).toBe(false);
    expect(podeGerirTipo(u({ id: DANI, isStaff: false }), tipo)).toBe(false);
    expect(podeGerirTipo(null, tipo)).toBe(false);
    expect(gerenciaAgendamentos(u({ id: DANI }))).toBe(false);
  });

  it('a seção mostra só os tipos que a pessoa gere', () => {
    const tipos = [
      { hostId: DANI, nome: 'a' },
      { hostId: 'outra', nome: 'b' },
    ];
    expect(tiposVisiveis(u({ id: DANI }), tipos).map((t) => t.nome)).toEqual(['a']);
    expect(tiposVisiveis(u({ isAdmin: true }), tipos)).toHaveLength(2);
  });
});

describe('configuração do tipo', () => {
  it('converte os campos da tela para as colunas, só o que veio', () => {
    expect(
      validarMudancaDoTipo(
        { duracaoMin: '45', passoMin: 15, faixaInicio: '09:00', faixaFim: '12:00', gravar: false },
        false,
      ),
    ).toEqual({
      ok: true,
      dados: {
        duracao_min: 45,
        passo_min: 15,
        faixa_inicio: '09:00',
        faixa_fim: '12:00',
        gravar: false,
      },
    });
    expect(validarMudancaDoTipo({ faixaInicio: '', faixaFim: '' }, false)).toEqual({
      ok: true,
      dados: { faixa_inicio: null, faixa_fim: null },
    });
  });

  it('recusa valores fora dos limites do banco, com mensagem', () => {
    for (const b of [
      { duracaoMin: 10 },
      { passoMin: 7 },
      { antecedenciaHoras: -1 },
      { horizonteDias: 400 },
      { faixaInicio: '12:00', faixaFim: '09:00' },
      { faixaInicio: '09:00' },
      { nome: 'x' },
      { titulo: '' },
      { gravar: 'sim' },
    ]) {
      expect(validarMudancaDoTipo(b, true).ok).toBe(false);
    }
  });

  it('trocar quem conduz e "uma vez por empresa" é só do admin', () => {
    expect(validarMudancaDoTipo({ hostId: DANI }, false)).toMatchObject({ ok: false });
    expect(validarMudancaDoTipo({ umaVezPorEmpresa: false }, false)).toMatchObject({ ok: false });
    expect(validarMudancaDoTipo({ hostId: DANI, umaVezPorEmpresa: false }, true)).toEqual({
      ok: true,
      dados: { host_id: DANI, uma_vez_por_empresa: false },
    });
  });

  it('tipo novo pede código, nome e quem conduz', () => {
    expect(
      validarTipoNovo({ codigo: 'Kickoff_Financeiro', nome: 'Kickoff Financeiro', hostId: DANI }),
    ).toEqual({
      ok: true,
      dados: { codigo: 'kickoff_financeiro', nome: 'Kickoff Financeiro', host_id: DANI },
    });
    expect(validarTipoNovo({ codigo: '1abc', nome: 'X y', hostId: DANI }).ok).toBe(false);
    expect(validarTipoNovo({ codigo: 'abc', nome: 'Nome' }).ok).toBe(false);
  });
});
