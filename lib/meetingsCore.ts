/**
 * Criação de reuniões agendadas (uma ou uma série), usada pela Agenda atual
 * (/api/meetings/schedule) e pela agenda nova (/api/agenda/eventos). Cada
 * ocorrência é uma linha em public.meetings com sala própria, setor,
 * anfitriões adicionais e convite no Google Agenda (em segundo plano).
 */
import { emSegundoPlano } from '@/lib/segundoPlano';
import type { SetorReuniao } from '@/lib/setorReuniao';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { createCalendarEvent, deleteCalendarEvent } from '@/lib/calendar';

export interface MembroEquipe {
  id: string;
  email?: string | null;
}

export interface CriarReunioesInput {
  /** Anfitrião (executor) das reuniões. */
  hostId: string;
  /** E-mail do anfitrião (recebe o convite). */
  hostEmail?: string | null;
  sector: SetorReuniao;
  tenantId: string;
  title: string;
  ocorrencias: Array<{ inicio: Date; fim: Date }>;
  record: boolean;
  transcribe: boolean;
  onboarding: boolean;
  /** Reunião restrita: gravação só dos anfitriões e admins. Padrão: false. */
  restrita?: boolean;
  /** Já normalizados (só equipe, sem o anfitrião). */
  coHostIds: string[];
  team: MembroEquipe[];
  guestEmails: string[];
  /** Texto gravado em meetings.recurrence_rule quando há mais de uma. */
  recurrenceRule: string | null;
  /** Continua uma série existente (estender a agenda de um grupo). */
  recurrenceParentId?: string | null;
  /** Título por ocorrência (ex.: "Impulsão · Grupo Terça · F1"). */
  titulos?: string[];
  /**
   * false = sem evento nem convite no Google Agenda (ex.: kickoff do Impulsão). Padrão: true.
   * Reunião do Comercial nunca cria (ticket de 18/11/2026: duplicava as tarefas do CRM).
   */
  googleAgenda?: boolean;
}

/**
 * Quem da empresa cliente recebe o convite do Google: o e-mail da empresa ou,
 * sem ele, os usuários CLIENT dela.
 */
export async function emailsDaEmpresa(tenantId: string): Promise<string[]> {
  const admin = createAdminSupabase();
  const { data: tenant } = await admin.from('client_tenants').select('email').eq('id', tenantId).maybeSingle();
  if (tenant?.email) return [tenant.email as string];
  const { data: clientUsers } = await admin.from('users').select('email').eq('tenant_id', tenantId).eq('role', 'CLIENT');
  return ((clientUsers ?? []) as { email: string | null }[]).map((u) => u.email ?? '').filter(Boolean);
}

/**
 * Uma segunda tentativa quando o Google recusa por limite de uso (429): aí o
 * evento com certeza não foi criado. Num 5xx ele pode ter sido criado mesmo
 * assim, e repetir mandaria o convite duas vezes; por isso não se repete.
 */
export async function comNovaTentativa<T>(fn: () => Promise<T>, esperaMs = 3000): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const status = Number(/_failed (\d{3})/.exec(e instanceof Error ? e.message : '')?.[1]);
    if (status !== 429) throw e;
    await new Promise((r) => setTimeout(r, esperaMs));
    return fn();
  }
}

/** Descrição do evento do Google, com o link da sala. */
export function descricaoDoEvento(roomName: string): string {
  const base = (process.env.APP_BASE_URL || '').replace(/\/$/, '');
  return base ? `Reunião Legacy Meet.\nLink: ${base}/rooms/${roomName}` : 'Reunião Legacy Meet.';
}

export type CriarReunioesResult =
  | { ok: true; ids: string[]; roomNames: string[] }
  | { ok: false; status: number; message: string };

