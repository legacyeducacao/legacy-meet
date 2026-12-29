import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { podeUsarAgendaNova } from '@/lib/agenda/servidor';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { sessoesDeKickoff } from '@/lib/kickoff/servidor';
import {
  DIAS_SEM_ETAPA,
  DIAS_SEM_EXECUTORA,
  DIAS_SEM_RESULTADO,
  financeiraSemEtapa,
  financeiraSemExecutora,
  reunioesSemResultado,
  type LinhaParaPendencia,
  type Pendencias,
} from '@/lib/agenda/pendencias';
import { acompanhamento } from '@/lib/agendamento/equipe';
import { resumir } from '@/lib/agendamento/acompanhamento';
import { podeVerAgendamentos } from '@/lib/agendamento/rota';
import { ehDaFinanceira } from '@/lib/agenda/financeira';
import { empresasComKickoffFinanceiro } from '@/lib/agenda/etapas';

export const dynamic = 'force-dynamic';

/**
 * GET: o "Para você agir" da coluna da agenda, sempre da própria pessoa (mesmo
 * para quem gerencia): reuniões dela sem resultado e os links que precisam dela.
 * Uma parte que falhar vem vazia; a outra continua.
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user || !user.isStaff || !(await podeUsarAgendaNova(user)))
    return new NextResponse('Não autorizado', { status: 403 });
  const agora = new Date();
  const [semResultado, links, semExecutora, semEtapa] = await Promise.all([
    semResultadoDe(user.id, agora).catch((e) => {
      console.error('agenda pendencias: reuniões sem resultado', e);
      return [];
    }),
    linksDe(user, agora).catch((e) => {
      console.error('agenda pendencias: links', e);
      return null;
    }),
    semExecutoraDe(user.id, agora).catch((e) => {
      console.error('agenda pendencias: sem executora', e);
      return [];
    }),
    semEtapaDe(user.id, agora).catch((e) => {
      console.error('agenda pendencias: sem etapa', e);
      return [];
    }),
  ]);
  return NextResponse.json({ semResultado, links, semExecutora, semEtapa } satisfies Pendencias);
}

/**
 * Executoria Financeira: reuniões da última semana que a pessoa conduziu com
 * cliente da casa Financeira e que ficaram sem etapa (não chegam ao Plan nem à
 * equipe). Para os demais, vazio.
 */
async function semEtapaDe(userId: string, agora: Date) {
  if (!(await ehDaFinanceira(userId))) return [];
  const admin = createAdminSupabase();
  const { data, error } = await admin
    .from('meetings')
    .select(
      'id, title, status, scheduled_start_at, scheduled_end_at, tenant_id, client_tenants!inner(name, casa_financeira_ativa), meet_meeting_sector!inner(sector)',
    )
    .eq('host_id', userId)
    .neq('status', 'canceled')
    .eq('client_tenants.casa_financeira_ativa', true)
    .eq('meet_meeting_sector.sector', 'executoria')
    .gte('scheduled_start_at', new Date(agora.getTime() - DIAS_SEM_ETAPA * 86_400_000).toISOString())
    .lt('scheduled_start_at', agora.toISOString())
    .limit(200);
  if (error) throw new Error(error.message);
  type Linha = Omit<LinhaParaPendencia, 'cliente'> & {
    client_tenants: { name: string | null } | { name: string | null }[] | null;
  };
  const linhas = (data ?? []) as unknown as Linha[];
  if (!linhas.length) return [];
  const ids = linhas.map((l) => l.id);
  const [{ data: etapas, error: eEtapas }, kickoffs, clientesComKickoff] = await Promise.all([
    admin.from('agenda_reuniao_etapa').select('meeting_id').in('meeting_id', ids),
    sessoesDeKickoff(ids),
    empresasComKickoffFinanceiro(),
  ]);
  if (eEtapas) throw new Error(eEtapas.message);
  return financeiraSemEtapa(
    linhas.map((l) => {
      const t = Array.isArray(l.client_tenants) ? l.client_tenants[0] : l.client_tenants;
      return { ...l, cliente: t?.name ?? null };
    }),
    new Set(((etapas ?? []) as Array<{ meeting_id: string }>).map((e) => e.meeting_id)),
    new Set(kickoffs.keys()),
    agora,
    clientesComKickoff,
  );
}

