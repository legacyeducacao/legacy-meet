'use client';

import * as React from 'react';
import {
  AlertCircle,
  ArrowRight,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Globe,
  Loader2,
  Mail,
  RefreshCw,
  ExternalLink,
  Video,
} from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { validarParticipante } from '@/lib/kickoff/reservasRegras';
import {
  dataCurta,
  dataPorExtenso,
  duracaoPorExtenso,
  hojeEmSaoPaulo,
  iniciais,
  type AnfitriaoPublico,
  type SessaoPublica,
} from '@/lib/kickoff/publico';
import {
  mostrarNaTela,
  visaoInicial,
  type VisaoDoCalendario,
} from '@/lib/kickoff/publicoCalendario';
import {
  AVISO_DO_LINK,
  RECUSAS_DO_LINK,
  avisoDaAnterior,
  avisoDaReserva,
  type PaginaDoAgendamento,
  type RecusaDoLink,
  type ReservaPessoal,
  type RespostaDaPagina,
  type RespostaDaReserva,
} from '@/lib/agendamento/publico';
import { CalendarioPublico } from '@/components/impulsao/CalendarioPublico';
import { Aviso, Moldura } from '@/components/impulsao/AgendamentoPublico';

const ERRO_GENERICO =
  'Não foi possível abrir o agendamento agora. Verifique a conexão e tente de novo.';

async function lerPagina(codigo: string): Promise<RespostaDaPagina> {
  const r = await fetch(`/api/agendar/${encodeURIComponent(codigo)}`, { cache: 'no-store' });
  const j = (await r.json().catch(() => null)) as RespostaDaPagina | { status: 'erro' } | null;
  if (!r.ok || !j || j.status === 'erro') throw new Error(ERRO_GENERICO);
  return j as RespostaDaPagina;
}

async function reservar(
  codigo: string,
  inicio: string,
  p: { nome: string; email: string; telefone: string | null },
): Promise<RespostaDaReserva> {
  const r = await fetch(`/api/agendar/${encodeURIComponent(codigo)}/reservar`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ inicio, nome: p.nome, email: p.email, telefone: p.telefone }),
  });
  const j = (await r.json().catch(() => null)) as RespostaDaReserva | { status: 'erro' } | null;
  if (!r.ok || !j || j.status === 'erro')
    throw new Error('Não foi possível agendar agora. Tente de novo em instantes.');
  return j as RespostaDaReserva;
}

const ehRecusa = (s: string): s is RecusaDoLink => RECUSAS_DO_LINK.includes(s as RecusaDoLink);
const telaLarga = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(min-width: 768px)').matches === true;

/**
 * Página pública do agendamento pessoal (/agendar/<código>). Sem login: a empresa
 * vem do link e o cliente escolhe um horário livre de quem conduz. Ao confirmar,
 * a reunião nasce na agenda do Meet, com a sala e o convite no e-mail.
 */
