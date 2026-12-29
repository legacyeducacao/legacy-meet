/**
 * Agendamento pessoal pelo link, no servidor (service_role). As rotas públicas
 * (/api/agendar/...) passam por aqui; o visitante nunca fala com o banco.
 *
 * Abrir: o banco diz de qual empresa e tipo é o link; o servidor calcula os
 * horários com o motor da agenda (expediente, bloqueios, feriados, intervalo,
 * limites, reuniões como anfitriã e co-anfitriã, reservas em andamento).
 *
 * Reservar:
 *   1. confere o horário pedido com o mesmo cálculo;
 *   2. o banco reserva com trava e confere de novo o que muda no mesmo segundo;
 *   3. cria a reunião pelo caminho de sempre (criarReunioes: sala do Meet,
 *      gravação, convite no Google para quem conduz, a empresa e o participante);
 *   4. liga a reunião à reserva. Se a criação falhar, a reserva cai.
 *
 * Dependências entram por parâmetro (testes); as rotas usam as padrão.
 */
import { localYmd, utcToLocal, type ContextoAgenda } from '@/lib/agenda-engine';
import type { SessaoPublica, AnfitriaoPublico } from '@/lib/kickoff/publico';
import type { CriarReunioesInput, CriarReunioesResult } from '@/lib/meetingsCore';
import {
  anfitriaoPublico,
  ehCodigoDeConvite,
  ehRecusaDoLink,
  reservaPublica,
  type PaginaDoAgendamento,
  type RespostaDaPagina,
  type RespostaDaReserva,
  type StatusDaReserva,
} from './publico';
import {
  horarioOferecido,
  horariosDoLink,
  janelaDoTipo,
  regrasDoInterno,
  type RegrasDoTipo,
  type ReservaPendente,
} from './regras';

export const FUSO_DO_LINK = 'America/Sao_Paulo';
/** Reserva sem reunião há mais que isso já não segura o horário (mesma regra do banco). */
const PENDENTE_VALE_MS = 15 * 60_000;

type Rpc = (
  fn: string,
  args: Record<string, unknown>,
) => Promise<{ data: unknown; error: { code?: string; message: string } | null }>;

export interface Dependencias {
  rpc: Rpc;
  /** Contexto do motor para quem conduz, com co-anfitrião. */
  contexto: (hostId: string, de: Date, ate: Date) => Promise<ContextoAgenda>;
  /** Reservas de quem conduz ainda sem reunião (criadas há menos de 15 min). */
  pendentes: (hostId: string, desde: Date) => Promise<ReservaPendente[]>;
  criarReunioes: (i: CriarReunioesInput) => Promise<CriarReunioesResult>;
  /** Cancela a reunião criada que não pôde ser ligada à reserva. */
  cancelarReuniao: (meetingId: string) => Promise<void>;
  agora: () => Date;
}

/** Código como veio na URL: minúsculas, sem espaços. Fora do formato nem vai ao banco. */
export const normalizarCodigo = (c: unknown) =>
  typeof c === 'string' ? c.trim().toLowerCase() : '';

const hm = (d: Date) => {
  const l = utcToLocal(d, FUSO_DO_LINK);
  return `${String(l.hour).padStart(2, '0')}:${String(l.minute).padStart(2, '0')}`;
};

/** Horários livres no formato do calendário público (o id é o início em ISO). */
export function horariosParaPagina(
  horarios: Date[],
  duracaoMin: number,
  anfitriao: AnfitriaoPublico | null,
): SessaoPublica[] {
  return horarios.map((h) => ({
    id: h.toISOString(),
    data: localYmd(h, FUSO_DO_LINK),
    inicio: hm(h),
    fim: hm(new Date(h.getTime() + duracaoMin * 60_000)),
    starts_at: h.toISOString(),
    vagas: 1,
    anfitriao,
  }));
}

interface Aberto {
  bruto: Record<string, unknown>;
  hostId: string;
  regras: RegrasDoTipo;
}

/** Lê o link no banco. null = falha técnica. */
async function abrirNoBanco(
  d: Dependencias,
  codigo: string,
  origem: string,
): Promise<{ recusa: RespostaDaPagina } | Aberto | null> {
  const { data, error } = await d.rpc('agenda_agendamento_publico_convite', {
    p_codigo: codigo,
    p_origem: origem,
  });
  if (error) {
    console.error('[agendamento] falha ao abrir o link:', error.message);
    return null;
  }
  const b = data as Record<string, unknown> | null;
  if (!b || typeof b !== 'object') return null;
  if (ehRecusaDoLink(b.status)) return { recusa: { status: b.status } };
  if (b.status !== 'ok') return null;
  const interno = (b.interno ?? {}) as Record<string, unknown>;
  if (typeof interno.host_id !== 'string') return null;
  return { bruto: b, hostId: interno.host_id, regras: regrasDoInterno(interno) };
}

