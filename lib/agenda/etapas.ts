/**
 * Etapa da casa que uma reunião cumpre (integracoes/agendamento/002): o
 * KickOff Financeiro e a Reunião de rotinas e acordos da casa Financeira do
 * Legacy Plan. Quem agenda pelo link já leva a etapa; na agenda, a equipe marca
 * nas reuniões feitas de outro jeito. O Plan lê a etapa para concluir o card,
 * montar a linha do tempo e a esteira.
 *
 * Leitura tolerante: sem a tabela (migration pendente) ou sem as colunas das
 * casas no Plan, a agenda segue funcionando, só sem a etapa.
 */
import { createAdminSupabase } from '@/lib/supabase/admin';
import { ETAPAS_DE_REUNIAO, type EtapaDaReuniao } from './tipos';

/** Etapa de cada reunião pedida (as sem etapa ficam de fora). */
export async function etapasDasReunioes(
  ids: readonly string[],
): Promise<Map<string, EtapaDaReuniao>> {
  const out = new Map<string, EtapaDaReuniao>();
  const admin = createAdminSupabase();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await admin
      .from('agenda_reuniao_etapa')
      .select('meeting_id, casa, etapa_id')
      .in('meeting_id', ids.slice(i, i + 200));
    if (error) return out;
    for (const e of (data ?? []) as Array<{ meeting_id: string; casa: string; etapa_id: number }>) {
      if (e.casa === 'financeira')
        out.set(e.meeting_id, { casa: 'financeira', etapaId: e.etapa_id });
    }
  }
  return out;
}

/** Código do tipo de agendamento de cada reunião marcada pelo link (ex.: kickoff_legado_x7k2). */
export async function codigosDoAgendamento(ids: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const admin = createAdminSupabase();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await admin
      .from('agenda_agendamento_reservas')
      .select('meeting_id, agenda_agendamento_tipos(codigo)')
      .in('meeting_id', ids.slice(i, i + 200));
    if (error) return out;
    for (const r of (data ?? []) as unknown as Array<{
      meeting_id: string;
      agenda_agendamento_tipos: { codigo: string | null } | { codigo: string | null }[] | null;
    }>) {
      const t = Array.isArray(r.agenda_agendamento_tipos)
        ? r.agenda_agendamento_tipos[0]
        : r.agenda_agendamento_tipos;
      if (t?.codigo) out.set(r.meeting_id, t.codigo);
    }
  }
  return out;
}

/**
 * Empresas com a casa Financeira ligada no Plan, com quem responde por ela
 * (executora e coordenadora financeiras). Empresa fora do mapa = casa desligada.
 */
export async function responsaveisDaCasaFinanceira(
  tenantIds: readonly string[],
): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  const unicos = [...new Set(tenantIds.filter(Boolean))];
  const admin = createAdminSupabase();
  for (let i = 0; i < unicos.length; i += 200) {
    const { data, error } = await admin
      .from('client_tenants')
      .select('id, casa_financeira_ativa, executor_financeiro_id, coordenador_financeiro_id')
      .in('id', unicos.slice(i, i + 200));
    if (error) return out;
    for (const c of (data ?? []) as Array<{
      id: string;
      casa_financeira_ativa: boolean | null;
      executor_financeiro_id: string | null;
      coordenador_financeiro_id: string | null;
    }>) {
      if (!c.casa_financeira_ativa) continue;
      out.set(
        c.id,
        new Set(
          [c.executor_financeiro_id, c.coordenador_financeiro_id].filter((x): x is string => !!x),
        ),
      );
    }
  }
  return out;
}

/** A etapa pedida é uma das reuniões da casa? (nula = desmarcar) */
export function etapaValida(casa: unknown, etapaId: unknown): EtapaDaReuniao | null | undefined {
  if (casa === null) return null;
  const e = ETAPAS_DE_REUNIAO.find((x) => x.casa === casa && x.etapaId === etapaId);
  return e ? { casa: e.casa, etapaId: e.etapaId } : undefined;
}
