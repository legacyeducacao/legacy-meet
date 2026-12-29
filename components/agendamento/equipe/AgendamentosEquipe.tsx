'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  ChevronLeft,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  XCircle,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/ui/copy-button';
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
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { toast } from '@/components/ui/custom-toast';
import { cn } from '@/lib/utils';
import { quando, textoErro } from '@/components/agenda-nova/kickoffs/tipos';
import {
  ROTULO_DA_SITUACAO,
  type SituacaoNoPainel,
  type TipoDeAgendamento,
} from '@/lib/agendamento/equipeRegras';
import type { EmpresaNoPainel } from '@/lib/agendamento/equipe';
import { ETAPAS_DE_REUNIAO } from '@/lib/agenda/tipos';
import { seloDoTipo } from '@/components/agenda-nova/GerarLinkDeAgendamento';

type Endereco = { ok: true; base: string } | { ok: false; motivo: string };
interface Inicio {
  tipos: TipoDeAgendamento[];
  podeCriarTipo: boolean;
  gerencia: boolean;
  meId: string;
  equipe: Array<{ id: string; nome: string }>;
  endereco: Endereco;
}

const COR: Record<SituacaoNoPainel, string> = {
  sem_link: 'bg-muted text-muted-foreground',
  link_enviado: 'bg-blue-500/10 text-blue-700 dark:text-blue-300',
  agendado: 'bg-primary/10 text-primary',
  realizado: 'bg-success/15 text-success',
  faltou: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  cancelado: 'bg-destructive/10 text-destructive',
};
const FILTROS: Array<{ valor: 'todas' | SituacaoNoPainel; rotulo: string }> = [
  { valor: 'todas', rotulo: 'Todas' },
  { valor: 'sem_link', rotulo: 'Sem link' },
  { valor: 'link_enviado', rotulo: 'Link enviado' },
  { valor: 'agendado', rotulo: 'Agendado' },
  { valor: 'faltou', rotulo: 'Faltou' },
  { valor: 'cancelado', rotulo: 'Cancelado' },
  { valor: 'realizado', rotulo: 'Realizado' },
];

