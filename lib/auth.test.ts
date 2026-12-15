import { describe, it, expect } from 'vitest';
import { canSeeExecutoria, canSeeComercial, canSeeNps, equipePeloDominio } from './auth';

describe('equipe pelo domínio', () => {
  it('e-mail corporativo é equipe, sem perfil do Meet', () => {
    expect(equipePeloDominio('ana@legacyeducacaocorp.com.br', { provider: 'email' })).toBe(true);
    expect(equipePeloDominio('ana@leagacyeducacao.com.br')).toBe(true);
  });
  it('agente de IA não vira equipe pelo domínio', () => {
    expect(equipePeloDominio('luma@legacyeducacaocorp.com.br', { agente: true })).toBe(false);
  });
  it('domínio parecido não passa', () => {
    expect(equipePeloDominio('x@legacyeducacaocorp.com.br.evil.com', {})).toBe(false);
  });
});

const mk = (over: Partial<import('./auth').CurrentUser> = {}) => ({
  id: 'u', email: 'e', name: 'n', isStaff: true, isAdmin: false, sector: 'ambos' as const, role: 'EXECUTOR', ...over,
});

describe('gates de setor', () => {
  it('admin vê tudo', () => {
    const u = mk({ isAdmin: true, sector: 'comercial' });
    expect(canSeeExecutoria(u)).toBe(true);
    expect(canSeeComercial(u)).toBe(true);
    expect(canSeeNps(u)).toBe(true);
  });
  it('comercial não vê executoria nem nps', () => {
    const u = mk({ sector: 'comercial' });
    expect(canSeeExecutoria(u)).toBe(false);
    expect(canSeeNps(u)).toBe(false);
    expect(canSeeComercial(u)).toBe(true);
  });
  it('executoria vê executoria/nps, não comercial', () => {
    const u = mk({ sector: 'executoria' });
    expect(canSeeExecutoria(u)).toBe(true);
    expect(canSeeNps(u)).toBe(true);
    expect(canSeeComercial(u)).toBe(false);
  });
  it('ambos vê os dois', () => {
    const u = mk({ sector: 'ambos' });
    expect(canSeeExecutoria(u)).toBe(true);
    expect(canSeeComercial(u)).toBe(true);
  });
  it('null/não-staff não vê nada', () => {
    expect(canSeeExecutoria(null)).toBe(false);
    expect(canSeeComercial(mk({ isStaff: false, sector: null }))).toBe(false);
  });
});
