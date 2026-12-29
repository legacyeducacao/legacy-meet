'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
// O pacote não expõe os tipos pelo campo "exports" (mesmo caso de lib/Debug.tsx).
// @ts-ignore
import { tinykeys } from 'tinykeys';
import Link from 'next/link';
import {
  BarChart3,
  CalendarCheck,
  CalendarPlus,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Filter,
  Keyboard,
  Link2,
  Loader2,
  Menu,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  X,
} from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { toast } from '@/components/ui/custom-toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { localYmd, type Ymd } from '@/lib/agenda-engine';
import {
  diasDaVisao,
  instanteMin,
  montarRRule,
  navegar,
  NOME_VISAO,
  periodoDaVisao,
  tituloPeriodo,
  type Visao,
} from '@/lib/agenda/visao';
import { CALENDARIOS, nomeDaEtapa, type Calendario, type EtapaDaReuniao, type Escopo, type EventoDTO, type FeriadoDTO, type Origem, type RespostaConflito } from '@/lib/agenda/tipos';
import type { Ancora } from './Flutuante';
import { MiniCalendario } from './MiniCalendario';
import { GradeHoras } from './GradeHoras';
import { VisaoMes } from './VisaoMes';
import { VisaoLista } from './VisaoLista';
import { CriacaoRapida, DetalhesEvento, type Cliente } from './Cartoes';
import { FormularioEvento, valoresIniciais, type Membro, type ModeloSerie, type ValoresEvento } from './FormularioEvento';
import { DialogoAtalhos, DialogoCancelar, DialogoConflitos, DialogoEscopo } from './Dialogos';
import { UltimaReuniaoDialog } from '@/components/resumo/UltimaReuniaoButton';
import { GerarLinkDeAgendamento, type Pessoa } from './GerarLinkDeAgendamento';
import { ParaVoceAgir } from './ParaVoceAgir';
import { AgendasDaEquipe } from './AgendasDaEquipe';
import { EquipeDaReuniao } from './EquipeDaReuniao';
import type { ReuniaoSemResultado } from '@/lib/agenda/pendencias';
import type { TipoDeAgendamento } from '@/lib/agendamento/equipeRegras';
import {
  calendarioDoFiltro,
  GRUPOS_DE_CALENDARIO,
  nomeDoFiltro,
  normalizarBusca,
  passaNoTipo,
  soEste,
  textoDeBusca,
  tiposDisponiveis,
  type TipoDeReuniao,
} from '@/lib/agenda/filtros';
import { KICKOFF_TIPO } from '@/lib/kickoff/regras';
import { trocarHorarios } from '@/lib/agenda/troca';
import type { SetorReuniao } from '@/lib/setorReuniao';

export interface MeAgenda {
  id: string;
  name: string | null;
  isAdmin: boolean;
  sector: 'comercial' | 'executoria' | 'ambos' | null;
  /** canSeeComercial(user), calculado no servidor (mesma regra da API). */
  podeComercial: boolean;
  /** canSeeExecutoria(user), calculado no servidor. */
  podeExecutoria?: boolean;
  /** podeGerenciarKickoff(user), calculado no servidor (mesma regra da API). */
  podeKickoff: boolean;
  /** Gere algum agendamento pelo link (seção /agenda/agendamentos). */
  podeAgendamentos?: boolean;
  /** Vê a agenda completa dos colegas (admin ou "Ver a agenda da equipe"); sem isso, só "Ocupado". */
  verEquipe?: boolean;
  /** Comercial: SDR escolhe o Closer responsável ao agendar. */
  funcaoComercial?: 'sdr' | 'closer' | null;
  /** Ids da Executoria Financeira: vêm primeiro ao convidar para uma reunião da Financeira. */
  equipeFinanceira?: string[];
}

const VISOES: Visao[] = ['dia', '4dias', 'semana', 'mes', 'lista'];
const COR = new Map(CALENDARIOS.map((c) => [c.id, c.cor]));
const ESPERA_CANCELAR_MS = 6000;

function lerLocal<T>(k: string, padrao: T): T {
  try {
    const v = window.localStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : padrao;
  } catch {
    return padrao;
  }
}
function gravarLocal(k: string, v: unknown) {
  try {
    window.localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* modo privado */
  }
}

async function textoErro(res: Response) {
  return (await res.text().catch(() => '')) || 'Algo deu errado. Tente de novo.';
}

type Rapida = { inicio: Date; fim: Date; ancora: Ancora };
type Conflito = { resposta: RespostaConflito; salvar: (j?: string) => void; desistir?: () => void };
type PerguntaEscopo = { titulo: string; resolver: (e: Escopo | null) => void };

