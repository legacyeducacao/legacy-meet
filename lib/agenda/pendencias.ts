/**
 * "Para você agir": o que a coluna da agenda mostra no topo. Regras puras;
 * a busca no banco está em /api/agenda/pendencias.
 */

/** Só a última semana: reunião mais antiga sem resultado vira ruído, não ação. */
export const DIAS_SEM_RESULTADO = 7;

export interface ReuniaoSemResultado {
  id: string;
  titulo: string;
  cliente: string | null;
  inicio: string;
}

export interface Pendencias {
  semResultado: ReuniaoSemResultado[];
  /** Próximas reuniões da Financeira que a pessoa conduz e em que ninguém da equipe foi convidado. */
  semExecutora: ReuniaoSemResultado[];
  /**
   * Reuniões da última semana que a pessoa (da Executoria Financeira) conduziu
   * com cliente da casa Financeira e que ficaram sem etapa marcada.
   */
  semEtapa?: ReuniaoSemResultado[];
  /** Links que precisam da pessoa (null: ela não usa links de agendamento). */
  links: number | null;
}

export interface LinhaParaPendencia {
  id: string;
  title: string | null;
  status: string;
  scheduled_start_at: string;
  scheduled_end_at: string | null;
  cliente: string | null;
  /** Empresa da reunião (só o "sem etapa" da Financeira usa). */
  tenant_id?: string | null;
}

/**
 * Reuniões que já terminaram, ainda como "agendada": ninguém entrou na sala
 * nem marcou no-show. Sessões de KickOff Impulsão ficam de fora (são no Zoom e
 * a presença é por empresa). Da mais recente para a mais antiga.
 */
export function reunioesSemResultado(
  linhas: LinhaParaPendencia[],
  kickoffs: ReadonlySet<string>,
  agora: Date,
): ReuniaoSemResultado[] {
  const limite = agora.getTime() - DIAS_SEM_RESULTADO * 86_400_000;
  return linhas
    .filter((l) => {
      if (l.status !== 'scheduled' || kickoffs.has(l.id)) return false;
      const inicio = Date.parse(l.scheduled_start_at);
      const fim = l.scheduled_end_at ? Date.parse(l.scheduled_end_at) : inicio + 3_600_000;
      return inicio >= limite && fim < agora.getTime();
    })
    .sort((a, b) => Date.parse(b.scheduled_start_at) - Date.parse(a.scheduled_start_at))
    .map((l) => ({
      id: l.id,
      titulo: l.title?.trim() || 'Reunião',
      cliente: l.cliente?.trim() || null,
      inicio: new Date(l.scheduled_start_at).toISOString(),
    }));
}

/** Quantos dias à frente o "sem executora" olha. */
export const DIAS_SEM_EXECUTORA = 60;

/**
 * Reuniões da casa Financeira que ainda vão acontecer, sem ninguém da equipe
 * convidado além de quem conduz. Da mais próxima para a mais distante.
 */
export function financeiraSemExecutora(
  linhas: LinhaParaPendencia[],
  daFinanceira: ReadonlySet<string>,
  comConvidado: ReadonlySet<string>,
  agora: Date,
): ReuniaoSemResultado[] {
  const limite = agora.getTime() + DIAS_SEM_EXECUTORA * 86_400_000;
  return linhas
    .filter((l) => {
      if (l.status !== 'scheduled' || !daFinanceira.has(l.id) || comConvidado.has(l.id))
        return false;
      const inicio = Date.parse(l.scheduled_start_at);
      return inicio >= agora.getTime() && inicio <= limite;
    })
    .sort((a, b) => Date.parse(a.scheduled_start_at) - Date.parse(b.scheduled_start_at))
    .map((l) => ({
      id: l.id,
      titulo: l.title?.trim() || 'Reunião',
      cliente: l.cliente?.trim() || null,
      inicio: new Date(l.scheduled_start_at).toISOString(),
    }));
}

/** Só a última semana, como o "sem resultado". */
export const DIAS_SEM_ETAPA = 7;

/**
 * Reuniões que já terminaram, com cliente da casa Financeira que ainda não tem
 * o KickOff Financeiro marcado, e sem etapa. Depois do KickOff, a reunião sem
 * etapa é acompanhamento (escolha normal, que não grava nada) e não cobra.
 * Canceladas e sessões de KickOff Impulsão ficam de fora. Da mais recente
 * para a mais antiga.
 */
export function financeiraSemEtapa(
  linhas: LinhaParaPendencia[],
  comEtapa: ReadonlySet<string>,
  kickoffs: ReadonlySet<string>,
  agora: Date,
  clientesComKickoff: ReadonlySet<string> = new Set(),
): ReuniaoSemResultado[] {
  const limite = agora.getTime() - DIAS_SEM_ETAPA * 86_400_000;
  return linhas
    .filter((l) => {
      if (l.status === 'canceled' || comEtapa.has(l.id) || kickoffs.has(l.id)) return false;
      if (l.tenant_id && clientesComKickoff.has(l.tenant_id)) return false;
      const inicio = Date.parse(l.scheduled_start_at);
      const fim = l.scheduled_end_at ? Date.parse(l.scheduled_end_at) : inicio + 3_600_000;
      return inicio >= limite && fim < agora.getTime();
    })
    .sort((a, b) => Date.parse(b.scheduled_start_at) - Date.parse(a.scheduled_start_at))
    .map((l) => ({
      id: l.id,
      titulo: l.title?.trim() || 'Reunião',
      cliente: l.cliente?.trim() || null,
      inicio: new Date(l.scheduled_start_at).toISOString(),
    }));
}
