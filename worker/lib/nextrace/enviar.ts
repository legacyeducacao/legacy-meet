/**
 * Envia a medição de uma ação ao Nextrace, em segundo plano.
 *
 * Regras (o porquê está em `medicao.ts` e no PADRAO-CONEXAO.md do Nextrace):
 * - a transcrição e o resumo nunca esperam o Nextrace: `enviar()` volta na hora e o envio segue sozinho;
 * - nada aqui lança erro: Nextrace fora do ar, chave errada ou SDK que não carrega viram um aviso no log;
 * - o SDK é carregado com `import()` dentro de `try`: se o pacote faltar, o serviço sobe igual e só a medição fica
 *   desligada;
 * - por que `langfuse` aparece aqui: o Nextrace é feito a partir do Langfuse 2.95 (código aberto, licença MIT). O
 *   pacote que entrega os dados é o SDK oficial deles, na linha 3.x, a única de JavaScript que o Nextrace entende. Ele
 *   não fala com a empresa Langfuse: manda só para `NEXTRACE_URL`. A versão é fixa (3.39.2); a 4 ou mais nova NÃO
 *   funciona.
 *
 * Serve ao worker e ao app (cada um com as SUAS variáveis `NEXTRACE_*`, de projetos diferentes no Nextrace).
 */
import {
  configDoAmbiente,
  montarGeracaoDaTranscricao,
  montarGeracaoDeChat,
  montarTrace,
} from './medicao';
import type { Acao, ChamadaDeTranscricao, PedidoDeChat, TentativaDeChat } from './medicao';
import { montarConferencia, montarDesfecho } from './qualidade';
import type { Desfecho, TipoDeDefeito } from './qualidade';

/** O pedaço do SDK que usamos. */
type ClienteNextrace = {
  trace(body: Record<string, unknown>): { id: string };
  generation(body: Record<string, unknown>): { id: string };
  event(body: Record<string, unknown>): { id: string };
  score(body: Record<string, unknown>): unknown;
  flushAsync(): Promise<unknown>;
  on(evento: string, ouvinte: (e: unknown) => void): unknown;
};

/** Tempo máximo de um envio. Passou disso, desiste. */
const PRAZO_DO_ENVIO_MS = 15_000;

let cliente: Promise<ClienteNextrace | null> | null = null;

function obterCliente(): Promise<ClienteNextrace | null> {
  if (!cliente) cliente = criarCliente();
  return cliente;
}

async function criarCliente(): Promise<ClienteNextrace | null> {
  const r = configDoAmbiente((nome) => process.env[nome]);
  if (!r.ok) {
    if (!r.silencioso) console.warn(`[nextrace] medição desligada: ${r.motivo}`);
    return null;
  }
  try {
    // SDK do Langfuse = o "carteiro" do Nextrace (ver o topo deste arquivo).
    const { Langfuse } = await import('langfuse');
    const lf = new Langfuse({
      publicKey: r.config.publicKey,
      secretKey: r.config.secretKey,
      baseUrl: r.config.baseUrl,
      // Envio só quando pedimos (flushAsync), nunca por relógio.
      flushAt: 50,
      flushInterval: 0,
      requestTimeout: 10_000,
      fetchRetryCount: 1,
      fetchRetryDelay: 1_000,
    }) as unknown as ClienteNextrace;
    lf.on('error', (e) => {
      const msg = e instanceof Error ? e.message : String(e);
      console.warn(`[nextrace] falha ao enviar a medição: ${msg.slice(0, 300)}`);
    });
    return lf;
  } catch (e) {
    console.warn(
      `[nextrace] o SDK não carregou; medição desligada: ${e instanceof Error ? e.message : String(e)}`,
    );
    return null;
  }
}

function comPrazo<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const prazo = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      console.warn(`[nextrace] envio passou de ${ms / 1000}s; desistindo`);
      resolve(undefined);
    }, ms);
    // Não segura o processo vivo só por causa do prazo.
    (timer as { unref?: () => void }).unref?.();
  });
  return Promise.race([p, prazo]).finally(() => clearTimeout(timer));
}

