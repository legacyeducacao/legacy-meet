'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, Loader2, Video } from 'lucide-react';
import { toast } from '@/components/ui/custom-toast';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import type { EventoDTO } from '@/lib/agenda/tipos';
import { podeEntrar, semana } from '@/lib/inicio/hoje';

const FUSO = 'America/Sao_Paulo';
const DIAS = 7;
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
/** "2026-12-31" → "qui, 31/12" (meio-dia: sem escorregar de dia no fuso). */
const diaCurto = (ymd: string) =>
  new Intl.DateTimeFormat('pt-BR', {
    timeZone: FUSO,
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
  })
    .format(new Date(`${ymd}T15:00:00Z`))
    .replace('.', '');

/**
 * Quantas colunas cabem: 4 no notebook, 5 em tela média, 7 em monitor grande.
 * No celular, uma embaixo da outra, só hoje e os dias que têm reunião.
 */
function classeDaColuna(k: number, vazio: boolean): string {
  const celular = k > 0 && vazio ? 'hidden' : 'flex';
  if (k < 4) return cn(celular, 'lg:flex');
  if (k < 5) return cn(celular, 'lg:hidden xl:flex');
  return cn(celular, 'lg:hidden 2xl:flex');
}

/**
 * Parte de baixo da tela Início: a semana, uma coluna por dia, ocupando o
 * espaço que sobra (cada coluna rola por dentro). Entrar nas reuniões de hoje
 * que estão começando; clicar numa reunião abre o cartão dela na agenda.
 * Quem não usa a agenda (sem acesso): some e avisa a página.
 */
export function SemanaNaAgenda({ aoFicarIndisponivel }: { aoFicarIndisponivel?: () => void }) {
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
    const ate = new Date(inicio.getTime() + (DIAS + 1) * 86_400_000);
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
    // O botão Entrar aparece 15 minutos antes: o relógio anda sozinho.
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
      toast.error('Não foi possível entrar', {
        description: res
          ? (await res.text().catch(() => '')) || undefined
          : 'Sem conexão. Tente de novo.',
      });
      return;
    }
    const qs = new URLSearchParams({ rec: ev.gravar ? '1' : '0', tx: ev.transcrever ? '1' : '0' });
    router.push(`/rooms/${ev.roomName}?${qs}`);
  };
  const abrir = (ev: EventoDTO) =>
    router.push(`/agenda?${new URLSearchParams({ reuniao: ev.id, inicio: ev.inicio })}`);

  if (semAcesso) return null;
  // Só as da pessoa: a agenda também traz reuniões de colegas que ela acompanha.
  const colunas = eventos
    ? semana(
        eventos.filter((e) => e.minha),
        agora,
        diaDe,
        DIAS,
      )
    : null;

  return (
    <Card className="flex flex-col gap-3 p-4 lg:h-full lg:min-h-0">
      <div className="flex items-center justify-between gap-3 px-1">
        <h2 className="font-semibold leading-none">Sua semana</h2>
        <Link
          href="/agenda"
          className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
        >
          Abrir agenda <ArrowRight className="h-3.5 w-3.5" aria-hidden />
        </Link>
      </div>
      {erro ? (
        <p className="px-1 text-sm text-muted-foreground">Não deu para carregar a agenda agora.</p>
      ) : (
        <div className="grid gap-3 lg:min-h-0 lg:flex-1 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-7">
          {(colunas ?? Array.from({ length: DIAS }, () => null)).map((col, k) => (
            <section
              key={col?.dia ?? k}
              aria-label={col ? (k === 0 ? 'Hoje' : diaCurto(col.dia)) : undefined}
              className={cn(
                'min-h-0 flex-col gap-2 rounded-lg bg-muted/40 p-2',
                classeDaColuna(k, !!col && col.eventos.length === 0),
              )}
            >
              <p
                className={cn(
                  'flex items-baseline justify-between px-1 text-xs font-semibold uppercase tracking-wide',
                  k === 0 ? 'text-primary' : 'text-muted-foreground',
                )}
              >
                {k === 0 ? 'Hoje' : k === 1 ? 'Amanhã' : col ? diaCurto(col.dia) : ''}
                {col && col.eventos.length > 0 && (
                  <span className="font-medium normal-case tracking-normal">
                    {col.eventos.length}
                  </span>
                )}
              </p>
              {!col ? (
                <div className="space-y-2">
                  <Skeleton className="h-14 w-full" />
                  <Skeleton className="h-14 w-full" />
                </div>
              ) : col.eventos.length === 0 ? (
                <p className="px-1 text-xs text-muted-foreground">
                  {k === 0 ? 'Nada mais hoje.' : 'Livre'}
                </p>
              ) : (
                <ul className="space-y-1.5 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
                  {col.eventos.map((ev) => (
                    <Reuniao
                      key={ev.id}
                      ev={ev}
                      agora={agora}
                      abrir={() => abrir(ev)}
                      entrando={entrando === ev.id}
                      entrar={
                        k === 0 && ev.anfitria && podeEntrar(ev, agora)
                          ? () => void entrar(ev)
                          : undefined
                      }
                    />
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}
    </Card>
  );
}

function Reuniao({
  ev,
  agora,
  abrir,
  entrar,
  entrando,
}: {
  ev: EventoDTO;
  agora: Date;
  abrir: () => void;
  entrar?: () => void;
  entrando?: boolean;
}) {
  const rolando = ev.status === 'live' || Date.parse(ev.inicio) <= agora.getTime();
  return (
    <li
      className={cn(
        'rounded-md border-l-2 bg-card shadow-xs',
        rolando ? 'border-primary' : 'border-primary/30',
      )}
    >
      <button
        type="button"
        onClick={abrir}
        className="block w-full rounded-md px-2.5 py-1.5 text-left hover:bg-muted/60"
      >
        <span className="flex items-center gap-1.5 text-xs tabular-nums text-muted-foreground">
          <span className={cn('font-semibold', rolando ? 'text-primary' : 'text-foreground')}>
            {hora(ev.inicio)}
          </span>
          – {hora(ev.fim)}
          {rolando && <span className="ml-auto font-medium text-primary">Agora</span>}
        </span>
        <span className="block truncate text-sm font-medium leading-snug" title={ev.titulo}>
          {ev.titulo}
        </span>
        {ev.cliente && (
          <span className="block truncate text-xs text-muted-foreground">{ev.cliente}</span>
        )}
      </button>
      {entrar && (
        <div className="px-2.5 pb-2">
          <Button size="sm" className="h-7 w-full gap-1.5" disabled={entrando} onClick={entrar}>
            {entrando ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <Video className="h-3.5 w-3.5" aria-hidden />
            )}
            Entrar
          </Button>
        </div>
      )}
    </li>
  );
}
