/**
 * Regras puras do agendamento pessoal pelo link (sem banco, sem relógio: o
 * "agora" entra por parâmetro). Os horários oferecidos saem do motor da agenda
 * (expediente, bloqueios, feriados, intervalo e limites de quem conduz) com as
 * regras do tipo por cima: antecedência, horizonte, passo e faixa própria.
 *
 * O banco confere de novo, com trava, o que pode mudar no mesmo segundo
 * (integracoes/agendamento/001_agendamento.sql, agenda_agendamento_publico_reservar).
 */
import {
  HORA_MS,
  MIN_MS,
  horariosLivres,
  localYmd,
  utcToLocal,
  type ContextoAgenda,
  type EventoAgenda,
  type FaixaExpediente,
} from '@/lib/agenda-engine';

/** Regras do tipo, como a página pública as recebe do banco ("interno"). */
export interface RegrasDoTipo {
  duracaoMin: number;
  passoMin: number;
  antecedenciaHoras: number;
  horizonteDias: number;
  faixaInicio: string | null;
  faixaFim: string | null;
}

/** Reserva ainda sem reunião: ocupa o horário de quem conduz. */
export interface ReservaPendente {
  id: string;
  inicio: Date;
  fim: Date;
}

/**
 * Teto de horários do motor: todos os inícios possíveis na janela do tipo (um a
 * cada passo, do começo ao fim do horizonte). Um teto fixo cortaria em silêncio
 * os últimos dias de um horizonte longo ou de um passo curto.
 */
export function limiteDeHorarios(regras: RegrasDoTipo): number {
  const minutos = regras.horizonteDias * 24 * 60 + regras.duracaoMin;
  return Math.ceil(minutos / Math.max(regras.passoMin, 1)) + 1;
}

/** Expediente recortado pela faixa do tipo (hora local, "HH:MM"). */
export function expedienteNaFaixa(
  expediente: readonly FaixaExpediente[],
  faixaInicio: string | null,
  faixaFim: string | null,
): FaixaExpediente[] {
  if (!faixaInicio || !faixaFim) return [...expediente];
  return expediente
    .map((f) => ({
      diaSemana: f.diaSemana,
      inicio: f.inicio > faixaInicio ? f.inicio : faixaInicio,
      fim: f.fim < faixaFim ? f.fim : faixaFim,
    }))
    .filter((f) => f.inicio < f.fim);
}

/** Janela em que o link aceita horários: [agora + antecedência, agora + horizonte]. */
export function janelaDoTipo(regras: RegrasDoTipo, agora: Date): { de: Date; ate: Date } {
  return {
    de: new Date(agora.getTime() + regras.antecedenciaHoras * HORA_MS),
    ate: new Date(agora.getTime() + regras.horizonteDias * 24 * HORA_MS),
  };
}

/** Contexto do motor com a faixa do tipo e as reservas pendentes como ocupadas. */
export function contextoDoTipo(
  ctx: ContextoAgenda,
  regras: RegrasDoTipo,
  pendentes: readonly ReservaPendente[],
): ContextoAgenda {
  const vistos = new Set(ctx.eventos.map((e) => e.id));
  const extras: EventoAgenda[] = pendentes
    .filter((p) => !vistos.has(p.id))
    .map((p) => ({ id: p.id, inicio: p.inicio, fim: p.fim, titulo: 'Agendamento em andamento' }));
  return {
    ...ctx,
    expediente: expedienteNaFaixa(ctx.expediente, regras.faixaInicio, regras.faixaFim),
    eventos: [...ctx.eventos, ...extras],
  };
}

/** Horários que o link oferece, em ordem. */
export function horariosDoLink(
  ctx: ContextoAgenda,
  regras: RegrasDoTipo,
  pendentes: readonly ReservaPendente[],
  agora: Date,
): Date[] {
  const { de, ate } = janelaDoTipo(regras, agora);
  // O fim do último horário pode passar do horizonte: o que conta é o início.
  const ateFim = new Date(ate.getTime() + regras.duracaoMin * MIN_MS);
  return horariosLivres(contextoDoTipo(ctx, regras, pendentes), de, ateFim, regras.duracaoMin, {
    passoMin: regras.passoMin,
    limite: limiteDeHorarios(regras),
  }).filter((h) => h.getTime() <= ate.getTime());
}

/** O horário pedido está entre os oferecidos? (mesmo instante, ao minuto) */
export function horarioOferecido(
  pedido: Date,
  ctx: ContextoAgenda,
  regras: RegrasDoTipo,
  pendentes: readonly ReservaPendente[],
  agora: Date,
): boolean {
  if (Number.isNaN(pedido.getTime())) return false;
  return horariosDoLink(ctx, regras, pendentes, agora).some(
    (h) => h.getTime() === pedido.getTime(),
  );
}

export interface DiaDeHorarios {
  data: string;
  horarios: Array<{ inicio: string; hora: string }>;
}

/** Horários agrupados por dia, no fuso da agenda, para a página. */
export function porDia(horarios: readonly Date[], fuso: string): DiaDeHorarios[] {
  const dias = new Map<string, DiaDeHorarios>();
  for (const h of horarios) {
    const data = localYmd(h, fuso);
    const l = utcToLocal(h, fuso);
    const hora = `${String(l.hour).padStart(2, '0')}:${String(l.minute).padStart(2, '0')}`;
    let d = dias.get(data);
    if (!d) dias.set(data, (d = { data, horarios: [] }));
    d.horarios.push({ inicio: h.toISOString(), hora });
  }
  return [...dias.values()];
}

/** Regras do tipo a partir do "interno" que o banco devolve. */
export function regrasDoInterno(i: Record<string, unknown>): RegrasDoTipo {
  const n = (v: unknown, padrao: number) =>
    typeof v === 'number' && Number.isFinite(v) ? v : padrao;
  const hm = (v: unknown) => (typeof v === 'string' && /^\d{2}:\d{2}$/.test(v) ? v : null);
  return {
    duracaoMin: n(i.duracao_min, 60),
    passoMin: n(i.passo_min, 30),
    antecedenciaHoras: n(i.antecedencia_horas, 12),
    horizonteDias: n(i.horizonte_dias, 30),
    faixaInicio: hm(i.faixa_inicio),
    faixaFim: hm(i.faixa_fim),
  };
}

/** O que vai para o visitante: tudo, menos o "interno" (ids e regras de cálculo). */
export function paraVisitante<T extends Record<string, unknown>>(
  resposta: T,
): Omit<T, 'interno' | 'criar' | 'reserva_id'> {
  const { interno: _i, criar: _c, reserva_id: _r, ...resto } = resposta;
  return resto;
}
