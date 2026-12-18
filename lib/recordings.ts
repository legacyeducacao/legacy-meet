import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { podeVerGravacao, veTodasAsGravacoes, type QuemVe } from '@/lib/acessoGravacoes';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Readable } from 'node:stream';
import { deleteDriveFile, getDriveAccessToken } from './drive';
import { chunkArray } from './chunk';
import { createAdminSupabase } from '@/lib/supabase/admin';

export interface Utterance {
  speaker: string;
  text: string;
  start: number;
  end: number;
}

export interface RecordingManifest {
  id: string;
  title?: string;
  roomName: string;
  createdAt: string;
  durationSeconds: number;
  storage: 's3' | 'gdrive';
  videoKey: string | null;
  gdriveFileId: string | null;
  gdriveFolderId?: string | null;
  transcriptTxtKey: string;
  transcriptionStatus: 'complete' | 'pending' | 'failed';
  model?: string;
  participants?: string[];
  skippedChunks?: number[];
  skippedChunkDetails?: Array<{ chunk: number; offsetSeconds: number; reason: string }>;
  // Rastreabilidade da transcrição (worker >= 2.0). Ausentes em manifestos
  // antigos gerados pelo pipeline Gemini — todos opcionais.
  /** Motor que transcreveu: 'gemini' (chunks via OpenRouter) ou 'assemblyai'. */
  provider?: 'gemini' | 'assemblyai';
  /** id da transcrição no provider (transcript_id da AssemblyAI). */
  providerTranscriptId?: string;
  /** Modelo de fala usado (ex.: universal-3-5-pro). */
  speechModel?: string;
  workerVersion?: string;
  /** Duração do áudio cobrado pelo provider, em segundos (custo). */
  audioDurationSeconds?: number;
  estimatedCostUsd?: number;
  /** Rótulo da diarização (A, B, C) → nome final exibido. */
  speakerMap?: Record<string, string>;
  /** Motivo quando transcriptionStatus === 'failed'. */
  transcriptionError?: string;
  utterances: Utterance[];
}

/** Resumo para listagem (sem as utterances). */
export type RecordingSummary = Omit<RecordingManifest, 'utterances' | 'skippedChunks'> & {
  utteranceCount: number;
  /** Nome do host vindo do meta/<room>.json (fallback quando não há dono no banco). */
  metaHost?: string | null;
};

const S3_BUCKET = process.env.S3_BUCKET ?? 'legacy-meet';
const MANIFEST_PREFIX = process.env.MANIFEST_PREFIX ?? 'manifests/';

let client: S3Client | null = null;
function s3(): S3Client {
  if (!client) {
    const { S3_ENDPOINT, S3_KEY_ID, S3_KEY_SECRET, S3_REGION } = process.env;
    if (!S3_ENDPOINT || !S3_KEY_ID || !S3_KEY_SECRET) {
      throw new Error('S3 não configurado (S3_ENDPOINT / S3_KEY_ID / S3_KEY_SECRET)');
    }
    client = new S3Client({
      endpoint: S3_ENDPOINT,
      region: S3_REGION ?? 'us-east-1',
      credentials: { accessKeyId: S3_KEY_ID, secretAccessKey: S3_KEY_SECRET },
      forcePathStyle: true,
    });
  }
  return client;
}

export const bucket = () => S3_BUCKET;

async function streamToString(body: unknown): Promise<string> {
  // Body é um stream (Node) — transformToString existe no SDK v3
  const anyBody = body as { transformToString?: () => Promise<string> };
  if (typeof anyBody?.transformToString === 'function') {
    return anyBody.transformToString();
  }
  const chunks: Buffer[] = [];
  for await (const chunk of body as AsyncIterable<Buffer>) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf-8');
}

export async function getManifest(id: string): Promise<RecordingManifest | null> {
  try {
    const res = await s3().send(
      new GetObjectCommand({ Bucket: S3_BUCKET, Key: `${MANIFEST_PREFIX}${id}.json` }),
    );
    return JSON.parse(await streamToString(res.Body)) as RecordingManifest;
  } catch {
    return null;
  }
}

