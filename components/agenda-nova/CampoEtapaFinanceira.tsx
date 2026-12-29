'use client';

import { cn } from '@/lib/utils';
import { ETAPAS_DE_REUNIAO } from '@/lib/agenda/tipos';

/**
 * "Reunião da Financeira" ao criar a reunião na agenda (Executoria, cliente com
 * a casa Financeira ligada no Plan): acompanhamento ou a etapa que ela cumpre.
 * A etapa leva a reunião ao Plan e à equipe da Financeira.
 */
export function CampoEtapaFinanceira({
  valor,
  onChange,
}: {
  valor: number | null;
  onChange: (etapaId: number | null) => void;
}) {
  const opcoes: Array<{ etapaId: number | null; nome: string }> = [
    { etapaId: null, nome: 'Acompanhamento' },
    ...ETAPAS_DE_REUNIAO.filter((e) => e.casa === 'financeira').map((e) => ({
      etapaId: e.etapaId,
      // O título já diz que é da Financeira: nomes curtos cabem na criação rápida.
      nome: e.etapaId === 1 ? 'KickOff' : e.etapaId === 6 ? 'Rotinas e acordos' : e.nome,
    })),
  ];
  return (
    <fieldset className="space-y-1.5">
      <legend className="mb-1.5 text-sm font-medium">Reunião da Financeira</legend>
      <div className="flex gap-1 rounded-lg bg-muted p-1 text-sm">
        {opcoes.map((o) => {
          const ativo = valor === o.etapaId;
          return (
            <button
              key={o.etapaId ?? 'nenhuma'}
              type="button"
              aria-pressed={ativo}
              onClick={() => onChange(o.etapaId)}
              className={cn(
                'flex-auto rounded-md px-2 py-1 leading-tight',
                ativo
                  ? 'bg-background font-medium shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {o.nome}
            </button>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        KickOff e Rotinas e acordos chegam ao Plan e à equipe da Financeira.
      </p>
    </fieldset>
  );
}
