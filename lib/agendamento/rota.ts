/** Acesso das rotas /api/agenda/agendamentos: equipe da agenda que gere algum tipo (ou admin). */
import { NextResponse } from 'next/server';
import type { CurrentUser } from '@/lib/auth';
import { usuarioAgenda } from '@/lib/agenda/rota';
import { listarTipos, type Resultado } from './equipe';
import { gerenciaAgendamentos, tiposVisiveis, type TipoDeAgendamento } from './equipeRegras';

export const PENDENTE =
  'O agendamento pelo link ainda não foi instalado no banco (integracoes/agendamento/001 pendente).';

export async function gestorDeAgendamentos(): Promise<
  | { user: CurrentUser; tipos: TipoDeAgendamento[]; res?: undefined }
  | { user?: undefined; tipos?: undefined; res: NextResponse }
> {
  const a = await usuarioAgenda();
  if (a.res) return a;
  const todos = await listarTipos();
  if (todos === null) {
    // Sem a estrutura, só quem gerencia fica sabendo do motivo.
    return {
      res: new NextResponse(gerenciaAgendamentos(a.user) ? PENDENTE : 'Não autorizado', {
        status: gerenciaAgendamentos(a.user) ? 503 : 403,
      }),
    };
  }
  // Toda a equipe entra: quem ainda não conduz nenhum cria o seu.
  return { user: a.user, tipos: tiposVisiveis(a.user, todos) };
}

/** Resultado -> resposta HTTP (erro em texto, como o resto da agenda). */
export function responder<T>(r: Resultado<T>, corpo?: (d: T) => unknown): NextResponse {
  if (!r.ok) return new NextResponse(r.message, { status: r.status });
  return NextResponse.json(corpo ? corpo(r.dados) : { ok: true, dados: r.dados });
}

/**
 * A seção existe para a pessoa? Para toda a equipe: cada um cria o seu link de
 * agendamento. Falha ao ler os tipos = não mostra (a agenda continua funcionando).
 */
export async function podeVerAgendamentos(user: CurrentUser | null): Promise<boolean> {
  if (!user?.isStaff) return false;
  if (gerenciaAgendamentos(user)) return true;
  try {
    return (await listarTipos()) !== null;
  } catch {
    return false;
  }
}