export function AgendamentoPessoal({ codigo }: { codigo: string }) {
  const [resposta, setResposta] = React.useState<RespostaDaPagina | null>(null);
  const [erro, setErro] = React.useState<string | null>(null);
  const [carregando, setCarregando] = React.useState(true);
  const [feita, setFeita] = React.useState<{ reserva: ReservaPessoal; agora: boolean } | null>(
    null,
  );
  const [recusa, setRecusa] = React.useState<RecusaDoLink | null>(null);
  const [jaRealizado, setJaRealizado] = React.useState(false);
  const [avisoDoHorario, setAvisoDoHorario] = React.useState<string | null>(null);

  const recarregar = React.useCallback(async () => {
    setCarregando(true);
    try {
      setResposta(await lerPagina(codigo));
      setErro(null);
    } catch (e) {
      setErro(e instanceof Error ? e.message : ERRO_GENERICO);
    } finally {
      setCarregando(false);
    }
  }, [codigo]);
  React.useEffect(() => {
    void recarregar();
  }, [recarregar]);

  if (!resposta) {
    return (
      <Moldura subtitulo="Agendamento">
        {erro ? (
          <Aviso titulo="Não foi possível abrir" texto={erro}>
            <Button variant="outline" onClick={() => void recarregar()}>
              <RefreshCw className="mr-2 size-4" />
              Tentar de novo
            </Button>
          </Aviso>
        ) : (
          <div
            role="status"
            className="flex items-center justify-center gap-2 py-16 text-base text-muted-foreground"
          >
            <Loader2 className="size-5 animate-spin" aria-hidden />
            Carregando os horários…
          </div>
        )}
      </Moldura>
    );
  }
  if (recusa || resposta.status !== 'ok') {
    const motivo = recusa ?? (ehRecusa(resposta.status) ? resposta.status : 'convite_invalido');
    return (
      <Moldura subtitulo="Agendamento">
        <Aviso {...AVISO_DO_LINK[motivo]} />
      </Moldura>
    );
  }

  const pagina = resposta;
  const lateral = <PainelLateral pagina={pagina} />;

  if (jaRealizado || pagina.situacao === 'realizado') {
    return (
      <Moldura largo subtitulo={pagina.tipo.nome}>
        <PainelDuplo lateral={lateral}>
          <div
            role="status"
            className="space-y-3 rounded-2xl border border-success/30 bg-success/5 p-6 text-center"
          >
            <CheckCircle2 className="mx-auto size-10 text-success" aria-hidden />
            <Titulo>Reunião já realizada</Titulo>
            <p className="text-base">
              A reunião da sua empresa já aconteceu. Se precisar de algo, fale com o time da Legacy.
            </p>
          </div>
        </PainelDuplo>
      </Moldura>
    );
  }

  const marcada = feita?.reserva ?? (pagina.situacao === 'agendado' ? pagina.reserva : null);
  if (marcada) {
    return (
      <Moldura largo subtitulo={pagina.tipo.nome}>
        <PainelDuplo lateral={lateral}>
          <Confirmacao reserva={marcada} acabouDeAgendar={feita?.agora === true} />
        </PainelDuplo>
      </Moldura>
    );
  }

  return (
    <Moldura largo subtitulo={pagina.tipo.nome}>
      <PainelDuplo lateral={lateral}>
        {pagina.horarios.length === 0 ? (
          <div className="space-y-6">
            <Titulo>Agende sua reunião</Titulo>
            {avisoDoHorario && <AvisoNaPagina texto={avisoDoHorario} />}
            <div className="space-y-2 rounded-2xl border border-dashed border-border p-6 text-center">
              <CalendarClock className="mx-auto size-8 text-muted-foreground" aria-hidden />
              <p className="text-lg font-medium">Não há horários livres agora</p>
              <p className="text-base text-muted-foreground">
                Abra este link de novo em alguns dias ou fale com o time da Legacy.
              </p>
            </div>
          </div>
        ) : (
          <Formulario
            codigo={codigo}
            pagina={pagina}
            atualizando={carregando}
            avisoDoHorario={avisoDoHorario ?? avisoDaAnterior(pagina.reserva)}
            onAvisoDoHorario={setAvisoDoHorario}
            onAgendado={(reserva, agora) => setFeita({ reserva, agora })}
            onRecusa={setRecusa}
            onJaRealizado={() => setJaRealizado(true)}
            onRecarregar={() => void recarregar()}
          />
        )}
      </PainelDuplo>
    </Moldura>
  );
}

function PainelDuplo({
  lateral,
  children,
}: {
  lateral: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-border bg-card shadow-sm lg:grid lg:grid-cols-[18rem_minmax(0,1fr)] xl:grid-cols-[20rem_minmax(0,1fr)]">
      <aside className="rounded-t-2xl border-b border-border bg-muted/40 p-5 sm:p-6 lg:rounded-l-2xl lg:rounded-tr-none lg:border-b-0 lg:border-r lg:p-8">
        {lateral}
      </aside>
      <div className="min-w-0 p-5 sm:p-6 lg:p-8">{children}</div>
    </div>
  );
}

function Foto({ anfitriao, className }: { anfitriao: AnfitriaoPublico; className?: string }) {
  return (
    <Avatar className={className}>
      {anfitriao.foto && <AvatarImage src={anfitriao.foto} alt="" className="object-cover" />}
      <AvatarFallback className="bg-primary font-semibold text-primary-foreground">
        {iniciais(anfitriao.nome)}
      </AvatarFallback>
    </Avatar>
  );
}

