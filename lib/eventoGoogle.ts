/**
 * Evento do Google Agenda de uma reunião que ficou sem ele (o Google falhou na
 * criação, que roda em segundo plano). Quando alguém é convidado para uma
 * reunião futura sem evento, o evento nasce aqui, com todos os envolvidos:
 * quem conduz, os outros anfitriões, a empresa (Executoria) e quem marcou pelo
 * link. Comercial e kickoff do Impulsão não têm evento no Google (ver
 * criarReunioes); quem chama já tira o kickoff.
 */
import { createCalendarEvent, deleteCalendarEvent } from '@/lib/calendar';
import { comNovaTentativa, descricaoDoEvento, emailsDaEmpresa } from '@/lib/meetingsCore';
import { createAdminSupabase } from '@/lib/supabase/admin';

/**
 * O que aconteceu com o convite do Google de quem entrou na reunião (resposta
 * do PATCH /api/meetings/[id]): enviado; sem_google (Comercial ou reunião que
 * já passou); falhou.
 */
export type ConviteGoogle = 'enviado' | 'sem_google' | 'falhou';

export type EventoGarantido =
  | { situacao: 'ja_tinha' | 'criado'; eventId: string }
  /** Reunião sem Google por regra (Comercial) ou que já passou / não está agendada. */
  | { situacao: 'sem_google' }
  | { situacao: 'falhou'; motivo: string };

type LinhaReuniao = {
  title: string;
  host_id: string | null;
  status: string;
  scheduled_start_at: string;
  scheduled_end_at: string | null;
  room_name: string;
  tenant_id: string | null;
};

export async function garantirEventoGoogle(
  meetingId: string,
  agora = new Date(),
): Promise<EventoGarantido> {
  const admin = createAdminSupabase();
  try {
    const [{ data: m }, { data: setor }] = await Promise.all([
      admin
        .from('meetings')
        .select(
          'title, host_id, status, scheduled_start_at, scheduled_end_at, room_name, tenant_id',
        )
        .eq('id', meetingId)
        .maybeSingle(),
      admin
        .from('meet_meeting_sector')
        .select('sector, calendar_event_id')
        .eq('meeting_id', meetingId)
        .maybeSingle(),
    ]);
    if (!m || !setor) return { situacao: 'sem_google' };
    const s = setor as { sector: string | null; calendar_event_id: string | null };
    if (s.calendar_event_id) return { situacao: 'ja_tinha', eventId: s.calendar_event_id };
    const r = m as LinhaReuniao;
    const fim = r.scheduled_end_at ?? r.scheduled_start_at;
    if (
      s.sector === 'comercial' ||
      r.status !== 'scheduled' ||
      Date.parse(fim) <= agora.getTime()
    ) {
      return { situacao: 'sem_google' };
    }

    // Quem conduz e os outros anfitriões.
    const { data: anfitrioes } = await admin
      .from('meet_meeting_hosts')
      .select('user_id')
      .eq('meeting_id', meetingId);
    const ids = [
      r.host_id,
      ...((anfitrioes ?? []) as { user_id: string }[]).map((h) => h.user_id),
    ].filter((x): x is string => !!x);
    const emails: string[] = [];
    if (ids.length) {
      const { data: pessoas } = await admin.from('users').select('email').in('id', ids);
      for (const p of (pessoas ?? []) as { email: string | null }[])
        if (p.email) emails.push(p.email);
    }
    // Quem marcou pelo link (a tabela pode não existir antes da migration).
    const { data: reservas, error: eReservas } = await admin
      .from('agenda_agendamento_reservas')
      .select('participante_email')
      .eq('meeting_id', meetingId);
    if (!eReservas) {
      for (const x of (reservas ?? []) as { participante_email: string | null }[]) {
        if (x.participante_email) emails.push(x.participante_email);
      }
    }
    if (s.sector === 'executoria' && r.tenant_id)
      emails.push(...(await emailsDaEmpresa(r.tenant_id)));

    const eventId = await comNovaTentativa(() =>
      createCalendarEvent({
        summary: r.title,
        description: descricaoDoEvento(r.room_name),
        startISO: new Date(r.scheduled_start_at).toISOString(),
        endISO: new Date(fim).toISOString(),
        attendees: emails,
      }),
    );
    if (!eventId) return { situacao: 'falhou', motivo: 'Sem convidados com e-mail' };

    // Grava só se ninguém gravou antes (a criação de segundo plano pode ter
    // terminado neste meio-tempo); se perdeu, apaga o próprio para não duplicar.
    const { data: gravado } = await admin
      .from('meet_meeting_sector')
      .update({ calendar_event_id: eventId })
      .eq('meeting_id', meetingId)
      .is('calendar_event_id', null)
      .select('meeting_id');
    if (!((gravado ?? []) as unknown[]).length) {
      await deleteCalendarEvent(eventId).catch(() => {});
      const { data: atual } = await admin
        .from('meet_meeting_sector')
        .select('calendar_event_id')
        .eq('meeting_id', meetingId)
        .maybeSingle();
      const outro = (atual as { calendar_event_id: string | null } | null)?.calendar_event_id;
      return outro
        ? { situacao: 'ja_tinha', eventId: outro }
        : { situacao: 'falhou', motivo: 'Evento não gravado' };
    }
    return { situacao: 'criado', eventId };
  } catch (e) {
    return { situacao: 'falhou', motivo: e instanceof Error ? e.message : String(e) };
  }
}