export async function listRecordings(): Promise<RecordingSummary[]> {
  const ids: string[] = [];
  let token: string | undefined;
  do {
    const res = await s3().send(
      new ListObjectsV2Command({
        Bucket: S3_BUCKET,
        Prefix: MANIFEST_PREFIX,
        ContinuationToken: token,
      }),
    );
    for (const obj of res.Contents ?? []) {
      if (obj.Key && obj.Key.endsWith('.json')) {
        ids.push(obj.Key.slice(MANIFEST_PREFIX.length).replace(/\.json$/, ''));
      }
    }
    token = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (token);

  const manifests = (await Promise.all(ids.map((id) => getManifest(id)))).filter(
    (m): m is RecordingManifest => m !== null,
  );
  // Lê o meta de cada sala para trazer o nome do host (usado no filtro por usuário).
  const summaries = await Promise.all(
    manifests.map(async ({ utterances, skippedChunks, ...rest }) => {
      const meta = await readJson<MeetingMeta>(metaKey(rest.roomName));
      return {
        ...rest,
        utteranceCount: utterances?.length ?? 0,
        metaHost: meta?.host?.trim() || null,
      };
    }),
  );
  return summaries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getSignedVideoUrl(key: string): Promise<string> {
  return getSignedUrl(s3(), new GetObjectCommand({ Bucket: S3_BUCKET, Key: key }), {
    expiresIn: 3600,
  });
}

export async function getObjectText(key: string): Promise<string | null> {
  try {
    const res = await s3().send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: key }));
    return await streamToString(res.Body);
  } catch {
    return null;
  }
}

// ---------- Metadados da reunião (título, host, participantes) ----------
const META_PREFIX = 'meta/';
export const metaKey = (roomName: string) => `${META_PREFIX}${roomName}.json`;

export interface MeetingMeta {
  title?: string;
  host?: string;
  /** Empresa cliente (tenant) — elenco de fallback para a transcrição. */
  client?: string;
  createdAt?: string;
  participants?: string[];
  /** Última escrita em `participants` — distingue a sessão atual de uma antiga na mesma sala. */
  participantsUpdatedAt?: string;
  /**
   * Anfitrião cadastrado (`meetings.host_id` e o nome dele no banco) e setor da reunião: o worker manda à medição do
   * Nextrace. Diferente de `host`, que é o nome digitado por quem iniciou a gravação.
   */
  hostId?: string;
  hostName?: string;
  sector?: string;
}

/** Janela em que nomes já registrados na sala contam como "desta sessão". */
export const PARTICIPANTS_SESSION_WINDOW_MS = 10 * 60 * 1000;

