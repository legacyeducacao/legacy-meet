/**
 * Regras puras da seção da equipe (/agenda/agendamentos): quem pode gerir cada
 * tipo e a validação da configuração. Mesmas regras do banco
 * (integracoes/agendamento/001_agendamento.sql); aqui servem para responder
 * cedo e com mensagem clara.
 */
import type { CurrentUser } from '@/lib/auth';
import { PERMISSAO_AGENDAMENTO } from '@/lib/kickoff/regras';
import { ETAPAS_DE_REUNIAO, type EtapaDaReuniao } from '@/lib/agenda/tipos';

export interface TipoDeAgendamento {
  id: string;
  codigo: string;
  nome: string;
  hostId: string;
  hostNome: string | null;
  duracaoMin: number;
  passoMin: number;
  antecedenciaHoras: number;
  horizonteDias: number;
  faixaInicio: string | null;
  faixaFim: string | null;
  titulo: string;
  gravar: boolean;
  transcrever: boolean;
  onboarding: boolean;
  umaVezPorEmpresa: boolean;
  validadeConviteDias: number;
  ativo: boolean;
  /**
   * Etapa da casa Financeira que o agendamento cumpre (ex.: KickOff). null =
   * agendamento geral, sem ligação com o Plan.
   */
  etapa: EtapaDaReuniao | null;
}

type Usuario = Pick<CurrentUser, 'id' | 'isStaff' | 'isAdmin' | 'capacidades'>;

/** Admin ou quem tem a permissão gerencia todos os tipos. */
export function gerenciaAgendamentos(u: Usuario | null): boolean {
  if (!u || !u.isStaff) return false;
  return u.isAdmin || (u.capacidades ?? []).includes(PERMISSAO_AGENDAMENTO);
}

/** Pode gerir este tipo: quem gerencia agendamentos ou quem conduz o tipo. */
export function podeGerirTipo(u: Usuario | null, tipo: Pick<TipoDeAgendamento, 'hostId'>): boolean {
  if (!u || !u.isStaff) return false;
  return gerenciaAgendamentos(u) || tipo.hostId === u.id;
}

/** Tipos que a pessoa vê na seção. Vazio = a seção não existe para ela. */
export function tiposVisiveis<T extends Pick<TipoDeAgendamento, 'hostId'>>(
  u: Usuario | null,
  tipos: readonly T[],
): T[] {
  return tipos.filter((t) => podeGerirTipo(u, t));
}

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const CODIGO = /^[a-z][a-z0-9_]{2,40}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Colunas do banco que a configuração pode mudar. */
export type MudancaDoTipo = Partial<{
  nome: string;
  host_id: string;
  duracao_min: number;
  passo_min: number;
  antecedencia_horas: number;
  horizonte_dias: number;
  faixa_inicio: string | null;
  faixa_fim: string | null;
  titulo: string;
  gravar: boolean;
  transcrever: boolean;
  onboarding: boolean;
  uma_vez_por_empresa: boolean;
  validade_convite_dias: number;
  ativo: boolean;
  casa: 'financeira' | null;
  etapa_id: number | null;
}>;

type Validado<T> = { ok: true; dados: T } | { ok: false; message: string };

function inteiro(v: unknown, min: number, max: number, nome: string): Validado<number> {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  if (!Number.isInteger(n) || n < min || n > max)
    return { ok: false, message: `${nome}: use um número inteiro de ${min} a ${max}.` };
  return { ok: true, dados: n };
}

/** O que a pessoa pode mudar além do básico. */
export interface PodeNoTipo {
  /** Trocar quem conduz e ligar o tipo a uma etapa da casa: quem gerencia agendamentos. */
  gerencia: boolean;
  /** Mudar o "uma vez por empresa": quem gerencia, ou quem conduz um tipo geral. */
  umaVez: boolean;
}

/**
 * Valida o que veio da tela. Só o que vier entra na mudança. Quem conduz e a
 * etapa da casa só quem gerencia agendamentos troca (mudam quem vê e o que
 * acontece no Plan).
 */
