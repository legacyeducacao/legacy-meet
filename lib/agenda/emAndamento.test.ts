import { describe, expect, it } from 'vitest';
import { editavelEmAndamento } from './regras';
import { reuniaoParaEvento } from './servidor';

const AGORA = Date.parse('2026-11-30T11:16:00.000Z');

describe('reunião em andamento: editar título e término (LGC-000091)', () => {
  it('em andamento há minutos: editável', () => {
    expect(editavelEmAndamento('live', '2026-11-30T11:12:34.910Z', AGORA)).toBe(true);
  });

  it('presa em andamento há mais de 12 h: não', () => {
    expect(editavelEmAndamento('live', '2026-08-06T21:21:36.718Z', AGORA)).toBe(false);
  });

  it('outros status não entram por aqui', () => {
    for (const s of ['scheduled', 'ended', 'canceled', 'no_show', null]) {
      expect(editavelEmAndamento(s, '2026-11-30T11:12:34.910Z', AGORA)).toBe(false);
    }
  });

  it('o cartão da agenda mostra Editar para o anfitrião, não para os outros', () => {
    const linha = {
      id: 'm1',
      title: 'Executoria Extra',
      host_id: 'celso',
      status: 'live' as const,
      scheduled_start_at: new Date(Date.now() - 4 * 60_000).toISOString(),
      scheduled_end_at: new Date(Date.now() + 56 * 60_000).toISOString(),
      room_name: 'meet_x',
      recording_enabled: true,
      auto_transcribe: true,
      recurrence_parent_id: null,
      tenant_id: 't1',
      users: { name: 'Celso' },
      client_tenants: { name: 'Atual Center peças', produto: null },
      meet_meeting_sector: { sector: 'executoria', onboarding: false },
      meet_meeting_hosts: [],
    };
    const anfitriao = reuniaoParaEvento(linha, { id: 'celso', isAdmin: false } as never);
    expect(anfitriao).toMatchObject({ podeEditar: false, podeEditarEmAndamento: true });
    const outro = reuniaoParaEvento(linha, { id: 'outro', isAdmin: false } as never);
    expect(outro.podeEditarEmAndamento).toBe(false);
  });
});
