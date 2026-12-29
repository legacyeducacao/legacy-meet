/**
 * "Hoje na sua agenda" da tela Início (regras puras): o que ainda vai
 * acontecer hoje e, se o dia já acabou, a próxima reunião.
 */
import type { EventoDTO } from '@/lib/agenda/tipos';

/** Minutos antes do início em que o botão Entrar aparece. */
export const MINUTOS_PARA_ENTRAR = 15;

export interface AgendaDoDia {
  /** Reuniões de hoje que ainda não terminaram, em ordem. */
  hoje: EventoDTO[];
  /** Sem nada mais hoje: a próxima reunião (outro dia), se houver. */
  proxima: EventoDTO | null;
}

const ativa = (e: EventoDTO) =>
  e.tipo === 'reuniao' && (e.status === 'scheduled' || e.status === 'live');

/** `diaDe(iso)` dá o dia (YYYY-MM-DD) no fuso da pessoa. */
export function agendaDoDia(
  eventos: EventoDTO[],
  agora: Date,
  diaDe: (iso: string) => string,
): AgendaDoDia {
  const hojeYmd = diaDe(agora.toISOString());
  const futuras = eventos
    .filter((e) => ativa(e) && Date.parse(e.fim) > agora.getTime())
    .sort((a, b) => Date.parse(a.inicio) - Date.parse(b.inicio));
  const hoje = futuras.filter(
    (e) => diaDe(e.inicio) === hojeYmd || Date.parse(e.inicio) <= agora.getTime(),
  );
  return { hoje, proxima: hoje.length ? null : (futuras[0] ?? null) };
}

/** Dá para entrar: tem sala e está em andamento ou começa em até 15 minutos. */
export function podeEntrar(e: EventoDTO, agora: Date): boolean {
  if (!e.roomName) return false;
  return (
    e.status === 'live' || Date.parse(e.inicio) - agora.getTime() <= MINUTOS_PARA_ENTRAR * 60_000
  );
}

export interface DiaDaAgenda {
  /** YYYY-MM-DD no fuso da pessoa. */
  dia: string;
  eventos: EventoDTO[];
}

/**
 * As reuniões dos próximos dias (a partir de amanhã), agrupadas por dia, até
 * `limite` reuniões no total: preenche a coluna sem virar a agenda inteira.
 */
export function proximosDias(
  eventos: EventoDTO[],
  agora: Date,
  diaDe: (iso: string) => string,
  limite = 8,
): DiaDaAgenda[] {
  const hojeYmd = diaDe(agora.toISOString());
  const depois = eventos
    .filter((e) => ativa(e) && diaDe(e.inicio) > hojeYmd)
    .sort((a, b) => Date.parse(a.inicio) - Date.parse(b.inicio))
    .slice(0, limite);
  const dias: DiaDaAgenda[] = [];
  for (const e of depois) {
    const d = diaDe(e.inicio);
    const ultimo = dias[dias.length - 1];
    if (ultimo?.dia === d) ultimo.eventos.push(e);
    else dias.push({ dia: d, eventos: [e] });
  }
  return dias;
}
