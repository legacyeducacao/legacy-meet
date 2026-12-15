import { EgressClient, EncodedFileOutput, EncodingOptions, S3Upload } from 'livekit-server-sdk';
import { NextRequest, NextResponse } from 'next/server';
import {
  getRoomOwners,
  metaKey,
  PARTICIPANTS_SESSION_WINDOW_MS,
  readJson,
  writeJson,
  type MeetingMeta,
} from '@/lib/recordings';
import { isValidRoomName, verifyHostToken } from '@/lib/livekitAuth';
import { mergeParticipants } from '@/worker/lib/participants';

export async function GET(req: NextRequest) {
  try {
    const roomName = req.nextUrl.searchParams.get('roomName');

    if (!isValidRoomName(roomName)) {
      return new NextResponse('Missing or invalid roomName parameter', { status: 400 });
    }

    // Só o ANFITRIÃO (token com roomAdmin) inicia a gravação. Convidado — até
    // um ainda na sala de espera — disparava o egress com os parâmetros da
    // própria URL (sem transcrição, título vazio) e vencia a corrida com o host.
    const token = req.nextUrl.searchParams.get('token') ?? undefined;
    if (!verifyHostToken(token, roomName)) {
      return new NextResponse('Não autorizado', { status: 401 });
    }

    const {
      LIVEKIT_API_KEY,
      LIVEKIT_API_SECRET,
      LIVEKIT_URL,
      S3_KEY_ID,
      S3_KEY_SECRET,
      S3_BUCKET,
      S3_ENDPOINT,
      S3_REGION,
    } = process.env;

    if (!S3_BUCKET) {
      return new NextResponse('Bucket de gravação (S3_BUCKET) não configurado', { status: 500 });
    }

    // Se a reunião deve ser transcrita, gravamos numa pasta separada para que o
    // worker de transcrição (pós-reunião) saiba quais arquivos processar.
    const shouldTranscribe = req.nextUrl.searchParams.get('transcribe') === '1';
    const folder = shouldTranscribe ? 'com-transcricao' : 'gravacoes';

    // id URL-safe: "<sala>__<timestamp>". O worker deriva sala/data a partir dele.
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const recordingId = `${roomName}__${stamp}`;

    const hostURL = new URL(LIVEKIT_URL!);
    hostURL.protocol = 'https:';

    const egressClient = new EgressClient(hostURL.origin, LIVEKIT_API_KEY, LIVEKIT_API_SECRET);

    const existingEgresses = await egressClient.listEgress({ roomName });
    if (existingEgresses.length > 0 && existingEgresses.some((e) => e.status < 2)) {
      // Já gravando: registra quem entrou agora na lista de participantes desta
      // sessão (antes o segundo participante saía do meta nesse caminho).
      try {
        const caller = (req.nextUrl.searchParams.get('host') ?? '').trim();
        if (caller) {
          const key = metaKey(roomName);
          const meta = (await readJson<MeetingMeta>(key)) ?? {};
          meta.participants = mergeParticipants(meta.participants ?? [], [caller]);
          meta.participantsUpdatedAt = new Date().toISOString();
          await writeJson(key, meta);
        }
      } catch (e) {
        console.error('Falha ao registrar participante no meta:', e);
      }
      return new NextResponse('Meeting is already being recorded', { status: 409 });
    }

    const fileOutput = new EncodedFileOutput({
      filepath: `${folder}/${recordingId}.mp4`,
      output: {
        case: 's3',
        value: new S3Upload({
          endpoint: S3_ENDPOINT,
          accessKey: S3_KEY_ID,
          secret: S3_KEY_SECRET,
          region: S3_REGION,
          bucket: S3_BUCKET,
          // MinIO atrás do EasyPanel: o certificado vale só para o host base,
          // não para "<bucket>.host". Path-style evita o erro de TLS no upload.
          forcePathStyle: true,
        }),
      },
    });

    await egressClient.startRoomCompositeEgress(
      roomName,
      {
        file: fileOutput,
      },
      {
        layout: 'speaker',
        // 480p + 24fps: reuniões são "cabeça falante", então isso mantém boa
        // legibilidade gastando bem menos CPU/memória por gravação (mais
        // gravações simultâneas no mesmo host) e gerando arquivos menores.
        encodingOptions: new EncodingOptions({
          width: 854,
          height: 480,
          framerate: 24,
          videoBitrate: 1000,
          audioBitrate: 128,
        }),
      },
    );

    // Metadados da reunião (título/host/participantes) para o worker usar no
    // nome da pasta do Drive e na identificação dos speakers. Não falha a gravação.
    try {
      const title = req.nextUrl.searchParams.get('title') ?? '';
      const host = req.nextUrl.searchParams.get('host') ?? '';
      // Título/host CADASTRADOS na reunião (agenda/instant) — fonte da verdade.
      // Sem isso, o worker nomeia a pasta do Drive com o nome da sala (meet_<uuid>).
      const owner = (await getRoomOwners([roomName])).get(roomName);
      const dbTitle = (owner?.title ?? '').trim();
      const dbHost = (owner?.hostName ?? '').trim();
      // Mescla título/host com o que já existe (ex.: definidos pelo CRM ao
      // agendar), sem sobrescrever com valores vazios quando o convidado entra
      // primeiro. Já a lista de participantes é RESETADA a cada novo egress:
      // nomes de reuniões antigas na mesma sala contaminavam o prompt do worker
      // e o modelo "encontrava" na gravação gente que não estava presente.
      const existing = (await readJson<MeetingMeta>(metaKey(roomName))) ?? {};
      // Nomes já registrados HÁ POUCO (webhook/POST de quem entrou antes do
      // host disparar a gravação) são desta sessão e ficam; só nomes de uma
      // sessão antiga na mesma sala são descartados.
      const updatedAt = existing.participantsUpdatedAt
        ? new Date(existing.participantsUpdatedAt).getTime()
        : 0;
      const recent =
        Date.now() - updatedAt <= PARTICIPANTS_SESSION_WINDOW_MS ? (existing.participants ?? []) : [];
      await writeJson(metaKey(roomName), {
        title: title || dbTitle || existing.title || '',
        host: host || dbHost || existing.host || '',
        // Empresa cliente (tenant) do banco: elenco de fallback da transcrição
        // quando o nome digitado pelo convidado não chega ao servidor.
        client: (owner?.clientName ?? '').trim() || existing.client || '',
        // Medição no Nextrace (o worker não lê o banco): o anfitrião CADASTRADO
        // (id e nome do banco, sempre juntos; `host` acima é o nome digitado por
        // quem iniciou a gravação, que pode ser um co-anfitrião) e o setor.
        ...(owner?.hostId
          ? { hostId: owner.hostId, hostName: dbHost || undefined }
          : { hostId: existing.hostId, hostName: existing.hostName }),
        sector: owner?.sector || existing.sector || undefined,
        createdAt: new Date().toISOString(),
        // Dedup canônico: nome digitado e nome do banco costumam ser a MESMA
        // pessoa com grafia diferente ("MARIZA" vs "Mariza").
        participants: mergeParticipants(recent, [host, dbHost].filter(Boolean) as string[]),
        participantsUpdatedAt: new Date().toISOString(),
      });
    } catch (e) {
      console.error('Falha ao gravar metadados da reunião:', e);
    }

    return new NextResponse(null, { status: 200 });
  } catch (error) {
    if (error instanceof Error) {
      return new NextResponse(error.message, { status: 500 });
    }
  }
}
