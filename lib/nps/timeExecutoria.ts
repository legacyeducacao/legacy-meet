/**
 * Time da Executoria, usado no NPS por time (regras puras, sem banco).
 *
 * - Executoria Financeira: quem está marcado no Legacy Plan como executor
 *   financeiro (users.executor_financeiro).
 * - Executoria de Gestão: os demais executores (role EXECUTOR).
 * - CS: não existe no Plan; é marcado no Meet (Admin > Usuários).
 * - O time salvo no Meet (meet_user_profile.time_executoria) manda sobre o
 *   automático: serve para quem é admin no Plan mas atende cliente (ex.: CS,
 *   gestor que também conduz reunião) e para tirar alguém de todos os times.
 */

export const TIMES_EXECUTORIA = ['gestao', 'financeira', 'cs'] as const;
export type TimeExecutoria = (typeof TIMES_EXECUTORIA)[number];

/** Escolha salva no Meet: um time, 'nenhum' (fora de todos) ou null (automático). */
export type EscolhaTime = TimeExecutoria | 'nenhum' | null;

export const ROTULO_TIME: Record<TimeExecutoria, string> = {
  gestao: 'Executoria de Gestão',
  financeira: 'Executoria Financeira',
  cs: 'CS',
};

export function ehTimeExecutoria(v: unknown): v is TimeExecutoria {
  return TIMES_EXECUTORIA.includes(v as TimeExecutoria);
}

/** Lê a escolha salva (valor desconhecido ou vazio = automático). */
export function lerEscolhaTime(v: unknown): EscolhaTime {
  if (v === 'nenhum') return 'nenhum';
  return ehTimeExecutoria(v) ? v : null;
}

/** Time automático, pelo que o Plan diz da pessoa. */
export function timeAutomatico(u: { role?: string | null; executorFinanceiro?: boolean | null }): TimeExecutoria | null {
  if (u.executorFinanceiro === true) return 'financeira';
  if (u.role === 'EXECUTOR') return 'gestao';
  return null;
}

/** Time efetivo: a escolha do Meet, ou o automático quando não há escolha. */
export function timeDoUsuario(u: {
  escolha?: unknown;
  role?: string | null;
  executorFinanceiro?: boolean | null;
}): TimeExecutoria | null {
  const escolha = lerEscolhaTime(u.escolha);
  if (escolha === 'nenhum') return null;
  return escolha ?? timeAutomatico(u);
}
