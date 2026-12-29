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
 * A semana em colunas (tela Início): `dias` dias a partir de hoje, cada um com
 * as suas reuniões; hoje só o que ainda não terminou (a em andamento entra).
 * Dias sem nada vêm vazios: a coluna mostra que o dia está livre.
 */
export function semana(
  eventos: EventoDTO[],
  agora: Date,
  diaDe: (iso: string) => string,
  dias = 7,
): DiaDaAgenda[] {
  const hoje = agendaDoDia(eventos, agora, diaDe).hoje;
  const cols: DiaDaAgenda[] = [{ dia: diaDe(agora.toISOString()), eventos: hoje }];
  // Meio-dia do dia LOCAL (não do dia UTC, que à noite já é amanhã): os
  // próximos dias saem certos a qualquer hora e na virada do horário.
  const base = new Date(`${cols[0].dia}T15:00:00Z`);
  for (let k = 1; k < dias; k++) {
    const d = diaDe(new Date(base.getTime() + k * 86_400_000).toISOString());
    cols.push({
      dia: d,
      eventos: eventos
        .filter((e) => ativa(e) && diaDe(e.inicio) === d)
        .sort((a, b) => Date.parse(a.inicio) - Date.parse(b.inicio)),
    });
  }
  return cols;
}
