'use client';

import * as React from 'react';
import { Loader2, Plus, UserPlus, Users, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { normalizarBusca } from '@/lib/agenda/filtros';
import type { EventoDTO } from '@/lib/agenda/tipos';

type Pessoa = { id: string; name: string | null };

/**
 * Quem da equipe participa da reunião, além de quem conduz. Quem conduz (ou
 * admin) convida e tira; a pessoa convidada recebe o convite do Google Agenda e
 * passa a ver a reunião como dela. Na Financeira, a Executoria Financeira vem
 * primeiro na lista.
 */
export function EquipeDaReuniao({
  evento,
  equipe,
  financeira,
  mudar,
}: {
  evento: EventoDTO;
  equipe: Pessoa[];
  /** Ids da Executoria Financeira. */
  financeira: readonly string[];
  /** Grava a lista completa de convidados. */
  mudar: (ids: string[]) => Promise<boolean>;
}) {
  const [escolhendo, setEscolhendo] = React.useState(false);
  const [busca, setBusca] = React.useState('');
  const [salvando, setSalvando] = React.useState<string | null>(null);
  const participantes = evento.participantes ?? [];
  const podeConvidar = !!evento.podeConvidar;
  if (!participantes.length && !podeConvidar) return null;

  const daFinanceira = evento.etapa?.casa === 'financeira';
  const titulo = daFinanceira ? 'Executoras' : 'Outros anfitriões';
  const ids = participantes.map((p) => p.id);
  const q = normalizarBusca(busca);
  const candidatos = equipe.filter(
    (m) =>
      m.id !== evento.executorId &&
      !ids.includes(m.id) &&
      (!q || normalizarBusca(m.name ?? '').includes(q)),
  );
  const daCasa = candidatos.filter((m) => financeira.includes(m.id));
  const outros = candidatos.filter((m) => !financeira.includes(m.id));

  const salvar = async (novos: string[], quem: string) => {
    setSalvando(quem);
    const ok = await mudar(novos);
    setSalvando(null);
    if (ok) {
      setBusca('');
      setEscolhendo(false);
    }
  };

  const opcao = (m: Pessoa) => (
    <button
      key={m.id}
      type="button"
      disabled={!!salvando}
      onClick={() => void salvar([...ids, m.id], m.id)}
      className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-muted disabled:opacity-60"
    >
      {salvando === m.id ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : (
        <Plus className="h-3.5 w-3.5 text-muted-foreground" />
      )}
      <span className="truncate">{m.name ?? 'Sem nome'}</span>
    </button>
  );

  return (
    <div className="space-y-1.5 pl-[26px]">
      {(daFinanceira || participantes.length > 0) && (
        <p className="-ml-[26px] flex items-center gap-2.5 text-sm font-medium">
          <Users className="h-4 w-4 text-muted-foreground" />
          {titulo}
        </p>
      )}
      {daFinanceira && participantes.length === 0 && (
        <p className="text-xs text-amber-700">Nenhuma executora convidada ainda.</p>
      )}
      <ul className="space-y-0.5">
        {participantes.map((p) => (
          <li key={p.id} className="flex items-center gap-2 text-sm">
            <span className="min-w-0 flex-1 truncate">{p.nome}</span>
            {podeConvidar && (
              <button
                type="button"
                disabled={!!salvando}
                onClick={() =>
                  void salvar(
                    ids.filter((x) => x !== p.id),
                    p.id,
                  )
                }
                className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-60"
                aria-label={`Tirar ${p.nome} da reunião`}
              >
                {salvando === p.id ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <X className="h-3.5 w-3.5" />
                )}
              </button>
            )}
          </li>
        ))}
      </ul>
      {podeConvidar && !escolhendo && (
        <button
          type="button"
          onClick={() => setEscolhendo(true)}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
        >
          <UserPlus className="h-4 w-4" />{' '}
          {daFinanceira ? 'Convidar executora' : 'Convidar alguém da equipe'}
        </button>
      )}
      {podeConvidar && escolhendo && (
        <div className="space-y-1 rounded-md border p-2">
          <Input
            autoFocus
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar pessoa"
            aria-label="Buscar pessoa para convidar"
            className="h-8 text-sm"
          />
          <div className="max-h-48 overflow-y-auto">
            {daCasa.length > 0 && (
              <>
                <p className="px-2 pt-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Executoria Financeira
                </p>
                {daCasa.map(opcao)}
              </>
            )}
            {outros.length > 0 && (
              <>
                {daCasa.length > 0 && (
                  <p className="px-2 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Resto da equipe
                  </p>
                )}
                {(q ? outros : outros.slice(0, daCasa.length ? 0 : 8)).map(opcao)}
                {!q && daCasa.length > 0 && (
                  <p className="px-2 py-1 text-[11px] text-muted-foreground">
                    Busque pelo nome para ver o resto da equipe.
                  </p>
                )}
              </>
            )}
            {candidatos.length === 0 && (
              <p className="px-2 py-1 text-xs text-muted-foreground">Ninguém com esse nome.</p>
            )}
          </div>
          <div className="flex items-center justify-between">
            <p className="text-[11px] text-muted-foreground">Recebe o convite do Google Agenda.</p>
            <button
              type="button"
              onClick={() => {
                setEscolhendo(false);
                setBusca('');
              }}
              className="text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              Fechar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
