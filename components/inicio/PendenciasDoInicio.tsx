'use client';

import { useRouter } from 'next/navigation';
import { Card, CardContent } from '@/components/ui/card';
import { ParaVoceAgir } from '@/components/agenda-nova/ParaVoceAgir';

const FUSO = 'America/Sao_Paulo';

/**
 * "Para você agir" da agenda, também na tela Início: cada reunião leva à
 * agenda já com o cartão dela aberto.
 */
export function PendenciasDoInicio() {
  const router = useRouter();
  return (
    // Sem pendências carregadas (ou sem acesso à agenda), o cartão não aparece vazio.
    <Card className="py-4 lg:h-full lg:min-h-0 [&:not(:has(section))]:hidden">
      <CardContent className="px-4 lg:min-h-0 lg:overflow-y-auto">
        <ParaVoceAgir
          tz={FUSO}
          versao={0}
          abertos
          abrirReuniao={(r) =>
            router.push(`/agenda?${new URLSearchParams({ reuniao: r.id, inicio: r.inicio })}`)
          }
        />
      </CardContent>
    </Card>
  );
}
