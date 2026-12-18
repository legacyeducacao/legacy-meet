'use client';

import { Lock } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';

export const AJUDA_RESTRITA =
  'Gravação, transcrição e resumo ficam só com os anfitriões e os admins. O resto do setor não vê.';

/**
 * "Reunião restrita" (qualquer setor), abaixo de Gravar/Transcrever na criação
 * da reunião. Ex.: uma 1:1. Dá para mudar depois na página da gravação.
 */
export function RestritaSwitch({
  id,
  checked,
  onChange,
}: {
  id: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <Label htmlFor={id} className="cursor-pointer font-normal" title={AJUDA_RESTRITA}>
        <span className="inline-flex items-center gap-1.5">
          <Lock className="h-3.5 w-3.5" aria-hidden />
          Reunião restrita
        </span>
        <span className="block text-xs text-muted-foreground">
          Só os anfitriões e os admins veem a gravação
        </span>
      </Label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}