function PainelLateral({ pagina }: { pagina: PaginaDoAgendamento }) {
  return (
    <div className="space-y-5 lg:sticky lg:top-8">
      {pagina.anfitriao && (
        <div className="flex items-center gap-4 lg:flex-col lg:items-start">
          <Foto anfitriao={pagina.anfitriao} className="size-14 text-lg lg:size-20 lg:text-2xl" />
          <div className="min-w-0">
            <p className="text-sm text-muted-foreground">Reunião com</p>
            <p className="text-lg font-semibold leading-snug">{pagina.anfitriao.nome}</p>
            <p className="text-sm text-muted-foreground">Legacy Executoria</p>
          </div>
        </div>
      )}
      <div className={cn('space-y-3', pagina.anfitriao && 'lg:border-t lg:border-border lg:pt-5')}>
        <p className="text-xl font-semibold leading-snug tracking-tight">{pagina.tipo.nome}</p>
        <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground lg:flex-col">
          <li className="flex items-center gap-2">
            <Clock className="size-4 shrink-0" aria-hidden />
            {duracaoPorExtenso(pagina.tipo.duracao_min)}
          </li>
          <li className="flex items-center gap-2">
            <Video className="size-4 shrink-0" aria-hidden />
            Online, pelo Legacy Meet
          </li>
          <li className="flex items-center gap-2">
            <Globe className="size-4 shrink-0" aria-hidden />
            Horário de Brasília
          </li>
        </ul>
      </div>
      <div className="rounded-xl border border-border bg-card px-4 py-3">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Agendando para a empresa
        </p>
        <p className="text-base font-semibold leading-snug">{pagina.empresa.nome}</p>
      </div>
    </div>
  );
}

const Titulo = React.forwardRef<HTMLHeadingElement, { children: React.ReactNode }>(function Titulo(
  { children },
  ref,
) {
  return (
    <h1
      ref={ref}
      tabIndex={-1}
      className="scroll-mt-4 text-2xl font-semibold tracking-tight focus:outline-none sm:text-3xl"
    >
      {children}
    </h1>
  );
});

