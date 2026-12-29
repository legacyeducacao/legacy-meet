/**
 * Tipos compartilhados entre a tela da agenda nova e as rotas /api/agenda.
 * Sem dependência de servidor: pode ir para o navegador.
 */

export type Calendario = 'impulsao' | 'legado' | 'comercial' | 'kickoff' | 'outros' | 'turmas' | 'bloqueios' | 'feriados';

export const CALENDARIOS: Array<{ id: Calendario; nome: string; cor: string }> = [
  { id: 'impulsao', nome: 'Impulsão', cor: '#7c3aed' },
  { id: 'legado', nome: 'Legado', cor: '#2563eb' },
  { id: 'comercial', nome: 'Comercial', cor: '#059669' },
  { id: 'kickoff', nome: 'Kickoffs Impulsão', cor: '#db2777' },
  { id: 'outros', nome: 'Outras reuniões', cor: '#0891b2' },
  { id: 'turmas', nome: 'Turmas do Legado', cor: '#d97706' },
  { id: 'bloqueios', nome: 'Pessoal / bloqueios', cor: '#64748b' },
  { id: 'feriados', nome: 'Feriados', cor: '#dc2626' },
];

export type StatusReuniao = 'scheduled' | 'live' | 'ended' | 'canceled' | 'no_show';

export interface EventoDTO {
  id: string;
  /** 'turma': encontro das Turmas do Legado (Legacy Plan), só leitura. */
  tipo: 'reuniao' | 'bloqueio' | 'turma';
  titulo: string;
  inicio: string; // ISO
  fim: string; // ISO
  diaInteiro?: boolean;
  calendario: Calendario;
  status?: StatusReuniao;
  roomName?: string;
  executorId: string;
  executorNome?: string | null;
  cliente?: string | null;
  tenantId?: string | null;
  setor?: 'executoria' | 'comercial' | 'avulsa' | null;
  /** recurrence_parent_id: eventos da mesma série. */
  serieId?: string | null;
  rotulo?: string | null;
  gravar?: boolean;
  transcrever?: boolean;
  onboarding?: boolean;
  /** Turma: local do encontro presencial. */
  local?: string | null;
  /** Turma: modalidade como vem do Legacy Plan (online, in_person...). */
  modalidade?: string | null;
  /** Turma: link da aula (Zoom). */
  link?: string | null;
  /** Turma: nome da turma (ex.: Turma 20). */
  turma?: string | null;
  /** Pode mover, editar e excluir. */
  podeEditar: boolean;
  /**
   * Da própria pessoa (dona, anfitriã adicional ou do cliente dela na
   * Financeira), e não de colega que ela só acompanha. A tela Início mostra só estas.
   */
  minha?: boolean;
  /** Dona ou anfitriã adicional: quem pode abrir a sala (POST /api/meetings/start). */
  anfitria?: boolean;
  /** Reunião em andamento: o anfitrião ainda muda o título e o término (só pelo formulário). */
  podeEditarEmAndamento?: boolean;
  /** Sessão de kickoff do Impulsão (reunião da agenda sem sala do Meet). */
  tipoEvento?: 'kickoff_impulsao';
  /** Configuração da sessão de kickoff: só para quem gerencia kickoffs. */
  kickoff?: { capacidade: number; aceitaReservas: boolean; ocupadas: number };
  /** Pessoas da equipe convidadas (anfitriãs adicionais), além de quem conduz. */
  participantes?: Array<{ id: string; nome: string }>;
  /** Pode convidar ou tirar pessoas da equipe (quem conduz ou admin). */
  podeConvidar?: boolean;
  /** KickOff Legado: cliente do Legado, "kick" no título ou marcado pelo tipo KickOff Legado. */
  kickoffLegado?: boolean;
  /** Etapa da casa (Legacy Plan) que a reunião cumpre, ex.: KickOff Financeiro. */
  etapa?: EtapaDaReuniao | null;
  /** Pode marcar ou trocar a etapa (empresa com a casa Financeira ligada). */
  podeMarcarEtapa?: boolean;
}

/** Etapa de uma casa do cliente no Legacy Plan (casa_trilha_itens). */
export interface EtapaDaReuniao {
  casa: 'financeira';
  etapaId: number;
}

/** Etapas da casa Financeira que são reuniões (o resto da trilha é trabalho da equipe). */
export const ETAPAS_DE_REUNIAO: ReadonlyArray<EtapaDaReuniao & { nome: string }> = [
  { casa: 'financeira', etapaId: 1, nome: 'KickOff Financeiro' },
  { casa: 'financeira', etapaId: 6, nome: 'Reunião de rotinas e acordos' },
];

/**
 * Etapa sugerida ao escolher o cliente: só para a Executoria Financeira e
 * cliente com a casa ligada; KickOff se ainda não foi feito, senão Rotinas.
 */
export function etapaSugerida(
  daFinanceira: boolean,
  cliente: { casaFinanceira?: boolean; kickoffFinanceiroFeito?: boolean } | null | undefined,
): number | null {
  if (!daFinanceira || !cliente?.casaFinanceira) return null;
  return cliente.kickoffFinanceiroFeito ? 6 : 1;
}

export function nomeDaEtapa(e: EtapaDaReuniao | null | undefined): string | null {
  if (!e) return null;
  return ETAPAS_DE_REUNIAO.find((x) => x.casa === e.casa && x.etapaId === e.etapaId)?.nome ?? `Etapa ${e.etapaId} da Financeira`;
}

export interface FeriadoDTO {
  data: string; // YYYY-MM-DD
  nome: string;
  escopo: string;
  facultativo?: boolean;
}

export type Escopo = 'esta' | 'seguintes' | 'todas';
export type Origem = 'cliente' | 'executor' | 'legacy';

export interface ConflitoDTO {
  ref: string;
  inicio: string;
  tipo: string;
  nivel: 'bloqueante' | 'aviso';
  detalhe: string;
  acaoSugerida: string;
  sugestao?: string;
}

/** Resposta 409 das rotas de salvar quando há conflito sem justificativa. */
export interface RespostaConflito {
  conflitos: ConflitoDTO[];
  /** Quem está salvando pode passar por cima dos bloqueantes (admin). */
  podeSobreporBloqueante: boolean;
}

export const NOME_CONFLITO: Record<string, string> = {
  sobreposicao: 'Sobreposição',
  bloqueio: 'Horário bloqueado',
  feriado: 'Feriado',
  fora_expediente: 'Fora do expediente',
  buffer: 'Intervalo curto',
  preparo: 'Pouco tempo de preparo',
  limite_reunioes_dia: 'Limite de reuniões no dia',
  limite_horas_dia: 'Limite de horas no dia',
  limite_horas_semana: 'Limite de horas na semana',
};
