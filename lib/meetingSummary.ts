/**
 * Resumo da reunião da Executoria: gerado pela IA quando a transcrição fica
 * pronta (o worker avisa o app) ou pelo botão na gravação. Guardado em
 * `resumos/<sala>.json` no MinIO, um por reunião (todas as partes juntas).
 * Serve de base para a próxima reunião com o mesmo cliente.
 */
import { createAdminSupabase } from '@/lib/supabase/admin';
import { getManifest, getObjectText, listJsonKeys, readJson, writeJson } from '@/lib/recordings';
import { joinTranscriptParts } from '@/lib/execscore';
import { llmEnabled, llmJson } from '@/lib/llm';
import {
  buildSummaryPrompt,
  isEmptyResumo,
  normalizeResumo,
  RESUMO_SCHEMA,
  type MeetingSummary,
} from '@/lib/meetingSummaryCore';
import { MedicaoDaAcao } from '@/worker/lib/nextrace/enviar';
import { novaAcao } from '@/worker/lib/nextrace/medicao';
import { DESFECHOS, defeitosDoResumo } from '@/worker/lib/nextrace/qualidade';

const MODEL = process.env.MEETING_SUMMARY_MODEL ?? 'gemini-2.5-flash';
export const summaryKey = (roomName: string) => `resumos/${roomName}.json`;

export function summaryEnabled(): boolean {
  return llmEnabled() && process.env.MEETING_SUMMARY_DISABLED !== '1';
}

export async function getSummary(roomName: string): Promise<MeetingSummary | null> {
  return readJson<MeetingSummary>(summaryKey(roomName));
}

type MeetingInfo = {
  meetingId: string;
  tenantId: string | null;
  title: string | null;
  clientName: string | null;
  executorName: string | null;
  /** Id do anfitrião (`meetings.host_id`): a pessoa na medição do Nextrace. */
  hostId: string | null;
  startedAt: string | null;
  onboarding: boolean;
  sector: string | null;
};

function pick<T>(v: T | T[] | null | undefined): T | null {
  return Array.isArray(v) ? (v[0] ?? null) : (v ?? null);
}

export async function getMeetingInfo(by: { roomName: string } | { meetingId: string }): Promise<MeetingInfo | null> {
  const admin = createAdminSupabase();
  let q = admin
    .from('meetings')
    .select(
      'id, tenant_id, title, host_id, started_at, scheduled_start_at, users:host_id(name), client_tenants:tenant_id(name), meet_meeting_sector(sector, onboarding)',
    );
  q = 'roomName' in by ? q.eq('room_name', by.roomName) : q.eq('id', by.meetingId);
  const { data: m } = await q.maybeSingle();
  if (!m) return null;
  const sec = pick(m.meet_meeting_sector as { sector?: string; onboarding?: boolean } | null);
  return {
    meetingId: m.id,
    tenantId: m.tenant_id ?? null,
    title: m.title?.trim() || null,
    clientName: pick(m.client_tenants as { name?: string | null } | null)?.name?.trim() || null,
    executorName: pick(m.users as { name?: string | null } | null)?.name?.trim() || null,
    hostId: (m.host_id as string | null) ?? null,
    startedAt: m.started_at ?? m.scheduled_start_at ?? null,
    onboarding: sec?.onboarding === true,
    sector: sec?.sector ?? null,
  };
}

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : null;

/**
 * Resumo mais recente de uma reunião da Executoria com o mesmo cliente,
 * anterior a `beforeIso`. Ignora a própria sala.
 *
 * Reunião restrita só entra se `podeVerRestrita` disser que quem vai ler é
 * anfitrião dela ou admin. Sem a função, ela nunca entra (o resumo de outra
 * reunião é lido por quem vê aquela, não por quem via a restrita).
 */
export async function findPreviousSummary(
  tenantId: string,
  beforeIso: string,
  excludeRoom?: string,
  podeVerRestrita?: (anterior: { hostId: string | null; coHostIds: string[] }) => boolean,
): Promise<MeetingSummary | null> {
  const { data } = await createAdminSupabase()
    .from('meetings')
    .select('room_name, started_at, host_id, meet_meeting_sector!inner(sector, restrita), meet_meeting_hosts(user_id)')
    .eq('tenant_id', tenantId)
    .eq('meet_meeting_sector.sector', 'executoria')
    .in('status', ['ended', 'live'])
    .not('started_at', 'is', null)
    .lt('started_at', beforeIso)
    .order('started_at', { ascending: false })
    .limit(8);
  type Linha = {
    room_name: string;
    host_id: string | null;
    meet_meeting_sector?: { restrita?: boolean | null } | { restrita?: boolean | null }[] | null;
    meet_meeting_hosts?: { user_id: string }[] | null;
  };
  for (const m of (data ?? []) as unknown as Linha[]) {
    if (!m.room_name || m.room_name === excludeRoom) continue;
    const sec = Array.isArray(m.meet_meeting_sector) ? m.meet_meeting_sector[0] : m.meet_meeting_sector;
    if (sec?.restrita) {
      const anterior = { hostId: m.host_id, coHostIds: (m.meet_meeting_hosts ?? []).map((h) => h.user_id) };
      if (!podeVerRestrita?.(anterior)) continue;
    }
    const s = await getSummary(m.room_name);
    if (s) return s;
  }
  return null;
}

let methodologyCache: { at: number; text: string | null } | null = null;

