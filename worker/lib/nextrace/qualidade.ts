/**
 * A qualidade da IA do Meet no Nextrace: duas notas (Scores), sem custo extra de IA, tiradas de conferências que o
 * Meet já faz no código. A metodologia vale para todos os sistemas da Legacy (PADRAO-CONEXAO.md do Nextrace, seção 11).
 *
 * 1. `revisao-da-ia` (APROVADO ou REPROVADO): cada conferência vira um evento `conferencia` no trace, com o veredito e
 *    os defeitos na saída; a nota fica no evento. Só os defeitos GRAVES reprovam:
 *    - transcrição: "Transcrição vazia" (grave: o provedor falhou em trechos e não sobrou fala nenhuma); "Trecho do
 *      áudio pulado" (menor: o provedor não transcreveu um pedaço, o resto está lá). Gravação sem falha e sem fala
 *      (ninguém falou, o cliente não apareceu) não é defeito da IA: aparece só no desfecho, como NÃO ENTREGOU;
 *    - quem fala: o Meet só aceita da IA um nome da lista de participantes, um nome por voz e, para quem não está na
 *      lista, só um nome que aparece escrito na conversa (`speakerMap.ts`). O que a IA respondeu fora disso é grave
 *      ("Nome fora da lista", "Mesmo nome em duas vozes", "Nome que não aparece na conversa", "Resposta sem o mapa das
 *      vozes"). A voz que ficou sem nome ("Falante A") é menor: a IA disse que não sabia, e isso é o certo quando falta
 *      evidência;
 *    - resumo: "Resumo vazio" (grave: o Meet descarta o resumo); "Sugestão sem pilar válido" e "Item sem título ou
 *      ação" (menores: o Meet tira o pilar ou o item e guarda o resto).
 * 2. `desfecho` (ENTREGOU, NÃO ENTREGOU ou ERRO): como a ação terminou, com o motivo no comentário. No Meet não há
 *    "PASSOU PARA A EQUIPE": a transcrição e o resumo vão direto para a tela da gravação.
 *
 * Puro: sem rede e sem banco (o envio está em `enviar.ts`).
 */
import { norm } from '../participants';

/** O nome da nota de revisão. É o mesmo em todos os sistemas: o Nextrace procura por ele. */
export const NOTA_DA_REVISAO = 'revisao-da-ia';
/** O nome da nota de desfecho, também igual em todos os sistemas. */
export const NOTA_DO_DESFECHO = 'desfecho';
/** O nome do evento de cada conferência no trace. */
export const EVENTO_DA_CONFERENCIA = 'conferencia';

export type Veredito = 'APROVADO' | 'REPROVADO';

export const DESFECHOS = {
  /** O resultado da IA chegou à tela da gravação. */
  entregou: 'ENTREGOU',
  /** A IA respondeu, mas não saiu nada que a pessoa possa usar. */
  naoEntregou: 'NÃO ENTREGOU',
  /** O sistema falhou antes de entregar. */
  erro: 'ERRO',
} as const;
export type Desfecho = (typeof DESFECHOS)[keyof typeof DESFECHOS];

/** Os tipos de defeito, com o nome que aparece na tela do Nextrace e a gravidade. */
export const DEFEITOS = {
  transcricao_vazia: { categoria: 'Transcrição vazia', gravidade: 'grave' },
  trecho_pulado: { categoria: 'Trecho do áudio pulado', gravidade: 'menor' },
  sem_mapa: { categoria: 'Resposta sem o mapa das vozes', gravidade: 'grave' },
  nome_fora_da_lista: { categoria: 'Nome fora da lista', gravidade: 'grave' },
  nome_repetido: { categoria: 'Mesmo nome em duas vozes', gravidade: 'grave' },
  nome_inventado: { categoria: 'Nome que não aparece na conversa', gravidade: 'grave' },
  voz_sem_nome: { categoria: 'Voz sem nome', gravidade: 'menor' },
  resumo_vazio: { categoria: 'Resumo vazio', gravidade: 'grave' },
  sugestao_sem_pilar: { categoria: 'Sugestão sem pilar válido', gravidade: 'menor' },
  item_incompleto: { categoria: 'Item sem título ou ação', gravidade: 'menor' },
} as const satisfies Record<string, { categoria: string; gravidade: 'grave' | 'menor' }>;
export type TipoDeDefeito = keyof typeof DEFEITOS;

