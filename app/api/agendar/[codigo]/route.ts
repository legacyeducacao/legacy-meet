import { NextRequest } from 'next/server';
import { dependenciasPadrao } from '@/lib/agendamento/dependencias';
import { abrirAgendamento } from '@/lib/agendamento/servidor';
import { FALHA_PUBLICA, origemOuFalha, respostaPublica } from '@/lib/kickoff/respostaPublica';

export const dynamic = 'force-dynamic';

/**
 * PÚBLICA (sem login): o que a página /agendar/<código> mostra, só da empresa do
 * link, com os horários livres de quem conduz. A origem (HMAC do IP) vai ao banco
 * para o limite de tentativas.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ codigo: string }> }) {
  const { codigo } = await ctx.params;
  const o = origemOuFalha(req.headers);
  if ('falha' in o) return o.falha;
  const r = await abrirAgendamento(dependenciasPadrao(), codigo, o.origem);
  if (!r) return respostaPublica(FALHA_PUBLICA, 503);
  return respostaPublica(r);
}
