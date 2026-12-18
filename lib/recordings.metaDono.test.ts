import { describe, expect, it } from 'vitest';
import { metaComDonoDoBanco, type RoomOwner } from './recordings';

const dono: RoomOwner = {
  roomName: 'meet_abc',
  meetingId: 'm-1',
  hostId: '7d1c2a40-1111-4222-8333-444455556666',
  hostName: 'Executor de Exemplo',
  sector: 'executoria',
  title: 'Reunião de Exemplo',
  clientName: 'Padaria Exemplo',
  noShow: false,
  coHostIds: [],
  restrita: false,
};

describe('metaComDonoDoBanco (Transcrever novamente)', () => {
  it('gravação antiga, sem anfitrião no meta: recebe anfitrião, cliente e setor do banco', () => {
    const meta = metaComDonoDoBanco({ title: 'meet_abc', host: 'Nome Digitado', participants: ['A'] }, dono);
    expect(meta).toEqual({
      title: 'Reunião de Exemplo',
      host: 'Nome Digitado',
      participants: ['A'],
      hostId: dono.hostId,
      hostName: 'Executor de Exemplo',
      client: 'Padaria Exemplo',
      sector: 'executoria',
    });
  });

  it('o que o banco não tem fica como estava no meta', () => {
    const meta = metaComDonoDoBanco(
      { title: 'Título do meta', hostId: 'id-antigo', hostName: 'Nome antigo', client: 'Cliente do meta', sector: 'comercial' },
      { ...dono, hostId: null, hostName: null, title: null, clientName: null, sector: null },
    );
    expect(meta).toMatchObject({
      title: 'Título do meta',
      hostId: 'id-antigo',
      hostName: 'Nome antigo',
      client: 'Cliente do meta',
      sector: 'comercial',
    });
  });
});
