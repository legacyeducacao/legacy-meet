/**
 * Acompanhamento dos links de agendamento: a leitura de cada empresa (o que
 * está acontecendo, se precisa de alguém e qual o próximo passo) e o resumo do
 * topo da tela. Funções puras: a tela e os testes usam as mesmas.
 */
import type { SituacaoNoPainel } from './equipeRegras';

/** Link enviado sem o cliente marcar há este tanto de dias = precisa de alguém. */
export const DIAS_PARADO = 5;
/** Link que vence em até este tanto de dias = avisar. */
export const DIAS_PARA_VENCER = 7;
/** Faltou, cancelado ou link vencido sem nada novo: depois disso sai de "precisa de você". */
export const DIAS_NA_ATENCAO = 30;

export interface LinhaAcompanhada {
  tipoId: string;
  tipoNome: string;
  /** Etapa da casa Financeira que o tipo cumpre (null = geral). */
  etapaId: number | null;
  tenantId: string;
  empresa: string;
  daCarteira: boolean;
  situacao: SituacaoNoPainel;
  inicio: string | null;
  fim: string | null;
  reuniaoId: string | null;
  reservaId: string | null;
  reservaAtiva: boolean;
  peloLink: boolean | null;
  participante: { nome: string; email: string; telefone: string | null } | null;
  link: string | null;
  linkCriadoEm: string | null;
  linkExpiraEm: string | null;
  linkExpirado: boolean;
  aberturas: number;
  primeiraAbertura: string | null;
  ultimaAbertura: string | null;
  conduzId: string | null;
  conduz: string | null;
  atualizadoEm: string | null;
}

export type Grupo = 'aguardando' | 'agendado' | 'realizado' | 'encerrado';

export interface Leitura {
  grupo: Grupo;
  /** Precisa de alguém agora. */
  atencao: boolean;
  /** O que está acontecendo, em português simples. */
  estado: string;
  /** O que fazer agora (null = nada, é só esperar). */
  passo: string | null;
  /** Menor = mais acima na lista. */
  ordem: number;
}

const DIA = 86_400_000;
const TZ = 'America/Sao_Paulo';

/** Dias inteiros entre duas datas (a partir do dia, no fuso de Brasília). */
function diasEntre(de: Date, ate: Date): number {
  const dia = (d: Date) => {
    const [a, m, dd] = new Intl.DateTimeFormat('en-CA', { timeZone: TZ })
      .format(d)
      .split('-')
      .map(Number);
    return Date.UTC(a, m - 1, dd);
  };
  return Math.round((dia(ate) - dia(de)) / DIA);
}

/** "hoje", "ontem", "há 3 dias". */
export function haQuanto(iso: string, agora: Date): string {
  const d = diasEntre(new Date(iso), agora);
  if (d <= 0) return 'hoje';
  if (d === 1) return 'ontem';
  return `há ${d} dias`;
}

/** "qui, 08/01 às 14h" ou "qui, 08/01 às 14h30" (horário de Brasília). */
export function diaEHora(iso: string): string {
  const d = new Date(iso);
  const dia = new Intl.DateTimeFormat('pt-BR', {
    timeZone: TZ,
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
  })
    .format(d)
    .replace('.', '');
  const [h, m] = new Intl.DateTimeFormat('pt-BR', {
    timeZone: TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(d)
    .split(':');
  return `${dia} às ${Number(h)}h${m === '00' ? '' : m}`;
}

/** "08/01". */
function diaCurto(iso: string): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: TZ,
    day: '2-digit',
    month: '2-digit',
  }).format(new Date(iso));
}

const temLink = (l: LinhaAcompanhada) => !!l.link && !l.linkExpirado;

/** Encerrado há mais de DIAS_NA_ATENCAO dias, sem link valendo: ninguém mais precisa agir. */
function esquecido(l: LinhaAcompanhada, agora: Date): boolean {
  if (temLink(l)) return false;
  const ref = l.atualizadoEm ?? l.linkExpiraEm ?? l.inicio;
  return !!ref && diasEntre(new Date(ref), agora) > DIAS_NA_ATENCAO;
}

