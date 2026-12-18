/**
 * Quem vê (lista e abre) uma gravação. Regra pedida pelo usuário em 24/11/2026:
 * - admin, ou quem tem a permissão "Ver todas as gravações": todas;
 * - quem é anfitrião (dono ou adicional) da reunião: a dela, sempre;
 * - setor Comercial: todas do Comercial;
 * - setor Executoria: todas da Executoria;
 * - Acesso geral (ambos): Comercial e Executoria;
 * - reunião avulsa (ou sem setor): só anfitriões, admins e a permissão.
 *
 * Reunião restrita (18/12/2026, ticket LGC-000100): só anfitriões e admins,
 * em qualquer setor. Nem o setor nem a permissão "Ver todas" a abrem.
 */
export const PERMISSAO_VER_TODAS_GRAVACOES = 'gravacoes.ver_todas' as const;

export type QuemVe = {
  id: string;
  isAdmin: boolean;
  sector?: string | null;
  capacidades?: string[];
};

export type GravacaoDono = {
  hostId: string | null;
  coHostIds: string[];
  sector: string | null;
  restrita?: boolean;
};

export function veTodasAsGravacoes(u: QuemVe): boolean {
  return u.isAdmin || (u.capacidades ?? []).includes(PERMISSAO_VER_TODAS_GRAVACOES);
}

export function ehAnfitriao(
  u: Pick<QuemVe, 'id'>,
  g: Pick<GravacaoDono, 'hostId' | 'coHostIds'>,
): boolean {
  return (g.hostId !== null && g.hostId === u.id) || g.coHostIds.includes(u.id);
}

export function podeVerGravacao(u: QuemVe, g: GravacaoDono): boolean {
  if (u.isAdmin || ehAnfitriao(u, g)) return true;
  if (g.restrita) return false;
  if (veTodasAsGravacoes(u)) return true;
  if (g.sector === 'comercial') return u.sector === 'comercial' || u.sector === 'ambos';
  if (g.sector === 'executoria') return u.sector === 'executoria' || u.sector === 'ambos';
  return false;
}

/** Ligar ou desligar "restrita" depois de criada: o dono da reunião ou um admin. */
export function podeMudarRestrita(
  u: Pick<QuemVe, 'id' | 'isAdmin'>,
  g: Pick<GravacaoDono, 'hostId'>,
): boolean {
  return u.isAdmin || (g.hostId !== null && g.hostId === u.id);
}
