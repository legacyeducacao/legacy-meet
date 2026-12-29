'use client';

import * as React from 'react';
import Link from 'next/link';
import { CalendarX2, CheckCircle2, ChevronDown, Link2, Tag, UserPlus } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Pendencias, ReuniaoSemResultado } from '@/lib/agenda/pendencias';
import type { Ancora } from './Flutuante';

const MOSTRAR = 5;

/** "qua, 23/12 · 14h" */
function quando(iso: string, tz: string): string {
  const d = new Date(iso);
  const dia = new Intl.DateTimeFormat('pt-BR', {
    timeZone: tz,
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
  })
    .format(d)
    .replace('.', '');
  const hora = new Intl.DateTimeFormat('pt-BR', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
  return `${dia} · ${hora.replace(':00', 'h').replace(':', 'h')}`;
}

/**
 * Topo da coluna da agenda: o que precisa da pessoa agora. Some quando não há
 * nada ("Tudo em dia"). versao: muda quando algo na agenda pode ter resolvido
 * uma pendência (ex.: no-show marcado).
 */
export function ParaVoceAgir({
  tz,
  versao,
  abrirReuniao,
  abertos = false,
}: {
  tz: string;
  versao: number;
  abrirReuniao: (r: ReuniaoSemResultado, ancora: Ancora) => void;
  /** Grupos já abertos (na tela Início, onde há espaço para a lista). */
  abertos?: boolean;
}) {
  const [p, setP] = React.useState<Pendencias | null>(null);

  React.useEffect(() => {
    let valendo = true;
    const carregar = () =>
      fetch('/api/agenda/pendencias')
        .then((r) => (r.ok ? (r.json() as Promise<Pendencias>) : null))
        .then((j) => valendo && j && setP(j))
        .catch(() => {});
    void carregar();
    // Voltar para a aba (ex.: depois de resolver no Acompanhamento) atualiza.
    const aoVoltar = () => document.visibilityState === 'visible' && void carregar();
    document.addEventListener('visibilitychange', aoVoltar);
    return () => {
      valendo = false;
      document.removeEventListener('visibilitychange', aoVoltar);
    };
  }, [versao]);

  if (!p) return null;
  const sem = p.semResultado;
  const links = p.links ?? 0;
  const semExecutora = p.semExecutora ?? [];
  const semEtapa = p.semEtapa ?? [];

  return (
    <section className="space-y-1" aria-labelledby="agenda-agir">
      <p
        id="agenda-agir"
        className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
      >
        Para você agir
      </p>
      {sem.length === 0 && links === 0 && semExecutora.length === 0 && semEtapa.length === 0 ? (
        <p className="flex items-center gap-2 px-2 py-1 text-sm text-muted-foreground">
          <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden /> Tudo em dia
        </p>
      ) : (
        <div className="space-y-0.5">
          <Grupo
            itens={sem}
            icone={<CalendarX2 className="h-4 w-4 shrink-0 text-amber-600" aria-hidden />}
            texto={sem.length === 1 ? 'reunião sem resultado' : 'reuniões sem resultado'}
            dica="Já passaram e ninguém entrou na sala. Se o cliente faltou, abra e marque no-show."
            resto="nos últimos 7 dias"
            tz={tz}
            abrir={abrirReuniao}
            abertoDeInicio={abertos}
          />
          <Grupo
            itens={semExecutora}
            icone={<UserPlus className="h-4 w-4 shrink-0 text-amber-600" aria-hidden />}
            texto={
              semExecutora.length === 1
                ? 'reunião da Financeira sem executora'
                : 'reuniões da Financeira sem executora'
            }
            dica="Abra a reunião e convide a executora que vai participar."
            resto="nos próximos 60 dias"
            tz={tz}
            abrir={abrirReuniao}
            abertoDeInicio={abertos}
          />
          <Grupo
            itens={semEtapa}
            icone={<Tag className="h-4 w-4 shrink-0 text-amber-600" aria-hidden />}
            texto={
              semEtapa.length === 1
                ? 'reunião de cliente ainda sem KickOff Financeiro'
                : 'reuniões de cliente ainda sem KickOff Financeiro'
            }
            dica="O cliente tem a casa Financeira e ainda não tem o KickOff marcado. Se esta reunião foi o KickOff, abra e marque a etapa: é assim que ele chega ao Plan."
            resto="nos últimos 7 dias"
            tz={tz}
            abrir={abrirReuniao}
            abertoDeInicio={abertos}
          />
          {links > 0 && (
            <Link
              href="/agenda/agendamentos?filtro=atencao&de=eu"
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted"
            >
              <Link2 className="h-4 w-4 shrink-0 text-primary" aria-hidden />
              <span className="flex-1">
                <strong className="font-semibold">{links}</strong>{' '}
                {links === 1
                  ? 'link de agendamento precisa de você'
                  : 'links de agendamento precisam de você'}
              </span>
            </Link>
          )}
        </div>
      )}
    </section>
  );
}

/** Um grupo de reuniões que abre e fecha, cada uma leva ao cartão dela na agenda. */
function Grupo({
  itens,
  icone,
  texto,
  dica,
  resto,
  tz,
  abrir,
  abertoDeInicio = false,
}: {
  itens: ReuniaoSemResultado[];
  icone: React.ReactNode;
  texto: string;
  dica: string;
  resto: string;
  tz: string;
  abrir: (r: ReuniaoSemResultado, ancora: Ancora) => void;
  abertoDeInicio?: boolean;
}) {
  const [aberto, setAberto] = React.useState(abertoDeInicio);
  if (!itens.length) return null;
  return (
    <div>
      <button
        type="button"
        onClick={() => setAberto((a) => !a)}
        aria-expanded={aberto}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted"
      >
        {icone}
        <span className="flex-1">
          <strong className="font-semibold">{itens.length}</strong> {texto}
        </span>
        <ChevronDown
          className={cn(
            'h-3.5 w-3.5 text-muted-foreground transition-transform',
            !aberto && '-rotate-90',
          )}
          aria-hidden
        />
      </button>
      {aberto && (
        <div className="mb-1 ml-6 space-y-0.5 border-l pl-2">
          <p className="px-1 py-0.5 text-[11px] leading-snug text-muted-foreground">{dica}</p>
          {itens.slice(0, MOSTRAR).map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={(e) => abrir(r, { x: e.clientX, y: e.clientY })}
              className="block w-full rounded-md px-1 py-1 text-left hover:bg-muted"
            >
              <span className="block truncate text-sm">{r.cliente ?? r.titulo}</span>
              <span className="block text-[11px] text-muted-foreground first-letter:uppercase">
                {quando(r.inicio, tz)}
              </span>
            </button>
          ))}
          {itens.length > MOSTRAR && (
            <p className="px-1 text-[11px] text-muted-foreground">
              e mais {itens.length - MOSTRAR} {resto}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