/** Um item da ação, já montado, esperando o envio. */
type Item =
  | { tipo: 'generation'; corpo: Record<string, unknown> }
  | { tipo: 'event'; corpo: Record<string, unknown> }
  | { tipo: 'score'; corpo: Record<string, unknown> };

/**
 * A medição de UMA ação. Junta as chamadas, as conferências e o desfecho e manda tudo de uma vez no fim, com
 * `enviar()`. Cada método só monta (nunca lança); quem chama não precisa de `try`.
 */
export class MedicaoDaAcao {
  private readonly itens: Item[] = [];
  private enviada = false;
  /** Quantas chamadas de chat já foram registradas (a 2ª em diante ganha "nova tentativa" no passo). */
  private tentativas = new Map<string, number>();

  constructor(readonly acao: Acao) {}

  private guardar(montar: () => Item | Item[]): void {
    try {
      const r = montar();
      this.itens.push(...(Array.isArray(r) ? r : [r]));
    } catch (e) {
      console.warn(
        `[nextrace] item da medição não montado: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  /** Uma tentativa de chat (o Meet tenta de novo sozinho em 429/5xx; cada tentativa é uma chamada paga). */
  chat(passo: string, pedido: PedidoDeChat, tentativa: TentativaDeChat): void {
    const n = (this.tentativas.get(passo) ?? 0) + 1;
    this.tentativas.set(passo, n);
    const nome = n === 1 ? passo : `${passo}-nova-tentativa`;
    this.guardar(() => ({
      tipo: 'generation',
      corpo: montarGeracaoDeChat(nome, pedido, tentativa),
    }));
  }

  /** A transcrição da gravação. */
  transcricao(c: ChamadaDeTranscricao): void {
    this.guardar(() => ({ tipo: 'generation', corpo: montarGeracaoDaTranscricao(c) }));
  }

  /** Uma conferência do que a IA devolveu: o evento e a nota `revisao-da-ia`. */
  conferencia(oQue: string, quando: Date, defeitos: TipoDeDefeito[]): void {
    this.guardar(() => {
      const { evento, nota } = montarConferencia(oQue, quando, defeitos, crypto.randomUUID());
      return [
        { tipo: 'event', corpo: evento },
        { tipo: 'score', corpo: nota },
      ];
    });
  }

  /** Quantas chamadas de IA a ação já tem (sem nenhuma, não há o que medir). */
  get chamadas(): number {
    return this.itens.filter((i) => i.tipo === 'generation').length;
  }

  /**
   * Manda tudo, com o desfecho. Volta na hora; o envio segue em segundo plano e nunca lança erro. Só manda uma vez, e
   * só se a ação chegou a chamar a IA.
   */
  enviar(desfecho?: { valor: Desfecho; motivo: string }): Promise<void> {
    if (this.enviada || this.chamadas === 0) return Promise.resolve();
    this.enviada = true;
    if (desfecho) {
      this.guardar(() => ({
        tipo: 'score',
        corpo: montarDesfecho(this.acao.acaoId, desfecho.valor, desfecho.motivo),
      }));
    }
    const itens = [...this.itens];
    return (async () => {
      const lf = await obterCliente();
      if (!lf) return;
      const { id: traceId } = lf.trace(montarTrace(this.acao));
      for (const item of itens) {
        if (item.tipo === 'generation') lf.generation({ ...item.corpo, traceId });
        else if (item.tipo === 'event') lf.event({ ...item.corpo, traceId });
        else lf.score({ ...item.corpo, traceId });
      }
      await comPrazo(lf.flushAsync(), PRAZO_DO_ENVIO_MS);
    })().catch((e) => {
      console.warn(
        `[nextrace] medição não registrada: ${e instanceof Error ? e.message : String(e)}`,
      );
    });
  }
}
