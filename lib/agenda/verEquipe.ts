/**
 * Agenda de colegas (pura, testável). Quem não é admin nem tem a permissão
 * "Ver a agenda da equipe" vê o horário do colega como "Ocupado", sem título,
 * cliente nem participantes. As reuniões da própria pessoa e, para a
 * Executoria Financeira, as da Financeira continuam completas.
 */
import { PERMISSAO_VER_AGENDA_EQUIPE } from '@/lib/kickoff/regras';
import type { EventoDTO } from './tipos';

export function podeVerAgendaDaEquipe(
  u: { isAdmin: boolean; capacidades?: string[] } | null | undefined,
): boolean {
  return !!u && (u.isAdmin || (u.capacidades ?? []).includes(PERMISSAO_VER_AGENDA_EQUIPE));
}

/** O horário da reunião, sem nada do que ela é. */
export function comoOcupado(
  ev: Pick<EventoDTO, 'id' | 'inicio' | 'fim' | 'diaInteiro' | 'executorId' | 'executorNome'>,
): EventoDTO {
  return {
    id: `ocupado:${ev.id}`,
    tipo: 'bloqueio',
    titulo: 'Ocupado',
    inicio: ev.inicio,
    fim: ev.fim,
    diaInteiro: ev.diaInteiro ?? false,
    calendario: 'bloqueios',
    executorId: ev.executorId,
    executorNome: ev.executorNome ?? null,
    podeEditar: false,
  };
}
