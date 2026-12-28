/**
 * Filtros visuais da agenda. Só mudam o que aparece na tela, nunca a
 * disponibilidade.
 *
 * Os calendários separam pelo produto do cliente (Impulsão, Legado...); o
 * "tipo" separa pelo que a reunião é (KickOff Financeiro, casa Financeira,
 * Kickoffs Impulsão). Os dois se combinam: dá para ver só os KickOffs
 * Financeiros do Legado.
 */
import { KICKOFF_TIPO } from '@/lib/kickoff/regras';
import { nomeDaEtapa, type Calendario, type EventoDTO } from './tipos';

export type TipoDeReuniao = 'todas' | 'kickoff_financeiro' | 'casa_financeira' | 'kickoff_impulsao';

export const TIPOS_DE_REUNIAO: Array<{
  id: TipoDeReuniao;
  nome: string;
  financeira?: boolean;
  impulsao?: boolean;
}> = [
  { id: 'todas', nome: 'Todas' },
  { id: 'kickoff_financeiro', nome: 'KickOff Financeiro', financeira: true },
  { id: 'casa_financeira', nome: 'Casa Financeira', financeira: true },
  { id: 'kickoff_impulsao', nome: 'Kickoffs Impulsão', impulsao: true },
];

/** Os tipos que a pessoa pode escolher: Financeira para a Executoria; Impulsão para quem gerencia kickoffs. */
export function tiposDisponiveis(p: { financeira: boolean; impulsao: boolean }) {
  return TIPOS_DE_REUNIAO.filter(
    (t) => (!t.financeira || p.financeira) && (!t.impulsao || p.impulsao),
  );
}

type ComTipo = Pick<EventoDTO, 'tipoEvento' | 'etapa'>;

export function passaNoTipo(ev: ComTipo, tipo: TipoDeReuniao): boolean {
  switch (tipo) {
    case 'kickoff_financeiro':
      return ev.etapa?.casa === 'financeira' && ev.etapa.etapaId === 1;
    case 'casa_financeira':
      return ev.etapa?.casa === 'financeira';
    case 'kickoff_impulsao':
      return ev.tipoEvento === KICKOFF_TIPO;
    default:
      return true;
  }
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

/** Os calendários da lateral, em grupos que abrem e fecham. */
export const GRUPOS_DE_CALENDARIO: Array<{ id: string; nome: string; calendarios: Calendario[] }> =
  [
    {
      id: 'reunioes',
      nome: 'Reuniões',
      calendarios: ['impulsao', 'legado', 'comercial', 'outros'],
    },
    { id: 'kickoffs', nome: 'Kickoffs', calendarios: ['kickoff'] },
    { id: 'outros', nome: 'Turmas e pessoal', calendarios: ['turmas', 'bloqueios', 'feriados'] },
  ];

/** "Só este": esconde todos os outros calendários disponíveis. */
export function soEste(id: Calendario, disponiveis: readonly Calendario[]): Calendario[] {
  return disponiveis.filter((c) => c !== id);
}