async function horariosLivresDoLink(d: Dependencias, a: Aberto): Promise<Date[]> {
  const agora = d.agora();
  const { de, ate } = janelaDoTipo(a.regras, agora);
  const [ctx, pendentes] = await Promise.all([
    d.contexto(a.hostId, de, new Date(ate.getTime() + 2 * 86_400_000)),
    d.pendentes(a.hostId, new Date(agora.getTime() - PENDENTE_VALE_MS)),
  ]);
  return horariosDoLink(ctx, a.regras, pendentes, agora);
}

function montarPagina(a: Aberto, horarios: Date[]): PaginaDoAgendamento {
  const b = a.bruto;
  const empresa = b.empresa as { nome?: unknown } | null;
  const tipo = b.tipo as { nome?: unknown; duracao_min?: unknown } | null;
  const anfitriao = anfitriaoPublico(b.anfitriao);
  const situacao =
    b.situacao === 'agendado' || b.situacao === 'realizado' ? b.situacao : 'disponivel';
  return {
    status: 'ok',
    empresa: {
      nome: typeof empresa?.nome === 'string' ? empresa.nome.slice(0, 200) : 'Sua empresa',
    },
    tipo: {
      nome: typeof tipo?.nome === 'string' ? tipo.nome.slice(0, 120) : 'Reunião',
      duracao_min: a.regras.duracaoMin,
    },
    anfitriao,
    situacao,
    reserva: reservaPublica(b.reserva),
    horarios:
      situacao === 'disponivel' ? horariosParaPagina(horarios, a.regras.duracaoMin, anfitriao) : [],
  };
}

/** O que a página /agendar/<código> mostra. null = falha técnica. */
export async function abrirAgendamento(
  d: Dependencias,
  codigoBruto: unknown,
  origem: string,
  opcoes: { contarAbertura?: boolean } = {},
): Promise<RespostaDaPagina | null> {
  const codigo = normalizarCodigo(codigoBruto);
  if (!ehCodigoDeConvite(codigo)) return { status: 'convite_invalido' };
  const a = await abrirNoBanco(d, codigo, origem);
  if (!a) return null;
  if ('recusa' in a) return a.recusa;
  // O cliente abriu o link: a equipe vê no acompanhamento. Roda junto com os
  // horários e é esperado antes de responder; falhar aqui não tira a página.
  const registro = opcoes.contarAbertura === false ? null : registrarAbertura(d, codigo);
  try {
    const horarios = a.bruto.situacao === 'disponivel' ? await horariosLivresDoLink(d, a) : [];
    return montarPagina(a, horarios);
  } catch (e) {
    console.error(
      '[agendamento] falha ao calcular os horários:',
      e instanceof Error ? e.message : e,
    );
    return null;
  } finally {
    await registro;
  }
}

/** Conta a abertura do link. Nunca lança: o erro vai para o log. */
async function registrarAbertura(d: Dependencias, codigo: string): Promise<void> {
  try {
    const { error } = await d.rpc('agenda_agendamento_registrar_abertura', { p_codigo: codigo });
    if (error) console.error('[agendamento] falha ao registrar a abertura:', error.message);
  } catch (e) {
    console.error(
      '[agendamento] falha ao registrar a abertura:',
      e instanceof Error ? e.message : e,
    );
  }
}

const STATUS_DA_RESERVA: readonly StatusDaReserva[] = [
  'ok',
  'ja_agendado',
  'ja_realizado',
  'horario_indisponivel',
  'dados_invalidos',
  'convite_invalido',
  'convite_revogado',
  'convite_expirado',
  'muitas_tentativas',
  'indisponivel',
];

interface DadosDaReuniao {
  reserva_id: string;
  tenant_id: string;
  host_id: string;
  host_email: string | null;
  inicio: string;
  fim: string;
  titulo: string;
  gravar: boolean;
  transcrever: boolean;
  onboarding: boolean;
  participante_email: string;
}

/**
 * Agenda pelo link. Corpo: { inicio (ISO), nome, email, telefone }. A empresa sai
 * do convite, no banco; qualquer outra coisa no corpo é ignorada. null = falha técnica.
 */
