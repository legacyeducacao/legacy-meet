'use client';

import * as React from 'react';
import { Search, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { normalizarBusca } from '@/lib/agenda/filtros';

export const MAX_AGENDAS = 29;

type Pessoa = { id: string; name: string | null };

const iniciais = (nome: string | null) =>
  (nome ?? '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');

function Bolinha({ nome, minha }: { nome: string | null; minha?: boolean }) {
  return (
    <span
      aria-hidden
      className={
        'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ' +
        (minha ? 'bg-primary text-primary-foreground' : 'bg-slate-200 text-slate-700')
      }
    >
      {iniciais(nome)}
    </span>
  );
}

/**
 * "Agendas": a própria e, só para ver, a de colegas. As reuniões de outra
 * pessoa aparecem em cinza e sem o link da sala; quem não tem "Ver a agenda da
 * equipe" vê só os horários, como "Ocupado".
 */
export function AgendasDaEquipe({
  eu,
  equipe,
  escolhidos,
  mudar,
  completa = false,
}: {
  eu: Pessoa;
  equipe: Pessoa[];
  escolhidos: string[];
  mudar: (ids: string[]) => void;
  /** Vê título, cliente e participantes das reuniões dos colegas. */
  completa?: boolean;
}) {
  const [busca, setBusca] = React.useState('');
  const porId = new Map(equipe.map((m) => [m.id, m]));
  const vistos = escolhidos.map((id) => porId.get(id)).filter((m): m is Pessoa => !!m);
  const q = normalizarBusca(busca);
  const achados = q
    ? equipe
        .filter(
          (m) =>
            m.id !== eu.id &&
            !escolhidos.includes(m.id) &&
            normalizarBusca(m.name ?? '').includes(q),
        )
        .slice(0, 6)
    : [];
  const cheio = escolhidos.length >= MAX_AGENDAS;

  return (
    <section className="space-y-1" aria-labelledby="agenda-agendas">
      <p
        id="agenda-agendas"
        className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
      >
        Agendas
      </p>
      <div className="flex items-center gap-2 px-2 py-1 text-sm">
        <Bolinha nome={eu.name} minha />
        <span className="truncate font-medium">Minha agenda</span>
      </div>
      {vistos.map((m) => (
        <div
          key={m.id}
          className="group flex items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-muted"
        >
          <Bolinha nome={m.name} />
          <span className="min-w-0 flex-1 truncate">{m.name ?? 'Sem nome'}</span>
          <button
            type="button"
            onClick={() => mudar(escolhidos.filter((x) => x !== m.id))}
            className="rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
            aria-label={`Tirar a agenda de ${m.name ?? 'esta pessoa'}`}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
      <div className="relative px-1 pt-0.5">
        <Search
          className="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder={cheio ? 'Limite de agendas abertas' : 'Ver a agenda de…'}
          disabled={cheio}
          aria-label="Buscar a agenda de alguém da equipe"
          className="h-8 pl-7 text-sm"
        />
      </div>
      {q && (
        <div className="space-y-0.5 px-1">
          {achados.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                mudar([...escolhidos, m.id]);
                setBusca('');
              }}
              className="flex w-full items-center gap-2 rounded-md px-1 py-1 text-left text-sm hover:bg-muted"
            >
              <Bolinha nome={m.name} />
              <span className="truncate">{m.name}</span>
            </button>
          ))}
          {achados.length === 0 && (
            <p className="px-1 py-1 text-xs text-muted-foreground">Ninguém com esse nome.</p>
          )}
        </div>
      )}
      {vistos.length > 0 && (
        <p className="px-2 text-[11px] leading-snug text-muted-foreground">
          {completa
            ? 'As reuniões dos outros aparecem em cinza, só para ver.'
            : 'Dos colegas, você vê só os horários ocupados.'}
        </p>
      )}
    </section>
  );
}
