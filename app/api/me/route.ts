import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { podeUsarAgendaNova } from '@/lib/agenda/servidor';
import { ehDaFinanceira } from '@/lib/agenda/financeira';

export const dynamic = 'force-dynamic';

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ user: null });
  return NextResponse.json({
    user: {
      id: user.id,
      name: user.name,
      isStaff: user.isStaff,
      isAdmin: user.isAdmin,
      sector: user.sector,
      agendaNova: await podeUsarAgendaNova(user),
      // Executoria Financeira: a tela sugere a etapa da Financeira ao criar reunião.
      daFinanceira: user.isStaff ? await ehDaFinanceira(user.id).catch(() => false) : false,
    },
  });
}