export async function reservarPeloLink(
  d: Dependencias,
  codigoBruto: unknown,
  origem: string,
  corpo: { inicio?: unknown; nome?: unknown; email?: unknown; telefone?: unknown },
): Promise<RespostaDaReserva | null> {
  const codigo = normalizarCodigo(codigoBruto);
  if (!ehCodigoDeConvite(codigo)) return { status: 'convite_invalido' };
  const inicio = typeof corpo.inicio === 'string' ? new Date(corpo.inicio) : new Date(NaN);
  if (Number.isNaN(inicio.getTime())) return { status: 'horario_indisponivel' };

  const a = await abrirNoBanco(d, codigo, origem);
  if (!a) return null;
  if ('recusa' in a) return { status: (a.recusa as { status: StatusDaReserva }).status };
  if (a.bruto.situacao === 'realizado') return { status: 'ja_realizado' };

  // Repetição do pedido que já virou reserva (clique duplo): o banco devolve a
  // mesma reserva, sem conferir de novo. Qualquer outro pedido passa pelo motor,
  // mesmo com a página em "agendado": a reserva pode ter caído no meio do caminho,
  // e o banco só confere as regras do tipo e as sobreposições diretas.
  const atual = a.bruto.reserva as { starts_at?: unknown } | null;
  const repeticao =
    a.bruto.situacao === 'agendado' &&
    typeof atual?.starts_at === 'string' &&
    new Date(atual.starts_at).getTime() === inicio.getTime();

  let bufferMin = 0;
  if (!repeticao) {
    // Mesmo cálculo da página: o horário tem de estar entre os oferecidos agora.
    try {
      const agora = d.agora();
      const { de, ate } = janelaDoTipo(a.regras, agora);
      const [ctx, pendentes] = await Promise.all([
        d.contexto(a.hostId, de, new Date(ate.getTime() + 2 * 86_400_000)),
        d.pendentes(a.hostId, new Date(agora.getTime() - PENDENTE_VALE_MS)),
      ]);
      if (!horarioOferecido(inicio, ctx, a.regras, pendentes, agora)) {
        // Já tem horário marcado: avisa isso, e não que o horário está ocupado.
        const reserva = a.bruto.situacao === 'agendado' ? reservaPublica(a.bruto.reserva) : null;
        return reserva ? { status: 'ja_agendado', reserva } : { status: 'horario_indisponivel' };
      }
      bufferMin = ctx.regras.bufferMin;
    } catch (e) {
      console.error(
        '[agendamento] falha ao conferir o horário:',
        e instanceof Error ? e.message : e,
      );
      return null;
    }
  }

  const { data, error } = await d.rpc('agenda_agendamento_publico_reservar', {
    p_codigo: codigo,
    p_inicio: inicio.toISOString(),
    p_nome: typeof corpo.nome === 'string' ? corpo.nome : null,
    p_email: typeof corpo.email === 'string' ? corpo.email : null,
    p_telefone: typeof corpo.telefone === 'string' ? corpo.telefone : null,
    p_buffer_min: bufferMin,
    p_origem: origem,
  });
  if (error) {
    console.error('[agendamento] falha ao reservar:', error.message);
    return null;
  }
  const r = data as Record<string, unknown> | null;
  if (!r || !STATUS_DA_RESERVA.includes(r.status as StatusDaReserva)) return null;
  const status = r.status as StatusDaReserva;
  if (status === 'dados_invalidos')
    return {
      status,
      mensagem: typeof r.mensagem === 'string' ? r.mensagem.slice(0, 200) : undefined,
    };
  if (status !== 'ok' && status !== 'ja_agendado') return { status };

  const criar = r.criar as DadosDaReuniao | null | undefined;
  if (status === 'ok' && criar && typeof r.reserva_id === 'string') {
    const ok = await criarELigar(d, r.reserva_id, criar);
    if (!ok) return null;
    // Relê com a reunião ligada (link da sala).
    const lida = await d.rpc('_agenda_agendamento_publico_reserva', { p_reserva_id: r.reserva_id });
    const reserva = reservaPublica(lida.error ? r.reserva : lida.data);
    return reserva ? { status, reserva } : { status };
  }
  const reserva = reservaPublica(r.reserva);
  return reserva ? { status, reserva } : { status };
}

/** Cria a reunião da reserva e liga. Se não der, desfaz o que deu. */
async function criarELigar(
  d: Dependencias,
  reservaId: string,
  c: DadosDaReuniao,
): Promise<boolean> {
  const falhou = async (motivo: string) => {
    console.error('[agendamento] reunião não criada:', motivo);
    const { error } = await d.rpc('agenda_agendamento_reserva_falhou', {
      p_reserva_id: reservaId,
      p_motivo: motivo.slice(0, 500),
    });
    if (error) console.error('[agendamento] falha ao desfazer a reserva:', error.message);
    return false;
  };
  let criada: CriarReunioesResult;
  try {
    criada = await d.criarReunioes({
      hostId: c.host_id,
      hostEmail: c.host_email,
      sector: 'executoria',
      tenantId: c.tenant_id,
      title: c.titulo,
      ocorrencias: [{ inicio: new Date(c.inicio), fim: new Date(c.fim) }],
      record: c.gravar,
      transcribe: c.transcrever,
      onboarding: c.onboarding,
      coHostIds: [],
      team: [],
      guestEmails: c.participante_email ? [c.participante_email] : [],
      recurrenceRule: null,
    });
  } catch (e) {
    return falhou(e instanceof Error ? e.message : 'Falha ao criar a reunião');
  }
  if (!criada.ok) return falhou(criada.message);
  const meetingId = criada.ids[0];
  const ligada = await d.rpc('agenda_agendamento_ligar_reuniao', {
    p_reserva_id: reservaId,
    p_meeting_id: meetingId,
  });
  if (ligada.error) {
    // A reunião existe mas não ficou na reserva: cancela para não sobrar na agenda.
    await d
      .cancelarReuniao(meetingId)
      .catch((e) => console.error('[agendamento] falha ao cancelar a reunião sem reserva:', e));
    return falhou('Falha ao ligar a reunião: ' + ligada.error.message);
  }
  return true;
}