export async function criarReunioes(i: CriarReunioesInput): Promise<CriarReunioesResult> {
  if (!i.ocorrencias.length) return { ok: false, status: 400, message: 'Nenhuma ocorrência para criar' };
  const ids = i.ocorrencias.map(() => crypto.randomUUID());
  const roomNames = i.ocorrencias.map(() => `meet_${crypto.randomUUID()}`);
  const isSeries = i.ocorrencias.length > 1 || !!i.recurrenceParentId;
  const parent = i.recurrenceParentId ?? ids[0];
  const tituloDe = (k: number) => i.titulos?.[k]?.trim() || i.title;

  const rows = i.ocorrencias.map((occ, k) => ({
    id: ids[k],
    tenant_id: i.tenantId,
    host_id: i.hostId,
    title: tituloDe(k),
    room_name: roomNames[k],
    scheduled_start_at: occ.inicio.toISOString(),
    scheduled_end_at: occ.fim.toISOString(),
    status: 'scheduled',
    recording_enabled: i.record,
    auto_transcribe: i.transcribe,
    recurrence_parent_id: isSeries ? parent : null,
    recurrence_rule: isSeries ? i.recurrenceRule : null,
  }));

  const admin = createAdminSupabase();
  const { error } = await admin.from('meetings').insert(rows);
  if (error) return { ok: false, status: 500, message: 'Falha ao agendar: ' + error.message };

  const { error: sectorError } = await admin.from('meet_meeting_sector').insert(
    ids.map((meetingId) => ({
      meeting_id: meetingId,
      sector: i.sector,
      onboarding: i.sector === 'executoria' && i.onboarding,
      restrita: i.restrita === true,
    })),
  );
  if (sectorError) {
    // não deixa reuniões "fantasma" sem setor: desfaz tudo e falha.
    await admin.from('meetings').delete().in('id', ids);
    return { ok: false, status: 500, message: 'Falha ao registrar o setor: ' + sectorError.message };
  }

  if (i.coHostIds.length) {
    const { error: hostsError } = await admin
      .from('meet_meeting_hosts')
      .insert(ids.flatMap((meetingId) => i.coHostIds.map((userId) => ({ meeting_id: meetingId, user_id: userId }))));
    if (hostsError) {
      await admin.from('meetings').delete().in('id', ids);
      return { ok: false, status: 500, message: 'Falha ao registrar os anfitriões: ' + hostsError.message };
    }
  }

  // Sem Google Agenda (kickoff do Impulsão): nem evento, nem convite, nem
  // leitura do e-mail da empresa para convidar.
  // Comercial: o compromisso já nasce como tarefa no CRM (Pipedrive); o evento
  // do Google duplicava. Executoria e as demais seguem com o Google Agenda.
  if (i.googleAgenda === false || i.sector === 'comercial') return { ok: true, ids, roomNames };

  // Google Agenda: um evento por ocorrência (com o link daquela sala), criados
  // em SEGUNDO PLANO: uma série de 52 não pode travar a resposta. Erros são
  // por ocorrência e não fatais (a reunião continua agendada sem o evento).
  const attendees: string[] = [];
  try {
    if (i.hostEmail) attendees.push(i.hostEmail);
    for (const m of i.team) if (i.coHostIds.includes(m.id) && m.email) attendees.push(m.email);
    attendees.push(...i.guestEmails);
    if (i.sector === 'executoria') attendees.push(...(await emailsDaEmpresa(i.tenantId)));
  } catch (e) {
    console.error('[reunioes] falha ao resolver convidados do Calendar:', e);
  }

  if (attendees.length > 0) {
    emSegundoPlano(async () => {
      for (let k = 0; k < i.ocorrencias.length; k++) {
        try {
          // A série pode ter sido cancelada/editada nos segundos entre a
          // resposta e este loop: só cria o convite se ainda estiver agendada.
          const { data: current } = await admin
            .from('meetings')
            .select('status, scheduled_start_at, scheduled_end_at')
            .eq('id', ids[k])
            .maybeSingle();
          if (!current || current.status !== 'scheduled') continue;
          const eventId = await comNovaTentativa(() => createCalendarEvent({
            summary: tituloDe(k),
            description: descricaoDoEvento(roomNames[k]),
            startISO: new Date(current.scheduled_start_at as string).toISOString(),
            endISO: new Date(current.scheduled_end_at as string).toISOString(),
            attendees,
          }));
          if (eventId) {
            // Só se ninguém salvou antes (ex.: convidar alguém enquanto a série
            // ainda está sendo criada já criou o evento): aí o nosso sobra e sai.
            const { data: salvo } = await admin
              .from('meet_meeting_sector')
              .update({ calendar_event_id: eventId })
              .eq('meeting_id', ids[k])
              .is('calendar_event_id', null)
              .select('meeting_id');
            if (!salvo?.length) await deleteCalendarEvent(eventId).catch(() => {});
          }
        } catch (e) {
          console.error(`[reunioes] falha no evento do Calendar (ocorrência ${k + 1}):`, e);
        }
      }
    });
  }

  return { ok: true, ids, roomNames };
}