/** Limite de defeitos guardados por conferência. */
const MAX_DEFEITOS = 20;
const LIMITE_MOTIVO = 300;

function veredito(defeitos: TipoDeDefeito[]): Veredito {
  return defeitos.some((d) => DEFEITOS[d].gravidade === 'grave') ? 'REPROVADO' : 'APROVADO';
}

/** "1 defeito: Transcrição vazia; 2 defeitos menores: Trecho do áudio pulado". */
function comentario(defeitos: TipoDeDefeito[]): string | undefined {
  const graves = defeitos.filter((d) => DEFEITOS[d].gravidade === 'grave');
  const menores = defeitos.filter((d) => DEFEITOS[d].gravidade === 'menor');
  const parte = (lista: TipoDeDefeito[], um: string, varios: string) => {
    if (!lista.length) return null;
    const nomes = [...new Set(lista.map((d) => DEFEITOS[d].categoria))].join(', ');
    return `${lista.length} ${lista.length === 1 ? um : varios}: ${nomes}`;
  };
  const partes = [
    parte(graves, 'defeito', 'defeitos'),
    parte(menores, 'defeito menor', 'defeitos menores'),
  ].filter(Boolean);
  return partes.length ? partes.join('; ') : undefined;
}

/**
 * Uma conferência: o evento `conferencia` e a nota `revisao-da-ia` nele, prontos para o SDK (sem o `traceId`).
 * - `quando`: a hora da conferência, logo depois da resposta da IA que ela confere;
 * - `eventoId`: um UUID novo; a nota usa `<eventoId>-revisao`, e um reenvio atualiza em vez de duplicar.
 */
export function montarConferencia(
  oQue: string,
  quando: Date,
  defeitos: TipoDeDefeito[],
  eventoId: string,
) {
  const lista = defeitos.slice(0, MAX_DEFEITOS);
  const v = veredito(lista);
  const texto = comentario(lista);
  return {
    evento: {
      id: eventoId,
      name: EVENTO_DA_CONFERENCIA,
      startTime: quando,
      input: { oQue },
      output: {
        veredito: v,
        defeitos: lista.map((d) => ({
          categoria: DEFEITOS[d].categoria,
          gravidade: DEFEITOS[d].gravidade,
        })),
      },
    },
    nota: {
      id: `${eventoId}-revisao`,
      name: NOTA_DA_REVISAO,
      dataType: 'CATEGORICAL' as const,
      value: v,
      observationId: eventoId,
      ...(texto ? { comment: texto } : {}),
    },
  };
}

/** A nota `desfecho` da ação, pronta para o SDK (sem o `traceId`). O motivo é uma frase do código, nunca uma exceção. */
export function montarDesfecho(acaoId: string, valor: Desfecho, motivo: string) {
  return {
    id: `${acaoId}-desfecho`,
    name: NOTA_DO_DESFECHO,
    dataType: 'CATEGORICAL' as const,
    value: valor,
    comment: motivo.slice(0, LIMITE_MOTIVO),
  };
}

// ── As conferências do Meet ──────────────────────────────────────────────────────────────────────

/**
 * A transcrição: vazia por falha nos trechos é grave; cada trecho pulado, menor. Vazia sem trecho pulado é uma gravação
 * sem fala, e não defeito da IA (mesma regra do Meet, que só marca a transcrição como falha nesse caso).
 */
export function defeitosDaTranscricao(falas: number, trechosPulados: number): TipoDeDefeito[] {
  return [
    ...(falas === 0 && trechosPulados > 0 ? (['transcricao_vazia'] as const) : []),
    ...Array.from({ length: Math.max(0, trechosPulados) }, () => 'trecho_pulado' as const),
  ];
}

/** Texto para procurar um nome: sem acento, minúsculo, pontuação vira espaço (igual a `speakerMap.ts`). */
const procuravel = (s: string) =>
  ` ${norm(s)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `;

