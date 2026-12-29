'use client';

import * as React from 'react';
import Link from 'next/link';
import { ChevronLeft, Link2, Loader2, Plus, Settings2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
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
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/custom-toast';
import { cn } from '@/lib/utils';
import { textoErro } from '@/components/agenda-nova/kickoffs/tipos';
import { type TipoDeAgendamento } from '@/lib/agendamento/equipeRegras';
import { ETAPAS_DE_REUNIAO } from '@/lib/agenda/tipos';
import {
  GerarLinkDeAgendamento,
  seloDoTipo,
} from '@/components/agenda-nova/GerarLinkDeAgendamento';
import { Acompanhamento, enviar } from './Acompanhamento';
import { KickoffsImpulsao } from '@/components/agenda-nova/kickoffs/KickoffsImpulsao';

type Endereco = { ok: true; base: string } | { ok: false; motivo: string };
interface Inicio {
  tipos: TipoDeAgendamento[];
  podeCriarTipo: boolean;
  gerencia: boolean;
  podeKickoff?: boolean;
  meId: string;
  equipe: Array<{ id: string; nome: string }>;
  endereco: Endereco;
}

/**
 * "Links de agendamento". O tipo de reunião é um modelo do catálogo (nome,
 * duração, regras, etapa do Plan), criado por quem gerencia. O link é de quem
 * gera: abre a agenda dessa pessoa, com o que já está marcado no Meet
 * bloqueado. Aqui: acompanhar as empresas de cada tipo e (quem gerencia) o
 * catálogo.
 */
type Aba = 'empresas' | 'tipos' | 'impulsao';

export function AgendamentosEquipe() {
  const [inicio, setInicio] = React.useState<Inicio | null>(null);
  const [erro, setErro] = React.useState('');
  const [aba, setAba] = React.useState<Aba>('empresas');
  const [configurando, setConfigurando] = React.useState<string | null>(null);
  const [criando, setCriando] = React.useState(false);
  const [gerando, setGerando] = React.useState(false);
  // Ao fechar o modal de gerar link, o acompanhamento recarrega.
  const [versao, setVersao] = React.useState(0);

  // ?aba=tipos|impulsao abre a aba; ?aba=tipos&novo=1 abre a criação de tipo.
  React.useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const a = p.get('aba');
    if (a === 'tipos' || a === 'impulsao') setAba(a);
    if (p.get('novo')) setCriando(true);
  }, []);
  const mudarUrl = (novaAba: Aba) => {
    const url = new URL(window.location.href);
    url.searchParams.delete('novo');
    url.searchParams.delete('tipo');
    if (novaAba !== 'empresas') url.searchParams.set('aba', novaAba);
    else url.searchParams.delete('aba');
    window.history.replaceState(null, '', url);
  };
  const irPara = (a: Aba) => {
    setAba(a);
    setConfigurando(null);
    mudarUrl(a);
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

  const tipos = inicio?.tipos ?? [];
  const emConfiguracao = tipos.find((t) => t.id === configurando) ?? null;
  const podeCatalogo = !!inicio && (inicio.gerencia || tipos.some((t) => t.hostId === inicio.meId));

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
            O cliente recebe um link só dele e escolhe, sem login, um horário livre na agenda de
            quem gerou o link. Aqui você acompanha quem marcou, quem não marcou e o que fazer.
          </p>
        </div>
        {inicio && (
          <Button onClick={() => setGerando(true)} disabled={!inicio.endereco.ok}>
            <Link2 className="mr-1 h-4 w-4" /> Gerar link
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

      {inicio && (podeCatalogo || inicio.podeKickoff) && (
        <div role="tablist" aria-label="Seções" className="flex gap-1 border-b">
          {(
            [
              ['empresas', 'Acompanhamento'],
              ...(podeCatalogo ? ([['tipos', 'Tipos de reunião']] as const) : []),
              ...(inicio.podeKickoff ? ([['impulsao', 'KickOff Impulsão']] as const) : []),
            ] as ReadonlyArray<readonly [Aba, string]>
          ).map(([v, rotulo]) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={aba === v}
              onClick={() => irPara(v)}
              className={cn(
                '-mb-px border-b-2 px-3 py-2 text-sm font-medium',
                aba === v
                  ? 'border-primary text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {rotulo}
            </button>
          ))}
        </div>
      )}

      {inicio && aba === 'empresas' && (
        <Acompanhamento
          tipos={tipos}
          gerencia={inicio.gerencia}
          meId={inicio.meId}
          equipe={inicio.equipe}
          podeGerarLink={inicio.endereco.ok}
          gerarLink={() => setGerando(true)}
          versao={versao}
        />
      )}

      {inicio && aba === 'impulsao' && inicio.podeKickoff && <KickoffsImpulsao embutido />}

      {inicio && aba === 'tipos' && !emConfiguracao && (
        <ListaDeTipos
          tipos={tipos}
          abrir={setConfigurando}
          criar={inicio.podeCriarTipo ? () => setCriando(true) : undefined}
        />
      )}
      {inicio && aba === 'tipos' && emConfiguracao && (
        <>
          <Button variant="ghost" size="sm" onClick={() => setConfigurando(null)}>
            <ChevronLeft className="mr-1 h-4 w-4" /> Todos os tipos
          </Button>
          <ConfiguracaoDoTipo
            key={emConfiguracao.id}
            tipo={emConfiguracao}
            gerencia={inicio.gerencia}
            umaVez={inicio.gerencia}
            feito={carregarInicio}
          />
        </>
      )}

      {inicio && (
        <NovoTipo
          aberto={criando}
          fechar={() => setCriando(false)}
          criado={(id) => {
            setCriando(false);
            carregarInicio();
            setAba('tipos');
            setConfigurando(id);
          }}
        />
      )}
      {inicio && (
        <GerarLinkDeAgendamento
          aberto={gerando}
          fechar={() => {
            setGerando(false);
            setVersao((v) => v + 1);
          }}
          tipos={tipos}
          meId={inicio.meId}
          podeKickoff={inicio.podeKickoff}
          gerencia={inicio.gerencia}
          equipe={inicio.equipe}
        />
      )}
    </div>
  );
}

function ListaDeTipos({
  tipos,
  abrir,
  criar,
}: {
  tipos: TipoDeAgendamento[];
  abrir: (id: string) => void;
  criar?: () => void;
}) {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          O catálogo da equipe: cada pessoa gera o próprio link a partir destes modelos.
        </p>
        {criar && (
          <Button size="sm" onClick={criar}>
            <Plus className="mr-1 h-4 w-4" /> Novo tipo
          </Button>
        )}
      </div>
      {tipos.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          Nenhum tipo de reunião ainda.
        </p>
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
                {t.duracaoMin} min · de {t.antecedenciaHoras} h a {t.horizonteDias} dias à frente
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

type Formulario = {
  nome: string;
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
  feito,
}: {
  tipo: TipoDeAgendamento;
  gerencia: boolean;
  umaVez: boolean;
  feito: () => void;
}) {
  const [aberto, setAberto] = React.useState(false);
  const [f, setF] = React.useState<Formulario>(() => doTipo(tipo));
  const [salvando, setSalvando] = React.useState(false);
  React.useEffect(() => setF(doTipo(tipo)), [tipo]);

  const salvar = async () => {
    setSalvando(true);
    const { umaVezPorEmpresa, etapa, ...resto } = f;
    const daEtapa = ETAPAS_DE_REUNIAO.find((e) => `${e.casa}:${e.etapaId}` === etapa);
    const r = await enviar('/api/agenda/agendamentos/tipos', 'PATCH', {
      id: tipo.id,
      ...resto,
      ...(gerencia
        ? { etapa: daEtapa ? { casa: daEtapa.casa, etapaId: daEtapa.etapaId } : null }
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
            {tipo.duracaoMin} min · horários a cada {tipo.passoMin} min · de{' '}
            {tipo.antecedenciaHoras} h a {tipo.horizonteDias} dias à frente
            {tipo.faixaInicio ? ` · só das ${tipo.faixaInicio} às ${tipo.faixaFim}` : ''} ·{' '}
            {tipo.gravar ? 'gravada' : 'sem gravação'}
            {tipo.onboarding ? ' · fora do ExecScore' : ''}
          </p>
          <p className="text-xs text-muted-foreground">
            Quem gera o link conduz: os horários seguem o expediente, os bloqueios e as reuniões
            dessa pessoa na agenda (&quot;Minha disponibilidade&quot;).
            {tipo.hostId ? ` Links antigos, sem quem conduz gravado: ${tipo.hostNome ?? '—'}.` : ''}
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
  criado,
}: {
  aberto: boolean;
  fechar: () => void;
  criado: (id: string) => void;
}) {
  const [f, setF] = React.useState({ nome: '', duracaoMin: '60', etapa: ETAPA_GERAL });
  const [salvando, setSalvando] = React.useState(false);
  React.useEffect(() => {
    if (aberto) setF({ nome: '', duracaoMin: '60', etapa: ETAPA_GERAL });
  }, [aberto]);

  const salvar = async () => {
    setSalvando(true);
    const etapa = ETAPAS_DE_REUNIAO.find((e) => `${e.casa}:${e.etapaId}` === f.etapa);
    const nome = f.nome.trim();
    const r = await enviar('/api/agenda/agendamentos/tipos', 'POST', {
      nome,
      duracaoMin: Number(f.duracaoMin),
      titulo: `${nome} · {empresa}`,
      ...(etapa ? { etapa: { casa: etapa.casa, etapaId: etapa.etapaId } } : {}),
    });
    setSalvando(false);
    const tipo = r?.tipo as TipoDeAgendamento | undefined;
    if (tipo) {
      toast.success('Tipo de reunião criado', {
        description: 'A equipe já pode gerar o próprio link com ele.',
      });
      criado(tipo.id);
    }
  };

  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && fechar()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Novo tipo de reunião</DialogTitle>
          <DialogDescription>
            Um modelo para a equipe: quem gera o link conduz, com a própria agenda. Antecedência,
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
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={fechar}>
            Cancelar
          </Button>
          <Button onClick={() => void salvar()} disabled={salvando || f.nome.trim().length < 2}>
            {salvando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Criar tipo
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