/** Prompt ativo do ExecScore (metodologia do Executor Legacy), com cache de 10 min. */
async function getMethodology(): Promise<string | null> {
  if (methodologyCache && Date.now() - methodologyCache.at < 10 * 60_000) return methodologyCache.text;
  const { data } = await createAdminSupabase()
    .schema('execscore')
    .from('prompt_versions')
    .select('content')
    .eq('is_active', true)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  const text = (data?.content as string | undefined)?.trim() || null;
  methodologyCache = { at: Date.now(), text };
  return text;
}

async function loadRoomTranscript(roomName: string): Promise<{ text: string; ids: string[] }> {
  const keys = await listJsonKeys(`manifests/${roomName}__`);
  const parts: Array<{ createdAt: string; text: string; id: string }> = [];
  for (const key of keys) {
    const id = key.slice('manifests/'.length, -'.json'.length);
    const m = await getManifest(id);
    if (!m || m.transcriptionStatus !== 'complete' || !m.transcriptTxtKey) continue;
    const text = (await getObjectText(m.transcriptTxtKey)) ?? '';
    if (text.trim()) parts.push({ createdAt: m.createdAt, text, id });
  }
  parts.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return { text: joinTranscriptParts(parts), ids: parts.map((p) => p.id) };
}

export type SummaryResult =
  | { status: 'gerado'; summary: MeetingSummary }
  | { status: 'ignorado'; motivo: string };

const running = new Map<string, Promise<SummaryResult>>();

/**
 * De onde veio o pedido do resumo: vira a tag `origem:` no Nextrace.
 * - `resumo-automatico`: o worker avisou que a transcrição ficou pronta;
 * - `resumo-pelo-botao`: alguém clicou em "Gerar resumo" na gravação.
 */
export type OrigemDoResumo = 'resumo-automatico' | 'resumo-pelo-botao';

/** Gera (ou refaz) o resumo da reunião. Duas chamadas juntas para a mesma sala viram uma. */
export function generateSummary(
  roomName: string,
  origem: OrigemDoResumo = 'resumo-automatico',
): Promise<SummaryResult> {
  const cur = running.get(roomName);
  if (cur) return cur;
  const p = doGenerate(roomName, origem).finally(() => running.delete(roomName));
  running.set(roomName, p);
  return p;
}

async function doGenerate(roomName: string, origem: OrigemDoResumo): Promise<SummaryResult> {
  if (!summaryEnabled()) return { status: 'ignorado', motivo: 'resumo desligado (sem chave da IA)' };
  const info = await getMeetingInfo({ roomName });
  if (!info) return { status: 'ignorado', motivo: 'reunião não encontrada' };
  if (info.sector !== 'executoria') return { status: 'ignorado', motivo: 'só reuniões da Executoria têm resumo' };

  const { text, ids } = await loadRoomTranscript(roomName);
  if (text.trim().length < 200) return { status: 'ignorado', motivo: 'transcrição vazia ou curta demais' };

  const [previous, methodology] = await Promise.all([
    info.tenantId && info.startedAt
      ? findPreviousSummary(info.tenantId, info.startedAt, roomName).catch(() => null)
      : Promise.resolve(null),
    getMethodology().catch(() => null),
  ]);

  const meetingDate = fmtDate(info.startedAt);
  const prompt = buildSummaryPrompt({
    transcript: text,
    title: info.title,
    clientName: info.clientName,
    executorName: info.executorName,
    meetingDate,
    onboarding: info.onboarding,
    previous,
    methodology,
  });
  // Nextrace: um trace por resumo, com cada tentativa de chamada, a conferência e o desfecho.
  const medicao = new MedicaoDaAcao(
    novaAcao('resumo-da-reuniao', origem, {
      sala: roomName,
      anfitriaoId: info.hostId,
      anfitriao: info.executorName,
      cliente: info.clientName,
      setor: info.sector,
    }),
  );
  const pedido = {
    modelo: MODEL,
    provedor: 'assemblyai' as const,
    prompt,
    parametros: { temperature: 0.2, max_tokens: 8000, response_format: 'json_schema' },
  };
  let raw: unknown;
  try {
    raw = await llmJson<unknown>({
      prompt,
      schema: RESUMO_SCHEMA,
      schemaName: 'resumo_reuniao',
      model: MODEL,
      aoTerminar: (t) => medicao.chat('resumo', pedido, t),
    });
  } catch (e) {
    void medicao.enviar({ valor: DESFECHOS.erro, motivo: 'A IA não devolveu o resumo' });
    throw e;
  }
  const resumo = normalizeResumo(raw);
  const vazio = isEmptyResumo(resumo);
  medicao.conferencia('o resumo', new Date(), defeitosDoResumo(raw, resumo, vazio));
  if (vazio) {
    void medicao.enviar({ valor: DESFECHOS.naoEntregou, motivo: 'A IA devolveu um resumo vazio' });
    throw new Error('a IA devolveu um resumo vazio');
  }

  const summary: MeetingSummary = {
    version: 1,
    roomName,
    meetingId: info.meetingId,
    recordingIds: ids,
    title: info.title,
    clientName: info.clientName,
    executorName: info.executorName,
    meetingDate,
    onboarding: info.onboarding,
    generatedAt: new Date().toISOString(),
    model: MODEL,
    ...resumo,
  };
  try {
    await writeJson(summaryKey(roomName), summary);
  } catch (e) {
    void medicao.enviar({ valor: DESFECHOS.erro, motivo: 'O resumo pronto não foi salvo' });
    throw e;
  }
  void medicao.enviar({ valor: DESFECHOS.entregou, motivo: 'O resumo ficou pronto' });
  console.log(`resumo: ${roomName} gerado (${ids.length} parte(s), ${text.length} caracteres)`);
  return { status: 'gerado', summary };
}
