import { describe, expect, it, vi } from 'vitest';
import type { ContextoAgenda } from '@/lib/agenda-engine';
import type { CriarReunioesInput, CriarReunioesResult } from '@/lib/meetingsCore';
import { abrirAgendamento, reservarPeloLink, type Dependencias } from './servidor';

// O servidor do agendamento pelo link com banco, motor e criação de reunião
// simulados: o que ele pede ao banco, o que confere antes e o que devolve ao
// visitante. As regras do banco estão em banco.test.ts.
const CODIGO = 'abcdefghjkmn';
const HOST = '1b000000-0000-4000-8000-000000000001';
const TENANT = '0f000000-0000-4000-8000-000000000001';
const RESERVA = '5b000000-0000-4000-8000-000000000001';
const MEETING = '6b000000-0000-4000-8000-000000000001';
// Segunda, 4/1/2027, 9h em São Paulo.
const AGORA = new Date('2027-01-04T12:00:00Z');
const TERCA_930 = '2027-01-05T12:30:00.000Z';
const FOTO = 'https://abcdefgh.supabase.co/storage/v1/object/public/avatars/d.jpg';

const INTERNO = {
  tipo_id: 't',
  tenant_id: TENANT,
  host_id: HOST,
  duracao_min: 60,
  passo_min: 30,
  antecedencia_horas: 12,
  horizonte_dias: 30,
  faixa_inicio: null,
  faixa_fim: null,
};
const pagina = (extra: Record<string, unknown> = {}) => ({
  status: 'ok',
  empresa: { nome: 'Padaria Boa' },
  tipo: { nome: 'Kickoff Financeiro', duracao_min: 60 },
  anfitriao: { nome: 'Danielle', foto: FOTO },
  situacao: 'disponivel',
  reserva: null,
  interno: INTERNO,
  ...extra,
});
const RESERVA_PUBLICA = {
  data: '2027-01-05',
  inicio: '09:30',
  fim: '10:30',
  starts_at: TERCA_930,
  participante: 'Maria',
  situacao: 'agendado',
  link_sala: null,
  anfitriao: { nome: 'Danielle', foto: FOTO },
};
const CRIAR = {
  reserva_id: RESERVA,
  tenant_id: TENANT,
  host_id: HOST,
  host_email: 'danielle@legacy.com.br',
  inicio: TERCA_930,
  fim: '2027-01-05T13:30:00.000Z',
  titulo: 'Kickoff Financeiro · Padaria Boa',
  gravar: true,
  transcrever: true,
  onboarding: true,
  participante_email: 'maria@padaria.com.br',
  participante_nome: 'Maria',
};

function ctx(): ContextoAgenda {
  return {
    fuso: 'America/Sao_Paulo',
    expediente: [1, 2, 3, 4, 5].map((d) => ({ diaSemana: d, inicio: '09:30', fim: '17:00' })),
    bloqueios: [],
    eventos: [],
    feriados: [],
    regras: { bufferMin: 20 },
  };
}

type Chamada = { fn: string; args: Record<string, unknown> };
function montar(
  respostas: Record<string, unknown | ((args: Record<string, unknown>) => unknown)>,
  opts: { criar?: CriarReunioesResult; erroEm?: string } = {},
) {
  const chamadas: Chamada[] = [];
  const criadas: CriarReunioesInput[] = [];
  const canceladas: string[] = [];
  const d: Dependencias = {
    rpc: async (fn, args) => {
      chamadas.push({ fn, args });
      if (opts.erroEm === fn) return { data: null, error: { code: '22023', message: 'falhou' } };
      const r = respostas[fn];
      return {
        data:
          typeof r === 'function'
            ? (r as (a: Record<string, unknown>) => unknown)(args)
            : (r ?? null),
        error: null,
      };
    },
    contexto: async () => ctx(),
    pendentes: async () => [],
    criarReunioes: async (i) => {
      criadas.push(i);
      return opts.criar ?? { ok: true, ids: [MEETING], roomNames: ['meet_x'] };
    },
    cancelarReuniao: async (id) => {
      canceladas.push(id);
    },
    agora: () => AGORA,
  };
  return { d, chamadas, criadas, canceladas };
}