/** A leitura de uma empresa: situação em português, se precisa de alguém e o próximo passo. */
export function lerEmpresa(l: LinhaAcompanhada, agora: Date): Leitura {
  // Reunião encerrada e um link novo em vigor, gerado depois dela (tipo que pode
  // ser marcado de novo): o que vale agora é o link, com as aberturas dele.
  if (
    (l.situacao === 'realizado' || l.situacao === 'cancelado' || l.situacao === 'faltou') &&
    temLink(l) &&
    l.linkCriadoEm &&
    l.inicio &&
    Date.parse(l.linkCriadoEm) > Date.parse(l.inicio)
  )
    return lerEmpresa({ ...l, situacao: 'link_enviado' }, agora);
  const ag = agora.getTime();
  switch (l.situacao) {
    case 'agendado': {
      const inicio = l.inicio ? Date.parse(l.inicio) : null;
      const fim = l.fim ? Date.parse(l.fim) : inicio;
      if (inicio !== null && fim !== null && fim < ag) {
        return {
          grupo: 'agendado',
          atencao: true,
          estado: `Reunião de ${diaCurto(l.inicio!)} sem resultado na agenda`,
          passo: 'Na agenda, marque se a reunião aconteceu ou se o cliente faltou',
          ordem: 1,
        };
      }
      return {
        grupo: 'agendado',
        atencao: false,
        estado: l.inicio ? `Agendado para ${diaEHora(l.inicio)}` : 'Agendado',
        passo: null,
        ordem: 3,
      };
    }
    case 'faltou':
      return {
        grupo: 'encerrado',
        atencao: !esquecido(l, agora),
        estado: l.inicio ? `Faltou à reunião de ${diaCurto(l.inicio)}` : 'Faltou à reunião',
        passo: temLink(l)
          ? 'Chame o cliente: o mesmo link serve para marcar outro horário'
          : 'Gere um link novo e envie para marcar outro horário',
        ordem: 0,
      };
    case 'cancelado':
      return {
        grupo: 'encerrado',
        atencao: !esquecido(l, agora),
        estado: l.inicio ? `Reunião de ${diaCurto(l.inicio)} cancelada` : 'Reunião cancelada',
        passo: temLink(l)
          ? 'Reenvie o link para o cliente marcar outro horário'
          : 'Gere um link novo e envie para marcar outro horário',
        ordem: 0,
      };
    case 'realizado':
      return {
        grupo: 'realizado',
        atencao: false,
        estado: l.inicio ? `Realizado em ${diaCurto(l.inicio)}` : 'Realizado',
        passo: null,
        ordem: 5,
      };
    case 'link_enviado': {
      const enviado = l.linkCriadoEm ? haQuanto(l.linkCriadoEm, agora) : null;
      const dias = l.linkCriadoEm ? diasEntre(new Date(l.linkCriadoEm), agora) : 0;
      const vence = l.linkExpiraEm ? diasEntre(agora, new Date(l.linkExpiraEm)) : null;
      if (l.aberturas > 0 && l.ultimaAbertura) {
        const vezes = l.aberturas === 1 ? 'Abriu o link' : `Abriu o link ${l.aberturas} vezes`;
        return {
          grupo: 'aguardando',
          atencao: true,
          estado: `${vezes} (a última ${haQuanto(l.ultimaAbertura, agora)}) e não marcou`,
          passo: 'Chame no WhatsApp: o cliente viu, falta escolher o horário',
          ordem: 1,
        };
      }
      if (vence !== null && vence <= DIAS_PARA_VENCER) {
        return {
          grupo: 'aguardando',
          atencao: true,
          estado: `Link ainda não aberto; vence em ${Math.max(vence, 0)} dia${vence === 1 ? '' : 's'}`,
          passo: 'Confira se o cliente recebeu; se precisar, troque o link',
          ordem: 2,
        };
      }
      if (dias >= DIAS_PARADO) {
        return {
          grupo: 'aguardando',
          atencao: true,
          estado: `Enviado ${enviado} e ainda não aberto`,
          passo: 'Confira se o cliente recebeu e reenvie o link',
          ordem: 2,
        };
      }
      return {
        grupo: 'aguardando',
        atencao: false,
        estado: enviado ? `Enviado ${enviado}; ainda não aberto` : 'Link enviado; ainda não aberto',
        passo: null,
        ordem: 4,
      };
    }
    default:
      return {
        grupo: 'encerrado',
        atencao: !esquecido(l, agora),
        estado: l.link ? 'Link vencido' : 'Sem link em vigor',
        passo: 'Gere um link novo e envie',
        ordem: 2,
      };
  }
}

export interface Resumo {
  aguardando: number;
  agendados: number;
  atencao: number;
  realizadosNoMes: number;
}

/** Os números do topo. "Realizados no mês": reuniões realizadas no mês corrente (Brasília). */
export function resumir(linhas: LinhaAcompanhada[], agora: Date): Resumo {
  const mes = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit' });
  const esteMes = mes.format(agora);
  const r: Resumo = { aguardando: 0, agendados: 0, atencao: 0, realizadosNoMes: 0 };
  for (const l of linhas) {
    const x = lerEmpresa(l, agora);
    if (x.atencao) r.atencao++;
    if (l.situacao === 'link_enviado') r.aguardando++;
    if (l.situacao === 'agendado') r.agendados++;
    if (l.situacao === 'realizado' && l.inicio && mes.format(new Date(l.inicio)) === esteMes)
      r.realizadosNoMes++;
  }
  return r;
}

export type FiltroDoResumo = 'todas' | 'atencao' | 'aguardando' | 'agendados' | 'realizados';

/** Filtro de cada número do topo (a lista sempre em ordem de urgência). */
export function filtrar(
  linhas: LinhaAcompanhada[],
  filtro: FiltroDoResumo,
  agora: Date,
): Array<{ linha: LinhaAcompanhada; leitura: Leitura }> {
  return linhas
    .map((linha) => ({ linha, leitura: lerEmpresa(linha, agora) }))
    .filter(({ linha, leitura }) => {
      switch (filtro) {
        case 'atencao':
          return leitura.atencao;
        case 'aguardando':
          return linha.situacao === 'link_enviado';
        case 'agendados':
          return linha.situacao === 'agendado';
        case 'realizados':
          return linha.situacao === 'realizado';
        default:
          return true;
      }
    })
    .sort((a, b) => {
      if (a.leitura.ordem !== b.leitura.ordem) return a.leitura.ordem - b.leitura.ordem;
      const ia = a.linha.inicio ?? a.linha.linkCriadoEm ?? '';
      const ib = b.linha.inicio ?? b.linha.linkCriadoEm ?? '';
      // Agendados: o mais próximo primeiro; o resto: o mais recente primeiro.
      return a.leitura.grupo === 'agendado' ? ia.localeCompare(ib) : ib.localeCompare(ia);
    });
}

/** Rótulo de cada evento da história da empresa. */
export const ROTULO_DO_EVENTO: Record<string, string> = {
  link_gerado: 'Link gerado',
  link_desligado: 'Link desligado',
  link_aberto: 'O cliente abriu o link',
  reserva_criada: 'Horário marcado',
  reserva_reuniao_ligada: 'Reunião criada na agenda',
  reserva_cancelada: 'Agendamento cancelado',
  reserva_encerrada: 'Agendamento encerrado',
};