/**
 * Quem fala: compara o que a IA respondeu (`entradas`) com as regras que o Meet aplica antes de aceitar
 * (`validateMapping`, em `speakerMap.ts`) e com o mapa que ficou (`mapaAceito`).
 * - `entradas` `null`: a resposta não tinha o mapa;
 * - `textoDaAmostra`: o trecho da conversa que a IA leu (um nome de fora da lista só vale se estiver escrito ali);
 * - `confiancaMinima`: abaixo dela o Meet ignora a resposta (a IA disse que não tinha certeza), e não é defeito.
 * Como em `validateMapping`, vale a resposta de maior confiança de cada voz.
 */
export function defeitosDosFalantes(
  entradas: Array<{
    label?: unknown;
    name?: unknown;
    inferredName?: unknown;
    confidence?: unknown;
  }> | null,
  rotulos: string[],
  participantes: string[],
  mapaAceito: Record<string, string>,
  textoDaAmostra: string,
  confiancaMinima: number,
): TipoDeDefeito[] {
  if (!entradas) return ['sem_mapa'];
  const naLista = new Set(participantes.map(norm));
  const amostra = procuravel(textoDaAmostra);
  const semNome = (n: string) => !n || n === 'desconhecido';

  // A resposta que vale para cada voz: a de maior confiança, acima do mínimo.
  const porVoz = new Map<string, { nome: string; inferido: string; confianca: number }>();
  for (const e of entradas) {
    const rotulo = String(e?.label ?? '').trim();
    const confianca = Number(e?.confidence ?? 0);
    if (!rotulos.includes(rotulo) || !(confianca >= confiancaMinima)) continue;
    const atual = porVoz.get(rotulo);
    if (atual && atual.confianca >= confianca) continue;
    porVoz.set(rotulo, {
      nome: norm(String(e?.name ?? '')),
      inferido: String(e?.inferredName ?? '').trim(),
      confianca,
    });
  }

  const defeitos: TipoDeDefeito[] = [];
  const vozesPorNome = new Map<string, number>();
  for (const { nome, inferido } of porVoz.values()) {
    if (!semNome(nome)) {
      if (!naLista.has(nome)) defeitos.push('nome_fora_da_lista');
      else vozesPorNome.set(nome, (vozesPorNome.get(nome) ?? 0) + 1);
      continue;
    }
    // Sem nome da lista: o nome de fora só vale se estiver escrito na conversa.
    if (
      !semNome(norm(inferido)) &&
      !naLista.has(norm(inferido)) &&
      !amostra.includes(` ${procuravel(inferido).trim()} `)
    ) {
      defeitos.push('nome_inventado');
    }
  }
  for (const vozes of vozesPorNome.values()) if (vozes > 1) defeitos.push('nome_repetido');
  for (const rotulo of rotulos)
    if ((mapaAceito[rotulo] ?? 'Falante ').startsWith('Falante ')) defeitos.push('voz_sem_nome');
  return defeitos;
}

function objetoOuVazio(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function lista(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

/** O resumo: compara a resposta crua da IA com o que o Meet guardou (`normalizeResumo`). */
export function defeitosDoResumo(
  cru: unknown,
  guardado: { sugestoes: Array<{ pilar: string }> },
  vazio: boolean,
): TipoDeDefeito[] {
  if (vazio) return ['resumo_vazio'];
  const r = objetoOuVazio(cru);
  const defeitos: TipoDeDefeito[] = [];
  // Os itens que o Meet descarta (`normalizeResumo`): sem o texto principal. Item a mais que o teto não conta: não é
  // defeito da IA.
  const semTexto = (v: unknown) => typeof v !== 'string' || !v.trim();
  const perdidos =
    lista(r.assuntos).filter((x) => semTexto(objetoOuVazio(x).titulo)).length +
    lista(r.decisoes).filter(semTexto).length +
    lista(r.proximos_passos).filter((x) => semTexto(objetoOuVazio(x).acao)).length +
    lista(r.retomar).filter(semTexto).length +
    lista(r.sugestoes).filter((x) => semTexto(objetoOuVazio(x).sugestao)).length;
  for (let i = 0; i < perdidos; i++) defeitos.push('item_incompleto');
  for (const s of guardado.sugestoes) if (!s.pilar) defeitos.push('sugestao_sem_pilar');
  return defeitos;
}
