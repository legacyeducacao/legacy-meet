/**
 * Medição das chamadas de IA do Legacy Meet no Nextrace, a plataforma interna da Legacy que mostra custo, tempo,
 * modelo, erros e qualidade da IA de cada sistema.
 *
 * Este arquivo é PURO (sem rede, sem banco, sem MinIO): monta o que vai para o Nextrace e roda nos testes do
 * `vitest`. Quem envia é `enviar.ts`. Visão geral, segredos e como conferir: `README.md` desta pasta.
 *
 * Serve aos dois serviços do Meet, cada um no SEU projeto do Nextrace (as chaves `NEXTRACE_*` de cada serviço no
 * EasyPanel apontam para um projeto diferente):
 * - o worker de transcrição (`legacy-meet-transcription`): a transcrição da gravação (AssemblyAI) e a identificação
 *   de quem fala (LLM Gateway da AssemblyAI ou OpenRouter);
 * - o app (`legacy-meet`): o resumo da reunião da Executoria (LLM Gateway da AssemblyAI). O app importa daqui, como
 *   já faz com `worker/lib/participants.ts`.
 *
 * O padrão é o mesmo em todos os sistemas da Legacy (PADRAO-CONEXAO.md, no repositório do Nextrace). No Meet:
 * - uma AÇÃO vira um trace (transcrever uma gravação, resumir uma reunião); cada chamada ao modelo, uma generation;
 * - a pessoa é o ANFITRIÃO da reunião (alguém da equipe da Legacy), pelo id dele no banco do Meet, que é o mesmo do
 *   Legacy Plan, e pelo nome; a empresa cliente vai na tag `cliente:<nome>`;
 * - o texto da transcrição NÃO vai ao Nextrace: na transcrição vão só os números (minutos de áudio, falas, vozes). Os
 *   pedidos de texto à IA (identificar as vozes, resumir) vão como nos outros sistemas, cortados no teto, e o Nextrace
 *   apaga em 90 dias;
 * - nada aqui pode derrubar ou atrasar a transcrição ou o resumo.
 */

/** As tarefas do Meet: o nome do trace. Não mudam depois de publicadas (é por elas que o Nextrace agrupa o gasto). */
export const TAREFAS = {
  /** O worker transcreve a gravação e identifica quem fala. */
  'transcrever-reuniao': 'Transcrever a gravação da reunião e dar nome a cada voz',
  /** O app resume a reunião da Executoria quando a transcrição fica pronta (ou pelo botão na gravação). */
  'resumo-da-reuniao': 'Resumir a reunião da Executoria para a próxima reunião com o cliente',
} as const;
export type Tarefa = keyof typeof TAREFAS;

/** Teto por trecho de texto da entrada. Acima disso, o texto é cortado. */
export const LIMITE_TEXTO_PARTE = 20_000;

/** Teto da resposta do modelo. */
export const LIMITE_TEXTO_SAIDA = 50_000;

/** Teto da mensagem de erro. */
const LIMITE_TEXTO_ERRO = 1_000;

const NUMERO = new Intl.NumberFormat('pt-BR');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── A ação ───────────────────────────────────────────────────────────────────────────────────────

/** A reunião de onde veio a ação: quem conduziu e para qual cliente. */
export type Reuniao = {
  /** Nome da sala (`meet_<...>`). Vai nos metadados, para achar a gravação. */
  sala?: string | null;
  /** Id da gravação (`<sala>__<data>`). Vai nos metadados, para achar a gravação exata quando a sala tem várias. */
  gravacao?: string | null;
  /** Id do anfitrião (`meetings.host_id`, o mesmo id do Legacy Plan). */
  anfitriaoId?: string | null;
  /** Nome do anfitrião. */
  anfitriao?: string | null;
  /** Nome da empresa cliente. */
  cliente?: string | null;
  /** Setor da reunião (`executoria`, `comercial`). */
  setor?: string | null;
};

/** Uma ação: vira UM trace no Nextrace, com todas as chamadas de IA dela dentro. */
export type Acao = {
  tarefa: Tarefa;
  /** Id do trace: um UUID novo por ação. */
  acaoId: string;
  /** Quem fez a chamada (ex.: `worker-transcricao`). Vira a tag `origem:<...>`. */
  origem: string;
  reuniao: Reuniao;
};

/** Começa uma ação: um trace novo, com id próprio. */
export function novaAcao(
  tarefa: Tarefa,
  origem: string,
  reuniao: Reuniao,
  id: string = crypto.randomUUID(),
): Acao {
  return { tarefa, acaoId: id, origem, reuniao };
}

