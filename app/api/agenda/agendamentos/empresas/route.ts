import { NextRequest, NextResponse } from 'next/server';
import { buscarEmpresasParaLink } from '@/lib/agendamento/equipe';
import { gestorDeAgendamentos } from '@/lib/agendamento/rota';

export const dynamic = 'force-dynamic';

/** Busca de empresas para gerar link (ao menos 2 letras, até 20). Exige login e acesso à seção. */
export async function GET(req: NextRequest) {
  const g = await gestorDeAgendamentos();
  if (g.res) return g.res;
  try {
    return NextResponse.json({
      empresas: await buscarEmpresasParaLink(req.nextUrl.searchParams.get('q') ?? ''),
    });
  } catch {
    return new NextResponse('Falha ao buscar empresas', { status: 500 });
  }
}
