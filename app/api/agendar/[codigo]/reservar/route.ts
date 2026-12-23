import { NextRequest } from 'next/server';
import { dependenciasPadrao } from '@/lib/agendamento/dependencias';
import { reservarPeloLink } from '@/lib/agendamento/servidor';
import { FALHA_PUBLICA, origemOuFalha, respostaPublica } from '@/lib/kickoff/respostaPublica';

export const dynamic = 'force-dynamic';

/**
 * PÚBLICA (sem login): reserva o horário escolhido e cria a reunião no Meet.
 * Corpo: { inicio, nome, email, telefone }. A empresa sai do link, no banco;
 * qualquer empresa ou tenant no corpo é ignorado.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ codigo: string }> }) {
  const { codigo } = await ctx.params;
  const o = origemOuFalha(req.headers);
  if ('falha' in o) return o.falha;
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const r = await reservarPeloLink(dependenciasPadrao(), codigo, o.origem, {
    inicio: b.inicio,
    nome: b.nome,
    email: b.email,
    telefone: b.telefone,
  });
  if (!r) return respostaPublica(FALHA_PUBLICA, 503);
  return respostaPublica(r);
}