function idOuNull(valor: unknown): string | null {
  return typeof valor === 'string' && UUID.test(valor.trim()) ? valor.trim().toLowerCase() : null;
}

/** Nome sem espaços sobrando e com no máximo 80 caracteres; vazio vira `undefined`. */
export function nomeLimpo(valor: unknown): string | undefined {
  if (typeof valor !== 'string') return undefined;
  const limpo = valor.replace(/\s+/g, ' ').trim();
  return limpo ? limpo.slice(0, 80) : undefined;
}

/** Setor como vai na tag: minúsculo, só letras, números e hífen. */
function setorLimpo(valor: unknown): string | undefined {
  if (typeof valor !== 'string') return undefined;
  const s = valor.trim().toLowerCase();
  return /^[a-z0-9-]{1,30}$/.test(s) ? s : undefined;
}

// ── Para onde vai ────────────────────────────────────────────────────────────────────────────────

export type ConfigNextrace = { publicKey: string; secretKey: string; baseUrl: string };

export type ResultadoConfig =
  | { ok: true; config: ConfigNextrace }
  /** `silencioso`: nada configurado (ex.: máquina local), não é erro. */
  | { ok: false; motivo: string; silencioso?: boolean };

/**
 * Nomes das variáveis de ambiente (EasyPanel → serviço → Ambiente). Levam o nome do Nextrace de propósito: quem for
 * manter procura "nextrace" e acha tudo. O SDK por baixo é o do Langfuse (ver `enviar.ts`), mas recebe os valores
 * daqui; não lê variável nenhuma por conta própria.
 */
export const VARIAVEIS = {
  chavePublica: 'NEXTRACE_PUBLIC_KEY',
  chaveSecreta: 'NEXTRACE_SECRET_KEY',
  endereco: 'NEXTRACE_URL',
} as const;

/** Nomes da documentação do Langfuse. Quem copiar de lá vai criar estes; a medição avisa no log. */
const NOMES_DO_LANGFUSE = [
  'LANGFUSE_PUBLIC_KEY',
  'LANGFUSE_SECRET_KEY',
  'LANGFUSE_BASEURL',
  'LANGFUSE_HOST',
];

/**
 * Lê a configuração das variáveis de ambiente. Nunca devolve nem registra o valor das chaves, só o motivo de a medição
 * estar desligada. O endereço é OBRIGATÓRIO e nunca pode ser do Langfuse: sem endereço, o SDK mandaria os dados para
 * os servidores do Langfuse, e isso é proibido na Legacy.
 */
export function configDoAmbiente(ler: (nome: string) => string | undefined): ResultadoConfig {
  const { chavePublica, chaveSecreta, endereco: varEndereco } = VARIAVEIS;
  const publicKey = ler(chavePublica)?.trim() ?? '';
  const secretKey = ler(chaveSecreta)?.trim() ?? '';
  const endereco = ler(varEndereco)?.trim() ?? '';

  if (!publicKey && !secretKey && !endereco) {
    if (NOMES_DO_LANGFUSE.some((nome) => ler(nome)?.trim())) {
      return {
        ok: false,
        motivo: `há variáveis LANGFUSE_*, mas os nomes certos são ${chavePublica}, ${chaveSecreta} e ${varEndereco}`,
      };
    }
    return {
      ok: false,
      motivo: 'medição desligada: nenhuma variável NEXTRACE_* definida',
      silencioso: true,
    };
  }
  if (!publicKey || !secretKey)
    return { ok: false, motivo: `falta ${chavePublica} ou ${chaveSecreta}` };
  if (publicKey.startsWith('sk-') || secretKey.startsWith('pk-')) {
    return { ok: false, motivo: `${chavePublica} e ${chaveSecreta} estão trocadas` };
  }
  if (!endereco) return { ok: false, motivo: `falta ${varEndereco} (o endereço do Nextrace)` };

  let url: URL;
  try {
    url = new URL(endereco);
  } catch {
    return { ok: false, motivo: `${varEndereco} não é um endereço válido` };
  }
  // "langfuse.com." (com ponto no fim) é o mesmo endereço que "langfuse.com".
  const host = url.hostname.replace(/\.+$/, '');
  const local = host === 'localhost' || host === '127.0.0.1';
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    return { ok: false, motivo: `${varEndereco} precisa começar com https://` };
  }
  if (/(^|\.)langfuse\.com$/i.test(host)) {
    return {
      ok: false,
      motivo: `${varEndereco} aponta para os servidores do Langfuse; use o endereço do Nextrace`,
    };
  }
  const caminho = url.pathname.replace(/\/+$/, '');
  return { ok: true, config: { publicKey, secretKey, baseUrl: url.origin + caminho } };
}

