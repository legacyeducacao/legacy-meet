import { NextResponse } from 'next/server';
import { canAccessRecording, deleteRecording, getManifest, getRoomOwners } from '@/lib/recordings';
import { getCurrentUser } from '@/lib/auth';
import { podeMudarRestrita } from '@/lib/acessoGravacoes';
import { createAdminSupabase } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await getCurrentUser();
  if (!(await canAccessRecording(id, user))) {
    return new NextResponse('Não encontrado', { status: 404 });
  }
  const manifest = await getManifest(id);
  if (!manifest) {
    return new NextResponse('Gravação não encontrada', { status: 404 });
  }
  // Título cadastrado da reunião (agenda/ao iniciar) tem prioridade sobre o do manifesto.
  const roomName = id.split('__')[0];
  const owner = (await getRoomOwners([roomName])).get(roomName);
  return NextResponse.json({ ...manifest, title: owner?.title ?? manifest.title });
}

/**
 * PATCH { restrita }: liga ou desliga "Reunião restrita" depois da reunião
 * (vale para a reunião desta gravação). Só o dono da reunião ou um admin.
 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await getCurrentUser();
  if (!user) return new NextResponse('Não autorizado', { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { restrita?: unknown };
  if (typeof body.restrita !== 'boolean')
    return new NextResponse('Informe restrita (true ou false)', { status: 400 });
  const roomName = id.split('__')[0];
  const owner = (await getRoomOwners([roomName])).get(roomName);
  if (!owner) return new NextResponse('Reunião não encontrada', { status: 404 });
  if (!podeMudarRestrita(user, owner))
    return new NextResponse('Só o dono da reunião ou um admin muda isso', { status: 403 });
  const { data, error } = await createAdminSupabase()
    .from('meet_meeting_sector')
    .update({ restrita: body.restrita })
    .eq('meeting_id', owner.meetingId)
    .select('meeting_id');
  if (error) return new NextResponse('Falha ao salvar: ' + error.message, { status: 500 });
  // Reunião sem linha de setor (antiga ou criada pelo CRM): nada foi salvo.
  if (!data?.length)
    return new NextResponse('Esta reunião não tem setor registrado: não dá para restringir', {
      status: 409,
    });
  return NextResponse.json({ ok: true, restrita: body.restrita });
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await getCurrentUser();
  if (!user) return new NextResponse('Não encontrado', { status: 404 });
  // Excluir é restrito ao DONO ou admin — comercial vê todas as reuniões do
  // comercial, mas não pode apagar a de um colega.
  const roomName = id.split('__')[0];
  const owner = (await getRoomOwners([roomName])).get(roomName);
  const canDelete = user.isAdmin || (!!owner && owner.hostId === user.id);
  if (!canDelete) return new NextResponse('Não autorizado', { status: 403 });
  try {
    await deleteRecording(id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return new NextResponse(e instanceof Error ? e.message : 'erro ao excluir', { status: 500 });
  }
}
