import { notFound, redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth';
import { AppShell } from '@/components/AppShell';
import { AgendamentosEquipe } from '@/components/agendamento/equipe/AgendamentosEquipe';
import { podeVerAgendamentos } from '@/lib/agendamento/rota';

export const dynamic = 'force-dynamic';

/** "Links de agendamento": toda a equipe (cada um cria o seu). */
export default async function Page() {
  const user = await getCurrentUser();
  if (!user) redirect('/login?next=/agenda/agendamentos');
  if (!user.isStaff) redirect('/sem-acesso');
  if (!(await podeVerAgendamentos(user))) notFound();
  return (
    <AppShell>
      <AgendamentosEquipe />
    </AppShell>
  );
}