// ── Textos ───────────────────────────────────────────────────────────────────────────────────────

/** O valor como objeto, para ler campos sem `any`; outra coisa vira `undefined`. */
export function objeto(valor: unknown): Record<string, unknown> | undefined {
  return valor && typeof valor === 'object' && !Array.isArray(valor)
    ? (valor as Record<string, unknown>)
    : undefined;
}

/** Corta um texto longo e diz quanto ele tinha. Tira o caractere nulo, que o Postgres recusa dentro de JSON. */
export function cortarTexto(texto: string, limite: number): string {
  const limpo = texto.includes('\u0000') ? texto.split('\u0000').join('') : texto;
  if (limpo.length <= limite) return limpo;
  let fim = limite;
  // Não partir um emoji ao meio: metade dele vira JSON que o Postgres recusa.
  const codigo = limpo.charCodeAt(fim - 1);
  if (codigo >= 0xd800 && codigo <= 0xdbff) fim -= 1;
  return `${limpo.slice(0, fim)}\n… [cortado: ${NUMERO.format(limpo.length)} caracteres no total]`;
}

function textoCurto(valor: unknown, limite: number): string | undefined {
  if (typeof valor !== 'string') return undefined;
  const limpo = valor.trim();
  return limpo ? limpo.slice(0, limite) : undefined;
}

function inteiro(valor: unknown): number | undefined {
  return typeof valor === 'number' && Number.isFinite(valor) && valor >= 0
    ? Math.round(valor)
    : undefined;
}

function numeroValido(valor: unknown): number | undefined {
  return typeof valor === 'number' && Number.isFinite(valor) && valor >= 0 ? valor : undefined;
}

// ── O trace ──────────────────────────────────────────────────────────────────────────────────────

/** Tags do trace: as dimensões que ficam para sempre no Nextrace. Nunca nome de pessoa. */
export function tagsDaAcao(acao: Acao): string[] {
  const cliente = nomeLimpo(acao.reuniao.cliente);
  const setor = setorLimpo(acao.reuniao.setor);
  return [
    `origem:${acao.origem}`,
    ...(cliente ? [`cliente:${cliente}`] : []),
    ...(setor ? [`setor:${setor}`] : []),
  ];
}

/**
 * O trace da ação, pronto para o SDK. Vai junto de toda chamada e de toda nota: o Nextrace junta os envios pelo id.
 * A pessoa é o anfitrião (equipe da Legacy): o id vai em `userId` e o nome em `metadata.nextrace.pessoa`, que o
 * Nextrace mostra no lugar do id.
 */
export function montarTrace(acao: Acao) {
  const pessoaId = idOuNull(acao.reuniao.anfitriaoId);
  const pessoa = nomeLimpo(acao.reuniao.anfitriao);
  const sala = textoCurto(acao.reuniao.sala, 120);
  const gravacao = textoCurto(acao.reuniao.gravacao, 160);
  const metadata: Record<string, unknown> = {
    ...(pessoaId && pessoa ? { nextrace: { pessoa } } : {}),
    ...(sala ? { sala } : {}),
    ...(gravacao ? { gravacao } : {}),
  };
  return {
    id: acao.acaoId,
    name: acao.tarefa,
    ...(pessoaId ? { userId: pessoaId } : {}),
    tags: tagsDaAcao(acao),
    ...(Object.keys(metadata).length ? { metadata } : {}),
  };
}

// ── Quanto custou ────────────────────────────────────────────────────────────────────────────────

/**
 * Tokens e custo no formato que o Nextrace guarda. Vai no campo `usage` (o antigo) e NÃO em
 * `usageDetails`/`costDetails`: o Nextrace é a linha 2 do Langfuse e descarta esses dois campos novos sem avisar.
 */
export type UsoNextrace = {
  input?: number;
  output?: number;
  total?: number;
  unit?: 'TOKENS';
  totalCost?: number;
};

/**
 * Lê o `usage` de uma resposta de chat. O LLM Gateway da AssemblyAI manda `input_tokens`/`output_tokens` e NÃO manda
 * o custo: o Nextrace calcula pelo preço do modelo cadastrado em "Modelos e preços" (ex.: `gemini-2.5-flash`). O
 * OpenRouter manda `prompt_tokens`/`completion_tokens` e `cost`, o valor exato cobrado, que vai no lugar do cálculo.
 */
