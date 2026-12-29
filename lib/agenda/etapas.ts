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

/** KickOff Financeiro: etapa que acontece uma vez (numa série, só a primeira reunião cumpre). */
export const ETAPA_KICKOFF_FINANCEIRO = 1;

/**
 * Etapa pedida ao criar a reunião: null = nenhuma; undefined = inválida (a
 * rota recusa antes de criar). Só a Executoria cumpre etapa.
 */
export function etapaDaCriacao(bruta: unknown, setor: string): EtapaDaReuniao | null | undefined {
  if (bruta === undefined || bruta === null) return null;
  const b = bruta as { casa?: unknown; etapaId?: unknown };
  const e = etapaValida(b.casa, b.etapaId);
  if (!e) return undefined;
  return setor === 'executoria' ? e : undefined;
}

/** Quais reuniões recebem a etapa: o KickOff só na primeira; as demais etapas, em todas. */
export function reunioesQueCumprem(ids: readonly string[], etapa: EtapaDaReuniao): string[] {
  return etapa.etapaId === ETAPA_KICKOFF_FINANCEIRO ? ids.slice(0, 1) : [...ids];
}

/**
 * Marca a etapa nas reuniões recém-criadas. Não desfaz a criação se falhar
 * (ex.: a casa Financeira não está ligada no Plan): devolve o aviso para a tela.
 */
export async function marcarEtapaNaCriacao(
  ids: readonly string[],
  etapa: EtapaDaReuniao | null,
  userId: string,
): Promise<string | null> {
  if (!etapa) return null;
  const admin = createAdminSupabase();
  for (const id of reunioesQueCumprem(ids, etapa)) {
    const { error } = await admin.rpc('agenda_reuniao_definir_etapa', {
      p_meeting_id: id,
      p_casa: etapa.casa,
      p_etapa_id: etapa.etapaId,
      p_usuario: userId,
    });
    if (error) {
      console.error('agenda: etapa na criação', error.message);
      return error.code === '22023'
        ? `Reunião criada, mas a etapa não foi marcada: ${error.message}`
        : 'Reunião criada, mas a etapa não foi marcada. Marque pelo cartão da reunião na agenda.';
    }
  }
  return null;
}

/** Empresas com uma reunião (não cancelada) que cumpre o KickOff Financeiro. */
export async function empresasComKickoffFinanceiro(): Promise<Set<string>> {
  const { data, error } = await createAdminSupabase()
    .from('agenda_reuniao_etapa')
    .select('meetings!inner(tenant_id, status)')
    .eq('casa', 'financeira')
    .eq('etapa_id', ETAPA_KICKOFF_FINANCEIRO)
    .neq('meetings.status', 'canceled');
  if (error) throw new Error(error.message);
  const out = new Set<string>();
  for (const r of (data ?? []) as unknown as Array<{ meetings: { tenant_id: string | null } | { tenant_id: string | null }[] | null }>) {
    const m = Array.isArray(r.meetings) ? r.meetings[0] : r.meetings;
    if (m?.tenant_id) out.add(m.tenant_id);
  }
  return out;
}
