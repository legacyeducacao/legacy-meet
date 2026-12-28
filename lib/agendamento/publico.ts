/**
 * Contrato público do agendamento pessoal pelo link (/agendar/<código>): tipos,
 * saneamento do que vai ao visitante e textos. Usado pela página (navegador),
 * pelas rotas públicas (servidor) e pelos testes.
 *
 * O código de 12 caracteres é a única coisa no link. A empresa, quem conduz e as
 * regras do tipo saem do banco, no servidor; o visitante só vê o que está aqui.
 */
import {
  dataPorExtenso,
  ehCodigoDeConvite,
  type AnfitriaoPublico,
  type SessaoPublica,
} from '@/lib/kickoff/publico';

export { ehCodigoDeConvite };

/** Link que a equipe manda: sempre com o endereço oficial (KICKOFF_PUBLIC_BASE_URL). */
export function linkDoAgendamentoPessoal(base: string, codigo: string): string {
  return `${base.replace(/\/+$/, '')}/agendar/${codigo}`;
}

export type SituacaoDaReserva = 'agendado' | 'realizado' | 'faltou' | 'cancelado';

export interface ReservaPessoal {
  /** YYYY-MM-DD, Brasília. */
  data: string;
  /** HH:MM, Brasília. */
  inicio: string;
  fim: string;
  starts_at: string;
  participante: string;
  situacao: SituacaoDaReserva;
  /** Sala do Meet, só com a reunião marcada. */
  link_sala: string | null;
  anfitriao: AnfitriaoPublico | null;
}

/** "disponivel": escolhe um horário; "agendado": mostra o marcado; "realizado": já foi. */
export type SituacaoDaPagina = 'disponivel' | 'agendado' | 'realizado';

export interface PaginaDoAgendamento {
  status: 'ok';
  empresa: { nome: string };
  tipo: { nome: string; duracao_min: number };
  anfitriao: AnfitriaoPublico | null;
  situacao: SituacaoDaPagina;
  /** Agendada, realizada ou, em "disponivel", a anterior que não aconteceu. */
  reserva: ReservaPessoal | null;
  /** Horários livres (só em "disponivel"). id = início em ISO. vagas = 1. */
  horarios: SessaoPublica[];
}

export type RecusaDoLink =
  | 'convite_invalido'
  | 'convite_revogado'
  | 'convite_expirado'
  | 'muitas_tentativas'
  | 'indisponivel';

export const RECUSAS_DO_LINK: readonly RecusaDoLink[] = [
  'convite_invalido',
  'convite_revogado',
  'convite_expirado',
  'muitas_tentativas',
  'indisponivel',
];

export type RespostaDaPagina = PaginaDoAgendamento | { status: RecusaDoLink };

export type StatusDaReserva =
  | 'ok'
  | 'ja_agendado'
  | 'ja_realizado'
  | 'horario_indisponivel'
  | 'dados_invalidos'
  | RecusaDoLink;

export interface RespostaDaReserva {
  status: StatusDaReserva;
  mensagem?: string;
  reserva?: ReservaPessoal;
}

export const AVISO_DO_LINK: Record<RecusaDoLink, { titulo: string; texto: string }> = {
  convite_invalido: {
    titulo: 'Link inválido',
    texto:
      'Não encontramos este link de agendamento. Confira se ele foi copiado inteiro ou peça um novo ao time da Legacy.',
  },
  convite_revogado: {
    titulo: 'Este link foi substituído',
    texto: 'Ele não vale mais. Peça o link atualizado ao time da Legacy.',
  },
  convite_expirado: {
    titulo: 'Este link expirou',
    texto: 'O prazo deste link de agendamento acabou. Peça um link novo ao time da Legacy.',
  },
  muitas_tentativas: {
    titulo: 'Muitas tentativas seguidas',
    texto: 'Por segurança, aguarde 15 minutos e abra o link de novo.',
  },
  indisponivel: {
    titulo: 'Agendamento fechado no momento',
    texto: 'Este agendamento não está aceitando horários agora. Fale com o time da Legacy.',
  },
};

/** Mensagem para a recusa em que a página continua aberta. Null = troca de tela. */
export function avisoDaReserva(r: RespostaDaReserva): string | null {
  switch (r.status) {
    case 'horario_indisponivel':
      return 'Este horário não está mais disponível. Escolha outro.';
    case 'dados_invalidos':
      return r.mensagem ?? 'Confira os seus dados.';
    default:
      return null;
  }
}

/** Aviso em "disponivel" quando o agendamento anterior não aconteceu. */
export function avisoDaAnterior(r: ReservaPessoal | null): string | null {
  if (!r) return null;
  if (r.situacao === 'faltou')
    return `A reunião de ${dataPorExtenso(r.data)} não aconteceu. Escolha um novo horário.`;
  if (r.situacao === 'cancelado')
    return `A reunião de ${dataPorExtenso(r.data)} foi cancelada. Escolha um novo horário.`;
  return null;
}

// ---------------------------------------------------------------------------
// Saneamento (servidor): só os campos do contrato, com tamanho limitado
// ---------------------------------------------------------------------------

const texto = (v: unknown, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const FOTO_PUBLICA =
  /^https:\/\/[a-z0-9]+\.supabase\.co\/storage\/v1\/object\/public\/avatars\/[^?#\s]+$/;
const SALA = /^https:\/\/[^\s?#]+\/rooms\/[A-Za-z0-9_-]{1,80}$/;
const SITUACOES: readonly SituacaoDaReserva[] = ['agendado', 'realizado', 'faltou', 'cancelado'];

export function anfitriaoPublico(v: unknown): AnfitriaoPublico | null {
  const a = v as { nome?: unknown; foto?: unknown } | null;
  if (!a || typeof a !== 'object') return null;
  const foto =
    typeof a.foto === 'string' && FOTO_PUBLICA.test(a.foto) ? a.foto.slice(0, 500) : null;
  return { nome: texto(a.nome) || 'Equipe Legacy', foto };
}

export function reservaPublica(v: unknown): ReservaPessoal | null {
  const r = v as Record<string, unknown> | null;
  if (!r || typeof r !== 'object') return null;
  const situacao = SITUACOES.includes(r.situacao as SituacaoDaReserva)
    ? (r.situacao as SituacaoDaReserva)
    : 'agendado';
  return {
    data: texto(r.data, 10),
    inicio: texto(r.inicio, 5),
    fim: texto(r.fim, 5),
    starts_at: texto(r.starts_at, 40),
    participante: texto(r.participante),
    situacao,
    link_sala:
      situacao === 'agendado' && typeof r.link_sala === 'string' && SALA.test(r.link_sala)
        ? r.link_sala.slice(0, 300)
        : null,
    anfitriao: anfitriaoPublico(r.anfitriao),
  };
}

export const ehRecusaDoLink = (s: unknown): s is RecusaDoLink =>
  RECUSAS_DO_LINK.includes(s as RecusaDoLink);