export function usoDaResposta(usage: unknown): UsoNextrace | undefined {
  const u = objeto(usage);
  if (!u) return undefined;
  const input = inteiro(u.prompt_tokens) ?? inteiro(u.input_tokens);
  const saida = inteiro(u.completion_tokens) ?? inteiro(u.output_tokens);
  const total =
    inteiro(u.total_tokens) ??
    (input !== undefined && saida !== undefined ? input + saida : undefined);
  // O Gemini 2.5 "pensa" antes de responder, e o pensamento é cobrado como saída. Quando o total passa de
  // entrada + saída, a diferença é esse pensamento: entra na saída, para o Nextrace cobrar o preço certo.
  const output =
    saida !== undefined && input !== undefined && total !== undefined && total > input + saida
      ? total - input
      : saida;
  const custo = numeroValido(u.cost);
  if (input === undefined && output === undefined && total === undefined && custo === undefined)
    return undefined;
  const temTokens = input !== undefined || output !== undefined || total !== undefined;
  return {
    ...(input !== undefined ? { input } : {}),
    ...(output !== undefined ? { output } : {}),
    ...(total !== undefined ? { total } : {}),
    ...(temTokens ? { unit: 'TOKENS' as const } : {}),
    ...(custo !== undefined ? { totalCost: custo } : {}),
  };
}

// ── Uma chamada de chat (texto → JSON) ───────────────────────────────────────────────────────────

/** Uma tentativa de chamada ao modelo, como o código de IA a vê. Quem preenche é quem chama (`llm.ts`, `chatJson.ts`). */
export type TentativaDeChat = {
  inicio: Date;
  fim: Date;
  /** Status HTTP. 0 = não chegou resposta (rede, tempo esgotado). */
  status: number;
  /** Resposta JSON, quando chegou uma (só `usage`, `model`, `id`/`request_id` e `choices` são lidos). */
  dados?: unknown;
  /** Motivo da falha, em uma frase. Com ele, a chamada vai como erro. */
  erro?: string;
};

/** O pedido feito ao modelo. */
export type PedidoDeChat = {
  /** Modelo pedido (ex.: `gemini-2.5-flash`). */
  modelo: string;
  /** Onde a chamada foi feita: `assemblyai` (LLM Gateway) ou `openrouter`. */
  provedor: 'assemblyai' | 'openrouter';
  prompt: string;
  parametros?: Record<string, string | number | boolean | null>;
};

/** O texto da resposta de chat (`choices[0].message.content`). */
export function textoDaResposta(dados: unknown): string | undefined {
  const escolhas = objeto(dados)?.choices;
  const conteudo = Array.isArray(escolhas)
    ? objeto(objeto(escolhas[0])?.message)?.content
    : undefined;
  return typeof conteudo === 'string' ? conteudo : undefined;
}

/** A generation de uma tentativa de chat, pronta para o SDK (sem o `traceId`, que `enviar.ts` põe). */
export function montarGeracaoDeChat(passo: string, pedido: PedidoDeChat, t: TentativaDeChat) {
  const dados = objeto(t.dados);
  const usage = objeto(dados?.usage);
  const uso = usoDaResposta(usage);
  const falhou = !!t.erro || t.status >= 400 || t.status === 0;
  // Falha sem custo e sem tokens na resposta: custo 0 com o aviso (senão o Nextrace acusaria "sem preço
  // cadastrado"). Falha COM tokens (resposta vazia ou cortada, que foi cobrada) vai com os tokens, e o Nextrace
  // calcula o custo pelo preço do modelo: o desperdício aparece.
  const temTokens = uso?.input !== undefined || uso?.output !== undefined;
  const custoDesconhecido = falhou && uso?.totalCost === undefined && !temTokens;
  const usoFinal: UsoNextrace | undefined = custoDesconhecido
    ? { ...(uso ?? {}), totalCost: 0 }
    : uso;
  const saida = textoDaResposta(dados);
  const escolhas = dados?.choices;
  const fimDaResposta = Array.isArray(escolhas)
    ? textoCurto(objeto(escolhas[0])?.finish_reason, 50)
    : undefined;
  const idNoProvedor = textoCurto(dados?.request_id, 100) ?? textoCurto(dados?.id, 100);
  const modeloRespondido =
    typeof dados?.model === 'string' && dados.model !== pedido.modelo ? dados.model : undefined;
  return {
    name: passo,
    model: pedido.modelo,
    modelParameters: pedido.parametros ?? {},
    input: [{ role: 'user', content: cortarTexto(pedido.prompt, LIMITE_TEXTO_PARTE) }],
    ...(typeof saida === 'string' ? { output: cortarTexto(saida, LIMITE_TEXTO_SAIDA) } : {}),
    startTime: t.inicio,
    endTime: t.fim,
    ...(usoFinal ? { usage: usoFinal } : {}),
    level: falhou ? ('ERROR' as const) : ('DEFAULT' as const),
    ...(falhou
      ? { statusMessage: cortarTexto(t.erro || `HTTP ${t.status}`, LIMITE_TEXTO_ERRO) }
      : {}),
    metadata: {
      status: t.status,
      provedor: pedido.provedor,
      ...(fimDaResposta ? { finishReason: fimDaResposta } : {}),
      ...(idNoProvedor ? { idNoProvedor } : {}),
      ...(modeloRespondido ? { modeloRespondido } : {}),
      ...(custoDesconhecido ? { custo: 'desconhecido' } : {}),
    },
  };
}

