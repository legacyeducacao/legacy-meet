import { NextResponse } from 'next/server';
import { getCurrentUser, canSeeNps } from '@/lib/auth';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { timeDoUsuario } from '@/lib/nps/timeExecutoria';

export const dynamic = 'force-dynamic';

const PAGINA = 1000;
/** Trava de segurança contra laço sem fim (50 mil respostas). */
const LIMITE = 50_000;

// PostgREST embeds podem vir como objeto ou array de 1 — normaliza.
function one<T>(x: T | T[] | null | undefined): T | null {
  if (Array.isArray(x)) return x[0] ?? null;
  return x ?? null;
}

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return new NextResponse('Não autorizado', { status: 401 });
  if (!canSeeNps(user)) return new NextResponse('Sem acesso ao NPS', { status: 403 });

  const admin = createAdminSupabase();
  // O banco devolve no máximo 1.000 linhas por consulta: busca em páginas para
  // não sumir com as notas mais antigas quando passar disso.
  const data: any[] = [];
  for (let de = 0; ; de += PAGINA) {
    let q = admin
      .from('meet_nps_responses')
      .select(
        'id, meeting_id, host_id, score, comment, respondent_name, created_at, meetings:meeting_id(title, client_tenants:tenant_id(name)), users:host_id(name, role, executor_financeiro, meet_user_profile(*))',
      )
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(de, de + PAGINA - 1);
    if (!user.isAdmin) q = q.eq('host_id', user.id);
    const { data: pagina, error } = await q;
    if (error) return new NextResponse('Erro ao buscar NPS: ' + error.message, { status: 500 });
    data.push(...(pagina ?? []));
    if (!pagina || pagina.length < PAGINA || de >= LIMITE) break;
  }

  const responses = data.map((r) => {
    const meeting = one<{ title?: string | null; client_tenants?: { name?: string | null } | { name?: string | null }[] | null }>(r.meetings);
    const client = one<{ name?: string | null }>(meeting?.client_tenants);
    const host = one<{
      name?: string | null;
      role?: string | null;
      executor_financeiro?: boolean | null;
      meet_user_profile?: { time_executoria?: string | null } | { time_executoria?: string | null }[] | null;
    }>(r.users);
    return {
      id: r.id as string,
      meetingId: r.meeting_id as string | null,
      title: (meeting?.title as string | null) ?? null,
      clientName: (client?.name as string | null) ?? null,
      createdAt: r.created_at as string,
      score: r.score as number,
      comment: (r.comment as string) ?? null,
      respondentName: (r.respondent_name as string) ?? null,
      hostName: (host?.name as string | null) ?? null,
      hostId: r.host_id as string | null,
      // Time de quem conduziu (NPS por time). meet_user_profile(*): a coluna
      // time_executoria pode não existir ainda; pedir pelo nome derrubaria a lista.
      hostTeam: host
        ? timeDoUsuario({
            escolha: one<{ time_executoria?: string | null }>(host.meet_user_profile)?.time_executoria,
            role: host.role,
            executorFinanceiro: host.executor_financeiro,
          })
        : null,
    };
  });
  return NextResponse.json({ responses });
}