describe('abrir o link', () => {
  it('código fora do formato não vai ao banco', async () => {
    const m = montar({});
    for (const c of ['curto', '../../x', 'abcdefghjkm0', null])
      expect(await abrirAgendamento(m.d, c, 'ip:a')).toEqual({ status: 'convite_invalido' });
    expect(m.chamadas).toEqual([]);
  });

  it('normaliza o código e repassa a recusa do banco', async () => {
    const m = montar({ agenda_agendamento_publico_convite: { status: 'convite_revogado' } });
    expect(await abrirAgendamento(m.d, ' ABCDEFGHJKMN ', 'ip:a')).toEqual({
      status: 'convite_revogado',
    });
    expect(m.chamadas[0]).toEqual({
      fn: 'agenda_agendamento_publico_convite',
      args: { p_codigo: CODIGO, p_origem: 'ip:a' },
    });
  });

  it('conta a abertura antes de responder; erro do banco vai ao log e a página abre', async () => {
    const m = montar({ agenda_agendamento_publico_convite: pagina() });
    await abrirAgendamento(m.d, CODIGO, 'ip:a');
    expect(m.chamadas.filter((c) => c.fn === 'agenda_agendamento_registrar_abertura')).toEqual([
      { fn: 'agenda_agendamento_registrar_abertura', args: { p_codigo: CODIGO } },
    ]);

    const semContar = montar({ agenda_agendamento_publico_convite: pagina() });
    await abrirAgendamento(semContar.d, CODIGO, 'ip:a', { contarAbertura: false });
    expect(semContar.chamadas.some((c) => c.fn === 'agenda_agendamento_registrar_abertura')).toBe(
      false,
    );

    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const comErro = montar(
      { agenda_agendamento_publico_convite: pagina() },
      { erroEm: 'agenda_agendamento_registrar_abertura' },
    );
    expect(await abrirAgendamento(comErro.d, CODIGO, 'ip:a')).toMatchObject({ status: 'ok' });
    expect(log).toHaveBeenCalledWith('[agendamento] falha ao registrar a abertura:', 'falhou');
    log.mockRestore();
  });

  it('em "disponivel" devolve os horários livres, sem nada do "interno"', async () => {
    const m = montar({ agenda_agendamento_publico_convite: pagina() });
    const r = await abrirAgendamento(m.d, CODIGO, 'ip:a');
    expect(r).toMatchObject({
      status: 'ok',
      empresa: { nome: 'Padaria Boa' },
      situacao: 'disponivel',
      tipo: { duracao_min: 60 },
    });
    if (!r || r.status !== 'ok') throw new Error('esperava ok');
    expect(r.horarios[0]).toEqual({
      id: TERCA_930,
      data: '2027-01-05',
      inicio: '09:30',
      fim: '10:30',
      starts_at: TERCA_930,
      vagas: 1,
      anfitriao: { nome: 'Danielle', foto: FOTO },
    });
    expect(JSON.stringify(r)).not.toContain(TENANT);
    expect(JSON.stringify(r)).not.toContain(HOST);
    expect(r).not.toHaveProperty('interno');
  });

  it('com reunião marcada não calcula horários', async () => {
    const m = montar({
      agenda_agendamento_publico_convite: pagina({
        situacao: 'agendado',
        reserva: RESERVA_PUBLICA,
      }),
    });
    m.d.contexto = async () => {
      throw new Error('não devia calcular');
    };
    const r = await abrirAgendamento(m.d, CODIGO, 'ip:a');
    expect(r).toMatchObject({
      status: 'ok',
      situacao: 'agendado',
      horarios: [],
      reserva: { inicio: '09:30', situacao: 'agendado' },
    });
  });

  it('falha do banco ou do cálculo: null (a rota responde 503)', async () => {
    expect(
      await abrirAgendamento(
        montar({}, { erroEm: 'agenda_agendamento_publico_convite' }).d,
        CODIGO,
        'ip:a',
      ),
    ).toBeNull();
    const m = montar({ agenda_agendamento_publico_convite: pagina() });
    m.d.contexto = async () => {
      throw new Error('fora do ar');
    };
    expect(await abrirAgendamento(m.d, CODIGO, 'ip:a')).toBeNull();
  });
});