// ── A transcrição (áudio → falas) ────────────────────────────────────────────────────────────────

/** O que se sabe da transcrição de uma gravação. O texto das falas NÃO entra aqui. */
export type ChamadaDeTranscricao = {
  /** Modelo de fala (ex.: `universal-3-5-pro`). */
  modelo: string;
  /** `assemblyai` ou `gemini` (o caminho de reserva, pelo OpenRouter). */
  provedor: string;
  inicio: Date;
  fim: Date;
  /** Segundos de áudio cobrados. */
  segundosDeAudio?: number;
  /** Custo estimado pela tabela do provedor (não é a fatura). Sem ele, o custo vai como desconhecido. */
  custoEstimadoUsd?: number;
  /** Quantas falas saíram (0 = transcrição vazia). */
  falas: number;
  /** Quantas vozes diferentes a transcrição separou. */
  vozes: number;
  /** Trechos do áudio que o provedor não conseguiu transcrever. */
  trechosPulados: number;
  /** Quantas pessoas a reunião tinha registradas (vai como entrada, sem os nomes). */
  participantes: number;
  /** Id da transcrição no provedor (acha o caso no painel da AssemblyAI). */
  idNoProvedor?: string;
  /** Motivo da falha, numa frase escrita pelo código. Com ele, a chamada vai como erro. */
  erro?: string;
  /**
   * A falha é das que o provedor não cobra (a AssemblyAI não cobra transcrição que deu erro nem pedido recusado).
   * O custo vai como zero conhecido, e não como desconhecido.
   */
  semCobranca?: boolean;
};

function minutosLegiveis(segundos: number | undefined): string {
  if (segundos === undefined) return 'duração desconhecida';
  const min = segundos / 60;
  return `~${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(min)} min`;
}

/** A generation da transcrição, pronta para o SDK. Entrada e saída são só números: o áudio e as falas ficam no Meet. */
export function montarGeracaoDaTranscricao(c: ChamadaDeTranscricao) {
  const segundos = numeroValido(c.segundosDeAudio);
  const falhou = !!c.erro;
  const semCobranca = falhou && !!c.semCobranca;
  const custo = semCobranca ? 0 : numeroValido(c.custoEstimadoUsd);
  const custoDesconhecido = custo === undefined;
  // Só o custo. Os segundos de áudio vão nos metadados, e não no `usage`: o Nextrace guarda o `usage` nas colunas de
  // tokens, e os gráficos de tokens somariam segundos de áudio com tokens.
  const usage: UsoNextrace = { totalCost: custo ?? 0 };
  return {
    name: 'transcricao',
    model: c.modelo,
    modelParameters: {},
    // Sem a chave `data` nem texto começando com `data:`: o SDK trataria como mídia e tentaria subir à parte.
    input: {
      audio: `[áudio da reunião não enviado ao Nextrace: ${minutosLegiveis(segundos)}]`,
      participantesRegistrados: c.participantes,
    },
    ...(falhou
      ? {}
      : { output: { falas: c.falas, vozes: c.vozes, trechosPulados: c.trechosPulados } }),
    startTime: c.inicio,
    endTime: c.fim,
    usage,
    level: falhou ? ('ERROR' as const) : ('DEFAULT' as const),
    ...(falhou ? { statusMessage: cortarTexto(c.erro as string, LIMITE_TEXTO_ERRO) } : {}),
    metadata: {
      provedor: c.provedor,
      custo: semCobranca
        ? 'sem cobrança: o provedor não cobra a transcrição que falhou'
        : custoDesconhecido
          ? 'desconhecido'
          : 'estimado pela tabela do provedor',
      ...(segundos !== undefined ? { segundosDeAudio: Math.round(segundos) } : {}),
      ...(c.idNoProvedor ? { idNoProvedor: textoCurto(c.idNoProvedor, 100) } : {}),
    },
  };
}