function Formulario({
  codigo,
  pagina,
  atualizando,
  avisoDoHorario,
  onAvisoDoHorario,
  onAgendado,
  onRecusa,
  onJaRealizado,
  onRecarregar,
}: {
  codigo: string;
  pagina: PaginaDoAgendamento;
  atualizando: boolean;
  avisoDoHorario: string | null;
  onAvisoDoHorario: (a: string | null) => void;
  onAgendado: (r: ReservaPessoal, agora: boolean) => void;
  onRecusa: (r: RecusaDoLink) => void;
  onJaRealizado: () => void;
  onRecarregar: () => void;
}) {
  const hoje = hojeEmSaoPaulo();
  const [visao, setVisao] = React.useState<VisaoDoCalendario>(() => visaoInicial(telaLarga()));
  const [dia, setDia] = React.useState(() => pagina.horarios[0]?.data ?? hoje);
  const [escolhida, setEscolhida] = React.useState<string | null>(null);
  const [confirmando, setConfirmando] = React.useState(false);
  const [p, setP] = React.useState({ nome: '', email: '', telefone: '' });
  const [enviando, setEnviando] = React.useState(false);
  const [aviso, setAviso] = React.useState<string | null>(null);
  const horario = pagina.horarios.find((h) => h.id === escolhida) ?? null;
  const naConfirmacao = confirmando && horario !== null;
  const topo = React.useRef<HTMLDivElement>(null);
  const titulo = React.useRef<HTMLHeadingElement>(null);
  const trocou = React.useRef(false);

  React.useEffect(() => {
    if (!trocou.current) return;
    trocou.current = false;
    mostrarNaTela(topo.current, true);
    titulo.current?.focus({ preventScroll: true });
  }, [confirmando]);

  const irPara = (confirmar: boolean) => {
    trocou.current = true;
    setConfirmando(confirmar);
  };

  function escolher(s: SessaoPublica) {
    setEscolhida(s.id);
    setDia(s.data);
    setAviso(null);
    onAvisoDoHorario(null);
  }

  async function confirmar(e: React.FormEvent) {
    e.preventDefault();
    if (!horario) return irPara(false);
    const v = validarParticipante(p);
    if (!v.ok) return setAviso(v.message);
    setEnviando(true);
    setAviso(null);
    try {
      const r = await reservar(codigo, horario.starts_at, v.participante);
      if ((r.status === 'ok' || r.status === 'ja_agendado') && r.reserva)
        return onAgendado(r.reserva, r.status === 'ok');
      if (r.status === 'ja_realizado') return onJaRealizado();
      if (ehRecusa(r.status)) return onRecusa(r.status);
      if (r.status === 'horario_indisponivel') {
        // O horário caiu: volta ao calendário relido, com o aviso; os dados ficam.
        setEscolhida(null);
        onAvisoDoHorario(avisoDaReserva(r));
        onRecarregar();
        return irPara(false);
      }
      setAviso(avisoDaReserva(r) ?? 'Não foi possível agendar. Tente de novo.');
    } catch (err) {
      setAviso(err instanceof Error ? err.message : 'Não foi possível agendar. Tente de novo.');
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div ref={topo} className="scroll-mt-4 space-y-6">
      <p className="sr-only" aria-live="polite">
        {horario
          ? `Horário escolhido: ${dataPorExtenso(horario.data)}, das ${horario.inicio} às ${horario.fim}.`
          : ''}
      </p>
      {naConfirmacao && horario ? (
        <form onSubmit={confirmar} noValidate className="space-y-7">
          <div className="space-y-1">
            <Titulo ref={titulo}>Confirme seu agendamento</Titulo>
            <p className="text-base text-muted-foreground">
              Confira o horário e diga quem vai participar.
            </p>
          </div>
          <section
            aria-label="Horário escolhido"
            className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-primary/30 bg-primary/5 p-5 sm:p-6"
          >
            <div className="min-w-0">
              <p className="text-sm font-medium text-muted-foreground">Seu horário</p>
              <p className="text-xl font-semibold leading-snug sm:text-2xl">
                {dataPorExtenso(horario.data)}
              </p>
              <p className="text-lg tabular-nums">
                {horario.inicio} às {horario.fim}{' '}
                <span className="text-sm text-muted-foreground">(horário de Brasília)</span>
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              className="h-11 bg-card px-4"
              onClick={() => irPara(false)}
            >
              Trocar horário
            </Button>
          </section>
          <section aria-labelledby="quem-participa" className="space-y-4">
            <h2 id="quem-participa" className="text-lg font-semibold">
              Quem vai participar
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="agendar-nome" className="text-base">
                  Nome <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="agendar-nome"
                  autoComplete="name"
                  maxLength={200}
                  className="h-12 text-base"
                  value={p.nome}
                  onChange={(e) => setP({ ...p, nome: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="agendar-email" className="text-base">
                  E-mail <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="agendar-email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  maxLength={254}
                  className="h-12 text-base"
                  value={p.email}
                  onChange={(e) => setP({ ...p, email: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="agendar-telefone" className="text-base">
                  WhatsApp
                </Label>
                <Input
                  id="agendar-telefone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  maxLength={30}
                  placeholder="(11) 99999-9999"
                  className="h-12 text-base"
                  value={p.telefone}
                  onChange={(e) => setP({ ...p, telefone: e.target.value })}
                />
              </div>
            </div>
            <p className="text-sm text-muted-foreground">
              O convite com o link da reunião vai para este e-mail.
            </p>
          </section>
          <div className="space-y-3 border-t border-border pt-6">
            {aviso && <AvisoNaPagina texto={aviso} />}
            <Button
              type="submit"
              size="lg"
              className="h-14 w-full text-lg shadow-md"
              disabled={enviando}
            >
              {enviando && <Loader2 className="animate-spin" aria-hidden />}
              {enviando ? 'Confirmando…' : 'Confirmar agendamento'}
            </Button>
          </div>
        </form>
      ) : (
        <>
          <div className="space-y-1">
            <Titulo ref={titulo}>Agende sua reunião</Titulo>
            <p className="text-base text-muted-foreground">Escolha o melhor dia e horário.</p>
          </div>
          {avisoDoHorario && <AvisoNaPagina texto={avisoDoHorario} />}
          <div
            aria-busy={atualizando}
            className={cn('transition-opacity', atualizando && 'pointer-events-none opacity-60')}
          >
            <CalendarioPublico
              sessoes={pagina.horarios}
              hoje={hoje}
              visao={visao}
              onVisao={setVisao}
              dia={dia}
              onDia={setDia}
              escolhida={escolhida}
              onEscolher={escolher}
              mostrarVagas={false}
              emGrade
            />
          </div>
          {horario ? (
            <div className="sticky bottom-0 z-10 -mx-5 -mb-5 rounded-b-2xl border-t border-border bg-card/95 px-5 py-3 backdrop-blur sm:-mx-6 sm:-mb-6 sm:px-6 sm:py-4 lg:-mx-8 lg:-mb-8 lg:rounded-bl-none lg:px-8">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground sm:text-sm">Horário escolhido</p>
                  <p className="text-base font-semibold leading-snug">
                    <span className="sm:hidden">{dataCurta(horario.data)}</span>
                    <span className="hidden sm:inline">{dataPorExtenso(horario.data)}</span>
                    <span className="text-muted-foreground"> · </span>
                    <span className="tabular-nums">{horario.inicio}</span>
                  </p>
                </div>
                <Button
                  size="lg"
                  className="h-12 shrink-0 px-5 text-base sm:px-6"
                  onClick={() => irPara(true)}
                >
                  Continuar
                  <ArrowRight aria-hidden />
                </Button>
              </div>
            </div>
          ) : (
            <p className="rounded-xl bg-muted/60 p-4 text-center text-base text-muted-foreground">
              Escolha um dia e um horário para continuar.
            </p>
          )}
        </>
      )}
    </div>
  );
}

function Confirmacao({
  reserva,
  acabouDeAgendar,
}: {
  reserva: ReservaPessoal;
  acabouDeAgendar: boolean;
}) {
  return (
    <div className="space-y-6">
      <div
        role="status"
        className="space-y-5 rounded-2xl border border-success/30 bg-success/5 p-6 text-center sm:p-8"
      >
        <CheckCircle2 className="mx-auto size-12 text-success" aria-hidden />
        <div className="space-y-2">
          <Titulo>
            {acabouDeAgendar ? 'Reunião agendada!' : 'A reunião da sua empresa está marcada'}
          </Titulo>
          <p className="text-xl font-semibold">{dataPorExtenso(reserva.data)}</p>
          <p className="text-lg tabular-nums">
            {reserva.inicio} às {reserva.fim}{' '}
            <span className="text-base text-muted-foreground">(horário de Brasília)</span>
          </p>
        </div>
        <dl className="mx-auto grid max-w-xl gap-4 border-t border-success/20 pt-5 text-left sm:grid-cols-2">
          <div>
            <dt className="text-sm text-muted-foreground">Participante</dt>
            <dd className="text-base font-medium">{reserva.participante}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">Com</dt>
            <dd className="flex items-center gap-2 text-base font-medium">
              {reserva.anfitriao && (
                <Foto anfitriao={reserva.anfitriao} className="size-7 text-[11px]" />
              )}
              {reserva.anfitriao?.nome ?? 'Equipe Legacy'}
            </dd>
          </div>
        </dl>
      </div>
      {reserva.link_sala ? (
        <LinkDaSala link={reserva.link_sala} />
      ) : (
        <p className="text-center text-base text-muted-foreground">
          O link da sala chega em instantes no seu e-mail.
        </p>
      )}
      <p className="flex items-center justify-center gap-2 text-center text-base text-muted-foreground">
        <Mail className="size-4 shrink-0" aria-hidden />
        Você também recebe o convite por e-mail, com o link da sala.
      </p>
      <p className="text-center text-sm text-muted-foreground">
        Guarde este link: por ele você confere o seu agendamento. Precisa trocar o horário? Fale com
        o time da Legacy.
      </p>
    </div>
  );
}

/**
 * O link da sala, para guardar: quem agenda não entra agora, entra no dia.
 * Copiar é a ação principal; abrir a sala fica de lado, como atalho.
 */
function LinkDaSala({ link }: { link: string }) {
  const [copiado, setCopiado] = React.useState(false);
  const campo = React.useRef<HTMLInputElement>(null);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(link);
      setCopiado(true);
      window.setTimeout(() => setCopiado(false), 3000);
    } catch {
      // Sem acesso à área de transferência: deixa o link selecionado para copiar à mão.
      campo.current?.select();
    }
  }

  return (
    <div className="space-y-4 rounded-2xl border border-primary/30 bg-primary/5 p-5 sm:p-6">
      <div className="space-y-1 text-center">
        <p className="text-lg font-semibold">Guarde o link da reunião</p>
        <p className="text-base text-muted-foreground">
          É por ele que você entra no dia e horário marcados.
        </p>
      </div>
      <Input
        ref={campo}
        readOnly
        value={link}
        aria-label="Link da reunião"
        onFocus={(e) => e.currentTarget.select()}
        className="h-11 text-center text-sm"
      />
      <Button
        type="button"
        size="lg"
        onClick={() => void copiar()}
        className="h-12 w-full text-base"
        aria-live="polite"
      >
        {copiado ? <Check aria-hidden /> : <Copy aria-hidden />}
        {copiado ? 'Link copiado!' : 'Copiar link da reunião'}
      </Button>
      <p className="text-center text-sm">
        <a
          href={link}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-muted-foreground underline underline-offset-4 hover:text-foreground"
        >
          Abrir a sala
          <ExternalLink className="size-3.5" aria-hidden />
        </a>
      </p>
    </div>
  );
}

function AvisoNaPagina({ texto }: { texto: string }) {
  return (
    <p
      role="alert"
      className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-base text-destructive"
    >
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{texto}</span>
    </p>
  );
}