/** Chaves `.json` sob um prefixo (paginado). Usado pela telemetria. */
export async function listJsonKeys(prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let token: string | undefined;
  do {
    const res = await s3().send(
      new ListObjectsV2Command({ Bucket: S3_BUCKET, Prefix: prefix, ContinuationToken: token }),
    );
    for (const obj of res.Contents ?? []) if (obj.Key?.endsWith('.json')) keys.push(obj.Key);
    token = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (token);
  return keys;
}

/** Ids das gravações de uma sala ("<sala>__<timestamp>"), pelos manifestos. */
export async function recordingIdsDaSala(room: string): Promise<string[]> {
  const keys = await listJsonKeys(`${MANIFEST_PREFIX}${room}__`);
  return keys.map((k) => k.slice(MANIFEST_PREFIX.length).replace(/\.json$/, ''));
}

export async function readJson<T = unknown>(key: string): Promise<T | null> {
  const text = await getObjectText(key);
  if (text == null) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export async function writeJson(key: string, obj: unknown): Promise<void> {
  await s3().send(
    new PutObjectCommand({
      Bucket: S3_BUCKET,
      Key: key,
      Body: JSON.stringify(obj),
      ContentType: 'application/json',
    }),
  );
}

async function deleteObject(key: string): Promise<void> {
  try {
    await s3().send(new DeleteObjectCommand({ Bucket: S3_BUCKET, Key: key }));
  } catch (e) {
    console.error('Falha ao apagar objeto', key, e);
  }
}

// ---------- Dono/setor da reunião por room_name ----------

export type RoomOwner = {
  roomName: string;
  /** Id da reunião em public.meetings. */
  meetingId: string;
  hostId: string | null;
  hostName: string | null;
  sector: string | null;
  /** Título cadastrado da reunião (agenda ou ao iniciar). Fonte da verdade do nome. */
  title: string | null;
  /** Nome da empresa cliente (tenant) — elenco de fallback da transcrição. */
  clientName: string | null;
  /** Reunião marcada como no-show na Agenda (cliente não compareceu). */
  noShow: boolean;
  /** Anfitriões adicionais programados (ex.: o Closer marcado pelo SDR). */
  coHostIds: string[];
  /** Reunião restrita: gravação só dos anfitriões e admins (lib/acessoGravacoes.ts). */
  restrita: boolean;
};

/**
 * Dono, setor e anfitriões de cada sala. Erro de consulta: por padrão loga e
 * segue sem aquelas salas; com `estrito` lança. Quem decide ACESSO usa o
 * estrito: sala ausente por falha não pode cair na regra de "sem reunião no
 * banco" e abrir uma gravação restrita.
 */
export async function getRoomOwners(roomNames: string[], opts: { estrito?: boolean } = {}): Promise<Map<string, RoomOwner>> {
  const out = new Map<string, RoomOwner>();
  if (!roomNames.length) return out;
  const admin = createAdminSupabase();
  // O PostgREST manda o .in() na URL da requisição: acima de algumas centenas
  // de salas a URL estoura o limite e a consulta INTEIRA falha com Bad Request
  // — o mapa voltava vazio e usuários não-admin ficavam sem NENHUMA gravação.
  // Lotes de 100 mantêm a URL pequena em qualquer volume.
  const results = await Promise.all(
    chunkArray(roomNames, 100).map((batch) =>
      admin
        .from('meetings')
        .select(
          'id, room_name, title, host_id, status, users:host_id(name), client_tenants:tenant_id(name), meet_meeting_sector(sector, restrita), meet_meeting_hosts(user_id)',
        )
        .in('room_name', batch),
    ),
  );
  const data: unknown[] = [];
  for (const r of results) {
    if (r.error) {
      console.error('getRoomOwners', r.error);
      if (opts.estrito) throw new Error(`getRoomOwners: ${r.error.message}`);
    } else data.push(...(r.data ?? []));
  }
  for (const m of (data ?? []) as Array<{
    id: string;
    room_name: string;
    title?: string | null;
    host_id: string | null;
    status?: string | null;
    users?: { name?: string | null } | null;
    client_tenants?: { name?: string | null } | null;
    meet_meeting_sector?: { sector?: string | null; restrita?: boolean | null } | null;
    meet_meeting_hosts?: { user_id: string }[] | null;
  }>) {
    out.set(m.room_name, {
      roomName: m.room_name,
      meetingId: m.id,
      hostId: m.host_id,
      hostName: m.users?.name ?? null,
      clientName: m.client_tenants?.name?.trim() || null,
      sector: m.meet_meeting_sector?.sector ?? null,
      title: m.title?.trim() || null,
      noShow: m.status === 'no_show',
      coHostIds: (m.meet_meeting_hosts ?? []).map((h) => h.user_id),
      restrita: m.meet_meeting_sector?.restrita === true,
    });
  }
  return out;
}

/** Reunião marcada como no-show que não tem nenhuma gravação (o cliente nem entrou). */
export type NoShowSemGravacao = {
  meetingId: string;
  roomName: string;
  title: string | null;
  createdAt: string;
  hostId: string | null;
  hostName: string | null;
  sector: string | null;
  coHostIds: string[];
  restrita: boolean;
};

/**
 * No-show sem gravação dos últimos `dias` (a lista de Gravações nasce dos
 * arquivos gravados; sem isto a reunião some e o executor não a encontra).
 */
export async function listarNoShowSemGravacao(salasComGravacao: Set<string>, dias = 180): Promise<NoShowSemGravacao[]> {
  const desde = new Date(Date.now() - dias * 86_400_000).toISOString();
  const { data, error } = await createAdminSupabase()
    .from('meetings')
    .select('id, room_name, title, host_id, started_at, scheduled_start_at, users:host_id(name), meet_meeting_sector(sector, restrita), meet_meeting_hosts(user_id)')
    .eq('status', 'no_show')
    .gte('scheduled_start_at', desde)
    .order('scheduled_start_at', { ascending: false })
    .limit(2000);
  if (error) {
    console.error('listarNoShowSemGravacao', error.message);
    return [];
  }
  type Linha = {
    id: string;
    room_name: string;
    title: string | null;
    host_id: string | null;
    started_at: string | null;
    scheduled_start_at: string;
    users?: { name?: string | null } | null;
    meet_meeting_sector?: { sector?: string | null; restrita?: boolean | null } | { sector?: string | null; restrita?: boolean | null }[] | null;
    meet_meeting_hosts?: { user_id: string }[] | null;
  };
  return ((data ?? []) as unknown as Linha[])
    .filter((m) => !salasComGravacao.has(m.room_name))
    .map((m) => {
      const sec = Array.isArray(m.meet_meeting_sector) ? m.meet_meeting_sector[0] : m.meet_meeting_sector;
      return {
        meetingId: m.id,
        roomName: m.room_name,
        title: m.title?.trim() || null,
        createdAt: m.started_at ?? m.scheduled_start_at,
        hostId: m.host_id,
        hostName: m.users?.name ?? null,
        sector: sec?.sector ?? null,
        coHostIds: (m.meet_meeting_hosts ?? []).map((h) => h.user_id),
        restrita: sec?.restrita === true,
      };
    });
}

/** Abre uma gravação: mesma regra da lista (lib/acessoGravacoes.ts). */
export async function canAccessRecording(id: string, user: QuemVe | null): Promise<boolean> {
  if (!user) return false;
  if (user.isAdmin) return true;
  const roomName = id.split('__')[0];
  // Falha na consulta = nega (não dá para saber se é restrita).
  const owners = await getRoomOwners([roomName], { estrito: true }).catch(() => null);
  if (!owners) return false;
  const o = owners.get(roomName);
  // Gravação sem reunião no banco: só quem vê todas. Com reunião, a regra
  // completa (a restrita fecha até para a permissão "Ver todas").
  if (!o) return veTodasAsGravacoes(user);
  return podeVerGravacao(user, o);
}

/**
 * O meta da sala completado com o que o banco sabe da reunião. O banco manda no título, no anfitrião e no setor (como
 * em `record/start`); o que o banco não tem fica como estava no meta.
 */
export function metaComDonoDoBanco(meta: MeetingMeta, owner: RoomOwner): MeetingMeta {
  return {
    ...meta,
    ...(owner.title ? { title: owner.title } : {}),
    host: meta.host || owner.hostName || '',
    ...(owner.hostId ? { hostId: owner.hostId, hostName: owner.hostName || undefined } : {}),
    client: meta.client || owner.clientName || undefined,
    sector: owner.sector || meta.sector || undefined,
  };
}

const SOURCE_PREFIX = 'com-transcricao/';
const JOBS_PREFIX = process.env.JOBS_PREFIX ?? 'asr-jobs/';
const DONE_PREFIX = process.env.TRANSCRIPTION_DONE_PREFIX ?? 'asr-done/';

/**
 * Reenfileira uma gravação para transcrição (usado no "Transcrever novamente").
 * Garante o .mp4 em `com-transcricao/<id>.mp4` (baixando do Drive se preciso) e
 * remove o manifesto + txt — assim o worker reprocessa no próximo ciclo. O
 * arquivamento no Drive é idempotente (não duplica o vídeo).
 */
export async function requeueTranscription(id: string): Promise<void> {
  const manifest = await getManifest(id);
  if (!manifest) throw new Error('Gravação não encontrada');

  // Atualiza o meta a partir do banco antes de reprocessar:
  // - título/host: o worker nomeia a pasta do Drive com o título cadastrado (não com o nome da sala);
  // - anfitrião (id e nome), cliente e setor: vão à medição do Nextrace. Gravação feita antes de o meta guardar esses
  //   campos (até 15/12/2026) chegava sem eles e aparecia como "Desconhecido" no consumo por usuário.
  const roomName = id.split('__')[0];
  const owner = (await getRoomOwners([roomName])).get(roomName);
  if (owner) {
    const meta = (await readJson<MeetingMeta>(metaKey(roomName))) ?? {};
    await writeJson(metaKey(roomName), metaComDonoDoBanco(meta, owner));
  }

  const sourceKey = `${SOURCE_PREFIX}${id}.mp4`;

  // O .mp4 já está na pasta de origem?
  let hasSource = false;
  try {
    await s3().send(new HeadObjectCommand({ Bucket: S3_BUCKET, Key: sourceKey }));
    hasSource = true;
  } catch {
    hasSource = false;
  }

  if (!hasSource) {
    if (manifest.storage === 'gdrive' && manifest.gdriveFileId) {
      // Arquivada no Drive: baixa em STREAM (sem carregar o vídeo inteiro na
      // memória do app) e devolve para a pasta de origem.
      const token = await getDriveAccessToken();
      const resp = await fetch(
        `https://www.googleapis.com/drive/v3/files/${manifest.gdriveFileId}?alt=media&supportsAllDrives=true`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (!resp.ok || !resp.body) {
        throw new Error(`drive_download_failed ${resp.status}`);
      }
      const contentLength = Number(resp.headers.get('content-length'));
      await s3().send(
        new PutObjectCommand({
          Bucket: S3_BUCKET,
          Key: sourceKey,
          Body:
            contentLength > 0
              ? (Readable.fromWeb(resp.body as never) as Readable)
              : Buffer.from(await resp.arrayBuffer()),
          ...(contentLength > 0 ? { ContentLength: contentLength } : {}),
          ContentType: 'video/mp4',
        }),
      );
    } else if (manifest.videoKey && manifest.videoKey !== sourceKey) {
      // Ainda no MinIO, mas em outra chave: copia para a pasta de origem.
      await s3().send(
        new CopyObjectCommand({
          Bucket: S3_BUCKET,
          CopySource: `${S3_BUCKET}/${manifest.videoKey}`,
          Key: sourceKey,
        }),
      );
    } else if (!manifest.videoKey) {
      throw new Error('Vídeo não disponível para reprocessar (sem cópia no Drive nem no MinIO).');
    }
  }

  // Vídeo já seguro em com-transcricao/. Se estava no Drive, remove a pasta
  // antiga — o worker vai re-arquivar com o nome/título correto, evitando pasta
  // duplicada e órfã quando o título muda.
  if (manifest.storage === 'gdrive' && manifest.gdriveFolderId) {
    try {
      await deleteDriveFile(manifest.gdriveFolderId);
    } catch (e) {
      console.error('requeue: falha ao remover pasta antiga do Drive', e);
    }
  }

  // Remove manifesto + txt: o worker só reprocessa quem não tem manifesto.
  await deleteObject(`${MANIFEST_PREFIX}${id}.json`);
  if (manifest.transcriptTxtKey) await deleteObject(manifest.transcriptTxtKey);
  // Job assíncrono antigo (AssemblyAI) e marker do webhook: sem isso o worker
  // acharia que a gravação já está submetida e não a reenviaria.
  await deleteObject(`${JOBS_PREFIX}${id}.json`);
  if (manifest.providerTranscriptId) {
    await deleteObject(`${DONE_PREFIX}${manifest.providerTranscriptId}.json`);
  }

  // O vídeo acabou de ser garantido em com-transcricao/ — o marker libera o
  // worker imediatamente (sem ele, esperaria o arquivo "esfriar"). Zera também
  // a contagem de tentativas para o retry manual ter fôlego novo.
  await writeJson(`ready/${id}.json`, { at: new Date().toISOString(), source: 'requeue' });
  await deleteObject(`attempts/${id}.json`);
}

/** Apaga uma gravação: vídeo (Drive ou MinIO), transcrição, meta e manifesto. */
export async function deleteRecording(id: string): Promise<void> {
  const manifest = await getManifest(id);
  if (manifest) {
    if (manifest.storage === 'gdrive') {
      const driveId = manifest.gdriveFolderId || manifest.gdriveFileId;
      if (driveId) {
        try {
          await deleteDriveFile(driveId);
        } catch (e) {
          console.error('Falha ao apagar do Drive', e);
        }
      }
    } else if (manifest.videoKey) {
      await deleteObject(manifest.videoKey);
    }
    if (manifest.transcriptTxtKey) await deleteObject(manifest.transcriptTxtKey);
    if (manifest.roomName) await deleteObject(metaKey(manifest.roomName));
  }
  await deleteObject(`${MANIFEST_PREFIX}${id}.json`);
}
