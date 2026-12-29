'use client';

import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { ETAPAS_DE_REUNIAO } from '@/lib/agenda/tipos';

/**
 * "Etapa da Financeira" ao criar a reunião (Executoria, cliente com a casa
 * Financeira ligada no Plan). Cumprir uma etapa leva a reunião ao Plan e à
 * equipe da Financeira; acompanhamento comum fica em "Nenhuma".
 */
export function CampoEtapaFinanceira({
  id,
  valor,
  onChange,
  grande = false,
}: {
  id: string;
  valor: number | null;
  onChange: (etapaId: number | null) => void;
  /** Tamanho dos campos da tela Início. */
  grande?: boolean;
}) {
  const opcoes = ETAPAS_DE_REUNIAO.filter((e) => e.casa === 'financeira');
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className={cn(grande && 'text-base')}>
        Etapa da Financeira
      </Label>
      <select
        id={id}
        value={valor ?? ''}
        onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
        className={cn(
          'w-full rounded-md border bg-background px-2',
          grande ? 'h-12 text-base' : 'h-9 text-sm',
        )}
      >
        <option value="">Nenhuma (acompanhamento)</option>
        {opcoes.map((e) => (
          <option key={e.etapaId} value={e.etapaId}>
            {e.nome}
          </option>
        ))}
      </select>
      <p className="text-xs text-muted-foreground">
        A etapa leva a reunião ao Plan e à equipe da Financeira.
      </p>
    </div>
  );
}
