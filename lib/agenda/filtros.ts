/**
 * Filtros visuais da agenda. Só mudam o que aparece na tela, nunca a
 * disponibilidade.
 *
 * Dois eixos que se combinam:
 *   - "Reuniões": o que a reunião é (os kickoffs e as etapas da casa
 *     Financeira). Uma opção não engole a outra.
 *   - Produto do cliente (Impulsão, Legado...) e as camadas (turmas, bloqueios,
 *     feriados). As sessões de KickOff Impulsão contam como produto Impulsão.
 */
import { KICKOFF_TIPO } from '@/lib/kickoff/regras';
import { ETAPAS_DE_REUNIAO, nomeDaEtapa, type Calendario, type EventoDTO } from './tipos';

export type TipoDeReuniao =
  | 'todas'
  | 'kickoffs'
  | 'kickoff_legado'
  | 'kickoff_financeiro'
  | 'kickoff_impulsao'
  | 'rotinas_financeira';

export interface OpcaoDeReuniao {
  id: TipoDeReuniao;
  nome: string;
  /** 1 = dentro de "Kickoffs". */
  nivel: 0 | 1;
  /** Cor do bloco na grade, quando a opção tem uma (ex.: KickOff Impulsão). */
  cor?: string;
  financeira?: boolean;
  impulsao?: boolean;
}

const ROTINAS = ETAPAS_DE_REUNIAO.find((e) => e.casa === 'financeira' && e.etapaId === 6);

export const TIPOS_DE_REUNIAO: OpcaoDeReuniao[] = [
  { id: 'todas', nome: 'Todas', nivel: 0 },
  { id: 'kickoffs', nome: 'Kickoffs', nivel: 0 },
  { id: 'kickoff_legado', nome: 'Legado', nivel: 1 },
  { id: 'kickoff_financeiro', nome: 'Financeiro', nivel: 1, financeira: true },
  { id: 'kickoff_impulsao', nome: 'Impulsão', nivel: 1, impulsao: true, cor: '#db2777' },
  {
    id: 'rotinas_financeira',
    nome: ROTINAS?.nome ?? 'Reunião de rotinas e acordos',
    nivel: 0,
    financeira: true,
  },
];

/** Nome completo para o aviso de filtro ativo ("KickOff Financeiro"). */
export function nomeDoFiltro(id: TipoDeReuniao): string {
  const o = TIPOS_DE_REUNIAO.find((t) => t.id === id);
  if (!o) return 'Todas';
  return o.nivel === 1 ? `KickOff ${o.nome}` : o.nome;
}

/**
 * As opções que a pessoa vê: as da Financeira para quem tem a Executoria; o
 * KickOff Impulsão para quem vê as sessões. "Kickoffs" só aparece com algum
 * kickoff dentro.
 */
export function tiposDisponiveis(p: { financeira: boolean; impulsao: boolean }): OpcaoDeReuniao[] {
  const ok = TIPOS_DE_REUNIAO.filter(
    (t) => (!t.financeira || p.financeira) && (!t.impulsao || p.impulsao),
  );
  const temKickoff = ok.some((t) => t.nivel === 1);
  return ok.filter((t) => t.id !== 'kickoffs' || temKickoff);
}

type ComTipo = Pick<EventoDTO, 'tipoEvento' | 'etapa' | 'kickoffLegado'>;

const ehKickoffFinanceiro = (ev: ComTipo) =>
  ev.etapa?.casa === 'financeira' && ev.etapa.etapaId === 1;
const ehKickoffImpulsao = (ev: ComTipo) => ev.tipoEvento === KICKOFF_TIPO;

export function passaNoTipo(ev: ComTipo, tipo: TipoDeReuniao): boolean {
  switch (tipo) {
    case 'kickoffs':
      return !!ev.kickoffLegado || ehKickoffFinanceiro(ev) || ehKickoffImpulsao(ev);
    case 'kickoff_legado':
      return !!ev.kickoffLegado;
    case 'kickoff_financeiro':
      return ehKickoffFinanceiro(ev);
    case 'kickoff_impulsao':
      return ehKickoffImpulsao(ev);
    case 'rotinas_financeira':
      return ev.etapa?.casa === 'financeira' && ev.etapa.etapaId === ROTINAS?.etapaId;
    default:
      return true;
  }
}

/**
 * KickOff Legado (a mesma regra da esteira do Plan): cliente do Legado, com
 * "kick" no título ou marcado pelo tipo KickOff Legado (código kickoff_legado*,
 * ou o antigo kickoff_gestao*). O da Financeira (etapa marcada ou conduzido pela
 * dupla financeira) não conta.
 */
export function ehKickoffLegado(r: {
  titulo: string | null | undefined;
  produto: string | null | undefined;
  codigo?: string | null;
  daFinanceira: boolean;
}): boolean {
  if (!r.produto?.startsWith('legado') || r.daFinanceira) return false;
  return /kick/i.test(r.titulo ?? '') || /^kickoff_(legado|gestao)/.test(r.codigo ?? '');
}

/**
 * O calendário que decide se o evento aparece: as sessões de KickOff Impulsão
 * seguem o produto Impulsão (não têm mais caixa própria).
 */
export function calendarioDoFiltro(c: Calendario): Calendario {
  return c === 'kickoff' ? 'impulsao' : c;
}

/** O selo curto do bloco na grade, para achar a reunião sem filtrar. */
export function seloDoEvento(ev: Pick<EventoDTO, 'etapa'>): { curto: string; nome: string } | null {
  if (ev.etapa?.casa !== 'financeira') return null;
  const nome = nomeDaEtapa(ev.etapa) ?? 'Casa Financeira';
  return ev.etapa.etapaId === 1 ? { curto: 'KF', nome } : { curto: 'Fin', nome };
}

/** O texto em que a busca procura: inclui o nome da etapa, mesmo com outro título. */
export function textoDeBusca(
  ev: Pick<EventoDTO, 'titulo' | 'cliente' | 'rotulo' | 'executorNome' | 'turma' | 'etapa'>,
): string {
  const etapa = ev.etapa ? `${nomeDaEtapa(ev.etapa)} casa financeira` : '';
  return `${ev.titulo} ${ev.cliente ?? ''} ${ev.rotulo ?? ''} ${ev.executorNome ?? ''} ${ev.turma ?? ''} ${etapa}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function normalizarBusca(q: string): string {
  return q
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** Os calendários da lateral: o produto do cliente e as camadas. */
export const GRUPOS_DE_CALENDARIO: Array<{ id: string; nome: string; calendarios: Calendario[] }> =
  [
    {
      id: 'produto',
      nome: 'Produto do cliente',
      calendarios: ['impulsao', 'legado', 'comercial', 'outros'],
    },
    { id: 'camadas', nome: 'Mostrar também', calendarios: ['turmas', 'bloqueios', 'feriados'] },
  ];

/** "Só este": esconde todos os outros calendários disponíveis. */
export function soEste(id: Calendario, disponiveis: readonly Calendario[]): Calendario[] {
  return disponiveis.filter((c) => c !== id);
}