async function enviar(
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

/**
 * "Links de agendamento": cada pessoa da equipe tem os seus agendamentos (nome,
 * duração, regras), e cada empresa recebe um link individual para escolher um
 * horário livre de quem conduz. Um agendamento pode ser geral ou cumprir uma
 * etapa da casa Financeira (ex.: KickOff). Aqui: a lista, a configuração e as
 * empresas de cada um.
 */
export function AgendamentosEquipe() {
  const [inicio, setInicio] = React.useState<Inicio | null>(null);
  const [erro, setErro] = React.useState('');
  const [tipoId, setTipoId] = React.useState<string | null>(null);
  const [criando, setCriando] = React.useState(false);

  // ?tipo=<id> abre um agendamento; ?novo=1 abre a criação (links da agenda).
  React.useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get('tipo')) setTipoId(p.get('tipo'));
    if (p.get('novo')) setCriando(true);
  }, []);
  const abrir = (id: string | null) => {
    setTipoId(id);
    const url = new URL(window.location.href);
    url.searchParams.delete('novo');
    if (id) url.searchParams.set('tipo', id);
    else url.searchParams.delete('tipo');
    window.history.replaceState(null, '', url);
  };

  const carregarInicio = React.useCallback(() => {
    fetch('/api/agenda/agendamentos')
      .then(async (r) =>
        r.ok ? ((await r.json()) as Inicio) : Promise.reject(new Error(await textoErro(r))),
      )
      .then((j) => {
        setInicio(j);
        setErro('');
      })
      .catch((e) => setErro(e instanceof Error ? e.message : 'Não foi possível carregar'));
  }, []);
  React.useEffect(carregarInicio, [carregarInicio]);

  const tipo = inicio?.tipos.find((t) => t.id === tipoId) ?? null;
  const meus = inicio?.tipos.filter((t) => t.hostId === inicio.meId) ?? [];
  const daEquipe = inicio?.tipos.filter((t) => t.hostId !== inicio.meId) ?? [];

  return (
    <div className="mx-auto w-full max-w-6xl space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <Button asChild variant="ghost" size="sm">
          <Link href="/agenda">
            <ChevronLeft className="mr-1 h-4 w-4" /> Agenda
          </Link>
        </Button>
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold">Links de agendamento</h1>
          <p className="text-sm text-muted-foreground">
            O cliente recebe um link só dele e escolhe um horário livre na agenda de quem conduz,
            sem login. A reunião entra na agenda do Meet.
          </p>
        </div>
        {inicio?.podeCriarTipo && (
          <Button onClick={() => setCriando(true)}>
            <Plus className="mr-1 h-4 w-4" /> Novo agendamento
          </Button>
        )}
      </div>

      {erro && (
        <p
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
        >
          {erro}
        </p>
      )}
      {!inicio && !erro && (
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Carregando" />
      )}
      {inicio && !inicio.endereco.ok && (
        <p
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
        >
          {inicio.endereco.motivo} Até lá, não dá para gerar nem trocar links.
        </p>
      )}

      {inicio && !tipo && (
        <>
          <ListaDeTipos
            titulo="Meus agendamentos"
            tipos={meus}
            abrir={abrir}
            vazio={
              <div className="rounded-lg border border-dashed p-6 text-center">
                <p className="font-medium">Você ainda não tem um link de agendamento</p>
                <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
                  Crie o seu: dê um nome (ex.: &quot;Diagnóstico Comercial&quot;), escolha a duração
                  e pronto. Os horários seguem a sua disponibilidade na agenda.
                </p>
                <Button className="mt-4" onClick={() => setCriando(true)}>
                  <Plus className="mr-1 h-4 w-4" /> Criar meu agendamento
                </Button>
              </div>
            }
          />
          {daEquipe.length > 0 && (
            <ListaDeTipos titulo="Da equipe" tipos={daEquipe} abrir={abrir} />
          )}
        </>
      )}

      {inicio && tipo && (
        <>
          <Button variant="ghost" size="sm" onClick={() => abrir(null)}>
            <ChevronLeft className="mr-1 h-4 w-4" /> Todos os agendamentos
          </Button>
          <ConfiguracaoDoTipo
            key={tipo.id}
            tipo={tipo}
            gerencia={inicio.gerencia}
            umaVez={inicio.gerencia || (tipo.hostId === inicio.meId && !tipo.etapa)}
            equipe={inicio.equipe}
            feito={carregarInicio}
          />
          <EmpresasDoTipo key={`e-${tipo.id}`} tipo={tipo} podeGerarLink={inicio.endereco.ok} />
        </>
      )}

      {inicio && (
        <NovoTipo
          aberto={criando}
          fechar={() => setCriando(false)}
          gerencia={inicio.gerencia}
          meId={inicio.meId}
          equipe={inicio.equipe}
          criado={(id) => {
            setCriando(false);
            carregarInicio();
            abrir(id);
          }}
        />
      )}
    </div>
  );
}