export function AgendaNova({ me }: { me: MeAgenda }) {
  const router = useRouter();
  const tz = React.useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo', []);
  const [agora, setAgora] = React.useState(() => new Date());
  const hoje = localYmd(agora, tz);
  const [visao, setVisao] = React.useState<Visao>('semana');
  const [cursor, setCursor] = React.useState<Ymd>(hoje);
  const [eventos, setEventos] = React.useState<EventoDTO[]>([]);
  const [ultima, setUltima] = React.useState<EventoDTO | null>(null);
  const [feriados, setFeriados] = React.useState<FeriadoDTO[]>([]);
  const [carregando, setCarregando] = React.useState(true);
  const [ocultos, setOcultos] = React.useState<Calendario[]>([]);
  // Filtro visual por tipo de reunião (KickOff Financeiro, Kickoffs Impulsão...): não muda a disponibilidade.
  const [tipo, setTipo] = React.useState<TipoDeReuniao>('todas');
  const [gruposFechados, setGruposFechados] = React.useState<string[]>([]);
  const [lateralAberta, setLateralAberta] = React.useState(true);
  // Links de agendamento: o catálogo de tipos de reunião; o link é de quem gera.
  const [tiposDeAgendamento, setTiposDeAgendamento] = React.useState<TipoDeAgendamento[]>([]);
  const [linkGerencia, setLinkGerencia] = React.useState<{ gerencia: boolean; equipe: Pessoa[] }>({ gerencia: false, equipe: [] });
  const [gerarLink, setGerarLink] = React.useState<{ tipoId: string | null } | null>(null);
  const [executoresExtras, setExecutoresExtras] = React.useState<string[]>([]);
  const [busca, setBusca] = React.useState('');
  const [selecionado, setSelecionado] = React.useState<string | null>(null);
  // "Para você agir": recarrega quando algo pode ter resolvido uma pendência.
  const [versaoPendencias, setVersaoPendencias] = React.useState(0);
  const [abrirAoCarregar, setAbrirAoCarregar] = React.useState<{ id: string; ancora: Ancora } | null>(null);
  const [rapida, setRapida] = React.useState<Rapida | null>(null);
  const [detalhe, setDetalhe] = React.useState<{ evento: EventoDTO; ancora: Ancora } | null>(null);
  const [formulario, setFormulario] = React.useState<ValoresEvento | null>(null);
  const [cancelar, setCancelar] = React.useState<EventoDTO | null>(null);
  const [conflito, setConflito] = React.useState<Conflito | null>(null);
  const [escopo, setEscopo] = React.useState<PerguntaEscopo | null>(null);
  const [atalhos, setAtalhos] = React.useState(false);
  const [lateralMobile, setLateralMobile] = React.useState(false);
  const [clientes, setClientes] = React.useState<Cliente[]>([]);
  const [equipe, setEquipe] = React.useState<Membro[]>([]);
  const [modelos, setModelos] = React.useState<ModeloSerie[]>([]);
  const [escondidosPendentes, setEscondidosPendentes] = React.useState<Set<string>>(new Set());
  const pendentes = React.useRef(new Map<string, { timer: number; enviar: (keepalive?: boolean) => void }>());
  const buscaRef = React.useRef<HTMLInputElement>(null);
  const [montado, setMontado] = React.useState(false);
  React.useEffect(() => setMontado(true), []);

  const setorPadrao: SetorReuniao = me.sector === 'comercial' ? 'comercial' : 'executoria';
  // Executoria e Comercial conforme o acesso; a avulsa (sem cliente) vale para toda a equipe.
  const setores: SetorReuniao[] = [
    // Sem setor definido segue criando na Executoria, como antes.
    ...(me.podeExecutoria || !me.sector ? (['executoria'] as const) : []),
    ...(me.podeComercial ? (['comercial'] as const) : []),
    'avulsa',
  ];
  const sdr = me.funcaoComercial === 'sdr';
  // Executoria Financeira: ao escolher cliente da casa Financeira, a etapa já vem sugerida.
  const daFinanceira = (me.equipeFinanceira ?? []).includes(me.id);

  // Preferências do usuário (visão e calendários). No celular, começa na lista.
  React.useEffect(() => {
    const salva = lerLocal<Visao | null>('agenda-nova:visao', null);
    setVisao(salva && VISOES.includes(salva) ? salva : window.innerWidth < 640 ? 'lista' : 'semana');
    setOcultos(lerLocal<Calendario[]>('agenda-nova:ocultos', []));
    setExecutoresExtras(lerLocal<string[]>('agenda-nova:executores', []));
    setTipo(lerLocal<TipoDeReuniao>('agenda-nova:tipo', 'todas'));
    setGruposFechados(lerLocal<string[]>('agenda-nova:grupos-fechados', []));
    setLateralAberta(lerLocal<boolean>('agenda-nova:lateral', true));
  }, []);
  React.useEffect(() => gravarLocal('agenda-nova:tipo', tipo), [tipo]);
  React.useEffect(() => gravarLocal('agenda-nova:grupos-fechados', gruposFechados), [gruposFechados]);
  React.useEffect(() => gravarLocal('agenda-nova:lateral', lateralAberta), [lateralAberta]);
  React.useEffect(() => gravarLocal('agenda-nova:visao', visao), [visao]);
  React.useEffect(() => gravarLocal('agenda-nova:ocultos', ocultos), [ocultos]);
  React.useEffect(() => gravarLocal('agenda-nova:executores', executoresExtras), [executoresExtras]);

  // Relógio da linha do "agora".
  React.useEffect(() => {
    const t = window.setInterval(() => setAgora(new Date()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  React.useEffect(() => {
    fetch('/api/clients')
      .then((r) => (r.ok ? r.json() : { clients: [] }))
      .then((j) => setClientes(j.clients ?? []))
      .catch(() => {});
    fetch('/api/agenda/templates')
      .then((r) => (r.ok ? r.json() : { templates: [] }))
      .then((j) => setModelos((j.templates ?? []).filter((t: ModeloSerie & { ativo: boolean }) => t.ativo && t.produto !== 'impulsao')))
      .catch(() => {});
    fetch('/api/team')
      .then((r) => (r.ok ? r.json() : { members: [] }))
      .then((j) => setEquipe((j.members ?? []).map((m: Membro) => ({ id: m.id, name: m.name }))))
      .catch(() => {});
  }, []);

  React.useEffect(() => {
    if (!me.podeAgendamentos) return;
    fetch('/api/agenda/agendamentos')
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { tipos?: TipoDeAgendamento[]; gerencia?: boolean; equipe?: Pessoa[] } | null) => {
        setTiposDeAgendamento(j?.tipos ?? []);
        setLinkGerencia({ gerencia: j?.gerencia === true, equipe: j?.equipe ?? [] });
      })
      .catch(() => undefined);
  }, [me.podeAgendamentos]);

  const dias = React.useMemo(() => diasDaVisao(visao, cursor), [visao, cursor]);
  const executoresParam = React.useMemo(() => [me.id, ...executoresExtras.filter((x) => x !== me.id)].join(','), [me.id, executoresExtras]);

  const carregar = React.useCallback(
    async (sinal?: AbortSignal) => {
      const { de, ate } = periodoDaVisao(visao, cursor, tz);
      setCarregando(true);
      try {
        const qs = new URLSearchParams({ de: de.toISOString(), ate: ate.toISOString(), executores: executoresParam });
        const res = await fetch(`/api/agenda/eventos?${qs}`, { cache: 'no-store', signal: sinal });
        if (!res.ok) throw new Error(await textoErro(res));
        const j = (await res.json()) as { eventos: EventoDTO[]; feriados: FeriadoDTO[] };
        setEventos(j.eventos);
        setFeriados(j.feriados);
      } catch (e) {
        if ((e as Error).name !== 'AbortError') toast.error('Não foi possível carregar a agenda', { description: (e as Error).message });
      } finally {
        if (!sinal?.aborted) setCarregando(false);
      }
    },
    [visao, cursor, tz, executoresParam],
  );

  React.useEffect(() => {
    const ctrl = new AbortController();
    void carregar(ctrl.signal);
    return () => ctrl.abort();
  }, [carregar]);

  // Cancelamentos ainda no prazo do "Desfazer" vão mesmo se a página fechar.
  React.useEffect(() => {
    const enviarTudo = () => {
      for (const p of pendentes.current.values()) {
        window.clearTimeout(p.timer);
        p.enviar(true);
      }
      pendentes.current.clear();
    };
    window.addEventListener('pagehide', enviarTudo);
    return () => window.removeEventListener('pagehide', enviarTudo);
  }, []);

  const corDe = React.useCallback(
    (e: EventoDTO) => (e.executorId !== me.id && e.tipo === 'reuniao' ? '#94a3b8' : COR.get(e.calendario) ?? '#64748b'),
    [me.id],
  );

  const calendariosDisponiveis = React.useMemo(
    // As sessões de KickOff Impulsão seguem o produto Impulsão (calendarioDoFiltro).
    () => CALENDARIOS.filter((c) => c.id !== 'kickoff').map((c) => c.id),
    [],
  );
  const tipos = React.useMemo(
    () => tiposDisponiveis({ financeira: !!me.podeExecutoria || me.isAdmin || !me.sector, impulsao: !!me.podeKickoff }),
    [me.podeExecutoria, me.isAdmin, me.sector, me.podeKickoff],
  );
  // Um tipo gravado que a pessoa não pode mais escolher vale como "Todas".
  const tipoEfetivo: TipoDeReuniao = tipos.some((t) => t.id === tipo) ? tipo : 'todas';

  const visiveis = React.useMemo(() => {
    const q = normalizarBusca(busca);
    return eventos.filter(
      (e) =>
        !ocultos.includes(calendarioDoFiltro(e.calendario)) &&
        passaNoTipo(e, tipoEfetivo) &&
        !escondidosPendentes.has(e.id) &&
        (!q || textoDeBusca(e).includes(q)),
    );
  }, [eventos, ocultos, escondidosPendentes, busca, tipoEfetivo]);
  const feriadosVisiveis = ocultos.includes('feriados') ? [] : feriados;

  const perguntarEscopo = (titulo: string) => new Promise<Escopo | null>((resolver) => setEscopo({ titulo, resolver }));

  // ------------------------------ Criar ------------------------------
  const enviarCriacao = async (v: ValoresEvento, justificativa?: string, confirmado = false): Promise<boolean> => {
    const rrule = montarRRule(v.repeticao, localYmd(v.inicio, tz));
    const res = await fetch('/api/agenda/eventos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        titulo: v.titulo,
        setor: v.setor,
        tenantId: v.tenantId,
        inicio: v.inicio.toISOString(),
        fim: v.fim.toISOString(),
        rrule,
        politicaFeriado: rrule ? v.politicaFeriado : 'manter',
        gravar: v.gravar,
        transcrever: v.transcrever,
        onboarding: v.onboarding,
        restrita: v.restrita,
        coHostIds: v.coHostIds,
        guestEmails: v.guestEmails,
        templateId: v.templateId,
        jornadaLegado: !!v.jornadaLegado,
        ...(v.closerId ? { closerId: v.closerId } : {}),
        // Etapa só vale na Executoria e com cliente da casa Financeira (o servidor confere).
        ...(v.etapaId && v.setor === 'executoria' && clientes.find((c) => c.id === v.tenantId)?.casaFinanceira
          ? { etapa: { casa: 'financeira', etapaId: v.etapaId } }
          : {}),
        justificativa,
        confirmado,
        ...(v.tipo === KICKOFF_TIPO ? { tipo: KICKOFF_TIPO, capacidade: v.capacidade } : {}),
      }),
    });
    if (res.status === 409) {
      const resposta = (await res.json()) as RespostaConflito;
      setConflito({ resposta, salvar: (j) => void enviarCriacao(v, j, true) });
      return false;
    }
    if (!res.ok) {
      toast.error('Não foi possível criar', { description: await textoErro(res) });
      return false;
    }
    const j = (await res.json()) as { ids: string[]; ocorrencias: number; avisoEtapa?: string };
    setConflito(null);
    if (j.avisoEtapa) toast.warning(j.avisoEtapa);
    toast.success(j.ocorrencias > 1 ? `${j.ocorrencias} reuniões criadas` : 'Reunião criada', {
      action: {
        label: 'Desfazer',
        onClick: async () => {
          const r = await fetch('/api/agenda/desfazer-criacao', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids: j.ids }),
          });
          if (!r.ok) toast.error('Não deu para desfazer', { description: await textoErro(r) });
          void carregar();
        },
      },
    });
    void carregar();
    return true;
  };

  const abrirCriacao = (inicio: Date, fim: Date, ancora: Ancora) => {
    setDetalhe(null);
    setRapida({ inicio, fim, ancora });
  };

  const novoAgora = () => {
    const base = new Date(agora);
    base.setMinutes(0, 0, 0);
    const ini = new Date(base.getTime() + 3_600_000);
    setRapida(null);
    setFormulario(valoresIniciais(ini, new Date(ini.getTime() + 3_600_000), setorPadrao));
  };

  // ------------------------------ Mover / editar ------------------------------
  const desfazerMovimento = async (anteriores: Array<{ id: string; inicio: string; fim: string; titulo: string | null }>) => {
    const r = await fetch('/api/agenda/restaurar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itens: anteriores }),
    });
    if (!r.ok) toast.error('Não deu para desfazer', { description: await textoErro(r) });
    void carregar();
  };

  const aplicarMudanca = async (
    ev: EventoDTO,
    inicio: Date,
    fim: Date,
    esc: Escopo,
    opts: { justificativa?: string; titulo?: string; confirmado?: boolean } = {},
  ): Promise<boolean> => {
    const antes = eventos;
    const delta = inicio.getTime() - Date.parse(ev.inicio);
    const dur = fim.getTime() - inicio.getTime();
    const atinge = (e: EventoDTO) =>
      e.id === ev.id ||
      (esc !== 'esta' && !!ev.serieId && e.serieId === ev.serieId && e.status === 'scheduled' && (esc === 'todas' || e.inicio >= ev.inicio));
    // Otimista: a tela muda na hora e volta se o servidor recusar.
    setEventos((lista) =>
      lista.map((e) => {
        if (!atinge(e)) return e;
        const ini = Date.parse(e.inicio) + delta;
        return { ...e, inicio: new Date(ini).toISOString(), fim: new Date(ini + dur).toISOString(), ...(opts.titulo ? { titulo: opts.titulo } : {}) };
      }),
    );
    const res = await fetch(`/api/agenda/eventos/${ev.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inicio: inicio.toISOString(), fim: fim.toISOString(), escopo: esc, titulo: opts.titulo, justificativa: opts.justificativa, confirmado: !!opts.confirmado }),
    });
    if (res.status === 409) {
      setEventos(antes);
      const resposta = (await res.json()) as RespostaConflito;
      setConflito({ resposta, salvar: (j) => void aplicarMudanca(ev, inicio, fim, esc, { ...opts, justificativa: j, confirmado: true }) });
      return false;
    }
    if (!res.ok) {
      setEventos(antes);
      toast.error('Não foi possível salvar', { description: await textoErro(res) });
      return false;
    }
    const j = (await res.json()) as { anteriores: Array<{ id: string; inicio: string; fim: string; titulo: string | null }> };
    setConflito(null);
    const n = j.anteriores.length;
    toast.success(n > 1 ? `${n} reuniões atualizadas` : 'Reunião atualizada', {
      action: { label: 'Desfazer', onClick: () => void desfazerMovimento(j.anteriores) },
    });
    void carregar();
    return true;
  };

  const mover = async (ev: EventoDTO, inicio: Date, fim: Date) => {
    if (!ev.podeEditar) return;
    let esc: Escopo = 'esta';
    if (ev.serieId) {
      const r = await perguntarEscopo('Mover evento recorrente');
      if (!r) return;
      esc = r;
    }
    await aplicarMudanca(ev, inicio, fim, esc);
  };

  /** Soltar uma reunião em cima de outra: as duas trocam de horário (só estas ocorrências). */
  const trocar = async (a: EventoDTO, b: EventoDTO, justificativa?: string, confirmado = false): Promise<boolean> => {
    if (!a.podeEditar || !b.podeEditar || a.id === b.id) return false;
    const antes = eventos;
    const t = trocarHorarios(
      { inicio: Date.parse(a.inicio), fim: Date.parse(a.fim) },
      { inicio: Date.parse(b.inicio), fim: Date.parse(b.fim) },
    );
    const novo = new Map([
      [a.id, t.a],
      [b.id, t.b],
    ]);
    setEventos((lista) =>
      lista.map((e) => {
        const n = novo.get(e.id);
        return n ? { ...e, inicio: new Date(n.inicio).toISOString(), fim: new Date(n.fim).toISOString() } : e;
      }),
    );
    const res = await fetch('/api/agenda/trocar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ a: a.id, b: b.id, justificativa, confirmado }),
    });
    if (res.status === 409) {
      setEventos(antes);
      const resposta = (await res.json()) as RespostaConflito;
      setConflito({ resposta, salvar: (j) => void trocar(a, b, j, true) });
      return false;
    }
    if (!res.ok) {
      setEventos(antes);
      toast.error('Não foi possível trocar os horários', { description: await textoErro(res) });
      return false;
    }
    const j = (await res.json()) as { anteriores: Array<{ id: string; inicio: string; fim: string; titulo: string | null }> };
    setConflito(null);
    toast.success('Horários trocados', {
      description: `${a.titulo} ⇄ ${b.titulo}`,
      action: { label: 'Desfazer', onClick: () => void desfazerMovimento(j.anteriores) },
    });
    void carregar();
    return true;
  };

  const salvarFormulario = async (v: ValoresEvento, justificativa?: string, confirmado = false): Promise<boolean> => {
    if (!v.id) return enviarCriacao(v, justificativa, confirmado);
    const ev = eventos.find((e) => e.id === v.id);
    if (!ev) return false;
    let esc: Escopo = 'esta';
    // Em andamento só esta reunião muda (o servidor também limita).
    if (v.recorrente && !v.emAndamento) {
      const r = await perguntarEscopo('Editar evento recorrente');
      if (!r) return false;
      esc = r;
    }
    return aplicarMudanca(ev, v.inicio, v.fim, esc, { justificativa, confirmado, titulo: v.titulo !== ev.titulo ? v.titulo : undefined });
  };

  // ------------------------------ Cancelar (com Desfazer) ------------------------------
  const confirmarCancelamento = (ev: EventoDTO, esc: Escopo, origem: Origem) => {
    setCancelar(null);
    // Só reuniões do Meet se cancelam aqui (turmas do Legado são do Legacy Plan).
    if (ev.tipo !== 'reuniao' || !ev.podeEditar) return;
    setDetalhe(null);
    const ids = eventos
      .filter((e) => e.id === ev.id || (esc !== 'esta' && !!ev.serieId && e.serieId === ev.serieId && e.status === 'scheduled' && (esc === 'todas' || e.inicio >= ev.inicio)))
      .map((e) => e.id);
    const chave = `${ev.id}:${Date.now()}`;
    setEscondidosPendentes((s) => new Set([...s, ...ids]));
    const reexibir = () =>
      setEscondidosPendentes((s) => {
        const n = new Set(s);
        ids.forEach((i) => n.delete(i));
        return n;
      });
    const enviar = (keepalive = false) => {
      pendentes.current.delete(chave);
      void fetch(`/api/agenda/eventos/${ev.id}/cancelar`, {
        method: 'POST',
        keepalive,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ escopo: esc, origem }),
      })
        .then(async (r) => {
          if (!r.ok) {
            reexibir();
            toast.error('Não foi possível cancelar', { description: await textoErro(r) });
          } else if (!keepalive) {
            await carregar();
            reexibir();
          }
        })
        .catch(() => reexibir());
    };
    const timer = window.setTimeout(() => enviar(), ESPERA_CANCELAR_MS);
    pendentes.current.set(chave, { timer, enviar });
    const aviso =
      esc === 'todas'
        ? 'Todas as reuniões da série canceladas'
        : esc === 'seguintes'
          ? 'Esta e as próximas reuniões da série canceladas'
          : 'Reunião cancelada';
    toast(aviso, {
      duration: ESPERA_CANCELAR_MS,
      action: {
        label: 'Desfazer',
        onClick: () => {
          window.clearTimeout(timer);
          pendentes.current.delete(chave);
          reexibir();
        },
      },
    });
  };

  // ------------------------------ Bloqueios ------------------------------
  const bloquear = async (inicio: Date, fim: Date, motivo: string): Promise<boolean> => {
    const r = await fetch('/api/agenda/bloqueios', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inicio: inicio.toISOString(), fim: fim.toISOString(), motivo }),
    });
    if (!r.ok) {
      toast.error('Não foi possível bloquear', { description: await textoErro(r) });
      return false;
    }
    const j = (await r.json()) as { afetadas: Array<{ titulo: string }> };
    if (j.afetadas.length) {
      toast.warning('Horário bloqueado, mas ele atinge reuniões marcadas', {
        description: j.afetadas.map((a) => a.titulo).slice(0, 3).join(' · '),
      });
    } else toast.success('Horário bloqueado');
    void carregar();
    return true;
  };

  const removerBloqueio = async (ev: EventoDTO) => {
    const id = ev.id.split(':')[1];
    const r = await fetch('/api/agenda/bloqueios/' + id, { method: 'DELETE' });
    if (!r.ok) return toast.error('Não foi possível remover', { description: await textoErro(r) });
    setDetalhe(null);
    toast.success('Bloqueio removido');
    void carregar();
  };

  // ------------------------------ Ações do detalhe ------------------------------
  const entrar = async (ev: EventoDTO) => {
    const res = await fetch('/api/meetings/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: ev.id }),
    });
    if (!res.ok) return toast.error('Não foi possível entrar', { description: await textoErro(res) });
    const qs = new URLSearchParams({ rec: ev.gravar ? '1' : '0', tx: ev.transcrever ? '1' : '0' });
    router.push(`/rooms/${ev.roomName}?${qs}`);
  };
  const copiarLink = async (ev: EventoDTO) => {
    const link = `${window.location.origin}/rooms/${ev.roomName}`;
    try {
      await navigator.clipboard.writeText(link);
      toast.success('Link do convidado copiado');
    } catch {
      toast.error('Não foi possível copiar', { description: link });
    }
  };
  const noShow = async (ev: EventoDTO, desfazer: boolean) => {
    setDetalhe(null);
    const res = await fetch('/api/meetings/no-show', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: ev.id, undo: desfazer }),
    });
    if (!res.ok) return toast.error('Não foi possível atualizar o no-show', { description: await textoErro(res) });
    const j = (await res.json().catch(() => ({}))) as { status?: EventoDTO['status'] };
    const status = j.status ?? (desfazer ? 'ended' : 'no_show');
    setEventos((lista) => lista.map((e) => (e.id === ev.id ? { ...e, status } : e)));
    setVersaoPendencias((v) => v + 1);
    if (desfazer) toast.success('No-show desfeito');
    else toast.success('Marcada como no-show', { action: { label: 'Desfazer', onClick: () => void noShow({ ...ev, status: 'no_show' }, true) } });
  };
  // Convidar (ou tirar) pessoas da equipe: grava a lista inteira e manda o convite do Google Agenda.
  const mudarParticipantes = async (ev: EventoDTO, ids: string[]): Promise<boolean> => {
    const antes = (ev.participantes ?? []).map((p) => p.id);
    const res = await fetch(`/api/meetings/${ev.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ coHostIds: ids }),
    });
    if (!res.ok) {
      toast.error('Não foi possível atualizar quem participa', { description: await textoErro(res) });
      return false;
    }
    const { google } = (await res.json().catch(() => ({}))) as { google?: 'enviado' | 'sem_google' | 'falhou' };
    const nome = (id: string) => equipe.find((m) => m.id === id)?.name ?? ev.participantes?.find((p) => p.id === id)?.nome ?? 'Sem nome';
    const participantes = ids.map((id) => ({ id, nome: nome(id) }));
    setEventos((lista) => lista.map((e) => (e.id === ev.id ? { ...e, participantes } : e)));
    setDetalhe((d) => (d && d.evento.id === ev.id ? { ...d, evento: { ...d.evento, participantes } } : d));
    setVersaoPendencias((v) => v + 1);
    const novo = ids.find((id) => !antes.includes(id));
    if (!novo) toast.success('Participação atualizada');
    else if (google === 'falhou')
      toast.warning(`${nome(novo)} entrou na reunião, mas o convite do Google Agenda não saiu`, {
        description: 'A reunião já aparece no Meet para essa pessoa. Tente convidar de novo daqui a pouco ou avise por outro canal.',
      });
    else if (google === 'enviado') toast.success(`Convite enviado para ${nome(novo)} pelo Google Agenda`);
    else toast.success(`${nome(novo)} agora participa da reunião`);
    return true;
  };
  const definirEtapa = async (ev: EventoDTO, etapa: EtapaDaReuniao | null) => {
    const res = await fetch(`/api/agenda/eventos/${ev.id}/etapa`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(etapa ? { casa: etapa.casa, etapaId: etapa.etapaId } : { casa: null }),
    });
    if (!res.ok) return toast.error('Não foi possível marcar a etapa', { description: await textoErro(res) });
    setEventos((lista) => lista.map((e) => (e.id === ev.id ? { ...e, etapa } : e)));
    setDetalhe((d) => (d && d.evento.id === ev.id ? { ...d, evento: { ...d.evento, etapa } } : d));
    toast.success(etapa ? `Marcada como ${nomeDaEtapa(etapa)}` : 'Etapa desmarcada', {
      description: 'O Legacy Plan já vê na casa Financeira do cliente.',
    });
  };
  const valoresDe = (ev: EventoDTO, comId: boolean): ValoresEvento => ({
    ...valoresIniciais(new Date(ev.inicio), new Date(ev.fim), ev.setor ?? setorPadrao),
    ...(comId ? { id: ev.id, recorrente: !!ev.serieId, emAndamento: ev.status === 'live' } : {}),
    titulo: ev.titulo,
    tenantId: ev.tenantId ?? '',
    gravar: ev.gravar ?? true,
    transcrever: ev.transcrever ?? true,
    onboarding: ev.onboarding ?? false,
    ...(ev.tipoEvento === KICKOFF_TIPO ? { tipo: KICKOFF_TIPO, capacidade: ev.kickoff?.capacidade } : {}),
  });

  // ------------------------------ Navegação e atalhos ------------------------------
  const irPara = (d: Ymd, v?: Visao) => {
    setCursor(d);
    if (v) setVisao(v);
  };

  React.useEffect(() => {
    const livre = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return false;
      return !document.querySelector('[role="dialog"]');
    };
    const k = (fn: () => void) => (e: KeyboardEvent) => {
      if (!livre(e)) return;
      e.preventDefault();
      fn();
    };
    return tinykeys(window, {
      c: k(novoAgora),
      t: k(() => setCursor(hoje)),
      d: k(() => setVisao('dia')),
      x: k(() => setVisao('4dias')),
      w: k(() => setVisao('semana')),
      m: k(() => setVisao('mes')),
      a: k(() => setVisao('lista')),
      j: k(() => setCursor((c) => navegar(visao, c, 1))),
      k: k(() => setCursor((c) => navegar(visao, c, -1))),
      ArrowRight: k(() => setCursor((c) => navegar(visao, c, 1))),
      ArrowLeft: k(() => setCursor((c) => navegar(visao, c, -1))),
      '/': k(() => buscaRef.current?.focus()),
      'Shift+?': k(() => setAtalhos(true)),
      Delete: k(() => {
        const ev = eventos.find((e) => e.id === selecionado);
        if (ev?.podeEditar && ev.tipo === 'reuniao') {
          setCancelar(ev);
          setDetalhe(null);
        }
      }),
      Escape: () => {
        setRapida(null);
        setDetalhe(null);
        setSelecionado(null);
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visao, hoje, eventos, selecionado]);

  const abrir = (ev: EventoDTO, ancora: Ancora) => {
    setRapida(null);
    setSelecionado(ev.id);
    setDetalhe({ evento: ev, ancora });
  };

  // Pendência da coluna: vai para o dia da reunião e abre o cartão quando ela carregar.
  const abrirPendencia = (r: ReuniaoSemResultado, ancora: Ancora) => {
    setLateralMobile(false);
    irPara(localYmd(new Date(r.inicio), tz), visao === 'lista' ? undefined : 'dia');
    setAbrirAoCarregar({ id: r.id, ancora });
  };
  // Vindo de outra tela (ex.: Início › Para você agir): /agenda?reuniao=<id>&inicio=<iso>
  React.useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const id = q.get('reuniao');
    const inicio = q.get('inicio');
    if (!id || !inicio || Number.isNaN(Date.parse(inicio))) return;
    abrirPendencia({ id, inicio, titulo: '', cliente: null }, { x: window.innerWidth / 2, y: window.innerHeight / 3 });
    window.history.replaceState(null, '', window.location.pathname);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  React.useEffect(() => {
    if (!abrirAoCarregar) return;
    const ev = eventos.find((e) => e.id === abrirAoCarregar.id);
    if (!ev) return;
    setAbrirAoCarregar(null);
    abrir(ev, abrirAoCarregar.ancora);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventos, abrirAoCarregar]);

  if (!montado) {
    return (
      <div className="flex h-[60dvh] items-center justify-center text-muted-foreground" aria-busy="true">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );
  }

  const ocultosVisiveis = ocultos.filter((c) => calendariosDisponiveis.includes(c));
  const comFiltro = tipoEfetivo !== 'todas' || ocultosVisiveis.length > 0;
  const limparFiltros = () => {
    setTipo('todas');
    setOcultos([]);
  };
  const alternarGrupo = (id: string) => setGruposFechados((g) => (g.includes(id) ? g.filter((x) => x !== id) : [...g, id]));

  // Um grupo de calendários da coluna (abre e fecha; "Só este" esconde os outros).
  const grupoDeCalendarios = (id: string) => {
    const g = GRUPOS_DE_CALENDARIO.find((x) => x.id === id);
    if (!g) return null;
    const doGrupo = CALENDARIOS.filter((c) => g.calendarios.includes(c.id) && calendariosDisponiveis.includes(c.id));
    if (doGrupo.length === 0) return null;
    const fechado = gruposFechados.includes(g.id);
    const escondidos = doGrupo.filter((c) => ocultos.includes(c.id)).length;
    return (
      <div key={g.id}>
        <button
          type="button"
          onClick={() => alternarGrupo(g.id)}
          aria-expanded={!fechado}
          className="flex w-full items-center gap-1 rounded-md px-1 py-1 text-left text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', fechado && '-rotate-90')} aria-hidden />
          {g.nome}
          {escondidos > 0 && <span className="ml-auto text-[11px] font-normal">{escondidos} oculto{escondidos > 1 ? 's' : ''}</span>}
        </button>
        {!fechado &&
          doGrupo.map((c) => {
            const on = !ocultos.includes(c.id);
            return (
              <div key={c.id} className="group flex items-center gap-2 rounded-md py-0.5 pl-5 pr-1 hover:bg-muted">
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-0.5 text-sm">
                  <input
                    type="checkbox"
                    className="h-4 w-4 shrink-0"
                    style={{ accentColor: c.cor }}
                    checked={on}
                    onChange={() => setOcultos((o) => (on ? [...o, c.id] : o.filter((x) => x !== c.id)))}
                  />
                  <span className="truncate">{c.nome}</span>
                </label>
                <button
                  type="button"
                  onClick={() => setOcultos(soEste(c.id, calendariosDisponiveis))}
                  className="shrink-0 rounded px-1 text-[11px] font-medium text-muted-foreground opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
                  aria-label={`Mostrar só ${c.nome}`}
                >
                  Só este
                </button>
              </div>
            );
          })}
      </div>
    );
  };

  const lateral = (
    <div className="space-y-5">
      {me.podeAgendamentos ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button className="h-11 w-full justify-start gap-2 rounded-2xl shadow-sm">
              <Plus className="h-5 w-5" /> Criar
              <ChevronDown className="ml-auto h-4 w-4 opacity-70" aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-64">
            <DropdownMenuItem onSelect={novoAgora}>
              <CalendarPlus className="mr-2 h-4 w-4" /> Reunião
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setGerarLink({ tipoId: null })}>
              <Link2 className="mr-2 h-4 w-4" /> Link de agendamento para cliente
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <Button className="h-11 w-full justify-start gap-2 rounded-2xl shadow-sm" onClick={novoAgora}>
          <Plus className="h-5 w-5" /> Criar
        </Button>
      )}
      <ParaVoceAgir tz={tz} versao={versaoPendencias} abrirReuniao={abrirPendencia} />

      <MiniCalendario cursor={cursor} hoje={hoje} diasVisiveis={visao === 'lista' ? [] : dias} onEscolher={(d) => irPara(d, visao === 'mes' ? 'dia' : undefined)} />

      <AgendasDaEquipe
        eu={{ id: me.id, name: me.name ?? null }}
        equipe={equipe}
        escolhidos={executoresExtras.filter((x) => x !== me.id)}
        mudar={setExecutoresExtras}
        completa={!!me.verEquipe}
      />

      <section className="space-y-1" aria-labelledby="agenda-reunioes">
        <div className="flex items-center justify-between px-1">
          <p id="agenda-reunioes" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Reuniões
          </p>
          {comFiltro && (
            <button type="button" onClick={limparFiltros} className="text-xs font-medium text-primary hover:underline">
              Limpar filtros
            </button>
          )}
        </div>
        {tipos.length > 1 && (
          <div role="radiogroup" aria-labelledby="agenda-reunioes" className="space-y-0.5">
            {tipos.map((t) => (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={tipoEfetivo === t.id}
                onClick={() => setTipo(t.id)}
                className={cn(
                  'flex w-full items-center gap-2 rounded-md py-1 pr-2 text-left text-sm',
                  t.nivel === 1 ? 'pl-7' : 'pl-2',
                  tipoEfetivo === t.id ? 'bg-primary/10 font-medium text-primary' : 'hover:bg-muted',
                )}
              >
                <span
                  aria-hidden
                  className={cn('h-2 w-2 shrink-0 rounded-full border', tipoEfetivo === t.id ? 'border-primary bg-primary' : 'border-muted-foreground/50')}
                />
                <span className="flex-1 truncate">{t.nome}</span>
                {t.cor && <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: t.cor }} title="Cor na agenda" />}
              </button>
            ))}
          </div>
        )}
        {grupoDeCalendarios('produto')}
      </section>

      <section className="space-y-1">{grupoDeCalendarios('camadas')}</section>
    </div>
  );

  return (
    <div className="-mx-5 -mt-5 flex h-[calc(100dvh-8.5rem-env(safe-area-inset-bottom))] min-h-[480px] flex-col bg-background md:-mx-10 md:-mb-10 md:-mt-10 md:h-[calc(100dvh-4rem)]">
      {/* Barra de ferramentas */}
      <header className="flex flex-wrap items-center gap-2 border-b bg-card px-3 py-2 md:px-4">
        <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setLateralMobile(true)} aria-label="Calendários">
          <Menu className="h-5 w-5" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="hidden lg:inline-flex"
          onClick={() => setLateralAberta((a) => !a)}
          aria-label={lateralAberta ? "Esconder a lateral" : "Mostrar a lateral"}
          aria-pressed={!lateralAberta}
        >
          {lateralAberta ? <PanelLeftClose className="h-5 w-5" /> : <PanelLeftOpen className="h-5 w-5" />}
        </Button>
        <Button variant="outline" size="sm" onClick={() => setCursor(hoje)}>
          Hoje
        </Button>
        <div className="flex">
          <Button variant="ghost" size="icon" aria-label="Período anterior" onClick={() => setCursor((c) => navegar(visao, c, -1))}>
            <ChevronLeft className="h-5 w-5" />
          </Button>
          <Button variant="ghost" size="icon" aria-label="Próximo período" onClick={() => setCursor((c) => navegar(visao, c, 1))}>
            <ChevronRight className="h-5 w-5" />
          </Button>
        </div>
        <h1 className="order-last w-full min-w-0 truncate px-1 text-base font-semibold first-letter:uppercase sm:order-none sm:w-auto sm:flex-1 sm:px-0 md:text-lg" aria-live="polite">
          {tituloPeriodo(visao, cursor)}
        </h1>
        {carregando && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Carregando" />}
        <div className="relative hidden sm:block">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input ref={buscaRef} value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar" className="h-9 w-44 pl-8 lg:w-56" aria-label="Buscar reuniões" />
        </div>
        <div className="ml-auto flex rounded-lg border p-0.5 sm:ml-0" role="tablist" aria-label="Visão">
          {VISOES.map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={visao === v}
              onClick={() => setVisao(v)}
              className={cn(
                'rounded-md px-2 py-1 text-xs font-medium sm:px-3 sm:text-sm',
                visao === v ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted',
                (v === '4dias' || v === 'semana') && 'hidden sm:block',
              )}
            >
              {NOME_VISAO[v]}
            </button>
          ))}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Mais opções da agenda">
              <MoreHorizontal className="h-5 w-5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            {me.podeAgendamentos && (
              <DropdownMenuItem asChild>
                <Link href="/agenda/agendamentos">
                  <CalendarCheck className="mr-2 h-4 w-4" /> Links de agendamento
                </Link>
              </DropdownMenuItem>
            )}
            {me.isAdmin && (
              <DropdownMenuItem asChild>
                <Link href="/agenda/painel">
                  <BarChart3 className="mr-2 h-4 w-4" /> Painel da agenda
                </Link>
              </DropdownMenuItem>
            )}
            {(me.podeAgendamentos || me.podeKickoff || me.isAdmin) && <DropdownMenuSeparator />}
            <DropdownMenuItem asChild>
              <Link href="/agenda/configuracoes">
                <Settings className="mr-2 h-4 w-4" /> Configurações
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem className="hidden md:flex" onSelect={() => setAtalhos(true)}>
              <Keyboard className="mr-2 h-4 w-4" /> Atalhos de teclado
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      {comFiltro && (
        <div className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-3 py-1.5 text-xs md:px-4" role="status">
          <Filter className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
          {tipoEfetivo !== 'todas' && <span className="rounded-full bg-primary/10 px-2 py-0.5 font-medium text-primary">{nomeDoFiltro(tipoEfetivo)}</span>}
          {ocultosVisiveis.length > 0 && (
            <span className="text-muted-foreground">
              {ocultosVisiveis.length} {ocultosVisiveis.length === 1 ? 'calendário oculto' : 'calendários ocultos'}
            </span>
          )}
          <button type="button" onClick={limparFiltros} className="ml-auto inline-flex items-center gap-1 font-medium text-primary hover:underline">
            <X className="h-3.5 w-3.5" aria-hidden /> Limpar filtros
          </button>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {lateralAberta && <aside className="hidden w-64 shrink-0 overflow-y-auto border-r bg-card p-4 lg:block">{lateral}</aside>}
        <main className="min-h-0 min-w-0 flex-1">
          {visao === 'mes' ? (
            <VisaoMes
              dias={dias}
              cursor={cursor}
              hoje={hoje}
              tz={tz}
              eventos={visiveis}
              feriados={feriadosVisiveis}
              corDe={corDe}
              onCriar={abrirCriacao}
              onAbrir={abrir}
              onMover={mover}
              onTrocar={(a, b) => void trocar(a, b)}
              onVerDia={(d) => irPara(d, 'dia')}
            />
          ) : visao === 'lista' ? (
            <VisaoLista dias={dias} hoje={hoje} tz={tz} eventos={visiveis} feriados={feriadosVisiveis} corDe={corDe} onAbrir={abrir} />
          ) : (
            <GradeHoras
              dias={dias}
              hoje={hoje}
              agora={agora}
              tz={tz}
              eventos={visiveis}
              feriados={feriadosVisiveis}
              corDe={corDe}
              selecionadoId={selecionado}
              onCriar={abrirCriacao}
              onAbrir={abrir}
              onMover={mover}
              onTrocar={(a, b) => void trocar(a, b)}
              onVerDia={(d) => irPara(d, 'dia')}
            />
          )}
        </main>
      </div>

      {/* Botão flutuante de criar no celular */}
      <Button
        className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] right-4 z-40 h-14 w-14 rounded-2xl shadow-lg md:hidden"
        onClick={novoAgora}
        aria-label="Criar reunião"
      >
        <Plus className="h-6 w-6" />
      </Button>

      <Sheet open={lateralMobile} onOpenChange={setLateralMobile}>
        <SheetContent side="left" className="w-72 overflow-y-auto p-4">
          <SheetHeader>
            <SheetTitle>Agenda</SheetTitle>
          </SheetHeader>
          <div className="mb-4 sm:hidden">
            <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar" aria-label="Buscar reuniões" />
          </div>
          {lateral}
        </SheetContent>
      </Sheet>

      <GerarLinkDeAgendamento
        aberto={!!gerarLink}
        fechar={() => setGerarLink(null)}
        tipos={tiposDeAgendamento}
        tipoInicial={gerarLink?.tipoId}
        meId={me.id}
        podeKickoff={me.podeKickoff}
        gerencia={linkGerencia.gerencia}
        equipe={linkGerencia.equipe}
      />

      {rapida && (
        <CriacaoRapida
          ancora={rapida.ancora}
          inicio={rapida.inicio}
          fim={rapida.fim}
          tz={tz}
          setor={setorPadrao}
          setores={setores}
          sdr={sdr}
          clientes={clientes}
          daFinanceira={daFinanceira}
          onFechar={() => setRapida(null)}
          onSalvar={(v) => enviarCriacao({ ...valoresIniciais(rapida.inicio, rapida.fim, v.setor), ...v })}
          onMaisOpcoes={(v) => {
            setFormulario({ ...valoresIniciais(rapida.inicio, rapida.fim, v.setor), ...v });
            setRapida(null);
          }}
          onBloquear={(motivo) => bloquear(rapida.inicio, rapida.fim, motivo)}
        />
      )}

      {detalhe && (
        <DetalhesEvento
          evento={detalhe.evento}
          ancora={detalhe.ancora}
          tz={tz}
          cor={corDe(detalhe.evento)}
          meId={me.id}
          equipeDaReuniao={
            <EquipeDaReuniao
              evento={detalhe.evento}
              equipe={equipe}
              financeira={me.equipeFinanceira ?? []}
              mudar={(ids) => mudarParticipantes(detalhe.evento, ids)}
            />
          }
          onFechar={() => setDetalhe(null)}
          onEntrar={() => void entrar(detalhe.evento)}
          onCopiarLink={() => void copiarLink(detalhe.evento)}
          onEditar={() => {
            setFormulario(valoresDe(detalhe.evento, true));
            setDetalhe(null);
          }}
          // Duplicar copia o setor: reunião do Comercial só para quem tem acesso a ele.
          onDuplicar={
            (detalhe.evento.setor === 'comercial' && !me.podeComercial) ||
            // Duplicar uma sessão de kickoff cria outra sessão de kickoff: só quem gerencia.
            (detalhe.evento.tipoEvento === KICKOFF_TIPO && !me.podeKickoff)
              ? undefined
              : () => {
                  setFormulario(valoresDe(detalhe.evento, false));
                  setDetalhe(null);
                }
          }
          onExcluir={() => {
            // Fecha o cartão: ele fica por cima das janelas e escondia as opções.
            setCancelar(detalhe.evento);
            setDetalhe(null);
          }}
          onRemoverBloqueio={() => void removerBloqueio(detalhe.evento)}
          onUltimaReuniao={() => {
            setUltima(detalhe.evento);
            setDetalhe(null);
          }}
          onNoShow={(desfazer) => void noShow(detalhe.evento, desfazer)}
          onEtapa={(etapa) => void definirEtapa(detalhe.evento, etapa)}
        />
      )}

      {ultima && (
        <UltimaReuniaoDialog
          meetingId={ultima.id}
          clientName={ultima.cliente ?? null}
          open
          onOpenChange={(v) => !v && setUltima(null)}
        />
      )}

      {formulario && (
        <FormularioEvento
          inicial={formulario}
          tz={tz}
          setores={setores}
          podeKickoff={me.podeKickoff}
          sdr={sdr}
          clientes={clientes}
          equipe={equipe}
          meId={me.id}
          modelos={modelos}
          daFinanceira={daFinanceira}
          onFechar={() => setFormulario(null)}
          onSalvar={salvarFormulario}
        />
      )}

      {cancelar?.tipo === 'reuniao' && (
        <DialogoCancelar
          titulo={cancelar.titulo}
          recorrente={!!cancelar.serieId}
          onCancelar={() => setCancelar(null)}
          onConfirmar={(esc, origem) => confirmarCancelamento(cancelar, esc, origem)}
        />
      )}

      {escopo && (
        <DialogoEscopo
          titulo={escopo.titulo}
          onConfirmar={(e) => {
            escopo.resolver(e);
            setEscopo(null);
          }}
          onCancelar={() => {
            escopo.resolver(null);
            setEscopo(null);
          }}
        />
      )}

      {conflito && (
        <DialogoConflitos
          aceitaConfirmacao
          conflitos={conflito.resposta.conflitos}
          podeSobreporBloqueante={conflito.resposta.podeSobreporBloqueante}
          onSalvar={(j) => conflito.salvar(j)}
          onDesistir={() => setConflito(null)}
        />
      )}

      {atalhos && <DialogoAtalhos onFechar={() => setAtalhos(false)} />}
    </div>
  );
}

/** Instante de um dia + minutos (exportado para testes da tela). */
export const _instanteMin = instanteMin;
