'use client';

import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import {
  AlertCircle,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  Link2,
  Loader2,
  MessageCircle,
  RefreshCw,
  Search,
  XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { toast } from '@/components/ui/custom-toast';
import { cn } from '@/lib/utils';
import { textoErro } from '@/components/agenda-nova/kickoffs/tipos';
import {
  diaEHora,
  filtrar,
  haQuanto,
  lerEmpresa,
  resumir,
  ROTULO_DO_EVENTO,
  type FiltroDoResumo,
  type Leitura,
  type LinhaAcompanhada,
} from '@/lib/agendamento/acompanhamento';
import type { EventoDaHistoria } from '@/lib/agendamento/equipe';
import type { TipoDeAgendamento } from '@/lib/agendamento/equipeRegras';

export async function enviar(
  url: string,
  metodo: 'POST' | 'PATCH',
  corpo: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  const res = await fetch(url, {
    method: metodo,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
  });
  if (!res.ok) {
    toast.error('Não foi possível concluir', { description: await textoErro(res) });
    return null;
  }
  return (await res.json()) as Record<string, unknown>;
}

type Pessoa = { id: string; nome: string };
const FILTROS_DO_RESUMO: FiltroDoResumo[] = [
  'todas',
  'atencao',
  'aguardando',
  'agendados',
  'realizados',
];
const TODOS = 'todos';

/** Mensagem pronta para o WhatsApp, conforme o momento da empresa. */
function mensagemDoWhatsApp(l: LinhaAcompanhada): string {
  const link = l.link ?? '';
  if (l.situacao === 'faltou' || l.situacao === 'cancelado')
    return `Olá! Vamos remarcar a nossa reunião (${l.tipoNome})? É só escolher o melhor horário por aqui: ${link}`;
  if (l.situacao === 'link_enviado' && l.aberturas > 0)
    return `Olá! Vi que você abriu o link da nossa reunião (${l.tipoNome}). Ficou alguma dúvida? Os horários livres estão aqui: ${link}`;
  return `Olá! Escolha o melhor horário para a nossa reunião (${l.tipoNome}): ${link}`;
}

const NUMEROS: Array<{
  filtro: FiltroDoResumo;
  chave: keyof ReturnType<typeof resumir>;
  rotulo: string;
  ajuda: string;
  icone: React.ElementType;
  cor: string;
}> = [
  {
    filtro: 'atencao',
    chave: 'atencao',
    rotulo: 'Precisam de você',
    ajuda: 'Faltou, cancelou, abriu e não marcou, ou o link está parado',
    icone: AlertCircle,
    cor: 'text-amber-600 dark:text-amber-400',
  },
  {
    filtro: 'aguardando',
    chave: 'aguardando',
    rotulo: 'Aguardando o cliente',
    ajuda: 'Link enviado, horário ainda não marcado',
    icone: Clock,
    cor: 'text-blue-600 dark:text-blue-400',
  },
  {
    filtro: 'agendados',
    chave: 'agendados',
    rotulo: 'Agendados',
    ajuda: 'Com reunião marcada',
    icone: CalendarCheck,
    cor: 'text-primary',
  },
  {
    filtro: 'realizados',
    chave: 'realizadosNoMes',
    rotulo: 'Realizados no mês',
    ajuda: 'Reuniões que aconteceram neste mês',
    icone: CheckCircle2,
    cor: 'text-success',
  },
];

function Ponto({ leitura }: { leitura: Leitura }) {
  return (
    <span
      aria-hidden
      className={cn(
        'mt-1.5 h-2 w-2 shrink-0 rounded-full',
        leitura.atencao
          ? 'bg-amber-500'
          : leitura.grupo === 'agendado'
            ? 'bg-primary'
            : leitura.grupo === 'realizado'
              ? 'bg-success'
              : 'bg-muted-foreground/40',
      )}
    />
  );
}

/**
 * Acompanhamento dos links: as empresas que receberam link ou têm reunião, de
 * todos os tipos, com o que cada uma precisa. O que pede ação vem primeiro.
 */
export function Acompanhamento({
  tipos,
  gerencia,
  meId,
  equipe,
  podeGerarLink,
  gerarLink,
  versao = 0,
}: {
  tipos: TipoDeAgendamento[];
  gerencia: boolean;
  meId: string;
  equipe: Pessoa[];
  podeGerarLink: boolean;
  gerarLink: () => void;
  /** Muda quando um link é gerado fora daqui (o modal): recarrega a lista. */
  versao?: number;
}) {
  const [linhas, setLinhas] = React.useState<LinhaAcompanhada[] | null>(null);
  const [erro, setErro] = React.useState('');
  // A agenda abre aqui com ?filtro=atencao&de=eu ("Para você agir").
  const params = useSearchParams();
  const [filtro, setFiltro] = React.useState<FiltroDoResumo>(() => {
    const f = params?.get('filtro');
    return FILTROS_DO_RESUMO.includes(f as FiltroDoResumo) ? (f as FiltroDoResumo) : 'todas';
  });
  const [tipo, setTipo] = React.useState(TODOS);
  const [de, setDe] = React.useState(() => (params?.get('de') === 'eu' ? meId : TODOS));
  const [busca, setBusca] = React.useState('');
  const [aberta, setAberta] = React.useState<LinhaAcompanhada | null>(null);
  const agora = React.useMemo(() => new Date(), [linhas]); // eslint-disable-line react-hooks/exhaustive-deps

  const pedido = React.useRef(0);
  const carregar = React.useCallback(() => {
    // Só a resposta do último pedido vale (trocar o filtro rápido não mistura listas).
    const este = ++pedido.current;
    const q = new URLSearchParams({ acompanhar: '1' });
    if (gerencia && de !== TODOS) q.set('de', de);
    fetch(`/api/agenda/agendamentos?${q}`)
      .then(async (r) =>
        r.ok
          ? ((await r.json()) as { empresas: LinhaAcompanhada[] })
          : Promise.reject(new Error(await textoErro(r))),
      )
      .then((j) => {
        if (este !== pedido.current) return;
        setLinhas(j.empresas);
        setErro('');
      })
      .catch((e) => {
        if (este !== pedido.current) return;
        setErro(e instanceof Error ? e.message : 'Não foi possível carregar');
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gerencia, de, versao]);
  React.useEffect(carregar, [carregar]);

  // Mantém o painel lateral com os dados novos depois de uma ação.
  React.useEffect(() => {
    if (!aberta || !linhas) return;
    const nova = linhas.find((l) => l.tipoId === aberta.tipoId && l.tenantId === aberta.tenantId);
    setAberta(nova ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linhas]);

  const doTipo = (linhas ?? []).filter((l) => tipo === TODOS || l.tipoId === tipo);
  const resumo = resumir(doTipo, agora);
  const termo = busca.trim().toLowerCase();
  const visiveis = filtrar(doTipo, filtro, agora).filter(
    ({ linha }) => !termo || linha.empresa.toLowerCase().includes(termo),
  );
  const tiposNaLista = tipos.filter((t) => (linhas ?? []).some((l) => l.tipoId === t.id));

  return (
    <section className="space-y-4">
      <div className="rounded-lg border bg-muted/30 p-4 text-sm">
        <p className="font-medium">Para que serve</p>
        <p className="mt-1 text-muted-foreground">
          Acompanhar os clientes que receberam um link de agendamento e ver, de relance, quem
          precisa de você.{' '}
          {gerencia
            ? 'Você vê os links de toda a equipe.'
            : 'Aqui ficam os links que você conduz e os das empresas da sua carteira.'}
        </p>
        <ol className="mt-3 grid gap-2 sm:grid-cols-3">
          {[
            ['1', 'Gere o link', 'Escolha a empresa e o tipo de reunião. O link já sai copiado.'],
            ['2', 'Envie ao cliente', 'Pelo WhatsApp ou e-mail. Ele escolhe o horário, sem login.'],
            ['3', 'Acompanhe aqui', 'Quem abriu, quem marcou, quem faltou e o que fazer.'],
          ].map(([n, t, d]) => (
            <li key={n} className="flex gap-2">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">
                {n}
              </span>
              <span>
                <span className="font-medium">{t}.</span>{' '}
                <span className="text-muted-foreground">{d}</span>
              </span>
            </li>
          ))}
        </ol>
      </div>

      {erro && (
        <p role="alert" className="text-sm text-destructive">
          {erro}
        </p>
      )}
      {!linhas && !erro && (
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Carregando" />
      )}

      {linhas && linhas.length === 0 && (
        <div className="rounded-lg border border-dashed p-8 text-center">
          <p className="font-medium">Nenhum link por aqui ainda</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            Quando você gerar um link para um cliente, ele aparece aqui com a situação e o próximo
            passo.
          </p>
          <Button className="mt-4" onClick={gerarLink} disabled={!podeGerarLink}>
            <Link2 className="mr-1 h-4 w-4" /> Gerar o primeiro link
          </Button>
        </div>
      )}

      {linhas && linhas.length > 0 && (
        <>
          <div
            role="radiogroup"
            aria-label="Resumo"
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
          >
            {NUMEROS.map((n) => {
              const ativo = filtro === n.filtro;
              const Icone = n.icone;
              return (
                <button
                  key={n.filtro}
                  type="button"
                  role="radio"
                  aria-checked={ativo}
                  title={n.ajuda}
                  onClick={() => setFiltro(ativo ? 'todas' : n.filtro)}
                  className={cn(
                    'flex flex-col gap-1 rounded-lg border p-3 text-left transition-colors hover:bg-muted/50',
                    ativo && 'border-primary ring-1 ring-primary',
                  )}
                >
                  <span className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Icone className={cn('h-4 w-4', n.cor)} /> {n.rotulo}
                  </span>
                  <span className="text-2xl font-semibold">{resumo[n.chave]}</span>
                  <span className="text-xs text-muted-foreground">{n.ajuda}</span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {tiposNaLista.length > 1 && (
              <Select value={tipo} onValueChange={setTipo}>
                <SelectTrigger className="h-9 w-56" aria-label="Tipo de reunião">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={TODOS}>Todos os tipos</SelectItem>
                  {tiposNaLista.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.nome}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {gerencia && equipe.length > 0 && (
              <Select value={de} onValueChange={setDe}>
                <SelectTrigger className="h-9 w-56" aria-label="De quem">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={TODOS}>Toda a equipe</SelectItem>
                  <SelectItem value={meId}>Só os meus</SelectItem>
                  {equipe
                    .filter((p) => p.id !== meId)
                    .map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.nome}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            )}
            {filtro !== 'todas' && (
              <Button size="sm" variant="ghost" onClick={() => setFiltro('todas')}>
                Ver todas
              </Button>
            )}
            <div className="relative ml-auto w-full max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                className="h-9 pl-8"
                placeholder="Buscar empresa"
                aria-label="Buscar empresa"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
              />
            </div>
            <Button size="sm" variant="ghost" onClick={carregar} aria-label="Atualizar">
              <RefreshCw className="h-4 w-4" />
            </Button>
          </div>

          {visiveis.length === 0 ? (
            <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
              {filtro === 'atencao'
                ? 'Nada pedindo a sua atenção agora.'
                : 'Nenhuma empresa com esse filtro.'}
            </p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {visiveis.map(({ linha, leitura }) => (
                <li key={`${linha.tipoId}-${linha.tenantId}`}>
                  <button
                    type="button"
                    onClick={() => setAberta(linha)}
                    className="grid w-full gap-1 px-4 py-3 text-left hover:bg-muted/40 sm:grid-cols-[1.2fr_2fr_auto] sm:items-center sm:gap-4"
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{linha.empresa}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {linha.tipoNome}
                      </span>
                    </span>
                    <span className="flex min-w-0 gap-2">
                      <Ponto leitura={leitura} />
                      <span className="min-w-0">
                        <span className="block text-sm">{leitura.estado}</span>
                        {leitura.passo && (
                          <span className="block text-xs font-medium text-amber-700 dark:text-amber-300">
                            → {leitura.passo}
                          </span>
                        )}
                      </span>
                    </span>
                    <span className="text-xs text-muted-foreground sm:text-right">
                      {linha.conduz
                        ? linha.conduzId === meId
                          ? 'Você conduz'
                          : `Com ${linha.conduz}`
                        : ''}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      <DetalheDaEmpresa
        linha={aberta}
        agora={agora}
        meId={meId}
        gerencia={gerencia}
        podeGerarLink={podeGerarLink}
        fechar={() => setAberta(null)}
        feito={carregar}
      />
    </section>
  );
}

function DetalheDaEmpresa({
  linha,
  agora,
  meId,
  gerencia,
  podeGerarLink,
  fechar,
  feito,
}: {
  linha: LinhaAcompanhada | null;
  agora: Date;
  meId: string;
  gerencia: boolean;
  podeGerarLink: boolean;
  fechar: () => void;
  feito: () => void;
}) {
  const [historia, setHistoria] = React.useState<EventoDaHistoria[] | null>(null);
  const [dialogo, setDialogo] = React.useState<'reemitir' | 'revogar' | 'cancelar' | null>(null);
  const [gerando, setGerando] = React.useState(false);
  const chave = linha ? `${linha.tipoId}-${linha.tenantId}-${linha.atualizadoEm}` : '';

  React.useEffect(() => {
    if (!linha) return;
    let valendo = true;
    setHistoria(null);
    const q = new URLSearchParams({ historia: '1', tipo: linha.tipoId, tenant: linha.tenantId });
    fetch(`/api/agenda/agendamentos?${q}`)
      .then(async (r) =>
        r.ok ? ((await r.json()) as { eventos: EventoDaHistoria[] }).eventos : [],
      )
      .then((e) => valendo && setHistoria(e))
      .catch(() => valendo && setHistoria([]));
    // Outra empresa aberta antes da resposta: a resposta velha é descartada.
    return () => {
      valendo = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave]);

  if (!linha) return <Sheet open={false} />;
  const leitura = lerEmpresa(linha, agora);
  const dono = gerencia || linha.conduzId === meId;
  const linkValendo = !!linha.link && !linha.linkExpirado;

  const copiar = async () => {
    if (!linha.link) return;
    try {
      await navigator.clipboard.writeText(linha.link);
      toast.success('Link copiado');
    } catch {
      toast.error('Não foi possível copiar', { description: linha.link });
    }
  };
  const gerarNovo = async () => {
    setGerando(true);
    const r = await enviar('/api/agenda/agendamentos', 'POST', {
      acao: 'gerar',
      tipoId: linha.tipoId,
      tenantId: linha.tenantId,
    });
    setGerando(false);
    if (!r) return;
    try {
      await navigator.clipboard.writeText(String(r.link ?? ''));
      toast.success('Link novo criado e copiado', { description: 'Você conduz esta reunião.' });
    } catch {
      toast.success('Link novo criado', { description: String(r.link ?? '') });
    }
    feito();
  };

  return (
    <Sheet open onOpenChange={(v) => !v && fechar()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{linha.empresa}</SheetTitle>
          <SheetDescription>
            {linha.tipoNome}
            {linha.conduz
              ? ` · ${linha.conduzId === meId ? 'você conduz' : `com ${linha.conduz}`}`
              : ''}
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-5 px-4 pb-6">
          <div
            className={cn(
              'rounded-lg border p-3',
              leitura.atencao && 'border-amber-500/40 bg-amber-500/5',
            )}
          >
            <p className="font-medium">{leitura.estado}</p>
            {leitura.passo && (
              <p className="mt-1 text-sm text-amber-700 dark:text-amber-300">→ {leitura.passo}</p>
            )}
          </div>

          {linha.participante && (
            <div className="space-y-0.5 text-sm">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Quem marcou
              </p>
              <p>{linha.participante.nome}</p>
              <p className="text-muted-foreground">{linha.participante.email}</p>
              {linha.participante.telefone && (
                <p className="text-muted-foreground">{linha.participante.telefone}</p>
              )}
              {linha.peloLink === false && (
                <p className="text-xs text-muted-foreground">Marcado pela equipe</p>
              )}
            </div>
          )}

          <div className="space-y-2 text-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Link
            </p>
            {linkValendo ? (
              <>
                <Input readOnly value={linha.link!} onFocus={(e) => e.currentTarget.select()} />
                <p className="text-xs text-muted-foreground">
                  {linha.linkCriadoEm ? `Gerado ${haQuanto(linha.linkCriadoEm, agora)}` : ''}
                  {linha.linkExpiraEm
                    ? ` · vale até ${new Date(linha.linkExpiraEm).toLocaleDateString('pt-BR')}`
                    : ''}
                </p>
                <p className="flex items-center gap-1 text-xs text-muted-foreground">
                  <Eye className="h-3.5 w-3.5" />
                  {linha.aberturas === 0
                    ? 'O cliente ainda não abriu'
                    : `Aberto ${linha.aberturas === 1 ? '1 vez' : `${linha.aberturas} vezes`}${
                        linha.ultimaAbertura
                          ? `, a última ${haQuanto(linha.ultimaAbertura, agora)}`
                          : ''
                      }`}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => void copiar()}>
                    <Copy className="mr-1 h-4 w-4" /> Copiar
                  </Button>
                  <Button asChild size="sm" variant="outline">
                    <a
                      href={`https://wa.me/?text=${encodeURIComponent(mensagemDoWhatsApp(linha))}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <MessageCircle className="mr-1 h-4 w-4" /> WhatsApp
                    </a>
                  </Button>
                  {dono && (
                    <>
                      <Button size="sm" variant="ghost" onClick={() => setDialogo('reemitir')}>
                        <RefreshCw className="mr-1 h-4 w-4" /> Trocar
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setDialogo('revogar')}>
                        <XCircle className="mr-1 h-4 w-4" /> Desligar
                      </Button>
                    </>
                  )}
                </div>
              </>
            ) : (
              <>
                <p className="text-muted-foreground">
                  {linha.link ? 'O link venceu.' : 'Não há link valendo.'}
                </p>
                <Button
                  size="sm"
                  onClick={() => void gerarNovo()}
                  disabled={!podeGerarLink || gerando}
                >
                  {gerando ? (
                    <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                  ) : (
                    <Link2 className="mr-1 h-4 w-4" />
                  )}
                  Gerar link novo (você conduz)
                </Button>
              </>
            )}
          </div>

          {linha.reservaAtiva && linha.situacao === 'agendado' && dono && (
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive"
              onClick={() => setDialogo('cancelar')}
            >
              Cancelar a reunião
            </Button>
          )}

          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              O que aconteceu
            </p>
            {!historia && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
            {historia && historia.length === 0 && (
              <p className="text-sm text-muted-foreground">Nada registrado ainda.</p>
            )}
            {historia && historia.length > 0 && (
              <ol className="space-y-3 border-l pl-4">
                {historia.map((e, i) => (
                  <li key={i} className="relative text-sm">
                    <span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-muted-foreground/50" />
                    <p className="font-medium">{ROTULO_DO_EVENTO[e.evento] ?? e.evento}</p>
                    <p className="text-xs text-muted-foreground">
                      {diaEHora(e.em)}
                      {e.por ? ` · por ${e.por}` : e.peloLink ? ' · pelo cliente' : ''}
                    </p>
                    {e.detalhe && <p className="text-xs text-muted-foreground">{e.detalhe}</p>}
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>

        <Dialogo
          tipoId={linha.tipoId}
          dialogo={dialogo ? { acao: dialogo, empresa: linha } : null}
          fechar={() => setDialogo(null)}
          feito={feito}
        />
      </SheetContent>
    </Sheet>
  );
}

/** Trocar ou desligar o link, ou cancelar a reunião, com motivo. */
export function Dialogo({
  tipoId,
  dialogo,
  fechar,
  feito,
}: {
  tipoId: string;
  dialogo: {
    acao: 'reemitir' | 'revogar' | 'cancelar';
    empresa: { empresa: string; tenantId: string; reservaId: string | null; inicio: string | null };
  } | null;
  fechar: () => void;
  feito: () => void;
}) {
  const [motivo, setMotivo] = React.useState('');
  const [origem, setOrigem] = React.useState<'cliente' | 'executor' | 'legacy'>('cliente');
  const [salvando, setSalvando] = React.useState(false);
  React.useEffect(() => {
    setMotivo('');
    setOrigem('cliente');
  }, [dialogo]);
  if (!dialogo) return null;
  const { acao, empresa } = dialogo;
  const cancelar = acao === 'cancelar';
  const titulo = {
    reemitir: 'Trocar o link',
    revogar: 'Desligar o link',
    cancelar: 'Cancelar a reunião',
  }[acao];
  const texto = {
    reemitir:
      'O link atual para de abrir na hora e um link novo é criado. A reunião marcada, se houver, não muda.',
    revogar:
      'O link para de abrir na hora e nenhum outro é criado. A reunião marcada, se houver, não muda.',
    cancelar: `A reunião${empresa.inicio ? ` de ${diaEHora(empresa.inicio)}` : ''} é cancelada na agenda e no Google Agenda. Pelo mesmo link, a empresa pode escolher outro horário.`,
  }[acao];
  const salvar = async () => {
    if (cancelar && !motivo.trim()) return toast.error('Informe o motivo do cancelamento');
    setSalvando(true);
    const r = await enviar(
      '/api/agenda/agendamentos',
      'POST',
      cancelar
        ? { acao, reservaId: empresa.reservaId, motivo, origem }
        : { acao, tipoId, tenantId: empresa.tenantId, motivo },
    );
    setSalvando(false);
    if (!r) return;
    toast.success(
      {
        reemitir: 'Link trocado: copie o novo',
        revogar: 'Link desligado',
        cancelar: 'Reunião cancelada',
      }[acao],
    );
    fechar();
    feito();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && fechar()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{titulo}</DialogTitle>
          <DialogDescription>
            {empresa.empresa}: {texto}
          </DialogDescription>
        </DialogHeader>
        {cancelar && (
          <div className="grid gap-1.5">
            <Label htmlFor="agendamento-origem">Quem pediu</Label>
            <Select value={origem} onValueChange={(v) => setOrigem(v as typeof origem)}>
              <SelectTrigger id="agendamento-origem">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="cliente">O cliente</SelectItem>
                <SelectItem value="executor">Quem conduz</SelectItem>
                <SelectItem value="legacy">A Legacy</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="grid gap-1.5">
          <Label htmlFor="agendamento-motivo">Motivo{cancelar ? '' : ' (opcional)'}</Label>
          <Textarea
            id="agendamento-motivo"
            maxLength={500}
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={fechar}>
            Voltar
          </Button>
          <Button
            variant={acao === 'reemitir' ? 'default' : 'destructive'}
            onClick={() => void salvar()}
            disabled={salvando}
          >
            {salvando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} {titulo}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
