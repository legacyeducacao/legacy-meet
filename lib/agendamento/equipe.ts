/**
 * Seção da equipe do agendamento pelo link (/agenda/agendamentos), no servidor
 * (service_role). Quem pode o quê é conferido aqui (equipeRegras.ts) e de novo
 * no banco nas funções que gravam (gerar, reemitir, revogar, cancelar).
 */
import { after } from 'next/server';
import type { CurrentUser } from '@/lib/auth';
import { deleteCalendarEvent } from '@/lib/calendar';
import { enderecoPublico } from '@/lib/kickoff/enderecoPublico';
import { createAdminSupabase } from '@/lib/supabase/admin';
import {
  gerenciaAgendamentos,
  podeGerirTipo,
  validarMudancaDoTipo,
  validarTipoNovo,
  type SituacaoNoPainel,
  type TipoDeAgendamento,
} from './equipeRegras';
import type { LinhaAcompanhada } from './acompanhamento';

export type Resultado<T> = { ok: true; dados: T } | { ok: false; status: number; message: string };
const falhou = (status: number, message: string) => ({ ok: false as const, status, message });
const doBanco = (e: { code?: string | null; message?: string | null }) => {
  const x = erroDoBanco(e);
  return falhou(x.status, x.message);
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ehUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

/** Erro do banco -> resposta (mensagem do banco quando é regra de negócio). */
export function erroDoBanco(e: { code?: string | null; message?: string | null }): {
  status: number;
  message: string;
} {
  const message = e.message?.trim() || 'Falha ao gravar no banco';
  switch (e.code) {
    case '42501':
      return { status: 403, message };
    case 'P0002':
      return { status: 404, message };
    case '23505':
      return { status: 409, message };
    case '22023':
      return { status: 422, message };
    case '23514':
    case '23502':
      return { status: 400, message: 'Configuração inválida.' };
    case '23503':
      return { status: 400, message: 'Pessoa ou empresa não encontrada.' };
    case 'PGRST202':
    case 'PGRST205':
    case '42883':
    case '42P01':
      return {
        status: 503,
        message:
          'O agendamento pelo link ainda não foi instalado no banco (integracoes/agendamento/001 pendente).',
      };
    default:
      return { status: 500, message };
  }
}

interface LinhaTipo {
  id: string;
  codigo: string;
  nome: string;
  host_id: string | null;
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
  casa?: string | null;
  etapa_id?: number | null;
  host: { name: string | null } | { name: string | null }[] | null;
}

const COLUNAS_TIPO =
  'id, codigo, nome, host_id, duracao_min, passo_min, antecedencia_horas, horizonte_dias, faixa_inicio, faixa_fim, titulo, gravar, transcrever, onboarding, uma_vez_por_empresa, validade_convite_dias, ativo, casa, etapa_id, host:users!agenda_agendamento_tipos_host_id_fkey(name)';

function tipoDaLinha(l: LinhaTipo): TipoDeAgendamento {
  const host = Array.isArray(l.host) ? l.host[0] : l.host;
  return {
    id: l.id,
    codigo: l.codigo,
    nome: l.nome,
    hostId: l.host_id,
    hostNome: host?.name ?? null,
    duracaoMin: l.duracao_min,
    passoMin: l.passo_min,
    antecedenciaHoras: l.antecedencia_horas,
    horizonteDias: l.horizonte_dias,
    faixaInicio: l.faixa_inicio,
    faixaFim: l.faixa_fim,
    titulo: l.titulo,
    gravar: l.gravar,
    transcrever: l.transcrever,
    onboarding: l.onboarding,
    umaVezPorEmpresa: l.uma_vez_por_empresa,
    validadeConviteDias: l.validade_convite_dias,
    ativo: l.ativo,
    etapa:
      l.casa === 'financeira' && typeof l.etapa_id === 'number'
        ? { casa: 'financeira', etapaId: l.etapa_id }
        : null,
  };
}

/** Todos os tipos. null = estrutura ainda não instalada no banco. */
export async function listarTipos(): Promise<TipoDeAgendamento[] | null> {
  const { data, error } = await createAdminSupabase()
    .from('agenda_agendamento_tipos')
    .select(COLUNAS_TIPO)
    .order('nome');
  if (error) {
    console.error('[agendamento] tipos:', error.message);
    return null;
  }
  return ((data ?? []) as unknown as LinhaTipo[]).map(tipoDaLinha);
}

/**
 * O tipo pelo id. gerir = configurar (quem gerencia ou quem conduz por padrão);
 * sem gerir, basta ser da equipe e o tipo estar ligado (gerar o próprio link,
 * acompanhar as próprias empresas).
 */
async function tipoDoCatalogo(
  user: CurrentUser,
  tipoId: unknown,
  gerir = false,
): Promise<Resultado<TipoDeAgendamento>> {
  if (!user.isStaff) return falhou(403, 'Só a equipe usa os links de agendamento');
  if (!ehUuid(tipoId)) return falhou(400, 'Tipo de agendamento inválido');
  const { data, error } = await createAdminSupabase()
    .from('agenda_agendamento_tipos')
    .select(COLUNAS_TIPO)
    .eq('id', tipoId)
    .maybeSingle();
  if (error) return doBanco(error);
  if (!data) return falhou(404, 'Tipo de agendamento não encontrado');
  const tipo = tipoDaLinha(data as unknown as LinhaTipo);
  if (podeGerirTipo(user, tipo)) return { ok: true, dados: tipo };
  if (gerir) return falhou(403, 'Só admin ou quem gerencia agendamentos configura este tipo');
  if (!tipo.ativo) return falhou(422, 'Este tipo de reunião está desligado.');
  return { ok: true, dados: tipo };
}

export interface EmpresaNoPainel {
  tenantId: string;
  empresa: string;
  daCarteira: boolean;
  situacao: SituacaoNoPainel;
  inicio: string | null;
  fim: string | null;
  reuniaoId: string | null;
  reservaId: string | null;
  /** A reserva ainda vale (pode ser cancelada aqui). */
  reservaAtiva: boolean;
  /** Agendado pelo link (false = pela equipe). */
  peloLink: boolean | null;
  participante: { nome: string; email: string; telefone: string | null } | null;
  link: string | null;
  linkExpiraEm: string | null;
  linkExpirado: boolean;
  atualizadoEm: string | null;
  /** Quem conduz: o da reunião marcada; sem ela, o do link em vigor. */
  conduzId: string | null;
  conduz: string | null;
}

const SITUACOES: readonly SituacaoNoPainel[] = [
  'sem_link',
  'link_enviado',
  'agendado',
  'realizado',
  'faltou',
  'cancelado',
];

/**
 * Empresas do tipo com a situação de cada uma: a carteira de quem olha (ou da
 * pessoa escolhida, para quem gerencia) + as que têm link ou agendamento + as
 * pedidas. Quem não gerencia vê só as suas: da carteira, conduzidas por ela ou
 * pedidas agora.
 */
export async function painelDoTipo(
  user: CurrentUser,
  tipoId: unknown,
  incluir: string[] = [],
  carteiraDe?: unknown,
): Promise<Resultado<{ tipo: TipoDeAgendamento; empresas: EmpresaNoPainel[] }>> {
  const t = await tipoDoCatalogo(user, tipoId);
  if (!t.ok) return t;
  const gerencia = gerenciaAgendamentos(user);
  const pedidas = incluir.filter(ehUuid).slice(0, 200);
  const { data, error } = await createAdminSupabase().rpc('agenda_agendamento_painel', {
    p_tipo_id: t.dados.id,
    p_incluir: pedidas,
    p_carteira_de: gerencia && ehUuid(carteiraDe) ? carteiraDe : user.id,
  });
  if (error) return doBanco(error);
  const agora = Date.now();
  const empresas = ((data ?? []) as Array<Record<string, unknown>>).map((l): EmpresaNoPainel => {
    const expira = typeof l.link_expira_em === 'string' ? l.link_expira_em : null;
    return {
      tenantId: String(l.tenant_id),
      empresa: String(l.empresa ?? 'Empresa'),
      daCarteira: l.da_carteira === true,
      situacao: SITUACOES.includes(l.situacao as SituacaoNoPainel)
        ? (l.situacao as SituacaoNoPainel)
        : 'sem_link',
      inicio: (l.inicio as string | null) ?? null,
      fim: (l.fim as string | null) ?? null,
      reuniaoId: (l.reuniao_id as string | null) ?? null,
      reservaId: (l.reserva_id as string | null) ?? null,
      reservaAtiva: l.reserva_ativa === true,
      // Sem reserva, o banco devolve false (null is not null): não é "marcado pela equipe".
      peloLink: l.reserva_id && typeof l.pelo_link === 'boolean' ? l.pelo_link : null,
      participante: l.participante_nome
        ? {
            nome: String(l.participante_nome),
            email: String(l.participante_email ?? ''),
            telefone: (l.participante_telefone as string | null) ?? null,
          }
        : null,
      link: (l.link as string | null) ?? null,
      linkExpiraEm: expira,
      linkExpirado: expira !== null && Date.parse(expira) <= agora,
      atualizadoEm: (l.atualizado_em as string | null) ?? null,
      conduzId: (l.conduz_id as string | null) ?? null,
      conduz: (l.conduz as string | null) ?? null,
    };
  });
  const visiveis = gerencia
    ? empresas
    : empresas.filter(
        (e) => e.daCarteira || e.conduzId === user.id || pedidas.includes(e.tenantId),
      );
  return { ok: true, dados: { tipo: t.dados, empresas: visiveis } };
}

export interface LinkGerado {
  codigo: string;
  link: string;
  expiraEm: string;
  reutilizado: boolean;
}

/**
 * Gera (ou devolve o em vigor), reemite ou revoga o link de uma empresa. O link
 * gerado abre a agenda de quem conduz: quem gera, ou a pessoa escolhida por
 * quem gerencia. Reemitir e revogar: o banco confere se é de quem pede.
 */
export async function acaoNoLink(
  user: CurrentUser,
  acao: 'gerar' | 'reemitir' | 'revogar',
  tipoId: unknown,
  tenantId: unknown,
  motivo: unknown,
  hostId?: unknown,
): Promise<Resultado<LinkGerado | { revogados: number }>> {
  const t = await tipoDoCatalogo(user, tipoId);
  if (!t.ok) return t;
  if (!ehUuid(tenantId)) return falhou(400, 'Empresa inválida');
  let conduz = user.id;
  if (hostId !== undefined && hostId !== null && hostId !== '') {
    if (!ehUuid(hostId)) return falhou(400, 'Quem conduz: pessoa inválida');
    if (hostId !== user.id && !gerenciaAgendamentos(user))
      return falhou(403, 'Só quem gerencia agendamentos gera link para outra pessoa conduzir');
    conduz = hostId;
  }
  const textoMotivo = typeof motivo === 'string' ? motivo.slice(0, 500) : null;
  const admin = createAdminSupabase();
  if (acao === 'revogar') {
    const { data, error } = await admin.rpc('agenda_agendamento_convite_revogar', {
      p_tipo_id: t.dados.id,
      p_tenant_id: tenantId,
      p_motivo: textoMotivo,
      p_usuario: user.id,
    });
    if (error) return doBanco(error);
    return {
      ok: true,
      dados: { revogados: Number((data as { revogados?: number } | null)?.revogados ?? 0) },
    };
  }
  // O link sempre sai com o endereço oficial, nunca o do navegador de quem gera.
  const e = enderecoPublico();
  if (!e.ok) return falhou(503, e.motivo);
  const { data, error } =
    acao === 'gerar'
      ? await admin.rpc('agenda_agendamento_convite_gerar', {
          p_tipo_id: t.dados.id,
          p_tenant_id: tenantId,
          p_base: e.base,
          p_usuario: user.id,
          p_host: conduz,
        })
      : await admin.rpc('agenda_agendamento_convite_reemitir', {
          p_tipo_id: t.dados.id,
          p_tenant_id: tenantId,
          p_base: e.base,
          p_motivo: textoMotivo,
          p_usuario: user.id,
        });
  if (error) return doBanco(error);
  const c = data as { codigo: string; link: string; expira_em: string; reutilizado: boolean };
  return {
    ok: true,
    dados: { codigo: c.codigo, link: c.link, expiraEm: c.expira_em, reutilizado: c.reutilizado },
  };
}

/**
 * Cancela pelo caminho de sempre da agenda: status canceled, registro em
 * agenda_cancelamentos e evento do Google apagado em segundo plano.
 */
export async function cancelarReuniaoNaAgenda(
  meetingId: string,
  usuarioId: string | null,
  origem: 'cliente' | 'executor' | 'legacy',
): Promise<void> {
  const admin = createAdminSupabase();
  const { data, error } = await admin
    .from('meetings')
    .update({ status: 'canceled' })
    .eq('id', meetingId)
    .eq('status', 'scheduled')
    .select('id');
  if (error) throw new Error(error.message);
  if (!data?.length) return; // já não estava agendada (realizada, cancelada ou no-show)
  await admin
    .from('agenda_cancelamentos')
    .insert({ meeting_id: meetingId, origem, usuario_id: usuarioId });
  await admin
    .from('agenda_ocorrencias')
    .update({ status: 'cancelada' })
    .eq('meeting_id', meetingId);
  after(async () => {
    const { data: sec } = await admin
      .from('meet_meeting_sector')
      .select('calendar_event_id')
      .eq('meeting_id', meetingId)
      .maybeSingle();
    const ev = (sec as { calendar_event_id?: string | null } | null)?.calendar_event_id;
    if (!ev) return;
    try {
      await deleteCalendarEvent(ev);
    } catch (e) {
      console.error('[agendamento] falha ao apagar o evento do Google Agenda', e);
    }
  });
}

/** Cancela o agendamento de uma empresa (reserva e reunião). */
export async function cancelarAgendamento(
  user: CurrentUser,
  reservaId: unknown,
  motivo: unknown,
  origem: unknown,
): Promise<Resultado<{ reuniaoCancelada: boolean }>> {
  if (!ehUuid(reservaId)) return falhou(400, 'Agendamento inválido');
  const admin = createAdminSupabase();
  const { data, error } = await admin.rpc('agenda_agendamento_cancelar', {
    p_reserva_id: reservaId,
    p_motivo: typeof motivo === 'string' ? motivo.slice(0, 500) : null,
    p_usuario: user.id,
  });
  if (error) return doBanco(error);
  const meetingId = (data as { meeting_id?: string | null } | null)?.meeting_id ?? null;
  if (!meetingId) return { ok: true, dados: { reuniaoCancelada: false } };
  const o = origem === 'cliente' || origem === 'legacy' ? origem : 'executor';
  try {
    await cancelarReuniaoNaAgenda(meetingId, user.id, o);
  } catch (e) {
    // A reserva já caiu; a reunião fica para cancelar na agenda.
    console.error('[agendamento] reserva cancelada, reunião não:', e);
    return falhou(
      500,
      'O agendamento foi cancelado, mas a reunião continua na agenda: cancele-a por lá.',
    );
  }
  return { ok: true, dados: { reuniaoCancelada: true } };
}

/** Muda a configuração de um tipo. */
export async function salvarTipo(
  user: CurrentUser,
  tipoId: unknown,
  b: Record<string, unknown>,
): Promise<Resultado<TipoDeAgendamento>> {
  const t = await tipoDoCatalogo(user, tipoId, true);
  if (!t.ok) return t;
  const gerencia = gerenciaAgendamentos(user);
  const v = validarMudancaDoTipo(b, {
    gerencia,
    umaVez: gerencia || (t.dados.hostId === user.id && !t.dados.etapa),
  });
  if (!v.ok) return falhou(400, v.message);
  if (!Object.keys(v.dados).length) return { ok: true, dados: t.dados };
  const { data, error } = await createAdminSupabase()
    .from('agenda_agendamento_tipos')
    .update({ ...v.dados, atualizado_por: user.id, atualizado_em: new Date().toISOString() })
    .eq('id', t.dados.id)
    .select(COLUNAS_TIPO)
    .single();
  if (error) return doBanco(error);
  return { ok: true, dados: tipoDaLinha(data as unknown as LinhaTipo) };
}

/** Cria um tipo de reunião no catálogo (só admin ou quem gerencia agendamentos). */
export async function criarTipo(
  user: CurrentUser,
  b: Record<string, unknown>,
): Promise<Resultado<TipoDeAgendamento>> {
  if (!gerenciaAgendamentos(user))
    return falhou(403, 'Só admin ou quem gerencia agendamentos cria tipos de reunião');
  const v = validarTipoNovo(b);
  if (!v.ok) return falhou(400, v.message);
  const { data, error } = await createAdminSupabase()
    .from('agenda_agendamento_tipos')
    .insert({ ...v.dados, criado_por: user.id, atualizado_por: user.id })
    .select(COLUNAS_TIPO)
    .single();
  if (error) {
    if (error.code === '23505')
      return falhou(
        409,
        'Já existe um tipo de reunião com este código ou ligado a esta etapa da casa.',
      );
    return doBanco(error);
  }
  return { ok: true, dados: tipoDaLinha(data as unknown as LinhaTipo) };
}

/** Busca de empresas para gerar link (mínimo 2 letras, até 20). */
export async function buscarEmpresasParaLink(
  termo: string,
): Promise<Array<{ id: string; nome: string }>> {
  const t = termo.trim().slice(0, 80);
  if (t.length < 2) return [];
  const padrao = `%${t.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
  const { data, error } = await createAdminSupabase()
    .from('client_tenants')
    .select('id, name')
    .ilike('name', padrao)
    .order('name')
    .limit(20);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Array<{ id: string; name: string | null }>).map((e) => ({
    id: e.id,
    nome: e.name?.trim() || 'Empresa',
  }));
}

/**
 * Acompanhamento: empresas com link em vigor ou agendamento, de todos os tipos.
 * Quem gerencia vê todas (ou as de uma pessoa, com `de`); os outros, as que
 * conduzem e as da própria carteira.
 */
export async function acompanhamento(
  user: CurrentUser,
  de?: unknown,
): Promise<Resultado<LinhaAcompanhada[]>> {
  if (!user.isStaff) return falhou(403, 'Só a equipe acompanha os links de agendamento');
  const conduz = gerenciaAgendamentos(user) ? (ehUuid(de) ? de : null) : user.id;
  const { data, error } = await createAdminSupabase().rpc('agenda_agendamento_acompanhar', {
    p_conduz: conduz,
  });
  if (error) return doBanco(error);
  const agora = Date.now();
  const texto = (v: unknown) => (typeof v === 'string' ? v : null);
  return {
    ok: true,
    dados: ((data ?? []) as Array<Record<string, unknown>>).map((l): LinhaAcompanhada => {
      const expira = texto(l.link_expira_em);
      return {
        tipoId: String(l.tipo_id),
        tipoNome: String(l.tipo_nome ?? 'Reunião'),
        etapaId: typeof l.etapa_id === 'number' ? l.etapa_id : null,
        tenantId: String(l.tenant_id),
        empresa: String(l.empresa ?? 'Empresa'),
        daCarteira: l.da_carteira === true,
        situacao: SITUACOES.includes(l.situacao as SituacaoNoPainel)
          ? (l.situacao as SituacaoNoPainel)
          : 'sem_link',
        inicio: texto(l.inicio),
        fim: texto(l.fim),
        reuniaoId: texto(l.reuniao_id),
        reservaId: texto(l.reserva_id),
        reservaAtiva: l.reserva_ativa === true,
        peloLink: l.reserva_id && typeof l.pelo_link === 'boolean' ? l.pelo_link : null,
        participante: l.participante_nome
          ? {
              nome: String(l.participante_nome),
              email: String(l.participante_email ?? ''),
              telefone: texto(l.participante_telefone),
            }
          : null,
        link: texto(l.link),
        linkCriadoEm: texto(l.link_criado_em),
        linkExpiraEm: expira,
        linkExpirado: expira !== null && Date.parse(expira) <= agora,
        aberturas: Number(l.aberturas ?? 0) || 0,
        primeiraAbertura: texto(l.primeira_abertura),
        ultimaAbertura: texto(l.ultima_abertura),
        conduzId: texto(l.conduz_id),
        conduz: texto(l.conduz),
        atualizadoEm: texto(l.atualizado_em),
      };
    }),
  };
}

export interface EventoDaHistoria {
  em: string;
  evento: string;
  detalhe: string | null;
  por: string | null;
  peloLink: boolean;
}

/** O que aconteceu com uma empresa num tipo. Só quem a vê no acompanhamento. */
export async function historiaDaEmpresa(
  user: CurrentUser,
  tipoId: unknown,
  tenantId: unknown,
): Promise<Resultado<EventoDaHistoria[]>> {
  if (!ehUuid(tipoId) || !ehUuid(tenantId)) return falhou(400, 'Empresa ou tipo inválido');
  if (!gerenciaAgendamentos(user)) {
    const minhas = await acompanhamento(user);
    if (!minhas.ok) return minhas;
    if (!minhas.dados.some((l) => l.tipoId === tipoId && l.tenantId === tenantId))
      return falhou(403, 'Esta empresa não está no seu acompanhamento');
  }
  const { data, error } = await createAdminSupabase().rpc('agenda_agendamento_historia', {
    p_tipo_id: tipoId,
    p_tenant_id: tenantId,
  });
  if (error) return doBanco(error);
  return {
    ok: true,
    dados: ((data ?? []) as Array<Record<string, unknown>>).map((e) => ({
      em: String(e.em),
      evento: String(e.evento),
      detalhe: typeof e.detalhe === 'string' ? e.detalhe : null,
      por: typeof e.por === 'string' ? e.por : null,
      peloLink: e.pelo_link === true,
    })),
  };
}
