/**
 * Co-anfitriões guardados nos METADADOS DA SALA (só o servidor escreve, via
 * RoomServiceClient). Antes o co-anfitrião era um atributo do próprio
 * participante — que qualquer convidado com permissão de atualizar os próprios
 * atributos podia escrever, virando "co-anfitrião" sozinho e ganhando o direito
 * de admitir, silenciar, expulsar e parar a gravação.
 *
 * Compartilhado entre servidor (autorização) e cliente (mostrar os painéis).
 */
export interface RoomMeta {
  cohosts?: string[];
}

/**
 * Atributo gravado no token do anfitrião (connection-details) para o servidor
 * reconhecê-lo na lista de participantes. Serve SÓ para o watchdog manter a
 * gravação viva enquanto ele está na sala — nunca para autorizar ações (um
 * convidado admitido pode editar os próprios atributos; no máximo manteria a
 * gravação até o teto de duração).
 */
export const HOST_ATTRIBUTE = 'lm.host';

/**
 * Quem entrou na sala é anfitrião? Para o webhook participant_joined: no
 * instante da entrada os atributos são os do token (o convidado só é admitido
 * depois), então serve para marcar que a reunião começou. Não autoriza nada.
 */
export function anfitriaoNaSala(
  p: { identity?: string; attributes?: Record<string, string> } | null | undefined,
): boolean {
  if (!p || (p.identity ?? '').startsWith('EG_')) return false;
  return p.attributes?.[HOST_ATTRIBUTE] === '1';
}

export function parseRoomMeta(metadata: string | null | undefined): RoomMeta {
  if (!metadata) return {};
  try {
    const parsed = JSON.parse(metadata);
    return parsed && typeof parsed === 'object' ? (parsed as RoomMeta) : {};
  } catch {
    return {};
  }
}

export function parseCohosts(metadata: string | null | undefined): string[] {
  const list = parseRoomMeta(metadata).cohosts;
  return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
}

export function isCohostIdentity(metadata: string | null | undefined, identity: string): boolean {
  return parseCohosts(metadata).includes(identity);
}

/** Metadados da sala com a identidade incluída/removida da lista de co-anfitriões. */
export function withCohost(metadata: string | null | undefined, identity: string, enabled: boolean): string {
  const meta = parseRoomMeta(metadata);
  const current = parseCohosts(metadata);
  const next = enabled
    ? current.includes(identity)
      ? current
      : [...current, identity]
    : current.filter((i) => i !== identity);
  return JSON.stringify({ ...meta, cohosts: next });
}