async function semResultadoDe(userId: string, agora: Date) {
  const admin = createAdminSupabase();
  const de = new Date(agora.getTime() - DIAS_SEM_RESULTADO * 86_400_000).toISOString();
  const campos = 'id, title, status, scheduled_start_at, scheduled_end_at, client_tenants(name)';
  const base = (select: string) =>
    admin
      .from('meetings')
      .select(select)
      .eq('status', 'scheduled')
      .gte('scheduled_start_at', de)
      .lt('scheduled_start_at', agora.toISOString())
      .limit(200);
  // As que a pessoa conduz e, filtradas no banco pelo período, as em que foi convidada.
  const [donas, coAnfitria] = await Promise.all([
    base(campos).eq('host_id', userId),
    base(`${campos}, meet_meeting_hosts!inner(user_id)`).eq('meet_meeting_hosts.user_id', userId),
  ]);
  if (donas.error) throw new Error(donas.error.message);
  if (coAnfitria.error) throw new Error(coAnfitria.error.message);
  const vistas = new Map<string, LinhaParaPendencia>();
  for (const r of [...(donas.data ?? []), ...(coAnfitria.data ?? [])] as unknown as Array<
    Omit<LinhaParaPendencia, 'cliente'> & {
      client_tenants: { name: string | null } | { name: string | null }[] | null;
    }
  >) {
    const t = Array.isArray(r.client_tenants) ? r.client_tenants[0] : r.client_tenants;
    vistas.set(r.id, { ...r, cliente: t?.name ?? null });
  }
  const linhas = [...vistas.values()];
  const kickoffs = await sessoesDeKickoff(linhas.map((l) => l.id));
  return reunioesSemResultado(linhas, new Set(kickoffs.keys()), agora);
}

/** Próximas reuniões da Financeira que a pessoa conduz, sem executora convidada. */
async function semExecutoraDe(userId: string, agora: Date) {
  const admin = createAdminSupabase();
  const { data, error } = await admin
    .from('meetings')
    .select(
      'id, title, status, scheduled_start_at, scheduled_end_at, client_tenants(name), meet_meeting_hosts(user_id)',
    )
    .eq('host_id', userId)
    .eq('status', 'scheduled')
    .gte('scheduled_start_at', agora.toISOString())
    .lt(
      'scheduled_start_at',
      new Date(agora.getTime() + DIAS_SEM_EXECUTORA * 86_400_000).toISOString(),
    )
    .limit(200);
  if (error) throw new Error(error.message);
  type Linha = Omit<LinhaParaPendencia, 'cliente'> & {
    client_tenants: { name: string | null } | { name: string | null }[] | null;
    meet_meeting_hosts: Array<{ user_id: string }> | null;
  };
  const linhas = (data ?? []) as unknown as Linha[];
  if (!linhas.length) return [];
  const { data: etapas } = await admin
    .from('agenda_reuniao_etapa')
    .select('meeting_id')
    .eq('casa', 'financeira')
    .in(
      'meeting_id',
      linhas.map((l) => l.id),
    );
  const daFinanceira = new Set(
    ((etapas ?? []) as Array<{ meeting_id: string }>).map((e) => e.meeting_id),
  );
  const comConvidado = new Set(
    linhas
      .filter((l) => (l.meet_meeting_hosts ?? []).some((h) => h.user_id !== userId))
      .map((l) => l.id),
  );
  return financeiraSemExecutora(
    linhas.map((l) => {
      const t = Array.isArray(l.client_tenants) ? l.client_tenants[0] : l.client_tenants;
      return { ...l, cliente: t?.name ?? null };
    }),
    daFinanceira,
    comConvidado,
    agora,
  );
}

async function linksDe(user: NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>, agora: Date) {
  if (!(await podeVerAgendamentos(user))) return null;
  // Só os da pessoa, mesmo para quem gerencia: é o "para você".
  const r = await acompanhamento(user, user.id);
  if (!r.ok) return null;
  return resumir(r.dados, agora).atencao;
}
