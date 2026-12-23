/**
 * Dependências reais do agendamento pelo link (banco com service_role, motor da
 * agenda e criação de reuniões de sempre). Separado de servidor.ts para os testes
 * trocarem tudo sem tocar no Supabase.
 */
import { contextoExecutor } from '@/lib/agenda/servidor';
import { criarReunioes } from '@/lib/meetingsCore';
import { createAdminSupabase } from '@/lib/supabase/admin';
import type { Dependencias } from './servidor';

export function dependenciasPadrao(): Dependencias {
  const admin = createAdminSupabase();
  return {
    rpc: async (fn, args) => {
      const { data, error } = await admin.rpc(fn, args);
      return { data, error: error ? { code: error.code, message: error.message } : null };
    },
    contexto: (hostId, de, ate) =>
      contextoExecutor(hostId, de, ate, undefined, { coAnfitriao: true }),
    pendentes: async (hostId, desde) => {
      const { data, error } = await admin
        .from('agenda_agendamento_reservas')
        .select('id, inicio, fim')
        .eq('host_id', hostId)
        .eq('status', 'ativa')
        .is('meeting_id', null)
        .is('reuniao_ligada_em', null)
        .gte('criado_em', desde.toISOString());
      if (error) throw new Error('reservas em andamento: ' + error.message);
      return ((data ?? []) as Array<{ id: string; inicio: string; fim: string }>).map((r) => ({
        id: r.id,
        inicio: new Date(r.inicio),
        fim: new Date(r.fim),
      }));
    },
    criarReunioes,
    cancelarReuniao: async (meetingId) => {
      const { error } = await admin
        .from('meetings')
        .update({ status: 'canceled' })
        .eq('id', meetingId);
      if (error) throw new Error(error.message);
    },
    agora: () => new Date(),
  };
}
