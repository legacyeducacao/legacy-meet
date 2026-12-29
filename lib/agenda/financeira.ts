/**
 * Executoria Financeira na agenda (servidor).
 *
 * Quem é da equipe: o mesmo time do NPS (lib/nps/timeExecutoria): marcado como
 * executor financeiro no Plan, ou com o time escolhido no Meet (Admin > Usuários).
 * Toda a equipe vê as reuniões da Financeira (com etapa da casa); quem não foi
 * convidada vê só para ver.
 */
import { createAdminSupabase } from '@/lib/supabase/admin';
import { timeDoUsuario } from '@/lib/nps/timeExecutoria';

type Linha = {
  id: string;
  role: string | null;
  executor_financeiro: boolean | null;
  meet_user_profile:
    | { time_executoria: string | null }
    | { time_executoria: string | null }[]
    | null;
};

/** Ids de quem é da Executoria Financeira. Falha = conjunto vazio (a agenda abre igual). */
export async function equipeDaFinanceira(): Promise<Set<string>> {
  const admin = createAdminSupabase();
  const campos = 'id, role, executor_financeiro, meet_user_profile(time_executoria)';
  const [doPlan, doMeet] = await Promise.all([
    admin.from('users').select(campos).eq('executor_financeiro', true),
    admin.from('meet_user_profile').select('user_id').eq('time_executoria', 'financeira'),
  ]);
  const linhas = [...((doPlan.data ?? []) as unknown as Linha[])];
  const extras = ((doMeet.data ?? []) as Array<{ user_id: string }>)
    .map((p) => p.user_id)
    .filter((id) => !linhas.some((l) => l.id === id));
  if (extras.length) {
    const { data } = await admin.from('users').select(campos).in('id', extras);
    linhas.push(...((data ?? []) as unknown as Linha[]));
  }
  const out = new Set<string>();
  for (const l of linhas) {
    const p = Array.isArray(l.meet_user_profile) ? l.meet_user_profile[0] : l.meet_user_profile;
    if (
      timeDoUsuario({
        escolha: p?.time_executoria,
        role: l.role,
        executorFinanceiro: l.executor_financeiro,
      }) === 'financeira'
    )
      out.add(l.id);
  }
  return out;
}

/** Reuniões com etapa da casa Financeira (ids), para a agenda da equipe. */
export async function reunioesDaFinanceira(): Promise<string[]> {
  const { data, error } = await createAdminSupabase()
    .from('agenda_reuniao_etapa')
    .select('meeting_id')
    .eq('casa', 'financeira')
    .limit(5000);
  if (error) return [];
  return ((data ?? []) as Array<{ meeting_id: string }>).map((x) => x.meeting_id);
}
