import { notFound, redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth';
import { AppShell } from '@/components/AppShell';
import { AgendamentosEquipe } from '@/components/agendamento/equipe/AgendamentosEquipe';
import { podeVerAgendamentos } from '@/lib/agendamento/rota';

export const dynamic = 'force-dynamic';

/** Seção "Agendamentos pelo link": admin, quem tem a permissão e quem conduz algum tipo. */
export default async function Page() {
  const user = await getCurrentUser();
  if (!user) redirect('/login?next=/agenda/agendamentos');
  if (!user.isStaff) redirect('/sem-acesso');
  // Quem não gere nenhum agendamento não fica sabendo que a seção existe.
  if (!(await podeVerAgendamentos(user))) notFound();
  return (
    <AppShell>
      <AgendamentosEquipe />
    </AppShell>
  );
}
