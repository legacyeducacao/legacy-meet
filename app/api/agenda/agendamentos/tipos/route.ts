import { NextRequest } from 'next/server';
import { corpo } from '@/lib/agenda/rota';
import { criarTipo, salvarTipo } from '@/lib/agendamento/equipe';
import { gestorDeAgendamentos, responder } from '@/lib/agendamento/rota';

export const dynamic = 'force-dynamic';

/** Cria um tipo de agendamento (só admin). */
export async function POST(req: NextRequest) {
  const g = await gestorDeAgendamentos();
  if (g.res) return g.res;
  return responder(await criarTipo(g.user, await corpo<Record<string, unknown>>(req)), (tipo) => ({
    ok: true,
    tipo,
  }));
}

/** { id, ...campos }: muda a configuração (quem conduz e "uma vez por empresa": só admin). */
export async function PATCH(req: NextRequest) {
  const g = await gestorDeAgendamentos();
  if (g.res) return g.res;
  const { id, ...resto } = await corpo<Record<string, unknown>>(req);
  return responder(await salvarTipo(g.user, id, resto), (tipo) => ({ ok: true, tipo }));
}
