import { NextRequest, NextResponse } from 'next/server';
import { corpo } from '@/lib/agenda/rota';
import { acaoNoLink, cancelarAgendamento, painelDoTipo } from '@/lib/agendamento/equipe';
import { gestorDeAgendamentos, responder } from '@/lib/agendamento/rota';
import { gerenciaAgendamentos } from '@/lib/agendamento/equipeRegras';
import { enderecoPublico } from '@/lib/kickoff/enderecoPublico';
import { listTeamMembers } from '@/lib/meetingHosts';

export const dynamic = 'force-dynamic';

/**
 * Sem ?tipo: os tipos que a pessoa gere e o endereço oficial dos links.
 * Com ?tipo=<id>: as empresas do tipo com a situação de cada uma
 * (&incluir=<id>,<id> acrescenta empresas fora da carteira).
 */
export async function GET(req: NextRequest) {
  const g = await gestorDeAgendamentos();
  if (g.res) return g.res;
  const tipo = req.nextUrl.searchParams.get('tipo');
  if (!tipo) {
    const e = enderecoPublico();
    const gerencia = gerenciaAgendamentos(g.user);
    return NextResponse.json({
      tipos: g.tipos,
      // Toda a equipe cria o seu; quem gerencia escolhe quem conduz e liga à casa.
      podeCriarTipo: true,
      gerencia,
      meId: g.user.id,
      equipe: gerencia ? (await listTeamMembers()).map((m) => ({ id: m.id, nome: m.name })) : [],
      endereco: e.ok ? { ok: true, base: e.base } : { ok: false, motivo: e.motivo },
    });
  }
  const incluir = (req.nextUrl.searchParams.get('incluir') ?? '').split(',').filter(Boolean);
  return responder(await painelDoTipo(g.user, tipo, incluir), (d) => d);
}

/**
 * { acao: 'gerar' | 'reemitir' | 'revogar', tipoId, tenantId, motivo? }
 * { acao: 'cancelar', reservaId, motivo, origem? }  cancela a reserva e a reunião.
 * O usuário vem da sessão; o banco confere de novo se ele pode.
 */
export async function POST(req: NextRequest) {
  const g = await gestorDeAgendamentos();
  if (g.res) return g.res;
  const b = await corpo<{
    acao?: string;
    tipoId?: unknown;
    tenantId?: unknown;
    reservaId?: unknown;
    motivo?: unknown;
    origem?: unknown;
  }>(req);
  switch (b.acao) {
    case 'gerar':
    case 'reemitir':
    case 'revogar':
      return responder(await acaoNoLink(g.user, b.acao, b.tipoId, b.tenantId, b.motivo), (d) => ({
        ok: true,
        ...d,
      }));
    case 'cancelar':
      return responder(await cancelarAgendamento(g.user, b.reservaId, b.motivo, b.origem), (d) => ({
        ok: true,
        ...d,
      }));
    default:
      return new NextResponse('Ação inválida', { status: 400 });
  }
}
