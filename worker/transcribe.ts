/**
 * Legacy Meet — Worker de transcrição (nativo, Node/TypeScript)
 *
 * Faz polling no bucket MinIO procurando gravações em `com-transcricao/` que
 * ainda não têm transcrição. Para cada uma, entrega o áudio a um provider de
 * transcrição (TRANSCRIPTION_PROVIDER: `gemini` = pipeline original em chunks
 * via OpenRouter; `assemblyai` = ASR dedicado com diarização, assíncrono) e
 * salva o resultado de volta no bucket (.json + .txt). Sem banco de dados.
 *
 * Providers assíncronos deixam um job em `asr-jobs/<id>.json`; o worker
 * acompanha o job a cada ciclo (marker `asr-done/` escrito pelo webhook do app
 * ou polling na API) e finaliza quando o resultado chega.
 */
import { createReadStream, createWriteStream, readFileSync } from 'node:fs';
import { access, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Carrega .env (raiz do projeto e/ou worker/) sem sobrescrever variáveis já
// definidas no ambiente — útil para rodar local. No deploy as envs já existem.
function loadEnvFile(filePath: string) {
  try {
    for (const line of readFileSync(filePath, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
      if (m && process.env[m[1]] === undefined) {
        process.env[m[1]] = m[2].replace(/^["']|["']$/g, '').trim();
      }
    }
  } catch {
    // arquivo ausente — tudo bem
  }
}
loadEnvFile(path.resolve(process.cwd(), '../.env'));
loadEnvFile(path.resolve(process.cwd(), '.env'));
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { parsePlainTextToUtterances, utterancesToPlainText, type Utterance } from './lib/text';
import { normalizeUtterances } from './lib/speakers';
import { mergeParticipants } from './lib/participants';
import { getAudioDuration } from './lib/ffmpeg';
import { detectSilences, planTrim, probeDuration, trimMedia } from './lib/trim';
import { log, logJson, sleep } from './lib/log';
import {
  driveFindFileInFolder,
  driveFindOrCreateFolder,
  driveUploadFile,
  getDriveAccessToken,
  type DriveConfig,
} from './lib/drive';
import { WORKER_VERSION } from './version';
import { createExecScoreNotifier } from './lib/execscore';
import type {
  AudioSource,
  PendingJob,
  ProviderName,
  TranscriptionProvider,
  TranscriptionResult,
} from './providers/types';
import { createGeminiProvider } from './providers/gemini';
import { createAssemblyAIProvider } from './providers/assemblyai';
import { AssemblyAIClient, AssemblyAIError, DEFAULT_SPEECH_MODEL } from './lib/assemblyai';
import { loadKeytermsFile } from './lib/keyterms';
import { applySpeakerMap, fillByElimination, mapSpeakers, type SpeakerMap } from './lib/speakerMap';
import {
  mapFromVoiceActivity,
  mergeSpeakerMaps,
  parseSpeakerEvents,
} from './lib/speakerEvents';
import { genericSpeakerName } from './lib/utterances';
import { assemblyAiLlmJson, DEFAULT_ASSEMBLYAI_LLM_MODEL, openRouterJson } from './lib/chatJson';
import { MedicaoDaAcao } from './lib/nextrace/enviar';
import { novaAcao, type Reuniao } from './lib/nextrace/medicao';
import { DESFECHOS, defeitosDaTranscricao, defeitosDosFalantes } from './lib/nextrace/qualidade';

// ----------------------------- Config -----------------------------
const env = process.env;
const S3_ENDPOINT = env.S3_ENDPOINT;
const S3_KEY_ID = env.S3_KEY_ID;
const S3_KEY_SECRET = env.S3_KEY_SECRET;
const S3_REGION = env.S3_REGION ?? 'us-east-1';
const S3_BUCKET = env.S3_BUCKET ?? 'legacy-meet';
const TRANSCRIPTION_PROVIDER = (env.TRANSCRIPTION_PROVIDER ?? 'gemini') as ProviderName;
const OPENROUTER_API_KEY = env.OPENROUTER_API_KEY;
const OPENROUTER_MODEL = env.OPENROUTER_MODEL ?? 'google/gemini-2.5-flash';
const POLL_INTERVAL_SECONDS = Number(env.POLL_INTERVAL_SECONDS ?? '30');
const OPENROUTER_TIMEOUT_MS = Number(env.OPENROUTER_TIMEOUT_MS ?? '180000');
const CHUNK_SECONDS = Number(env.CHUNK_SECONDS ?? '300');
const SOURCE_PREFIX = env.SOURCE_PREFIX ?? 'com-transcricao/';
const OUTPUT_PREFIX = env.OUTPUT_PREFIX ?? 'transcricoes/';
const MANIFEST_PREFIX = env.MANIFEST_PREFIX ?? 'manifests/';
// Jobs assíncronos (providers que respondem depois) e markers do webhook.
const JOBS_PREFIX = env.JOBS_PREFIX ?? 'asr-jobs/';
const DONE_PREFIX = env.TRANSCRIPTION_DONE_PREFIX ?? 'asr-done/';
// Atividade de voz registrada pelo app (quem falava em cada instante) e o
// instante exato de início do egress (webhook) — mapeamento determinístico.
const SPEAKERS_PREFIX = env.SPEAKERS_PREFIX ?? 'speakers/';
const EGRESS_START_PREFIX = env.EGRESS_START_PREFIX ?? 'egress-start/';
const SPEAKER_EVENTS_MIN_SECONDS = Number(env.SPEAKER_EVENTS_MIN_SECONDS ?? '5');
const SPEAKER_EVENTS_MIN_SHARE = Number(env.SPEAKER_EVENTS_MIN_SHARE ?? '0.65');
// Prazo máximo para um job assíncrono responder antes de virar "failed".
const JOB_MAX_WAIT_MINUTES = Number(env.ASSEMBLYAI_MAX_WAIT_MINUTES ?? '180');
// Validade da URL assinada entregue ao provider (precisa cobrir fila + download).
const SIGNED_URL_TTL_SECONDS = Number(env.SIGNED_URL_TTL_SECONDS ?? '43200');

// AssemblyAI (TRANSCRIPTION_PROVIDER=assemblyai).
const ASSEMBLYAI_API_KEY = env.ASSEMBLYAI_API_KEY;
const ASSEMBLYAI_SPEECH_MODEL = env.ASSEMBLYAI_SPEECH_MODEL ?? DEFAULT_SPEECH_MODEL;
const ASSEMBLYAI_LANGUAGE_CODE = env.ASSEMBLYAI_LANGUAGE_CODE ?? 'pt';
const ASSEMBLYAI_TIMEOUT_MS = Number(env.ASSEMBLYAI_TIMEOUT_MS ?? '60000');
const ASSEMBLYAI_USE_PARTICIPANT_COUNT = (env.ASSEMBLYAI_USE_PARTICIPANT_COUNT ?? 'true') !== 'false';
const ASSEMBLYAI_SENTIMENT = env.ASSEMBLYAI_SENTIMENT === 'true';
const ASSEMBLYAI_ENTITIES = env.ASSEMBLYAI_ENTITIES === 'true';
const ASSEMBLYAI_RATE_USD_PER_HOUR = env.ASSEMBLYAI_RATE_USD_PER_HOUR
  ? Number(env.ASSEMBLYAI_RATE_USD_PER_HOUR)
  : undefined;
const ASSEMBLYAI_POLL_MIN_SECONDS = Number(env.ASSEMBLYAI_POLL_MIN_SECONDS ?? '60');
const ASSEMBLYAI_POLL_MAX_SECONDS = Number(env.ASSEMBLYAI_POLL_MAX_SECONDS ?? '300');
// Webhook: o app recebe o callback e grava o marker; sem secret ou URL base, só polling.
const ASSEMBLYAI_WEBHOOK_SECRET = env.ASSEMBLYAI_WEBHOOK_SECRET;
const APP_BASE_URL = env.APP_BASE_URL;
// Integração ExecScore: avisa o app quando a transcrição fica pronta e roda o
// varredor a cada EXECSCORE_SWEEP_MINUTES. Sem secret ou APP_BASE_URL, desligada.
const execscore = createExecScoreNotifier({
  appBaseUrl: APP_BASE_URL,
  secret: env.EXECSCORE_WORKER_SECRET,
  log: (m) => log(m),
});
const EXECSCORE_SWEEP_MS = Number(env.EXECSCORE_SWEEP_MINUTES ?? '10') * 60 * 1000;
let lastExecScoreSweep = 0;
const KEYTERMS_FILE = env.KEYTERMS_FILE ?? path.resolve(process.cwd(), 'config/keyterms.json');
// Mapeamento rótulo (A/B/C) → nome via LLM. Com o provider assemblyai a
// chamada vai ao LLM Gateway da própria AssemblyAI (mesma chave; pipeline em
// um fornecedor só); com OpenRouter configurado e SPEAKER_MAP_VIA=openrouter,
// vai ao OpenRouter. Abaixo desta confiança o rótulo genérico fica
// ("Falante A") em vez de chutar.
const SPEAKER_MAP_MIN_CONFIDENCE = Number(env.SPEAKER_MAP_MIN_CONFIDENCE ?? '0.7');
const SPEAKER_MAP_VIA = env.SPEAKER_MAP_VIA ?? (TRANSCRIPTION_PROVIDER === 'assemblyai' ? 'assemblyai' : 'openrouter');
const SPEAKER_MAP_MODEL =
  env.SPEAKER_MAP_MODEL ?? (SPEAKER_MAP_VIA === 'assemblyai' ? DEFAULT_ASSEMBLYAI_LLM_MODEL : OPENROUTER_MODEL);
const SPEAKER_MAP_TIMEOUT_MS = Number(env.SPEAKER_MAP_TIMEOUT_MS ?? '60000');

// Google Drive (opcional): se configurado, arquiva o vídeo no Drive e remove do MinIO.
const GOOGLE_OAUTH_CLIENT_ID = env.GOOGLE_OAUTH_CLIENT_ID;
const GOOGLE_OAUTH_CLIENT_SECRET = env.GOOGLE_OAUTH_CLIENT_SECRET;
const GOOGLE_OAUTH_REFRESH_TOKEN = env.GOOGLE_OAUTH_REFRESH_TOKEN;
const GOOGLE_DRIVE_FOLDER_ID = env.GOOGLE_DRIVE_FOLDER_ID;
const DRIVE_TIMEOUT_MS = Number(env.DRIVE_TIMEOUT_MS ?? '120000');
const DRIVE_CFG: DriveConfig = {
  clientId: GOOGLE_OAUTH_CLIENT_ID ?? '',
  clientSecret: GOOGLE_OAUTH_CLIENT_SECRET ?? '',
  refreshToken: GOOGLE_OAUTH_REFRESH_TOKEN ?? '',
};
const DRIVE_ENABLED = !!(
  GOOGLE_OAUTH_CLIENT_ID &&
  GOOGLE_OAUTH_CLIENT_SECRET &&
  GOOGLE_OAUTH_REFRESH_TOKEN
);

if (!S3_ENDPOINT || !S3_KEY_ID || !S3_KEY_SECRET) {
  console.error('Faltam variáveis de ambiente: S3_ENDPOINT, S3_KEY_ID, S3_KEY_SECRET');
  process.exit(1);
}

const s3 = new S3Client({
  endpoint: S3_ENDPOINT,
  region: S3_REGION,
  credentials: { accessKeyId: S3_KEY_ID, secretAccessKey: S3_KEY_SECRET },
  forcePathStyle: true,
});

let shuttingDown = false;
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    log(`sinal ${sig} recebido — encerrando após o job atual`);
    shuttingDown = true;
  });
}

// --------------------------- Provider ---------------------------
function createProvider(): TranscriptionProvider {
  if (TRANSCRIPTION_PROVIDER === 'gemini') {
    if (!OPENROUTER_API_KEY) {
      console.error('TRANSCRIPTION_PROVIDER=gemini exige OPENROUTER_API_KEY');
      process.exit(1);
    }
    return createGeminiProvider({
      apiKey: OPENROUTER_API_KEY,
      model: OPENROUTER_MODEL,
      timeoutMs: OPENROUTER_TIMEOUT_MS,
      chunkSeconds: CHUNK_SECONDS,
    });
  }
  if (TRANSCRIPTION_PROVIDER === 'assemblyai') {
    if (!ASSEMBLYAI_API_KEY) {
      console.error('TRANSCRIPTION_PROVIDER=assemblyai exige ASSEMBLYAI_API_KEY');
      process.exit(1);
    }
    const keyterms = loadKeytermsFile(KEYTERMS_FILE);
    const webhook =
      ASSEMBLYAI_WEBHOOK_SECRET && APP_BASE_URL
        ? { baseUrl: APP_BASE_URL, headerName: 'X-Legacy-Webhook-Secret', headerValue: ASSEMBLYAI_WEBHOOK_SECRET }
        : undefined;
    log(
      `assemblyai: modelo=${ASSEMBLYAI_SPEECH_MODEL} idioma=${ASSEMBLYAI_LANGUAGE_CODE} ` +
        `keyterms=${keyterms.length} (${KEYTERMS_FILE}) webhook=${webhook ? 'on' : 'off (só polling)'} ` +
        `falantes=${SPEAKER_MAP_VIA}/${SPEAKER_MAP_MODEL}`,
    );
    return createAssemblyAIProvider({
      client: new AssemblyAIClient({
        apiKey: ASSEMBLYAI_API_KEY,
        timeoutMs: ASSEMBLYAI_TIMEOUT_MS,
        onRetry: (attempt, e, delayMs) =>
          log(`assemblyai: tentativa ${attempt} falhou (${e instanceof Error ? e.message : e}) — retry em ${delayMs}ms`),
      }),
      speechModel: ASSEMBLYAI_SPEECH_MODEL,
      languageCode: ASSEMBLYAI_LANGUAGE_CODE,
      keyterms,
      useParticipantCount: ASSEMBLYAI_USE_PARTICIPANT_COUNT,
      addons: { sentiment: ASSEMBLYAI_SENTIMENT, entities: ASSEMBLYAI_ENTITIES },
      webhook,
      ratePerHourUsd: ASSEMBLYAI_RATE_USD_PER_HOUR,
      pollMinIntervalMs: ASSEMBLYAI_POLL_MIN_SECONDS * 1000,
      pollMaxIntervalMs: ASSEMBLYAI_POLL_MAX_SECONDS * 1000,
    });
  }
  console.error(`TRANSCRIPTION_PROVIDER inválido: ${TRANSCRIPTION_PROVIDER} (use gemini ou assemblyai)`);
  process.exit(1);
}
const provider = createProvider();

// --------------------------- S3 helpers ---------------------------
interface RecordingObject {
  key: string;
  lastModified?: Date;
}

async function listPendingRecordings(): Promise<RecordingObject[]> {
  const out: RecordingObject[] = [];
  let token: string | undefined;
  do {
    const res = await s3.send(
      new ListObjectsV2Command({ Bucket: S3_BUCKET, Prefix: SOURCE_PREFIX, ContinuationToken: token }),
    );
    for (const obj of res.Contents ?? []) {
      if (obj.Key && obj.Key.toLowerCase().endsWith('.mp4')) {
        out.push({ key: obj.Key, lastModified: obj.LastModified });
      }
    }
    token = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (token);
  return out;
}

function recordingIdFromKey(recordingKey: string): string {
  return path.basename(recordingKey).replace(/\.mp4$/i, '');
}

const sourceKey = (id: string) => `${SOURCE_PREFIX}${id}.mp4`;

// Extrai o horário de INÍCIO da reunião do id "<sala>__<stamp>", onde stamp é o
// ISO gerado no /api/record/start (quando alguém entrou) com [:.] trocados por -.
// Ex.: "ecok-srde__2026-06-03T17-18-30-989Z" → 2026-06-03T17:18:30.989Z.
function startTimeFromId(id: string): Date | null {
  const stamp = id.split('__')[1];
  const m = stamp?.match(/^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/);
  if (!m) return null;
  const d = new Date(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`);
  return isNaN(d.getTime()) ? null : d;
}

function transcriptKey(id: string, ext: string): string {
  return `${OUTPUT_PREFIX}${id}.${ext}`;
}

function manifestKey(id: string): string {
  return `${MANIFEST_PREFIX}${id}.json`;
}

async function objectExists(key: string): Promise<boolean> {
  try {
    await s3.send(new HeadObjectCommand({ Bucket: S3_BUCKET, Key: key }));
    return true;
  } catch {
    return false;
  }
}

const manifestExists = (id: string) => objectExists(manifestKey(id));

// Um MP4 recém-modificado pode ainda estar sendo enviado pelo egress — processar
// um arquivo parcial gera áudio corrompido e alucinação. Processa quando existe
// o marker `ready/<id>.json` (webhook egress_ended ou requeue) OU quando o
// arquivo está "frio" há EGRESS_MIN_AGE_SECONDS.
const EGRESS_MIN_AGE_SECONDS = Number(env.EGRESS_MIN_AGE_SECONDS ?? '120');

async function isEgressReady(id: string, lastModified?: Date): Promise<boolean> {
  if (await objectExists(`ready/${id}.json`)) return true;
  const ageSeconds = lastModified ? (Date.now() - lastModified.getTime()) / 1000 : Infinity;
  return ageSeconds >= EGRESS_MIN_AGE_SECONDS;
}

// Cap de tentativas por gravação: sem isso, uma gravação quebrada era retentada
// a cada poll para sempre (queimando créditos em loop).
const MAX_RECORDING_ATTEMPTS = Number(env.MAX_RECORDING_ATTEMPTS ?? '3');
// Gravação zumbi (sala esquecida aberta por horas): acima do limiar o worker
// corta o silêncio do fim antes de transcrever e arquivar; o teto garante que
// nada acima dele chega ao provider (a AssemblyAI recusa áudio longo demais).
const TRIM_THRESHOLD_SECONDS = Number(env.TRIM_THRESHOLD_HOURS ?? '3') * 3600;
const TRIM_MAX_SECONDS = Number(env.TRIM_MAX_HOURS ?? '5') * 3600;
const TRIM_NOISE_DB = Number(env.SILENCE_NOISE_DB ?? '-35');

async function readAttempts(id: string): Promise<number> {
  try {
    return Number(JSON.parse((await getObjectTextOrNull(`attempts/${id}.json`)) ?? '{"count":0}').count ?? 0);
  } catch {
    return 0;
  }
}

async function bumpAttempts(id: string): Promise<number> {
  const key = `attempts/${id}.json`;
  const count = (await readAttempts(id)) + 1;
  await uploadText(key, JSON.stringify({ count }), 'application/json');
  return count;
}

// Manifesto mínimo de falha: a gravação aparece na listagem como "failed" (com o
// botão "Transcrever novamente") em vez de sumir e ser retentada eternamente.
async function writeFailedManifest(
  id: string,
  reason: string,
  extra: {
    providerTranscriptId?: string;
    lastModified?: Date;
    /** O motivo como vai ao Nextrace: uma frase fixa do código (o `reason` pode trazer a URL assinada do áudio). */
    falha?: string;
    /** Quando a gravação foi entregue ao provedor (job assíncrono). */
    submittedAt?: string;
    /**
     * O provedor de transcrição chegou a ser chamado. Sem isso (falha no MinIO, no download, antes de qualquer
     * chamada), nada vai ao Nextrace: não houve chamada de IA. Com `providerTranscriptId`, sempre houve.
     */
    chamouIA?: boolean;
    /** A transcrição que o provedor entregou e o worker não conseguiu salvar (o custo foi pago). */
    resultado?: TranscriptionResult;
    /**
     * O provedor recusou o pedido ou devolveu erro: a AssemblyAI não cobra esses casos. Não vale para prazo esgotado
     * (o provedor pode ter terminado depois) nem para o caminho de reserva (o OpenRouter cobra cada trecho).
     */
    semCobranca?: boolean;
  } = {},
): Promise<void> {
  const roomName = id.split('__')[0];
  const createdAt = (startTimeFromId(id) ?? extra.lastModified ?? new Date()).toISOString();
  const meta = await getMeta(roomName);
  const manifest = {
    id,
    title: (meta?.title || '').trim(),
    roomName,
    createdAt,
    durationSeconds: 0,
    storage: 's3' as const,
    videoKey: sourceKey(id),
    gdriveFileId: null,
    gdriveFolderId: null,
    transcriptTxtKey: transcriptKey(id, 'txt'),
    transcriptionStatus: 'failed' as const,
    model: provider.name === 'gemini' ? OPENROUTER_MODEL : provider.name,
    provider: provider.name,
    providerTranscriptId: extra.providerTranscriptId,
    workerVersion: WORKER_VERSION,
    transcriptionError: reason,
    participants: meta?.participants ?? [],
    skippedChunks: [],
    skippedChunkDetails: [{ chunk: 0, offsetSeconds: 0, reason }],
    utterances: [],
  };
  await uploadText(manifestKey(id), JSON.stringify(manifest, null, 2), 'application/json');
  await deleteJob(id).catch(() => {});
  if (extra.providerTranscriptId) {
    await deleteObject(doneMarkerKey(extra.providerTranscriptId)).catch(() => {});
  }
  logJson('transcription_failed', { recordingId: id, provider: provider.name, reason });

  // Nextrace: a transcrição que falhou de vez (erro do provedor, prazo, tentativas esgotadas). Só quando o provedor
  // foi chamado: falha antes disso não é chamada de IA.
  if (!extra.chamouIA && !extra.providerTranscriptId) return;
  const falha = extra.falha ?? 'A transcrição falhou';
  const medicao = new MedicaoDaAcao(
    novaAcao('transcrever-reuniao', 'worker-transcricao', reuniaoDaMeta(roomName, meta, id)),
  );
  const agora = new Date();
  const inicio = extra.submittedAt ? new Date(extra.submittedAt) : agora;
  const r = extra.resultado;
  medicao.transcricao({
    modelo: r?.model ?? speechModelName(),
    provedor: provider.name,
    inicio: Number.isNaN(inicio.getTime()) ? agora : inicio,
    fim: agora,
    segundosDeAudio: r?.audioDurationSeconds,
    custoEstimadoUsd: r?.estimatedCostUsd,
    falas: r?.utterances.length ?? 0,
    vozes: r ? new Set(r.utterances.map((u) => u.speaker)).size : 0,
    trechosPulados: r?.skippedChunks.length ?? 0,
    participantes: meta?.participants?.length ?? 0,
    idNoProvedor: extra.providerTranscriptId,
    erro: falha,
    semCobranca: !!extra.semCobranca && provider.name === 'assemblyai',
  });
  void medicao.enviar({ valor: DESFECHOS.erro, motivo: falha });
}

/** O modelo de fala como vai ao Nextrace. */
function speechModelName(): string {
  return provider.name === 'gemini' ? OPENROUTER_MODEL : ASSEMBLYAI_SPEECH_MODEL;
}

/** A reunião para a medição: anfitrião (id e nome), empresa cliente e setor, do `meta/<sala>.json`. */
function reuniaoDaMeta(roomName: string, meta: MeetingMeta | null, gravacao: string): Reuniao {
  return {
    sala: roomName,
    gravacao,
    // O nome do BANCO, junto do id (o `host` é o nome digitado na sala, que pode ser de um co-anfitrião).
    anfitriaoId: meta?.hostId ?? null,
    anfitriao: meta?.hostName ?? null,
    cliente: meta?.client ?? null,
    setor: meta?.sector ?? null,
  };
}

async function downloadToFile(key: string, dst: string) {
  const res = await s3.send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: key }));
  await pipeline(res.Body as Readable, createWriteStream(dst));
}

async function uploadText(key: string, body: string, contentType: string) {
  await s3.send(
    new PutObjectCommand({ Bucket: S3_BUCKET, Key: key, Body: body, ContentType: contentType }),
  );
}

async function deleteObject(key: string) {
  await s3.send(new DeleteObjectCommand({ Bucket: S3_BUCKET, Key: key }));
}

async function getObjectTextOrNull(key: string): Promise<string | null> {
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: key }));
    return await (res.Body as any).transformToString();
  } catch {
    return null;
  }
}

async function listKeys(prefix: string, ext: string): Promise<string[]> {
  const ids: string[] = [];
  let token: string | undefined;
  do {
    const res = await s3.send(
      new ListObjectsV2Command({ Bucket: S3_BUCKET, Prefix: prefix, ContinuationToken: token }),
    );
    for (const obj of res.Contents ?? []) {
      if (obj.Key && obj.Key.endsWith(ext)) {
        ids.push(obj.Key.slice(prefix.length).slice(0, -ext.length));
      }
    }
    token = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (token);
  return ids;
}

const listManifestIds = () => listKeys(MANIFEST_PREFIX, '.json');

async function readManifest(id: string): Promise<any | null> {
  const txt = await getObjectTextOrNull(manifestKey(id));
  if (txt == null) return null;
  try {
    return JSON.parse(txt);
  } catch {
    return null;
  }
}

interface MeetingMeta {
  title?: string;
  host?: string;
  /** Empresa cliente (tenant) — elenco de fallback quando faltam nomes. */
  client?: string;
  participants?: string[];
  /** Anfitrião cadastrado (id e nome do banco) e setor da reunião: só para a medição no Nextrace. */
  hostId?: string;
  hostName?: string;
  sector?: string;
}

async function getMeta(roomName: string): Promise<MeetingMeta | null> {
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: `meta/${roomName}.json` }));
    const text = await (res.Body as any).transformToString();
    return JSON.parse(text) as MeetingMeta;
  } catch {
    return null;
  }
}

// Fonte de áudio da gravação: URL assinada do MinIO (provider baixa de fora)
// ou download local (provider que precisa do arquivo, ex. ffmpeg).
function makeAudioSource(key: string): AudioSource {
  return {
    label: 'mix',
    signedUrl: () =>
      getSignedUrl(s3, new GetObjectCommand({ Bucket: S3_BUCKET, Key: key }), {
        expiresIn: SIGNED_URL_TTL_SECONDS,
      }),
    downloadTo: (dst) => downloadToFile(key, dst),
  };
}

// --------------------------- Jobs assíncronos ---------------------------
const jobKey = (id: string) => `${JOBS_PREFIX}${id}.json`;
const doneMarkerKey = (jobId: string) => `${DONE_PREFIX}${jobId}.json`;

async function readJob(id: string): Promise<PendingJob | null> {
  const txt = await getObjectTextOrNull(jobKey(id));
  if (txt == null) return null;
  try {
    return JSON.parse(txt) as PendingJob;
  } catch {
    return null;
  }
}

const writeJob = (job: PendingJob) =>
  uploadText(jobKey(job.recordingId), JSON.stringify(job, null, 2), 'application/json');

const deleteJob = (id: string) => deleteObject(jobKey(id));

function formatDateTimeBR(iso: string): string {
  // timeZone explícito (ICU embutido no Node) garante data/hora de São Paulo mesmo
  // sem tzdata no container e sem depender da env TZ. Ex.: "03/06/2026 - 16h30".
  const d = new Date(iso);
  const date = d.toLocaleDateString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const time = d
    .toLocaleTimeString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
    .replace(':', 'h');
  return `${date} - ${time}`;
}

// Sobe vídeo + txt pro Drive de forma idempotente (reusa pasta/arquivo se já
// existirem). Lança se o Drive falhar — o chamador trata com fallback s3.
async function archiveVideoToDrive(
  token: string,
  videoPath: string,
  id: string,
  folderName: string,
  plainText: string,
  tmpDir: string,
): Promise<{ folderId: string; fileId: string }> {
  const folderId = await driveFindOrCreateFolder(token, folderName, GOOGLE_DRIVE_FOLDER_ID, DRIVE_TIMEOUT_MS);
  let fileId = await driveFindFileInFolder(token, `${id}.mp4`, folderId, DRIVE_TIMEOUT_MS);
  if (!fileId) {
    fileId = await driveUploadFile(token, videoPath, `${id}.mp4`, 'video/mp4', folderId, DRIVE_TIMEOUT_MS);
  }
  if (!(await driveFindFileInFolder(token, `${id}.txt`, folderId, DRIVE_TIMEOUT_MS))) {
    const txtPath = path.join(tmpDir, 'transcricao.txt');
    const { writeFile } = await import('node:fs/promises');
    await writeFile(txtPath, plainText, 'utf-8');
    await driveUploadFile(token, txtPath, `${id}.txt`, 'text/plain', folderId, DRIVE_TIMEOUT_MS);
  }
  return { folderId, fileId };
}

// Migra pro Drive as gravações que ficaram como storage=s3 (Drive estava fora
// quando processaram). Reusa as falas do manifesto — NÃO re-transcreve. Quando
// o Drive volta, tudo que acumulou migra sozinho.
async function reconcileS3Recordings(): Promise<void> {
  if (!DRIVE_ENABLED) return;
  let token: string | null = null;
  for (const id of await listManifestIds()) {
    if (shuttingDown) break;
    const m = await readManifest(id);
    if (!m || m.storage !== 's3' || !m.videoKey) continue;

    const tmp = await mkdtemp(path.join(tmpdir(), 'reconcile-'));
    try {
      const videoPath = path.join(tmp, 'recording.mp4');
      await downloadToFile(m.videoKey, videoPath);
      const plainText = utterancesToPlainText((m.utterances ?? []) as Utterance[]);
      const folderName = `${formatDateTimeBR(m.createdAt)} - ${m.title || m.roomName}`;
      if (!token) token = await getDriveAccessToken(DRIVE_CFG, DRIVE_TIMEOUT_MS);
      log(`migrando pro Drive: ${id} → "${folderName}"`);
      const res = await archiveVideoToDrive(token, videoPath, id, folderName, plainText, tmp);
      const updated = { ...m, storage: 'gdrive', videoKey: null, gdriveFolderId: res.folderId, gdriveFileId: res.fileId };
      await uploadText(manifestKey(id), JSON.stringify(updated, null, 2), 'application/json');
      await deleteObject(m.videoKey);
      log(`migrado pro Drive: ${id}`);
    } catch (e) {
      log(`migração adiada para ${id}: ${e instanceof Error ? e.message : String(e)}`);
      token = null; // força novo token na próxima (caso auth tenha expirado)
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }
}

// --------------------------- Processamento ---------------------------
interface RecordingContext {
  id: string;
  key: string;
  roomName: string;
  createdAt: string;
  title: string;
  participants: string[];
  /** Anfitrião/condutor da reunião — evidência de papel para o mapeamento de falantes. */
  host: string;
  /** A reunião como vai ao Nextrace (anfitrião, cliente, setor). */
  reuniao: Reuniao;
}

async function loadContext(id: string, lastModified?: Date): Promise<RecordingContext> {
  const roomName = id.split('__')[0];
  // Início da reunião (do nome do arquivo). Cai no lastModified só se o id não
  // tiver o stamp esperado.
  const createdAt = (startTimeFromId(id) ?? lastModified ?? new Date()).toISOString();
  const meta = await getMeta(roomName);
  // Canonicaliza também na LEITURA: metas antigos podem ter o mesmo nome em
  // variações ("MARIZA"/"Mariza") — cada variante extra divide a mesma voz em
  // dois speakers.
  const roster = meta?.participants?.length ? meta.participants : meta?.host ? [meta.host] : [];
  // Com menos de 2 nomes registrados (convidado não capturado), a empresa
  // cliente do banco entra no elenco — habilita o teto de 2 falantes e o
  // fechamento por eliminação (host pelo papel, cliente por exclusão).
  const withClient =
    roster.length < 2 && meta?.client?.trim() ? [...roster, meta.client.trim()] : roster;
  const participants = mergeParticipants([], withClient);
  return {
    id,
    key: sourceKey(id),
    roomName,
    createdAt,
    title: (meta?.title || '').trim(),
    participants,
    host: (meta?.host || '').trim(),
    reuniao: reuniaoDaMeta(roomName, meta, id),
  };
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Etapa final comum a todos os providers: normaliza as falas, grava o txt,
 * arquiva no Drive (à prova de falha) e escreve o manifesto. Só depois do
 * manifesto o .mp4 sai do MinIO — nunca entra em loop de reprocesso.
 */
async function finalizeRecording(
  ctx: RecordingContext,
  result: TranscriptionResult,
  tmpDir: string,
  startedAt: number,
): Promise<void> {
  const { id, key, roomName, createdAt, title, participants, host } = ctx;

  // Nextrace: a transcrição que o provedor acabou de entregar (a transcrição
  // reaproveitada de um txt antigo não chamou IA nenhuma e fica de fora).
  const medicao =
    result.model === 'reuso-txt'
      ? null
      : new MedicaoDaAcao(novaAcao('transcrever-reuniao', 'worker-transcricao', ctx.reuniao));
  if (medicao) {
    const fimDaTranscricao = new Date();
    medicao.transcricao({
      modelo: result.model,
      provedor: provider.name,
      inicio: new Date(startedAt),
      fim: fimDaTranscricao,
      segundosDeAudio: result.audioDurationSeconds,
      custoEstimadoUsd: result.estimatedCostUsd,
      falas: result.utterances.length,
      vozes: new Set(result.utterances.map((u) => u.speaker)).size,
      trechosPulados: result.skippedChunks.length,
      participantes: participants.length,
      idNoProvedor: result.providerTranscriptId,
    });
    medicao.conferencia(
      'a transcrição',
      fimDaTranscricao,
      defeitosDaTranscricao(result.utterances.length, result.skippedChunks.length),
    );
  }

  // Providers de ASR devolvem rótulos genéricos (A, B, C): mapeia para os
  // participantes conhecidos com o LLM antes de normalizar.
  let utterances = result.utterances;
  let speakerMap: SpeakerMap | undefined;
  if (result.rawSpeakerLabels && utterances.length) {
    const mapped = await resolveSpeakerMap(ctx, utterances, medicao);
    speakerMap = mapped.map;
    utterances = applySpeakerMap(utterances, mapped.map);
    log(`falantes (${mapped.source}): ${Object.entries(mapped.map).map(([l, n]) => `${l}→${n}`).join(', ')}`);
  }

  // Normalização final: casa rótulos com nomes reais, ordena e funde falas
  // consecutivas do mesmo speaker.
  const finalUtts = normalizeUtterances(utterances, participants);
  const skipped = result.skippedChunks;

  const transcriptionFailed = finalUtts.length === 0 && skipped.length > 0;
  if (transcriptionFailed) {
    log(`transcrição falhou (chunks pulados: ${skipped.join(', ')}) — arquivando vídeo mesmo assim`);
  }

  // txt de referência no MinIO (regravado a partir das falas atuais).
  const plainText = utterancesToPlainText(finalUtts);
  await uploadText(transcriptKey(id, 'txt'), plainText, 'text/plain; charset=utf-8');

  // Arquivamento no Drive à prova de falha: se falhar, cai em s3 (vídeo fica
  // no MinIO) e MESMO ASSIM grava o manifesto — nunca entra em loop.
  let storage: 's3' | 'gdrive' = 's3';
  let gdriveFileId: string | null = null;
  let gdriveFolderId: string | null = null;
  let videoKey: string | null = key;

  if (DRIVE_ENABLED) {
    const folderName = `${formatDateTimeBR(createdAt)} - ${title || roomName}`;
    try {
      const videoPath = path.join(tmpDir, 'recording.mp4');
      if (!(await fileExists(videoPath))) await downloadToFile(key, videoPath);
      log(`arquivando no Google Drive em "${folderName}"`);
      const token = await getDriveAccessToken(DRIVE_CFG, DRIVE_TIMEOUT_MS);
      const res = await archiveVideoToDrive(token, videoPath, id, folderName, plainText, tmpDir);
      gdriveFolderId = res.folderId;
      gdriveFileId = res.fileId;
      storage = 'gdrive';
      videoKey = null;
      log(`arquivado no Drive (pasta=${gdriveFolderId}, vídeo=${gdriveFileId})`);
    } catch (e) {
      log(`falha ao arquivar no Drive: ${e instanceof Error ? e.message : String(e)} — mantendo no MinIO (storage=s3)`);
    }
  }

  let trimInfo: { originalSeconds?: number; trimmedSeconds?: number } = {};
  try {
    trimInfo = JSON.parse((await getObjectTextOrNull(trimMarkerKey(id))) ?? '{}');
  } catch {
    // marker corrompido: só perde o diagnóstico
  }

  const manifest = {
    id,
    title,
    roomName,
    createdAt,
    durationSeconds: result.durationSeconds,
    ...(trimInfo.originalSeconds ? { originalDurationSeconds: trimInfo.originalSeconds } : {}),
    storage,
    videoKey,
    gdriveFileId,
    gdriveFolderId,
    transcriptTxtKey: transcriptKey(id, 'txt'),
    transcriptionStatus: transcriptionFailed ? ('failed' as const) : ('complete' as const),
    model: result.model,
    // Rastreabilidade: quem transcreveu, com que modelo, com que versão do worker.
    provider: provider.name,
    providerTranscriptId: result.providerTranscriptId,
    speechModel: result.model,
    workerVersion: WORKER_VERSION,
    audioDurationSeconds: result.audioDurationSeconds,
    estimatedCostUsd: result.estimatedCostUsd,
    speakerMap,
    participants,
    skippedChunks: skipped,
    skippedChunkDetails: result.skippedChunkDetails,
    ...result.diagnostics,
    utterances: finalUtts,
  };
  await uploadText(manifestKey(id), JSON.stringify(manifest, null, 2), 'application/json');

  // Nextrace: com o manifesto gravado, a transcrição está na tela da gravação.
  void medicao?.enviar(
    finalUtts.length
      ? { valor: DESFECHOS.entregou, motivo: 'A transcrição ficou pronta' }
      : transcriptionFailed
        ? { valor: DESFECHOS.naoEntregou, motivo: 'A transcrição saiu vazia' }
        : { valor: DESFECHOS.naoEntregou, motivo: 'A gravação não tinha fala' },
  );

  // ExecScore: só transcrição completa. O notificador nunca lança (falha vira
  // log) e responde rápido: o app processa depois de devolver 202.
  if (!transcriptionFailed) await execscore.transcriptReady(id);

  // Limpa os markers de controle (tentativas, "egress pronto", job assíncrono).
  await deleteObject(`attempts/${id}.json`).catch(() => {});
  await deleteObject(`ready/${id}.json`).catch(() => {});
  await deleteObject(trimMarkerKey(id)).catch(() => {});
  await deleteJob(id).catch(() => {});
  if (result.providerTranscriptId) {
    await deleteObject(doneMarkerKey(result.providerTranscriptId)).catch(() => {});
  }

  // Só remove o .mp4 do MinIO DEPOIS do manifesto e SÓ se foi pro Drive.
  if (storage === 'gdrive') {
    await deleteObject(key);
  }

  logJson('transcription_completed', {
    recordingId: id,
    provider: provider.name,
    transcriptId: result.providerTranscriptId ?? null,
    model: result.model,
    utterances: finalUtts.length,
    durationSeconds: result.durationSeconds,
    audioSeconds: result.audioDurationSeconds ?? null,
    costUsd: result.estimatedCostUsd ?? null,
    elapsedMs: Date.now() - startedAt,
    storage,
    skippedChunks: skipped.length,
  });
  log(
    `concluído ${id} — ${finalUtts.length} utterances, storage=${storage}${
      skipped.length ? ` (chunks pulados: ${skipped.join(', ')})` : ''
    }`,
  );
}

// Mapeamento de falantes em duas fontes, na ordem de confiança:
// 1. ATIVIDADE DE VOZ (determinística): o app registra via LiveKit quem estava
//    falando em cada instante; cruzar esses intervalos com os horários das
//    falas diarizadas identifica cada rótulo por MEDIÇÃO, sem palpite.
// 2. LLM (reserva): só para os rótulos que a medição não cobriu (ex.: reunião
//    gravada antes do registro existir, ou participante sem microfone ativo
//    detectado). Sem chave para o LLM essa reserva é pulada.
// No final, eliminação determinística fecha o último par livre.
async function resolveSpeakerMap(
  ctx: RecordingContext,
  utterances: Utterance[],
  medicao: MedicaoDaAcao | null = null,
): Promise<{ map: SpeakerMap; source: string }> {
  const { id, roomName, participants, host } = ctx;
  const startedAt = Date.now();
  const labels = [...new Set(utterances.map((u) => u.speaker))];

  let activityMap: SpeakerMap = {};
  try {
    const rawEvents = await getObjectTextOrNull(`${SPEAKERS_PREFIX}${roomName}.json`);
    const events = parseSpeakerEvents(rawEvents ? JSON.parse(rawEvents) : null);
    if (events.length) {
      const startRaw = await getObjectTextOrNull(`${EGRESS_START_PREFIX}${id}.json`);
      const startedAtMs = startRaw ? Number(JSON.parse(startRaw)?.startedAtMs) : NaN;
      const recordingStartMs = Number.isFinite(startedAtMs)
        ? startedAtMs
        : Date.parse(ctx.createdAt);
      const r = mapFromVoiceActivity(utterances, events, recordingStartMs, participants, {
        minSeconds: SPEAKER_EVENTS_MIN_SECONDS,
        minShare: SPEAKER_EVENTS_MIN_SHARE,
      });
      activityMap = r.map;
      logJson('speaker_voice_activity', {
        recordingId: id,
        events: events.length,
        recordingStartMs,
        map: activityMap,
        votes: r.votes,
      });
    }
  } catch (e) {
    log(`atividade de voz indisponível (${e instanceof Error ? e.message : e}) — seguindo com LLM`);
  }

  const unresolved = labels.filter((l) => !(l in activityMap));
  let map: SpeakerMap;
  let source: string;
  if (!unresolved.length) {
    map = activityMap;
    source = 'voice-activity';
  } else {
    const r = await mapSpeakers(utterances, participants, {
      minConfidence: SPEAKER_MAP_MIN_CONFIDENCE,
      host,
      llm: async ({ prompt, schema }) => {
        // Nextrace: cada tentativa vira uma chamada no trace da transcrição (passo `nomes-dos-falantes`).
        const pedido = {
          modelo: SPEAKER_MAP_MODEL,
          provedor: SPEAKER_MAP_VIA === 'assemblyai' ? ('assemblyai' as const) : ('openrouter' as const),
          prompt,
          parametros: { temperature: 0, max_tokens: 2048, response_format: 'json_schema' },
        };
        const aoTerminar = medicao
          ? (t: Parameters<MedicaoDaAcao['chat']>[2]) => medicao.chat('nomes-dos-falantes', pedido, t)
          : undefined;
        const common = {
          model: SPEAKER_MAP_MODEL,
          prompt,
          schema,
          schemaName: 'speaker_map',
          timeoutMs: SPEAKER_MAP_TIMEOUT_MS,
          aoTerminar,
        };
        if (SPEAKER_MAP_VIA === 'assemblyai') {
          if (!ASSEMBLYAI_API_KEY) throw new Error('ASSEMBLYAI_API_KEY ausente — mapeamento de falantes pulado');
          return assemblyAiLlmJson({ apiKey: ASSEMBLYAI_API_KEY, ...common });
        }
        if (!OPENROUTER_API_KEY) throw new Error('OPENROUTER_API_KEY ausente — mapeamento de falantes pulado');
        return openRouterJson({ apiKey: OPENROUTER_API_KEY, ...common });
      },
    });
    // Nextrace: a conferência do que a IA respondeu (só quando ela respondeu).
    if (medicao && r.resposta) {
      medicao.conferencia(
        'os nomes das vozes',
        new Date(),
        defeitosDosFalantes(
          r.resposta.entradas,
          labels,
          participants,
          r.map,
          r.resposta.textoDaAmostra,
          SPEAKER_MAP_MIN_CONFIDENCE,
        ),
      );
    }
    // A medição vence o palpite; a eliminação fecha o último par livre que a
    // demoção de palpites contraditos possa ter aberto.
    map = fillByElimination(mergeSpeakerMaps(activityMap, r.map, genericSpeakerName), labels, participants);
    source = Object.keys(activityMap).length ? `voice-activity+${r.source}` : r.source;
  }
  logJson('speaker_map', {
    recordingId: id,
    via: SPEAKER_MAP_VIA,
    model: SPEAKER_MAP_MODEL,
    source,
    map,
    elapsedMs: Date.now() - startedAt,
  });
  return { map, source };
}

const trimMarkerKey = (id: string) => `trimmed/${id}.json`;

// Gravação zumbi: corta o silêncio do fim ANTES de transcrever e arquivar. O
// objeto da fila é substituído pela versão recortada — provider, Drive e
// manifesto passam a ver só a reunião de fato. Lê por URL assinada (streaming),
// sem baixar o vídeo inteiro; gravação de duração normal só custa um ffprobe.
async function trimZombieRecording(key: string, id: string, tmpDir: string): Promise<void> {
  const url = await getSignedUrl(s3, new GetObjectCommand({ Bucket: S3_BUCKET, Key: key }), {
    expiresIn: 6 * 3600,
  });
  const duration = await probeDuration(url);
  if (!(duration > TRIM_THRESHOLD_SECONDS)) return;
  log(`${id}: gravação de ${Math.round(duration / 60)} min — procurando o fim da fala`);
  const silences = await detectSilences(url, TRIM_NOISE_DB);
  const cut = planTrim(duration, silences, {
    thresholdSeconds: TRIM_THRESHOLD_SECONDS,
    maxSeconds: TRIM_MAX_SECONDS,
    tailPadSeconds: 60,
    minSpeechSeconds: 1,
  });
  if (cut == null) return;
  const out = path.join(tmpDir, 'trimmed.mp4');
  await trimMedia(url, out, cut);
  const { size } = await stat(out);
  await s3.send(
    new PutObjectCommand({
      Bucket: S3_BUCKET,
      Key: key,
      Body: createReadStream(out),
      ContentLength: size,
      ContentType: 'video/mp4',
    }),
  );
  const info = { originalSeconds: Math.round(duration), trimmedSeconds: Math.round(cut) };
  await uploadText(trimMarkerKey(id), JSON.stringify(info), 'application/json');
  logJson('recording_trimmed', { recordingId: id, ...info });
}

async function processRecording(rec: RecordingObject) {
  const id = recordingIdFromKey(rec.key);
  const startedAt = Date.now();
  log(`processando ${rec.key} (id=${id}) via ${provider.name}`);

  const tmp = await mkdtemp(path.join(tmpdir(), 'transcribe-'));
  try {
    const ctx = await loadContext(id, rec.lastModified);
    if (ctx.participants.length) log(`participantes: ${ctx.participants.join(', ')}`);

    try {
      await trimZombieRecording(rec.key, id, tmp);
    } catch (e) {
      // Análise/corte é proteção extra: se falhar, segue com o arquivo inteiro.
      log(`${id}: corte de silêncio final falhou (${e instanceof Error ? e.message : e}) — seguindo sem cortar`);
    }

    // Reuso de backlog: se já existe transcrição (txt) no MinIO de um run
    // anterior, reconstrói as falas dela em vez de re-transcrever (economiza
    // créditos). Gravação nova não tem txt → transcreve normalmente.
    const existingTxt = await getObjectTextOrNull(transcriptKey(id, 'txt'));
    if (existingTxt && existingTxt.trim()) {
      const reused = parsePlainTextToUtterances(existingTxt);
      log(`reaproveitando transcrição existente do MinIO — ${reused.length} utterance(s)`);
      const videoPath = path.join(tmp, 'recording.mp4');
      await downloadToFile(rec.key, videoPath);
      const durationSeconds = Math.round(await getAudioDuration(videoPath));
      await finalizeRecording(
        ctx,
        {
          utterances: reused,
          // Speakers do txt já são nomes (ou "Desconhecido"): nada a mapear.
          rawSpeakerLabels: false,
          durationSeconds,
          model: 'reuso-txt',
          skippedChunks: [],
          skippedChunkDetails: [],
          diagnostics: {},
        },
        tmp,
        startedAt,
      );
      return;
    }

    const outcome = await provider.submit({
      id,
      roomName: ctx.roomName,
      participants: ctx.participants,
      tmpDir: tmp,
      attempt: await readAttempts(id),
      sources: [makeAudioSource(rec.key)],
    });

    if (outcome.kind === 'completed') {
      await finalizeRecording(ctx, outcome.result, tmp, startedAt);
    } else if (outcome.kind === 'pending') {
      // Provider assíncrono: registra o job e volta a acompanhar nos próximos
      // ciclos. O job persistido evita resubmeter (e pagar de novo) se o worker
      // reiniciar no meio da espera.
      await writeJob({
        recordingId: id,
        jobId: outcome.jobId,
        submittedAt: new Date().toISOString(),
        lastCheckedAt: null,
        checks: 0,
      });
      logJson('transcription_submitted', {
        recordingId: id,
        provider: provider.name,
        transcriptId: outcome.jobId,
      });
    } else if (outcome.retryable) {
      throw new Error(outcome.reason);
    } else {
      await writeFailedManifest(id, outcome.reason, {
        lastModified: rec.lastModified,
        falha: 'O provedor recusou a gravação',
        semCobranca: true,
        // Erro definitivo do `submit`: o provedor recebeu o pedido e recusou.
        chamouIA: true,
      });
    }
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

// Acompanha os jobs assíncronos: marker do webhook (imediato) ou polling na API
// (fallback). Estourou o prazo → failed (o vídeo continua no MinIO; "Transcrever
// novamente" reprocessa).
async function processPendingJobs(): Promise<boolean> {
  let didWork = false;
  for (const id of await listKeys(JOBS_PREFIX, '.json')) {
    if (shuttingDown) break;
    const job = await readJob(id);
    if (!job) continue;
    if (await manifestExists(id)) {
      // Já finalizada por outro caminho — job órfão.
      await deleteJob(id).catch(() => {});
      continue;
    }

    // Marker do webhook vence o prazo: se a AssemblyAI terminou enquanto o
    // worker esteve fora, o resultado (já pago) é aproveitado em vez de virar
    // timeout.
    const doneMarker = await objectExists(doneMarkerKey(job.jobId));
    const waitedMs = Date.now() - new Date(job.submittedAt).getTime();
    if (!doneMarker && waitedMs > JOB_MAX_WAIT_MINUTES * 60_000) {
      logJson('transcription_timeout', { recordingId: id, transcriptId: job.jobId, waitedMs });
      await writeFailedManifest(id, `sem resposta do provider em ${JOB_MAX_WAIT_MINUTES} min`, {
        providerTranscriptId: job.jobId,
        falha: 'O provedor não respondeu no prazo',
        submittedAt: job.submittedAt,
      });
      continue;
    }

    let outcome;
    try {
      outcome = await provider.poll(job, { doneMarker });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      log(`poll de ${id} falhou: ${msg}`);
      // 4xx (chave revogada, transcrição inexistente) não muda sozinho: falha
      // definitiva. Rede/5xx: registra a consulta para o backoff valer.
      if (e instanceof AssemblyAIError && e.status >= 400 && e.status < 500 && e.status !== 429) {
        await writeFailedManifest(id, `consulta do job: ${msg}`, {
          providerTranscriptId: job.jobId,
          falha: 'O provedor recusou a consulta da transcrição',
          submittedAt: job.submittedAt,
        });
      } else {
        await writeJob({ ...job, lastCheckedAt: new Date().toISOString(), checks: job.checks + 1 });
      }
      continue;
    }

    if (outcome.kind === 'pending') {
      if (outcome.checked) {
        await writeJob({ ...job, lastCheckedAt: new Date().toISOString(), checks: job.checks + 1 });
      }
      continue;
    }

    didWork = true;
    if (outcome.kind === 'error') {
      if (outcome.retryable) {
        // Volta para a fila de gravações (o .mp4 continua em com-transcricao/),
        // respeitando o cap de tentativas para não ficar em loop.
        log(`job ${id} descartado (${outcome.reason}) — gravação volta para a fila`);
        await deleteJob(id).catch(() => {});
        await deleteObject(doneMarkerKey(job.jobId)).catch(() => {});
        const attempts = await bumpAttempts(id);
        if (attempts >= MAX_RECORDING_ATTEMPTS) {
          await writeFailedManifest(id, outcome.reason, {
            providerTranscriptId: job.jobId,
            falha: 'O provedor não conseguiu transcrever, mesmo tentando de novo',
            semCobranca: true,
            submittedAt: job.submittedAt,
          });
        }
      } else {
        await writeFailedManifest(id, outcome.reason, {
          providerTranscriptId: job.jobId,
          falha: 'O provedor não conseguiu transcrever',
          semCobranca: true,
          submittedAt: job.submittedAt,
        });
      }
      continue;
    }

    const startedAt = new Date(job.submittedAt).getTime();
    const resultado = outcome.result;
    const tmp = await mkdtemp(path.join(tmpdir(), 'transcribe-'));
    try {
      const ctx = await loadContext(id);
      await finalizeRecording(ctx, resultado, tmp, startedAt);
    } catch (e) {
      log(`falha ao finalizar ${id}: ${e instanceof Error ? e.message : String(e)}`);
      const attempts = await bumpAttempts(id);
      if (attempts >= MAX_RECORDING_ATTEMPTS) {
        await writeFailedManifest(id, e instanceof Error ? e.message : String(e), {
          providerTranscriptId: job.jobId,
          falha: 'A transcrição pronta não foi salva',
          submittedAt: job.submittedAt,
          resultado,
        });
      }
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }
  return didWork;
}

async function main() {
  log(
    `worker de transcrição iniciado — provider=${provider.name} versão=${WORKER_VERSION} ` +
      `bucket=${S3_BUCKET} prefixo=${SOURCE_PREFIX} poll=${POLL_INTERVAL_SECONDS}s ` +
      `drive=${DRIVE_ENABLED ? 'on' : 'off'}`,
  );
  while (!shuttingDown) {
    try {
      const recordings = await listPendingRecordings();
      let processedAny = false;
      for (const rec of recordings) {
        if (shuttingDown) break;
        const id = recordingIdFromKey(rec.key);
        if (await manifestExists(id)) continue;
        // Já submetida a um provider assíncrono: quem cuida é processPendingJobs.
        if (await readJob(id)) continue;
        if (!(await isEgressReady(id, rec.lastModified))) {
          log(`aguardando egress finalizar ${rec.key} (arquivo modificado há pouco)`);
          continue;
        }
        processedAny = true;
        try {
          await processRecording(rec);
        } catch (e) {
          log(`falha ao processar ${rec.key}: ${e}`);
          try {
            const attempts = await bumpAttempts(id);
            if (attempts >= MAX_RECORDING_ATTEMPTS) {
              log(`${id} falhou ${attempts}x — marcando como failed para parar o loop de retries`);
              await writeFailedManifest(id, e instanceof Error ? e.message : String(e), {
                lastModified: rec.lastModified,
                falha: 'A transcrição falhou depois de várias tentativas',
              });
            }
          } catch (e2) {
            log(`falha ao registrar tentativa de ${id}: ${e2}`);
          }
          // Espera antes da próxima tentativa: sem isso uma indisponibilidade
          // transitória de segundos (MinIO reiniciando) consumia as 3 tentativas
          // em sequência e marcava a gravação como failed para sempre.
          await sleep(POLL_INTERVAL_SECONDS * 1000);
        }
      }
      if (!shuttingDown && (await processPendingJobs())) processedAny = true;
      if (!shuttingDown) await reconcileS3Recordings();
      if (!shuttingDown && execscore.enabled && Date.now() - lastExecScoreSweep >= EXECSCORE_SWEEP_MS) {
        lastExecScoreSweep = Date.now();
        await execscore.sweep();
      }
      if (!processedAny) await sleep(POLL_INTERVAL_SECONDS * 1000);
    } catch (e) {
      log(`erro no loop: ${e} - aguardando e tentando de novo`);
      await sleep(POLL_INTERVAL_SECONDS * 1000);
    }
  }
  log('worker encerrando');
}

void main();