describe('reservar pelo link', () => {
  const corpo = { inicio: TERCA_930, nome: 'Maria', email: 'maria@padaria.com.br', telefone: null };
  const okDoBanco = { status: 'ok', reserva_id: RESERVA, reserva: RESERVA_PUBLICA, criar: CRIAR };

  it('reserva, cria a reunião pelo caminho de sempre e liga', async () => {
    const m = montar({
      agenda_agendamento_publico_convite: pagina(),
      agenda_agendamento_publico_reservar: okDoBanco,
      agenda_agendamento_ligar_reuniao: { status: 'ok' },
      _agenda_agendamento_publico_reserva: {
        ...RESERVA_PUBLICA,
        link_sala: 'https://meet.legacyexecutoria.com.br/rooms/meet_x',
      },
    });
    const r = await reservarPeloLink(m.d, CODIGO, 'ip:a', {
      ...corpo,
      tenantId: 'outra',
    } as typeof corpo);
    expect(r).toMatchObject({
      status: 'ok',
      reserva: { link_sala: 'https://meet.legacyexecutoria.com.br/rooms/meet_x' },
    });
    const reservar = m.chamadas.find((c) => c.fn === 'agenda_agendamento_publico_reservar')!;
    // O intervalo vem das regras de quem conduz; a empresa não vai no pedido.
    expect(reservar.args).toEqual({
      p_codigo: CODIGO,
      p_inicio: TERCA_930,
      p_nome: 'Maria',
      p_email: 'maria@padaria.com.br',
      p_telefone: null,
      p_buffer_min: 20,
      p_origem: 'ip:a',
    });
    expect(m.criadas).toHaveLength(1);
    expect(m.criadas[0]).toMatchObject({
      hostId: HOST,
      hostEmail: 'danielle@legacy.com.br',
      sector: 'executoria',
      tenantId: TENANT,
      title: 'Kickoff Financeiro · Padaria Boa',
      record: true,
      transcribe: true,
      onboarding: true,
      guestEmails: ['maria@padaria.com.br'],
      recurrenceRule: null,
    });
    expect(m.criadas[0].ocorrencias[0].inicio.toISOString()).toBe(TERCA_930);
    expect(m.criadas[0]).not.toHaveProperty('googleAgenda'); // convite do Google: padrão (sim)
    expect(m.chamadas.find((c) => c.fn === 'agenda_agendamento_ligar_reuniao')!.args).toEqual({
      p_reserva_id: RESERVA,
      p_meeting_id: MEETING,
    });
  });

  it('horário fora dos oferecidos: recusa sem ir à reserva do banco', async () => {
    const m = montar({ agenda_agendamento_publico_convite: pagina() });
    for (const inicio of ['2027-01-05T12:45:00Z', '2027-01-04T15:00:00Z', 'ontem', undefined]) {
      expect(await reservarPeloLink(m.d, CODIGO, 'ip:a', { ...corpo, inicio })).toEqual({
        status: 'horario_indisponivel',
      });
    }
    expect(m.chamadas.some((c) => c.fn === 'agenda_agendamento_publico_reservar')).toBe(false);
  });

  it('falha ao criar a reunião: a reserva cai e a rota responde 503', async () => {
    const m = montar(
      {
        agenda_agendamento_publico_convite: pagina(),
        agenda_agendamento_publico_reservar: okDoBanco,
      },
      { criar: { ok: false, status: 500, message: 'Falha ao agendar: x' } },
    );
    expect(await reservarPeloLink(m.d, CODIGO, 'ip:a', corpo)).toBeNull();
    expect(m.chamadas.find((c) => c.fn === 'agenda_agendamento_reserva_falhou')!.args).toEqual({
      p_reserva_id: RESERVA,
      p_motivo: 'Falha ao agendar: x',
    });
  });

  it('reunião criada mas não ligada: cancela a reunião e desfaz a reserva', async () => {
    const m = montar(
      {
        agenda_agendamento_publico_convite: pagina(),
        agenda_agendamento_publico_reservar: okDoBanco,
      },
      { erroEm: 'agenda_agendamento_ligar_reuniao' },
    );
    expect(await reservarPeloLink(m.d, CODIGO, 'ip:a', corpo)).toBeNull();
    expect(m.canceladas).toEqual([MEETING]);
    expect(m.chamadas.some((c) => c.fn === 'agenda_agendamento_reserva_falhou')).toBe(true);
  });

  it('pedido repetido (sem "criar") não cria outra reunião', async () => {
    const m = montar({
      agenda_agendamento_publico_convite: pagina({
        situacao: 'agendado',
        reserva: RESERVA_PUBLICA,
      }),
      agenda_agendamento_publico_reservar: {
        status: 'ok',
        reserva_id: RESERVA,
        reserva: RESERVA_PUBLICA,
        criar: null,
      },
    });
    m.d.contexto = async () => {
      throw new Error('repetição não confere de novo');
    };
    expect(await reservarPeloLink(m.d, CODIGO, 'ip:a', corpo)).toMatchObject({
      status: 'ok',
      reserva: { inicio: '09:30' },
    });
    expect(m.criadas).toEqual([]);
  });

  it('página em "agendado" e outro horário: confere no motor mesmo assim', async () => {
    // Domingo, 3h em São Paulo: alinhado ao passo e dentro da janela, fora do expediente.
    const domingo = '2027-01-10T06:00:00.000Z';
    const marcada = montar({
      agenda_agendamento_publico_convite: pagina({
        situacao: 'agendado',
        reserva: RESERVA_PUBLICA,
      }),
    });
    expect(
      await reservarPeloLink(marcada.d, CODIGO, 'ip:a', { ...corpo, inicio: domingo }),
    ).toEqual({ status: 'ja_agendado', reserva: expect.objectContaining({ inicio: '09:30' }) });
    // A reserva caiu entre a leitura e o pedido (sem reserva para mostrar).
    const caiu = montar({ agenda_agendamento_publico_convite: pagina({ situacao: 'agendado' }) });
    expect(await reservarPeloLink(caiu.d, CODIGO, 'ip:a', { ...corpo, inicio: domingo })).toEqual({
      status: 'horario_indisponivel',
    });
    for (const m of [marcada, caiu])
      expect(m.chamadas.some((c) => c.fn === 'agenda_agendamento_publico_reservar')).toBe(false);
  });

  it('já realizado não chega ao banco de reservas; recusas e dados inválidos passam adiante', async () => {
    const feita = montar({ agenda_agendamento_publico_convite: pagina({ situacao: 'realizado' }) });
    expect(await reservarPeloLink(feita.d, CODIGO, 'ip:a', corpo)).toEqual({
      status: 'ja_realizado',
    });
    expect(feita.chamadas).toHaveLength(1);

    const exp = montar({ agenda_agendamento_publico_convite: { status: 'convite_expirado' } });
    expect(await reservarPeloLink(exp.d, CODIGO, 'ip:a', corpo)).toEqual({
      status: 'convite_expirado',
    });

    const dados = montar({
      agenda_agendamento_publico_convite: pagina(),
      agenda_agendamento_publico_reservar: {
        status: 'dados_invalidos',
        mensagem: 'E-mail inválido.',
      },
    });
    expect(await reservarPeloLink(dados.d, CODIGO, 'ip:a', corpo)).toEqual({
      status: 'dados_invalidos',
      mensagem: 'E-mail inválido.',
    });
  });

  it('o que o banco devolve além do contrato não vai ao visitante', async () => {
    const m = montar({
      agenda_agendamento_publico_convite: pagina({ situacao: 'agendado' }),
      agenda_agendamento_publico_reservar: {
        status: 'ja_agendado',
        reserva: { ...RESERVA_PUBLICA, tenant_id: TENANT, link_sala: 'javascript:alert(1)' },
        interno: INTERNO,
      },
    });
    const r = await reservarPeloLink(m.d, CODIGO, 'ip:a', corpo);
    expect(r).toMatchObject({ status: 'ja_agendado', reserva: { link_sala: null } });
    expect(JSON.stringify(r)).not.toContain(TENANT);
  });
});
