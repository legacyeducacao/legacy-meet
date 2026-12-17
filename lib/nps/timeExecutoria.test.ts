import { describe, expect, it } from 'vitest';
import { lerEscolhaTime, timeAutomatico, timeDoUsuario } from './timeExecutoria';

describe('time da Executoria', () => {
  it('executor financeiro do Plan é da Executoria Financeira', () => {
    expect(timeDoUsuario({ role: 'EXECUTOR', executorFinanceiro: true })).toBe('financeira');
  });

  it('os demais executores são da Executoria de Gestão', () => {
    expect(timeDoUsuario({ role: 'EXECUTOR', executorFinanceiro: false })).toBe('gestao');
  });

  it('admin do Plan sem escolha no Meet fica sem time', () => {
    expect(timeDoUsuario({ role: 'MASTER', executorFinanceiro: false })).toBeNull();
    expect(timeAutomatico({ role: 'COLLABORATOR' })).toBeNull();
  });

  it('o time escolhido no Meet manda sobre o automático', () => {
    expect(timeDoUsuario({ escolha: 'cs', role: 'MASTER' })).toBe('cs');
    expect(timeDoUsuario({ escolha: 'gestao', role: 'MASTER' })).toBe('gestao');
    expect(timeDoUsuario({ escolha: 'gestao', role: 'EXECUTOR', executorFinanceiro: true })).toBe('gestao');
  });

  it('"nenhum" tira a pessoa de todos os times, mesmo sendo executor', () => {
    expect(timeDoUsuario({ escolha: 'nenhum', role: 'EXECUTOR', executorFinanceiro: true })).toBeNull();
  });

  it('valor desconhecido ou vazio vale como automático', () => {
    expect(lerEscolhaTime('qualquer')).toBeNull();
    expect(lerEscolhaTime('')).toBeNull();
    expect(lerEscolhaTime(undefined)).toBeNull();
    expect(timeDoUsuario({ escolha: 'xyz', role: 'EXECUTOR' })).toBe('gestao');
  });
});
