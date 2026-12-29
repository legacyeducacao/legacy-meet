import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { autorizarEmpresaDaReuniao } from '@/lib/meetingTenantAccess';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { lerSetorReuniao, type SetorReuniao } from '@/lib/setorReuniao';
import { etapaDaCriacao, marcarEtapaNaCriacao } from '@/lib/agenda/etapas';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse('Não autorizado', { status: 401 });

  const body = (await req.json().catch(() => ({}))) as {
    sector?: SetorReuniao;
    title?: string;
    tenantId?: string;
    record?: boolean;
    transcribe?: boolean;
    /** Reunião de onboarding (Executoria): não vai para o ExecScore. */
    onboarding?: boolean;
    /** Reunião restrita: gravação só dos anfitriões e admins. */
    restrita?: boolean;
    /** Etapa da casa Financeira que a reunião cumpre (Executoria com a casa ligada). */
    etapa?: { casa: 'financeira'; etapaId: number } | null;
  };
  const sector = lerSetorReuniao(body.sector);
  // A empresa não vem só do corpo: equipe, setor e carteira são conferidos aqui.
  const acesso = await autorizarEmpresaDaReuniao(user, sector, body.tenantId);
  if (!acesso.ok) return new NextResponse(acesso.message, { status: acesso.status });
  const tenantId = acesso.tenantId;
  const title = (body.title ?? '').trim();
  if (!title) return new NextResponse('Título da reunião é obrigatório', { status: 400 });
  const etapa = etapaDaCriacao(body.etapa, sector);
  if (etapa === undefined) return new NextResponse('Etapa inválida', { status: 400 });

  const roomName = `meet_${crypto.randomUUID()}`;
  const now = new Date();
  const end = new Date(now.getTime() + 60 * 60 * 1000);

  const admin = createAdminSupabase();
  const { data: meeting, error } = await admin
    .from('meetings')
    .insert({
      tenant_id: tenantId,
      host_id: user.id,
      title,
      room_name: roomName,
      scheduled_start_at: now.toISOString(),
      scheduled_end_at: end.toISOString(),
      status: 'live',
      started_at: now.toISOString(),
      recording_enabled: body.record !== false,
      auto_transcribe: body.transcribe !== false,
    })
    .select('id')
    .single();
  if (error || !meeting) return new NextResponse('Falha ao criar reunião: ' + (error?.message ?? ''), { status: 500 });

  const { error: sectorError } = await admin
    .from('meet_meeting_sector')
    .insert({
      meeting_id: meeting.id,
      sector,
      onboarding: sector === 'executoria' && body.onboarding === true,
      restrita: body.restrita === true,
    });
  if (sectorError) {
    // não deixa reunião "fantasma" sem setor: desfaz a reunião e falha.
    await admin.from('meetings').delete().eq('id', meeting.id);
    return new NextResponse('Falha ao registrar o setor: ' + sectorError.message, { status: 500 });
  }

  const avisoEtapa = await marcarEtapaNaCriacao([meeting.id], etapa, user.id);
  return NextResponse.json({ roomName, ...(avisoEtapa ? { avisoEtapa } : {}) });
}