export function validarMudancaDoTipo(
  b: Record<string, unknown>,
  pode: boolean | PodeNoTipo,
): Validado<MudancaDoTipo> {
  const p: PodeNoTipo = typeof pode === 'boolean' ? { gerencia: pode, umaVez: pode } : pode;
  const m: MudancaDoTipo = {};
  const num = (
    campo: string,
    coluna: keyof MudancaDoTipo,
    min: number,
    max: number,
    nome: string,
  ): string | null => {
    if (!(campo in b)) return null;
    const r = inteiro(b[campo], min, max, nome);
    if (!r.ok) return r.message;
    (m as Record<string, unknown>)[coluna] = r.dados;
    return null;
  };
  const erros = [
    num('duracaoMin', 'duracao_min', 15, 240, 'Duração (minutos)'),
    num('passoMin', 'passo_min', 5, 120, 'Horários a cada (minutos)'),
    num('antecedenciaHoras', 'antecedencia_horas', 0, 720, 'Antecedência (horas)'),
    num('horizonteDias', 'horizonte_dias', 1, 180, 'Horizonte (dias)'),
    num('validadeConviteDias', 'validade_convite_dias', 1, 365, 'Validade do link (dias)'),
  ].filter(Boolean);
  if (erros.length) return { ok: false, message: erros[0] as string };
  if (m.passo_min !== undefined && 1440 % m.passo_min !== 0) {
    return {
      ok: false,
      message: 'Horários a cada (minutos): use um valor que divida o dia (5, 10, 15, 20, 30, 60…).',
    };
  }

  if ('nome' in b) {
    const nome = typeof b.nome === 'string' ? b.nome.trim() : '';
    if (nome.length < 2 || nome.length > 120)
      return { ok: false, message: 'Nome: de 2 a 120 caracteres.' };
    m.nome = nome;
  }
  if ('titulo' in b) {
    const titulo = typeof b.titulo === 'string' ? b.titulo.trim() : '';
    if (titulo.length < 1 || titulo.length > 200)
      return { ok: false, message: 'Título da reunião: de 1 a 200 caracteres.' };
    m.titulo = titulo;
  }
  if ('faixaInicio' in b || 'faixaFim' in b) {
    const ini =
      typeof b.faixaInicio === 'string' && b.faixaInicio.trim() ? b.faixaInicio.trim() : null;
    const fim = typeof b.faixaFim === 'string' && b.faixaFim.trim() ? b.faixaFim.trim() : null;
    if ((ini === null) !== (fim === null))
      return {
        ok: false,
        message: 'Faixa de horário: informe o início e o fim, ou deixe os dois vazios.',
      };
    if (ini && fim && (!HM.test(ini) || !HM.test(fim) || ini >= fim))
      return { ok: false, message: 'Faixa de horário: use HH:MM, com o início antes do fim.' };
    m.faixa_inicio = ini;
    m.faixa_fim = fim;
  }
  for (const [campo, coluna] of [
    ['gravar', 'gravar'],
    ['transcrever', 'transcrever'],
    ['onboarding', 'onboarding'],
    ['ativo', 'ativo'],
  ] as const) {
    if (campo in b) {
      if (typeof b[campo] !== 'boolean')
        return { ok: false, message: `Valor inválido em ${campo}.` };
      m[coluna] = b[campo] as boolean;
    }
  }
  if ('umaVezPorEmpresa' in b) {
    if (!p.umaVez)
      return {
        ok: false,
        message: 'Só quem gerencia agendamentos muda se este vale uma vez por empresa.',
      };
    if (typeof b.umaVezPorEmpresa !== 'boolean')
      return { ok: false, message: 'Valor inválido em umaVezPorEmpresa.' };
    m.uma_vez_por_empresa = b.umaVezPorEmpresa;
  }
  if ('etapa' in b) {
    if (!p.gerencia)
      return {
        ok: false,
        message: 'Só quem gerencia agendamentos liga o agendamento a uma etapa da casa.',
      };
    const e = b.etapa as { casa?: unknown; etapaId?: unknown } | null;
    if (e === null) {
      m.casa = null;
      m.etapa_id = null;
    } else {
      const achada = ETAPAS_DE_REUNIAO.find((x) => x.casa === e?.casa && x.etapaId === e?.etapaId);
      if (!achada) return { ok: false, message: 'Etapa da casa inválida.' };
      m.casa = achada.casa;
      m.etapa_id = achada.etapaId;
    }
  }
  if ('hostId' in b) {
    if (!p.gerencia)
      return { ok: false, message: 'Só quem gerencia agendamentos troca quem conduz.' };
    if (typeof b.hostId !== 'string' || !UUID.test(b.hostId))
      return { ok: false, message: 'Quem conduz: pessoa inválida.' };
    m.host_id = b.hostId;
  }
  return { ok: true, dados: m };
}