function ListaDeTipos({
  titulo,
  tipos,
  abrir,
  vazio,
}: {
  titulo: string;
  tipos: TipoDeAgendamento[];
  abrir: (id: string) => void;
  vazio?: React.ReactNode;
}) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        {titulo}
      </h2>
      {tipos.length === 0 ? (
        vazio
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {tipos.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => abrir(t.id)}
              className="flex flex-col gap-2 rounded-lg border bg-card p-4 text-left transition-colors hover:border-primary/50 hover:bg-muted/40"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="font-semibold">{t.nome}</span>
                {!t.ativo && <Badge variant="secondary">Desligado</Badge>}
              </div>
              <span className="text-sm text-muted-foreground">
                Com {t.hostNome ?? '—'} · {t.duracaoMin} min
              </span>
              <span
                className={cn(
                  'w-fit rounded-full px-2 py-0.5 text-xs font-medium',
                  t.etapa ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground',
                )}
              >
                {seloDoTipo(t)}
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function EmpresasDoTipo({
  tipo,
  podeGerarLink,
}: {
  tipo: TipoDeAgendamento;
  podeGerarLink: boolean;
}) {
  const [empresas, setEmpresas] = React.useState<EmpresaNoPainel[] | null>(null);
  const [erro, setErro] = React.useState('');
  const [filtro, setFiltro] = React.useState<'todas' | SituacaoNoPainel>('todas');
  const [busca, setBusca] = React.useState('');
  const [incluir, setIncluir] = React.useState<string[]>([]);
  const [ocupado, setOcupado] = React.useState('');
  const [dialogo, setDialogo] = React.useState<{
    acao: 'reemitir' | 'revogar' | 'cancelar';
    empresa: EmpresaNoPainel;
  } | null>(null);

  const carregar = React.useCallback(() => {
    const q = new URLSearchParams({ tipo: tipo.id });
    if (incluir.length) q.set('incluir', incluir.join(','));
    fetch(`/api/agenda/agendamentos?${q}`)
      .then(async (r) =>
        r.ok
          ? ((await r.json()) as { empresas: EmpresaNoPainel[] })
          : Promise.reject(new Error(await textoErro(r))),
      )
      .then((j) => {
        setEmpresas(j.empresas);
        setErro('');
      })
      .catch((e) =>
        setErro(e instanceof Error ? e.message : 'Não foi possível carregar as empresas'),
      );
  }, [tipo.id, incluir]);
  React.useEffect(carregar, [carregar]);

  const gerar = async (e: Pick<EmpresaNoPainel, 'tenantId' | 'empresa'>) => {
    setOcupado(e.tenantId);
    const r = await enviar('/api/agenda/agendamentos', 'POST', {
      acao: 'gerar',
      tipoId: tipo.id,
      tenantId: e.tenantId,
    });
    setOcupado('');
    if (!r) return;
    const link = String(r.link ?? '');
    try {
      await navigator.clipboard.writeText(link);
      toast.success(r.reutilizado ? 'Link em vigor copiado' : 'Link criado e copiado', {
        description: `${e.empresa}: ${link}`,
      });
    } catch {
      toast.success(r.reutilizado ? 'Link em vigor' : 'Link criado', {
        description: `${e.empresa}: ${link}`,
      });
    }
    if (!incluir.includes(e.tenantId)) setIncluir((x) => [...x, e.tenantId]);
    else carregar();
  };

  const contagem = React.useMemo(() => {
    const c: Partial<Record<SituacaoNoPainel, number>> = {};
    for (const e of empresas ?? []) c[e.situacao] = (c[e.situacao] ?? 0) + 1;
    return c;
  }, [empresas]);
  const visiveis = (empresas ?? []).filter(
    (e) =>
      (filtro === 'todas' || e.situacao === filtro) &&
      (!busca.trim() || e.empresa.toLowerCase().includes(busca.trim().toLowerCase())),
  );

  return (
    <section className="space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-semibold">Empresas</h2>
          <p className="text-sm text-muted-foreground">
            A carteira de {tipo.hostNome ?? 'quem conduz'}, mais as empresas que já receberam link.
            A situação vem da reunião: mover, cancelar ou marcar falta na agenda já muda aqui.
          </p>
        </div>
        <Button size="sm" variant="ghost" onClick={carregar}>
          <RefreshCw className="mr-1 h-4 w-4" /> Atualizar
        </Button>
      </div>

      <OutraEmpresa desabilitado={!podeGerarLink} gerar={gerar} ocupado={ocupado} />

      <div className="flex flex-wrap items-center gap-2">
        <div role="radiogroup" aria-label="Filtrar por situação" className="flex flex-wrap gap-1">
          {FILTROS.map((f) => (
            <button
              key={f.valor}
              type="button"
              role="radio"
              aria-checked={filtro === f.valor}
              onClick={() => setFiltro(f.valor)}
              className={cn(
                'rounded-md border px-2 py-1 text-xs font-medium',
                filtro === f.valor
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-muted',
              )}
            >
              {f.rotulo}
              {f.valor !== 'todas' && contagem[f.valor] ? ` (${contagem[f.valor]})` : ''}
            </button>
          ))}
        </div>
        <div className="relative ml-auto w-full max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            className="pl-8"
            placeholder="Filtrar pelo nome"
            aria-label="Filtrar empresas pelo nome"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
          />
        </div>
      </div>

      {erro && <p className="text-sm text-destructive">{erro}</p>}
      {!empresas && !erro && (
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Carregando" />
      )}
      {empresas && visiveis.length === 0 && (
        <p className="text-sm text-muted-foreground">Nenhuma empresa com esse filtro.</p>
      )}
      {visiveis.length > 0 && (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Empresa</th>
                <th className="px-3 py-2 font-medium">Situação</th>
                <th className="px-3 py-2 font-medium">Reunião</th>
                <th className="px-3 py-2 font-medium">Participante</th>
                <th className="px-3 py-2 font-medium">
                  <span className="sr-only">Ações</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visiveis.map((e) => (
                <tr key={e.tenantId} className="border-t align-top">
                  <td className="px-3 py-2">
                    <span className="font-medium">{e.empresa}</span>
                    {!e.daCarteira && (
                      <span className="block text-xs text-muted-foreground">Fora da carteira</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <Badge variant="secondary" className={cn('border-0', COR[e.situacao])}>
                      {ROTULO_DA_SITUACAO[e.situacao]}
                    </Badge>
                    {e.link && e.linkExpirado && (
                      <span className="block pt-1 text-xs text-muted-foreground">Link vencido</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {e.inicio ? (
                      <span className="first-letter:uppercase">{quando(e.inicio)}</span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                    {e.peloLink === false && (
                      <span className="block text-xs text-muted-foreground">
                        Marcado pela equipe
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {e.participante ? (
                      <>
                        <span>{e.participante.nome}</span>
                        <span className="block text-xs text-muted-foreground">
                          {e.participante.email}
                        </span>
                        {e.participante.telefone && (
                          <span className="block text-xs text-muted-foreground">
                            {e.participante.telefone}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap justify-end gap-1">
                      {e.link && !e.linkExpirado ? (
                        <>
                          <CopyButton
                            value={e.link}
                            label="Copiar link"
                            size="sm"
                            variant="ghost"
                            aria-label={`Copiar link de ${e.empresa}`}
                          />
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setDialogo({ acao: 'reemitir', empresa: e })}
                          >
                            <RefreshCw className="mr-1 h-4 w-4" /> Trocar
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setDialogo({ acao: 'revogar', empresa: e })}
                          >
                            <XCircle className="mr-1 h-4 w-4" /> Desligar
                          </Button>
                        </>
                      ) : e.situacao !== 'realizado' || !tipo.umaVezPorEmpresa ? (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!podeGerarLink || ocupado === e.tenantId}
                          onClick={() => void gerar(e)}
                        >
                          {ocupado === e.tenantId ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Link2 className="mr-1 h-4 w-4" />
                          )}
                          {e.link ? 'Novo link' : 'Gerar link'}
                        </Button>
                      ) : null}
                      {e.reservaAtiva && e.situacao === 'agendado' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-destructive"
                          onClick={() => setDialogo({ acao: 'cancelar', empresa: e })}
                        >
                          Cancelar reunião
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Dialogo tipo={tipo} dialogo={dialogo} fechar={() => setDialogo(null)} feito={carregar} />
    </section>
  );
}

/** Buscar uma empresa fora da lista e gerar o link dela. */
function OutraEmpresa({
  desabilitado,
  gerar,
  ocupado,
}: {
  desabilitado: boolean;
  gerar: (e: { tenantId: string; empresa: string }) => Promise<void>;
  ocupado: string;
}) {
  const [termo, setTermo] = React.useState('');
  const [achadas, setAchadas] = React.useState<Array<{ id: string; nome: string }> | null>(null);
  React.useEffect(() => {
    const t = termo.trim();
    if (t.length < 2) return setAchadas(null);
    const ctl = new AbortController();
    const id = setTimeout(() => {
      fetch(`/api/agenda/agendamentos/empresas?q=${encodeURIComponent(t)}`, { signal: ctl.signal })
        .then(async (r) =>
          r.ok
            ? ((await r.json()) as { empresas: Array<{ id: string; nome: string }> }).empresas
            : [],
        )
        .then(setAchadas)
        .catch(() => undefined);
    }, 250);
    return () => {
      clearTimeout(id);
      ctl.abort();
    };
  }, [termo]);
  return (
    <div className="space-y-2">
      <Label htmlFor="agendamento-busca">Gerar link para outra empresa</Label>
      <div className="relative max-w-md">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
        <Input
          id="agendamento-busca"
          className="pl-8"
          placeholder="Digite ao menos 2 letras do nome"
          value={termo}
          onChange={(e) => setTermo(e.target.value)}
        />
      </div>
      {achadas && (
        <ul
          className="max-h-56 max-w-md overflow-y-auto rounded-md border"
          aria-label="Empresas encontradas"
        >
          {achadas.length === 0 && (
            <li className="px-3 py-2 text-sm text-muted-foreground">Nenhuma empresa encontrada.</li>
          )}
          {achadas.map((e) => (
            <li key={e.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
              <span className="min-w-0 font-medium">{e.nome}</span>
              <Button
                size="sm"
                variant="outline"
                disabled={desabilitado || ocupado === e.id}
                onClick={() =>
                  void gerar({ tenantId: e.id, empresa: e.nome }).then(() => setTermo(''))
                }
              >
                {ocupado === e.id ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Link2 className="mr-1 h-4 w-4" />
                )}{' '}
                Link
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Dialogo({
  tipo,
  dialogo,
  fechar,
  feito,
}: {
  tipo: TipoDeAgendamento;
  dialogo: { acao: 'reemitir' | 'revogar' | 'cancelar'; empresa: EmpresaNoPainel } | null;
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
    cancelar: `A reunião${empresa.inicio ? ` de ${quando(empresa.inicio)}` : ''} é cancelada na agenda e no Google Agenda. Pelo mesmo link, a empresa pode escolher outro horário.`,
  }[acao];
  const salvar = async () => {
    if (cancelar && !motivo.trim()) return toast.error('Informe o motivo do cancelamento');
    setSalvando(true);
    const r = await enviar(
      '/api/agenda/agendamentos',
      'POST',
      cancelar
        ? { acao, reservaId: empresa.reservaId, motivo, origem }
        : { acao, tipoId: tipo.id, tenantId: empresa.tenantId, motivo },
    );
    setSalvando(false);
    if (!r) return;
    toast.success(
      {
        reemitir: 'Link trocado: copie o novo na lista',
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

type Formulario = {
  nome: string;
  hostId: string;
  duracaoMin: string;
  passoMin: string;
  antecedenciaHoras: string;
  horizonteDias: string;
  faixaInicio: string;
  faixaFim: string;
  titulo: string;
  gravar: boolean;
  transcrever: boolean;
  onboarding: boolean;
  umaVezPorEmpresa: boolean;
  validadeConviteDias: string;
  ativo: boolean;
  etapa: string;
};
const doTipo = (t: TipoDeAgendamento): Formulario => ({
  nome: t.nome,
  hostId: t.hostId,
  duracaoMin: String(t.duracaoMin),
  passoMin: String(t.passoMin),
  antecedenciaHoras: String(t.antecedenciaHoras),
  horizonteDias: String(t.horizonteDias),
  faixaInicio: t.faixaInicio ?? '',
  faixaFim: t.faixaFim ?? '',
  titulo: t.titulo,
  gravar: t.gravar,
  transcrever: t.transcrever,
  onboarding: t.onboarding,
  umaVezPorEmpresa: t.umaVezPorEmpresa,
  validadeConviteDias: String(t.validadeConviteDias),
  ativo: t.ativo,
  etapa: t.etapa ? `${t.etapa.casa}:${t.etapa.etapaId}` : ETAPA_GERAL,
});

function ConfiguracaoDoTipo({
  tipo,
  gerencia,
  umaVez,
  equipe,
  feito,
}: {
  tipo: TipoDeAgendamento;
  gerencia: boolean;
  umaVez: boolean;
  equipe: Array<{ id: string; nome: string }>;
  feito: () => void;
}) {
  const [aberto, setAberto] = React.useState(false);
  const [f, setF] = React.useState<Formulario>(() => doTipo(tipo));
  const [salvando, setSalvando] = React.useState(false);
  React.useEffect(() => setF(doTipo(tipo)), [tipo]);

  const salvar = async () => {
    setSalvando(true);
    const { hostId, umaVezPorEmpresa, etapa, ...resto } = f;
    const daEtapa = ETAPAS_DE_REUNIAO.find((e) => `${e.casa}:${e.etapaId}` === etapa);
    const r = await enviar('/api/agenda/agendamentos/tipos', 'PATCH', {
      id: tipo.id,
      ...resto,
      ...(gerencia
        ? { hostId, etapa: daEtapa ? { casa: daEtapa.casa, etapaId: daEtapa.etapaId } : null }
        : {}),
      ...(umaVez ? { umaVezPorEmpresa } : {}),
    });
    setSalvando(false);
    if (r) {
      toast.success('Configuração salva');
      setAberto(false);
      feito();
    }
  };

  return (
    <section className="rounded-lg border p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">
            {tipo.nome}
            <span
              className={cn(
                'ml-2 rounded-full px-2 py-0.5 align-middle text-xs font-medium',
                tipo.etapa ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground',
              )}
            >
              {seloDoTipo(tipo)}
            </span>
            {!tipo.ativo && (
              <Badge variant="secondary" className="ml-2">
                Desligado
              </Badge>
            )}
          </h2>
          <p className="text-sm text-muted-foreground">
            Com {tipo.hostNome ?? '—'} · {tipo.duracaoMin} min · horários a cada {tipo.passoMin} min
            · de {tipo.antecedenciaHoras} h a {tipo.horizonteDias} dias à frente
            {tipo.faixaInicio ? ` · só das ${tipo.faixaInicio} às ${tipo.faixaFim}` : ''} ·{' '}
            {tipo.gravar ? 'gravada' : 'sem gravação'}
            {tipo.onboarding ? ' · fora do ExecScore' : ''}
          </p>
          <p className="text-xs text-muted-foreground">
            Os horários seguem o expediente, os bloqueios e as regras de{' '}
            {tipo.hostNome ?? 'quem conduz'} em &quot;Minha disponibilidade&quot;, na agenda.
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setAberto((a) => !a)}
          aria-expanded={aberto}
        >
          <Settings2 className="mr-1 h-4 w-4" /> Configurar
        </Button>
      </div>
      {aberto && (
        <div className="mt-4 grid gap-4 border-t pt-4 sm:grid-cols-2 lg:grid-cols-3">
          <Campo id="t-nome" rotulo="Nome" valor={f.nome} mudar={(v) => setF({ ...f, nome: v })} />
          <Campo
            id="t-titulo"
            rotulo="Título da reunião ({empresa} = nome da empresa)"
            valor={f.titulo}
            mudar={(v) => setF({ ...f, titulo: v })}
          />
          {gerencia && (
            <div className="grid gap-1.5">
              <Label htmlFor="t-etapa">Ligado ao Plan</Label>
              <Select value={f.etapa} onValueChange={(v) => setF({ ...f, etapa: v })}>
                <SelectTrigger id="t-etapa">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ETAPA_GERAL}>Geral (sem ligação com o Plan)</SelectItem>
                  {ETAPAS_DE_REUNIAO.map((e) => (
                    <SelectItem key={`${e.casa}:${e.etapaId}`} value={`${e.casa}:${e.etapaId}`}>
                      Casa Financeira · {e.nome}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {gerencia && equipe.length > 0 && (
            <div className="grid gap-1.5">
              <Label htmlFor="t-host">Quem conduz</Label>
              <Select value={f.hostId} onValueChange={(v) => setF({ ...f, hostId: v })}>
                <SelectTrigger id="t-host">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {equipe.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.nome}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <Campo
            id="t-duracao"
            rotulo="Duração (minutos)"
            tipo="number"
            valor={f.duracaoMin}
            mudar={(v) => setF({ ...f, duracaoMin: v })}
          />
          <Campo
            id="t-passo"
            rotulo="Horários a cada (minutos)"
            tipo="number"
            valor={f.passoMin}
            mudar={(v) => setF({ ...f, passoMin: v })}
          />
          <Campo
            id="t-antecedencia"
            rotulo="Antecedência mínima (horas)"
            tipo="number"
            valor={f.antecedenciaHoras}
            mudar={(v) => setF({ ...f, antecedenciaHoras: v })}
          />
          <Campo
            id="t-horizonte"
            rotulo="Até quantos dias à frente"
            tipo="number"
            valor={f.horizonteDias}
            mudar={(v) => setF({ ...f, horizonteDias: v })}
          />
          <Campo
            id="t-faixa-ini"
            rotulo="Só a partir de (opcional)"
            tipo="time"
            valor={f.faixaInicio}
            mudar={(v) => setF({ ...f, faixaInicio: v })}
          />
          <Campo
            id="t-faixa-fim"
            rotulo="Só até (opcional)"
            tipo="time"
            valor={f.faixaFim}
            mudar={(v) => setF({ ...f, faixaFim: v })}
          />
          <Campo
            id="t-validade"
            rotulo="Validade do link (dias)"
            tipo="number"
            valor={f.validadeConviteDias}
            mudar={(v) => setF({ ...f, validadeConviteDias: v })}
          />
          <Chave
            id="t-gravar"
            rotulo="Gravar"
            valor={f.gravar}
            mudar={(v) => setF({ ...f, gravar: v })}
          />
          <Chave
            id="t-transcrever"
            rotulo="Transcrever"
            valor={f.transcrever}
            mudar={(v) => setF({ ...f, transcrever: v })}
          />
          <Chave
            id="t-onboarding"
            rotulo="Reunião de onboarding (fora do ExecScore)"
            valor={f.onboarding}
            mudar={(v) => setF({ ...f, onboarding: v })}
          />
          {umaVez && (
            <Chave
              id="t-umavez"
              rotulo="Uma vez por empresa"
              valor={f.umaVezPorEmpresa}
              mudar={(v) => setF({ ...f, umaVezPorEmpresa: v })}
            />
          )}
          <Chave
            id="t-ativo"
            rotulo="Aceitando agendamentos"
            valor={f.ativo}
            mudar={(v) => setF({ ...f, ativo: v })}
          />
          <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-3">
            <Button onClick={() => void salvar()} disabled={salvando}>
              {salvando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Salvar
            </Button>
            <Button variant="ghost" onClick={() => setAberto(false)}>
              Fechar
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

const ETAPA_GERAL = 'geral';

function NovoTipo({
  aberto,
  fechar,
  gerencia,
  meId,
  equipe,
  criado,
}: {
  aberto: boolean;
  fechar: () => void;
  gerencia: boolean;
  meId: string;
  equipe: Array<{ id: string; nome: string }>;
  criado: (id: string) => void;
}) {
  const vazio = { nome: '', duracaoMin: '60', hostId: meId, etapa: ETAPA_GERAL };
  const [f, setF] = React.useState(vazio);
  const [salvando, setSalvando] = React.useState(false);
  React.useEffect(() => {
    if (aberto) setF({ nome: '', duracaoMin: '60', hostId: meId, etapa: ETAPA_GERAL });
  }, [aberto, meId]);

  const salvar = async () => {
    setSalvando(true);
    const etapa = ETAPAS_DE_REUNIAO.find((e) => `${e.casa}:${e.etapaId}` === f.etapa);
    const nome = f.nome.trim();
    const r = await enviar('/api/agenda/agendamentos/tipos', 'POST', {
      nome,
      duracaoMin: Number(f.duracaoMin),
      titulo: `${nome} · {empresa}`,
      ...(gerencia ? { hostId: f.hostId } : {}),
      ...(gerencia && etapa ? { etapa: { casa: etapa.casa, etapaId: etapa.etapaId } } : {}),
    });
    setSalvando(false);
    const tipo = r?.tipo as TipoDeAgendamento | undefined;
    if (tipo) {
      toast.success('Agendamento criado', {
        description: 'Agora é só gerar o link de cada empresa.',
      });
      criado(tipo.id);
    }
  };

  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && fechar()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Novo agendamento</DialogTitle>
          <DialogDescription>
            Os horários oferecidos seguem a disponibilidade de quem conduz, na agenda. Antecedência,
            dias à frente e o resto você ajusta depois, em Configurar.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Campo
            id="n-nome"
            rotulo="Nome (o cliente vê)"
            valor={f.nome}
            mudar={(v) => setF({ ...f, nome: v })}
          />
          <div className="grid gap-1.5">
            <Label htmlFor="n-duracao">Duração</Label>
            <Select value={f.duracaoMin} onValueChange={(v) => setF({ ...f, duracaoMin: v })}>
              <SelectTrigger id="n-duracao">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {['15', '30', '45', '60', '90', '120'].map((m) => (
                  <SelectItem key={m} value={m}>
                    {m} minutos
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {gerencia && equipe.length > 0 && (
            <div className="grid gap-1.5">
              <Label htmlFor="n-host">Quem conduz</Label>
              <Select value={f.hostId} onValueChange={(v) => setF({ ...f, hostId: v })}>
                <SelectTrigger id="n-host">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {!equipe.some((m) => m.id === meId) && <SelectItem value={meId}>Eu</SelectItem>}
                  {equipe.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.id === meId ? `${m.nome} (eu)` : m.nome}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {gerencia && (
            <div className="grid gap-1.5">
              <Label htmlFor="n-etapa">Ligado ao Plan</Label>
              <Select value={f.etapa} onValueChange={(v) => setF({ ...f, etapa: v })}>
                <SelectTrigger id="n-etapa">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ETAPA_GERAL}>Geral (sem ligação com o Plan)</SelectItem>
                  {ETAPAS_DE_REUNIAO.map((e) => (
                    <SelectItem key={`${e.casa}:${e.etapaId}`} value={`${e.casa}:${e.etapaId}`}>
                      Casa Financeira · {e.nome}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Ligado a uma etapa, a reunião realizada conclui a etapa no Plan.
              </p>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={fechar}>
            Cancelar
          </Button>
          <Button onClick={() => void salvar()} disabled={salvando || f.nome.trim().length < 2}>
            {salvando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Criar agendamento
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Campo({
  id,
  rotulo,
  valor,
  mudar,
  tipo = 'text',
}: {
  id: string;
  rotulo: string;
  valor: string;
  mudar: (v: string) => void;
  tipo?: string;
}) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{rotulo}</Label>
      <Input id={id} type={tipo} value={valor} onChange={(e) => mudar(e.target.value)} />
    </div>
  );
}

function Chave({
  id,
  rotulo,
  valor,
  mudar,
}: {
  id: string;
  rotulo: string;
  valor: boolean;
  mudar: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-2 self-end pb-2">
      <Switch id={id} checked={valor} onCheckedChange={mudar} />
      <Label htmlFor={id}>{rotulo}</Label>
    </div>
  );
}
