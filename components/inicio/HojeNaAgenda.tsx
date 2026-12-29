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
import { agendaDoDia, podeEntrar } from '@/lib/inicio/hoje';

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

/**
 * Coluna da tela Início: as reuniões que ainda vão acontecer hoje, com Entrar
 * para as que estão começando, e a próxima reunião quando o dia já acabou.
 */
export function HojeNaAgenda() {
  const router = useRouter();
  const [eventos, setEventos] = React.useState<EventoDTO[] | null>(null);
  const [erro, setErro] = React.useState(false);
  const [agora, setAgora] = React.useState(() => new Date());
  const [entrando, setEntrando] = React.useState<string | null>(null);

  React.useEffect(() => {
    const inicio = new Date();
    inicio.setHours(0, 0, 0, 0);
    const ate = new Date(inicio.getTime() + 8 * 86_400_000);
    const qs = new URLSearchParams({ de: inicio.toISOString(), ate: ate.toISOString() });
    let valendo = true;
    fetch(`/api/agenda/eventos?${qs}`)
      .then((r) => (r.ok ? (r.json() as Promise<{ eventos: EventoDTO[] }>) : Promise.reject()))
      .then((j) => valendo && setEventos(j.eventos ?? []))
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

  const dia = eventos ? agendaDoDia(eventos, agora, diaDe) : null;

  return (
    <Card className="flex flex-col">
      <CardHeader className="grid-cols-[1fr_auto] items-center">
        <CardTitle className="text-base">Hoje na sua agenda</CardTitle>
        <Link
          href="/agenda"
          className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
        >
          Abrir agenda <ArrowRight className="h-3.5 w-3.5" aria-hidden />
        </Link>
      </CardHeader>
      <CardContent className="flex-1">
        {erro ? (
          <p className="text-sm text-muted-foreground">Não deu para carregar a agenda agora.</p>
        ) : !dia ? (
          <div className="space-y-3" aria-busy>
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-3/4" />
          </div>
        ) : dia.hoje.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-6 text-center">
            <CalendarCheck2 className="h-8 w-8 text-muted-foreground" aria-hidden />
            <p className="text-sm font-medium">Nada mais na sua agenda hoje.</p>
            {dia.proxima && (
              <p className="text-sm text-muted-foreground">
                Próxima: {diaCurto(dia.proxima.inicio)} às {hora(dia.proxima.inicio)} ·{' '}
                {dia.proxima.titulo}
              </p>
            )}
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {dia.hoje.map((ev) => {
              const agoraRolando = ev.status === 'live' || Date.parse(ev.inicio) <= agora.getTime();
              return (
                <li key={ev.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                  <div className="w-12 shrink-0 tabular-nums">
                    <p className={cn('text-sm font-semibold', agoraRolando && 'text-primary')}>
                      {hora(ev.inicio)}
                    </p>
                    <p className="text-xs text-muted-foreground">{hora(ev.fim)}</p>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium" title={ev.titulo}>
                      {ev.titulo}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {agoraRolando
                        ? 'Em andamento'
                        : (ev.cliente ?? (ev.calendario === 'kickoff' ? 'No Zoom' : ' '))}
                      {agoraRolando && ev.cliente ? ` · ${ev.cliente}` : ''}
                    </p>
                  </div>
                  {podeEntrar(ev, agora) && (
                    <Button
                      size="sm"
                      className="shrink-0 gap-1.5"
                      disabled={entrando === ev.id}
                      onClick={() => void entrar(ev)}
                    >
                      {entrando === ev.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                      ) : (
                        <Video className="h-3.5 w-3.5" aria-hidden />
                      )}
                      Entrar
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