/** Código a partir do nome: "Diagnóstico Comercial" -> "diagnostico_comercial_x7k2". */
export function codigoDoNome(nome: string, sufixo: string): string {
  const base = nome
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^[^a-z]+/, '')
    .slice(0, 30);
  return `${base || 'agendamento'}_${sufixo}`.replace(/_+/g, '_').slice(0, 41);
}

/**
 * Tipo novo. Qualquer pessoa da equipe cria o seu: quem conduz é ela mesma.
 * Quem gerencia agendamentos escolhe quem conduz e pode ligar o tipo a uma
 * etapa da casa Financeira. Sem código, ele sai do nome. O agendamento geral
 * começa sem "onboarding" e aceitando mais de um agendamento por empresa; o da
 * casa, como etapa: onboarding e uma vez por empresa.
 */
export function validarTipoNovo(
  b: Record<string, unknown>,
  quem: { usuarioId: string; gerencia: boolean; sufixo?: string } = {
    usuarioId: '',
    gerencia: true,
  },
): Validado<MudancaDoTipo & { codigo: string; nome: string; host_id: string }> {
  if (typeof b.nome !== 'string' || b.nome.trim().length < 2)
    return { ok: false, message: 'Informe o nome do agendamento.' };
  const informado = typeof b.codigo === 'string' ? b.codigo.trim().toLowerCase() : '';
  const sufixo =
    quem.sufixo ??
    Math.random()
      .toString(36)
      .slice(2, 6)
      .replace(/[^a-z0-9]/g, 'x')
      .padEnd(4, '0');
  const codigo = informado || codigoDoNome(b.nome, sufixo);
  if (!CODIGO.test(codigo))
    return {
      ok: false,
      message: 'Código: letras minúsculas, números e _, começando por letra (3 a 41 caracteres).',
    };
  // Quem não gerencia cria o próprio: o hostId que vier é ignorado.
  const corpo = quem.gerencia ? b : { ...b, hostId: quem.usuarioId };
  if (typeof corpo.hostId !== 'string' || !corpo.hostId)
    return { ok: false, message: 'Informe quem conduz.' };
  const r = validarMudancaDoTipo(corpo, { gerencia: true, umaVez: true });
  if (!r.ok) return r;
  if (!quem.gerencia && r.dados.casa)
    return {
      ok: false,
      message: 'Só quem gerencia agendamentos liga o agendamento a uma etapa da casa.',
    };
  const { nome, host_id } = r.dados;
  if (!nome || !host_id) return { ok: false, message: 'Informe o nome e quem conduz.' };
  const daCasa = !!r.dados.casa;
  return {
    ok: true,
    dados: {
      onboarding: daCasa,
      uma_vez_por_empresa: daCasa,
      ...r.dados,
      codigo,
      nome,
      host_id,
    },
  };
}

export type SituacaoNoPainel =
  | 'sem_link'
  | 'link_enviado'
  | 'agendado'
  | 'realizado'
  | 'faltou'
  | 'cancelado';

export const ROTULO_DA_SITUACAO: Record<SituacaoNoPainel, string> = {
  sem_link: 'Sem link',
  link_enviado: 'Link enviado',
  agendado: 'Agendado',
  realizado: 'Realizado',
  faltou: 'Faltou',
  cancelado: 'Cancelado',
};
