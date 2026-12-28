import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { podeUsarAgendaNova } from '@/lib/agenda/servidor';
import { podeAlterarReuniao } from '@/lib/agenda/regras';
import { etapaValida, responsaveisDaCasaFinanceira } from '@/lib/agenda/etapas';

export const dynamic = 'force-dynamic';

type Linha = {
  id: string;
  host_id: string | null;
  tenant_id: string | null;
  meet_meeting_sector: { sector: string } | { sector: string }[] | null;
  meet_meeting_hosts: { user_id: string }[] | null;
};

/**
 * POST { casa: 'financeira', etapaId } marca a etapa da casa que a reunião
 * cumpre (ex.: KickOff Financeiro); { casa: null } desmarca. Vale para
 * reuniões passadas também: é assim que o KickOff feito fora do link chega ao
 * Plan. Pode: quem pode alterar a reunião e as responsáveis da casa Financeira
 * da empresa (executora e coordenadora).
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await getCurrentUser();
  if (!user || !(await podeUsarAgendaNova(user))) return new NextResponse('Não autorizado', { status: 403 });
  const b = ((await req.json().catch(() => null)) ?? {}) as { casa?: unknown; etapaId?: unknown };
  const etapa = etapaValida(b.casa, b.etapaId);
  if (etapa === undefined) return new NextResponse('Etapa inválida', { status: 400 });

  const admin = createAdminSupabase();
  const { data } = await admin
    .from('meetings')
    .select('id, host_id, tenant_id, meet_meeting_sector(sector), meet_meeting_hosts(user_id)')
    .eq('id', id)
    .maybeSingle();
  const m = data as Linha | null;
  if (!m) return new NextResponse('Reunião não encontrada', { status: 404 });
  const sec = Array.isArray(m.meet_meeting_sector) ? m.meet_meeting_sector[0] : m.meet_meeting_sector;
  if (sec?.sector !== 'executoria' || !m.tenant_id) {
    return new NextResponse('Só reuniões da Executoria com uma empresa cumprem etapa', { status: 400 });
  }
  const responsaveis = (await responsaveisDaCasaFinanceira([m.tenant_id])).get(m.tenant_id);
  if (!responsaveis) {
    return new NextResponse('A casa Financeira não está ligada para esta empresa no Plan', { status: 400 });
  }
  const pode =
    podeAlterarReuniao({
      userId: user.id,
      isAdmin: user.isAdmin,
      hostId: m.host_id,
      setor: sec.sector,
      coHostIds: (m.meet_meeting_hosts ?? []).map((h) => h.user_id),
    }) || responsaveis.has(user.id);
  if (!pode) return new NextResponse('Não autorizado', { status: 403 });

  const { error } = await admin.rpc('agenda_reuniao_definir_etapa', {
    p_meeting_id: id,
    p_casa: etapa?.casa ?? null,
    p_etapa_id: etapa?.etapaId ?? null,
    p_usuario: user.id,
  });
  if (error) {
    if (error.code === '22023') return new NextResponse(error.message, { status: 409 });
    if (error.code === 'P0002') return new NextResponse(error.message, { status: 404 });
    console.error('etapa da reunião:', error.message);
    return new NextResponse('Não deu para salvar a etapa. Tente de novo.', { status: 500 });
  }
  return NextResponse.json({ ok: true, etapa });
}
