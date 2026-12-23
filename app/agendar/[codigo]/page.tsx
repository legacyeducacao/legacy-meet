import type { Metadata } from 'next';
import { AgendamentoPessoal } from '@/components/agendamento/AgendamentoPessoal';

export const dynamic = 'force-dynamic';

/** Link individual: não aparece em buscador nem passa o endereço adiante. */
export const metadata: Metadata = {
  title: 'Agendar reunião · Legacy Executoria',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

/**
 * PÚBLICA (sem login): /agendar/<código do link>. A empresa e quem conduz vêm do
 * link, no servidor; esta página só repassa o código para /api/agendar.
 */
export default async function Page(ctx: { params: Promise<{ codigo: string }> }) {
  const { codigo } = await ctx.params;
  // `key`: trocar de link não herda escolha nem dados digitados do anterior.
  return <AgendamentoPessoal key={codigo} codigo={codigo} />;
}
