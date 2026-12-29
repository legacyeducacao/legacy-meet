'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, CalendarCheck2, Loader2, Video } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import type { EventoDTO } from '@/lib/agenda/tipos';
import { agendaDoDia, podeEntrar, proximosDias } from '@/lib/inicio/hoje';

const FUSO = 'America/Sao_Paulo';
const hora = (iso: string) =>
  new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit' }).format(
    new Date(iso),
  );
const diaDe = (iso: string) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: FUSO,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
const diaCurto = (iso: string) =>
  new Intl.DateTimeFormat('pt-BR', {
    timeZone: FUSO,
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
  })
    .format(new Date(iso))
    .replace('.', '');

/** "Amanhã" ou "qua, 30/12". */
function rotuloDoDia(iso: string, agora: Date): string {
  const amanha = diaDe(new Date(agora.getTime() + 86_400_000).toISOString());
  return diaDe(iso) === amanha ? 'Amanhã' : diaCurto(iso);
}

/**
 * Coluna da tela Início: as reuniões que ainda vão acontecer hoje, com Entrar
 * para as que estão começando, e as dos próximos dias logo abaixo.
 * Quem não usa a agenda (sem acesso): a coluna some e avisa a página.
 */
export function HojeNaAgenda({ aoFicarIndisponivel }: { aoFicarIndisponivel?: () => void }) {
  const router = useRouter();
  const [eventos, setEventos] = React.useState<EventoDTO[] | null>(null);
  const [erro, setErro] = React.useState(false);
  const [semAcesso, setSemAcesso] = React.useState(false);
  const [agora, setAgora] = React.useState(() => new Date());
  const [entrando, setEntrando] = React.useState<string | null>(null);
  const avisar = React.useRef(aoFicarIndisponivel);
  avisar.current = aoFicarIndisponivel;

  React.useEffect(() => {
    const inicio = new Date();
    inicio.setHours(0, 0, 0, 0);
    const ate = new Date(inicio.getTime() + 8 * 86_400_000);
    const qs = new URLSearchParams({ de: inicio.toISOString(), ate: ate.toISOString() });
    let valendo = true;
    fetch(`/api/agenda/eventos?${qs}`)
      .then((r) => {
        if (r.status === 403) {
          if (valendo) {
            setSemAcesso(true);
            avisar.current?.();
          }
          return null;
        }
        return r.ok ? (r.json() as Promise<{ eventos: EventoDTO[] }>) : Promise.reject();
      })
      .then((j) => valendo && j && setEventos(j.eventos ?? []))
      .catch(() => valendo && setErro(true));
    // O botão Entrar aparece 15 minutos antes: o relógio da coluna anda sozinho.
    const t = window.setInterval(() => setAgora(new Date()), 60_000);
    return () => {
      valendo = false;
      window.clearInterval(t);
    };
  }, []);

  const entrar = async (ev: EventoDTO) => {
    setEntrando(ev.id);
    const res = await fetch('/api/meetings/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: ev.id }),
    }).catch(() => null);
    if (!res?.ok) {
      setEntrando(null);
      return;
    }
    const qs = new URLSearchParams({ rec: ev.gravar ? '1' : '0', tx: ev.transcrever ? '1' : '0' });
    router.push(`/rooms/${ev.roomName}?${qs}`);
  };

  if (semAcesso) return null;
  const dia = eventos ? agendaDoDia(eventos, agora, diaDe) : null;
  const depois = eventos ? proximosDias(eventos, agora, diaDe) : [];

  return (
    <Card className="flex flex-col gap-4">
      <CardHeader className="grid-cols-[1fr_auto] items-center">
        <CardTitle className="text-base">Sua agenda</CardTitle>
        <Link
          href="/agenda"
          className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
        >
          Abrir agenda <ArrowRight className="h-3.5 w-3.5" aria-hidden />
        </Link>
      </CardHeader>
      <CardContent className="flex-1 space-y-5">
        {erro ? (
          <p className="text-sm text-muted-foreground">Não deu para carregar a agenda agora.</p>
        ) : !dia ? (
          <div className="space-y-3" aria-busy>
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-3/4" />
          </div>
        ) : (
          <>
            <section aria-labelledby="inicio-hoje">
              <Rotulo id="inicio-hoje">Hoje</Rotulo>
              {dia.hoje.length === 0 ? (
                <p className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
                  <CalendarCheck2 className="h-4 w-4" aria-hidden /> Nada mais na sua agenda hoje.
                </p>
              ) : (
                <ul className="divide-y divide-border">
                  {dia.hoje.map((ev) => (
                    <Linha
                      key={ev.id}
                      ev={ev}
                      agora={agora}
                      entrando={entrando === ev.id}
                      entrar={podeEntrar(ev, agora) ? () => void entrar(ev) : undefined}
                    />
                  ))}
                </ul>
              )}
            </section>
            {depois.length > 0 && (
              <section aria-labelledby="inicio-depois" className="space-y-3">
                <Rotulo id="inicio-depois">Próximos dias</Rotulo>
                {depois.map((d) => (
                  <div key={d.dia}>
                    <p className="text-xs font-medium text-muted-foreground first-letter:uppercase">
                      {rotuloDoDia(d.eventos[0].inicio, agora)}
                    </p>
                    <ul className="divide-y divide-border">
                      {d.eventos.map((ev) => (
                        <Linha key={ev.id} ev={ev} agora={agora} compacta />
                      ))}
                    </ul>
                  </div>
                ))}
              </section>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Rotulo({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <p id={id} className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
      {children}
    </p>
  );
}

function Linha({
  ev,
  agora,
  entrar,
  entrando,
  compacta,
}: {
  ev: EventoDTO;
  agora: Date;
  entrar?: () => void;
  entrando?: boolean;
  compacta?: boolean;
}) {
  const agoraRolando = ev.status === 'live' || Date.parse(ev.inicio) <= agora.getTime();
  const sub = agoraRolando
    ? `Em andamento${ev.cliente ? ` · ${ev.cliente}` : ''}`
    : (ev.cliente ?? (ev.calendario === 'kickoff' ? 'No Zoom' : null));
  return (
    <li className={cn('flex items-center gap-3', compacta ? 'py-1.5' : 'py-2.5')}>
      <div className="w-12 shrink-0 tabular-nums">
        <p className={cn('text-sm font-semibold', agoraRolando && 'text-primary')}>
          {hora(ev.inicio)}
        </p>
        {!compacta && <p className="text-xs text-muted-foreground">{hora(ev.fim)}</p>}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" title={ev.titulo}>
          {ev.titulo}
        </p>
        {sub && <p className="truncate text-xs text-muted-foreground">{sub}</p>}
      </div>
      {entrar && (
        <Button size="sm" className="shrink-0 gap-1.5" disabled={entrando} onClick={entrar}>
          {entrando ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          ) : (
            <Video className="h-3.5 w-3.5" aria-hidden />
          )}
          Entrar
        </Button>
      )}
    </li>
  );
}
