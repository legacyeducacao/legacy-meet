import { NextRequest, NextResponse } from 'next/server';
import { corpo } from '@/lib/agenda/rota';
import {
  acaoNoLink,
  acompanhamento,
  cancelarAgendamento,
  historiaDaEmpresa,
  painelDoTipo,
} from '@/lib/agendamento/equipe';
import { gestorDeAgendamentos, responder } from '@/lib/agendamento/rota';
import { gerenciaAgendamentos } from '@/lib/agendamento/equipeRegras';
import { enderecoPublico } from '@/lib/kickoff/enderecoPublico';
import { listTeamMembers } from '@/lib/meetingHosts';
import { podeGerenciarKickoff } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/**
 * Sem ?tipo: o catálogo de tipos de reunião e o endereço oficial dos links.
 * Com ?tipo=<id>: as empresas do tipo com a situação de cada uma
 * (&incluir=<id>,<id> acrescenta empresas fora da carteira; &de=<pessoa>, para
 * quem gerencia, troca a carteira).
 */
export async function GET(req: NextRequest) {
  const g = await gestorDeAgendamentos();
  if (g.res) return g.res;
  const q = req.nextUrl.searchParams;
  // ?acompanhar=1[&de=<pessoa>]: empresas com link ou agendamento, de todos os tipos.
  if (q.get('acompanhar'))
    return responder(await acompanhamento(g.user, q.get('de')), (empresas) => ({ empresas }));
  // ?historia=1&tipo=<id>&tenant=<id>: o que aconteceu com a empresa.
  if (q.get('historia'))
    return responder(
      await historiaDaEmpresa(g.user, q.get('tipo'), q.get('tenant')),
      (eventos) => ({
        eventos,
      }),
    );
  const tipo = q.get('tipo');
  if (!tipo) {
    const e = enderecoPublico();
    const gerencia = gerenciaAgendamentos(g.user);
    return NextResponse.json({
      tipos: g.tipos,
      // O catálogo é de quem gerencia; o link, de quem gera.
      podeCriarTipo: gerencia,
      gerencia,
      // KickOff Impulsão: convite para as sessões em grupo (Zoom), no mesmo modal.
      podeKickoff: podeGerenciarKickoff(g.user),
      meId: g.user.id,
      equipe: gerencia ? (await listTeamMembers()).map((m) => ({ id: m.id, nome: m.name })) : [],
      endereco: e.ok ? { ok: true, base: e.base } : { ok: false, motivo: e.motivo },
    });
  }
  const incluir = (req.nextUrl.searchParams.get('incluir') ?? '').split(',').filter(Boolean);
  return responder(
    await painelDoTipo(g.user, tipo, incluir, req.nextUrl.searchParams.get('de')),
    (d) => d,
  );
}

/**
 * { acao: 'gerar' | 'reemitir' | 'revogar', tipoId, tenantId, motivo?, hostId? }
 * hostId (só em gerar): quem conduz; sem ele, quem gera.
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
    hostId?: unknown;
    reservaId?: unknown;
    motivo?: unknown;
    origem?: unknown;
  }>(req);
  switch (b.acao) {
    case 'gerar':
    case 'reemitir':
    case 'revogar':
      return responder(
        await acaoNoLink(g.user, b.acao, b.tipoId, b.tenantId, b.motivo, b.hostId),
        (d) => ({
          ok: true,
          ...d,
        }),
      );
    case 'cancelar':
      return responder(await cancelarAgendamento(g.user, b.reservaId, b.motivo, b.origem), (d) => ({
        ok: true,
        ...d,
      }));
    default:
      return new NextResponse('Ação inválida', { status: 400 });
  }
}
