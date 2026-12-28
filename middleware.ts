import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';

// Rotas PÚBLICAS (sem login): login, sala, obrigado, e APIs usadas por convidados/CRM/worker.
// /impulsao: agendamento do kickoff pelo link do convite (o código da URL é a credencial).
// /agendar: agendamento pessoal pelo link (ex.: kickoff financeiro), mesma regra.
// /definir-senha.html: página única da Legacy que abre o link de senha do Legacy Hub.
const PUBLIC_PREFIXES = ['/login', '/rooms', '/obrigado', '/impulsao', '/agendar', '/definir-senha.html'];
const PUBLIC_API_PREFIXES = [
  '/api/connection-details', '/api/room/', '/api/meetings', '/api/record/', '/api/auth/',
  '/api/nps/context', '/api/nps/submit', '/api/telemetry',
  // Webhooks de máquinas (LiveKit e AssemblyAI) não têm sessão Supabase — cada
  // rota valida a própria assinatura/secret. Bloqueados aqui, o registro de
  // participantes, o ciclo live→ended e os markers de transcrição param.
  '/api/livekit/webhook', '/api/transcription/webhook',
  // Worker -> integração ExecScore (valida X-Execscore-Worker-Secret na rota).
  // /api/execscore/pilares NÃO entra aqui: exige o executor logado.
  '/api/execscore/transcricao-pronta', '/api/execscore/varrer',
  // Agendamento público do kickoff: valida o código do convite no banco, com limite
  // de tentativas por origem. A gestão dos convites fica em /api/agenda/kickoffs (login).
  '/api/impulsao/',
  // Agendamento pessoal pelo link: mesma regra. A gestão fica em /api/agenda/agendamentos (login).
  '/api/agendar/',
];

function isPublic(path: string) {
  if (PUBLIC_PREFIXES.some((p) => path === p || path.startsWith(p + '/') || path === '/login')) return true;
  if (path.startsWith('/api/')) return PUBLIC_API_PREFIXES.some((p) => path.startsWith(p));
  return false;
}

export async function middleware(req: NextRequest) {
  const res = NextResponse.next();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => req.cookies.getAll(),
        setAll: (toSet) => toSet.forEach(({ name, value, options }) => res.cookies.set(name, value, options)),
      },
    },
  );
  const { data: { user } } = await supabase.auth.getUser();

  const path = req.nextUrl.pathname;
  if (!isPublic(path) && !user) {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    // Preserva os cookies de sessão que o supabase escreveu em `res` (refresh token
    // rotacionado) ao redirecionar — senão a sessão pode ser perdida (padrão @supabase/ssr).
    const redirect = NextResponse.redirect(url);
    res.cookies.getAll().forEach((c) => redirect.cookies.set(c));
    return redirect;
  }
  return res;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|mp3|ico)$).*)'],
};
