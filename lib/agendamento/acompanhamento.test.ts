import { describe, expect, it } from 'vitest';
import {
  diaEHora,
  filtrar,
  haQuanto,
  lerEmpresa,
  resumir,
  type LinhaAcompanhada,
} from './acompanhamento';

// Terça, 29/12/2026, 10h em Brasília.
const AGORA = new Date('2026-12-29T13:00:00Z');
/** Link criado antes das reuniões dos exemplos (o que o cliente usou para marcar). */
const ANTES = '2026-11-01T13:00:00Z';

const linha = (p: Partial<LinhaAcompanhada>): LinhaAcompanhada => ({
  tipoId: 't',
  tipoNome: 'KickOff Financeiro',
  etapaId: 1,
  tenantId: Math.random().toString(36),
  empresa: 'Padaria',
  daCarteira: true,
  situacao: 'link_enviado',
  inicio: null,
  fim: null,
  reuniaoId: null,
  reservaId: null,
  reservaAtiva: false,
  peloLink: null,
  participante: null,
  link: 'https://x/agendar/abc',
  linkCriadoEm: '2026-12-28T13:00:00Z',
  linkExpiraEm: '2027-03-28T13:00:00Z',
  linkExpirado: false,
  aberturas: 0,
  primeiraAbertura: null,
  ultimaAbertura: null,
  conduzId: 'eu',
  conduz: 'Eu',
  atualizadoEm: null,
  ...p,
});

describe('datas em português', () => {
  it('conta os dias pelo calendário de Brasília', () => {
    expect(haQuanto('2026-12-29T02:00:00Z', AGORA)).toBe('ontem'); // 23h do dia 28 em Brasília
    expect(haQuanto('2026-12-29T12:00:00Z', AGORA)).toBe('hoje');
    expect(haQuanto('2026-12-20T12:00:00Z', AGORA)).toBe('há 9 dias');
  });

  it('dia da semana, data e hora curta', () => {
    expect(diaEHora('2027-01-07T17:00:00Z')).toBe('qui, 07/01 às 14h');
    expect(diaEHora('2027-01-07T17:30:00Z')).toBe('qui, 07/01 às 14h30');
  });
});

describe('o que cada empresa precisa', () => {
  it('link recente e não aberto: é só esperar', () => {
    expect(lerEmpresa(linha({}), AGORA)).toMatchObject({
      atencao: false,
      estado: 'Enviado ontem; ainda não aberto',
      passo: null,
    });
  });

  it('abriu e não marcou: chamar no WhatsApp', () => {
    const l = lerEmpresa(linha({ aberturas: 2, ultimaAbertura: '2026-12-29T11:00:00Z' }), AGORA);
    expect(l).toMatchObject({
      atencao: true,
      estado: 'Abriu o link 2 vezes (a última hoje) e não marcou',
    });
    expect(l.passo).toMatch(/WhatsApp/);
  });

  it(`parado há 5 dias ou mais: conferir se recebeu`, () => {
    expect(lerEmpresa(linha({ linkCriadoEm: '2026-12-24T13:00:00Z' }), AGORA)).toMatchObject({
      atencao: true,
      estado: 'Enviado há 5 dias e ainda não aberto',
    });
  });

  it('link perto de vencer avisa', () => {
    expect(lerEmpresa(linha({ linkExpiraEm: '2027-01-02T13:00:00Z' }), AGORA).estado).toBe(
      'Link ainda não aberto; vence em 4 dias',
    );
  });

  it('agendado no futuro não pede nada; passado sem resultado pede para marcar na agenda', () => {
    expect(
      lerEmpresa(
        linha({
          situacao: 'agendado',
          inicio: '2027-01-07T17:00:00Z',
          fim: '2027-01-07T18:00:00Z',
        }),
        AGORA,
      ),
    ).toMatchObject({ atencao: false, estado: 'Agendado para qui, 07/01 às 14h', passo: null });
    expect(
      lerEmpresa(
        linha({
          situacao: 'agendado',
          inicio: '2026-12-28T17:00:00Z',
          fim: '2026-12-28T18:00:00Z',
        }),
        AGORA,
      ),
    ).toMatchObject({ atencao: true, estado: 'Reunião de 28/12 sem resultado na agenda' });
  });

  it('faltou ou cancelado: o próximo passo depende de o link ainda valer', () => {
    expect(
      lerEmpresa(
        linha({ situacao: 'faltou', inicio: '2026-12-22T17:00:00Z', linkCriadoEm: ANTES }),
        AGORA,
      ),
    ).toMatchObject({
      atencao: true,
      estado: 'Faltou à reunião de 22/12',
      passo: 'Chame o cliente: o mesmo link serve para marcar outro horário',
    });
    expect(lerEmpresa(linha({ situacao: 'cancelado', linkExpirado: true }), AGORA).passo).toBe(
      'Gere um link novo e envie para marcar outro horário',
    );
  });

  it('encerrado há mais de 30 dias e sem link novo sai de "precisa de você"', () => {
    const antigo = { atualizadoEm: '2026-11-20T12:00:00Z', linkExpirado: true };
    expect(lerEmpresa(linha({ situacao: 'cancelado', ...antigo }), AGORA).atencao).toBe(false);
    expect(lerEmpresa(linha({ situacao: 'faltou', ...antigo }), AGORA).atencao).toBe(false);
    expect(lerEmpresa(linha({ situacao: 'sem_link', ...antigo }), AGORA).atencao).toBe(false);
    // Com link novo valendo, continua pedindo ação.
    expect(
      lerEmpresa(
        linha({ situacao: 'cancelado', atualizadoEm: '2026-11-20T12:00:00Z', link: 'x' }),
        AGORA,
      ).atencao,
    ).toBe(true);
  });

  it('reunião encerrada e link novo gerado depois dela: vale o link', () => {
    const novo = {
      inicio: '2026-11-10T13:00:00Z',
      linkCriadoEm: '2026-12-20T13:00:00Z',
      aberturas: 3,
      ultimaAbertura: '2026-12-28T13:00:00Z',
    };
    for (const situacao of ['realizado', 'cancelado', 'faltou'] as const)
      expect(lerEmpresa(linha({ situacao, ...novo }), AGORA)).toMatchObject({
        grupo: 'aguardando',
        atencao: true,
        estado: 'Abriu o link 3 vezes (a última ontem) e não marcou',
      });
    // O link é de antes da reunião: continua valendo o resultado dela.
    expect(
      lerEmpresa(
        linha({ situacao: 'realizado', inicio: '2026-12-22T13:00:00Z', linkCriadoEm: ANTES }),
        AGORA,
      ).grupo,
    ).toBe('realizado');
  });

  it('sem link valendo: gerar outro', () => {
    expect(lerEmpresa(linha({ situacao: 'sem_link', linkExpirado: true }), AGORA)).toMatchObject({
      atencao: true,
      estado: 'Link vencido',
    });
  });
});

describe('resumo e ordem', () => {
  const linhas = [
    linha({ empresa: 'Recente' }),
    linha({ empresa: 'Abriu', aberturas: 1, ultimaAbertura: '2026-12-28T13:00:00Z' }),
    linha({
      empresa: 'Agendada',
      situacao: 'agendado',
      inicio: '2027-01-05T13:00:00Z',
      fim: '2027-01-05T14:00:00Z',
    }),
    linha({
      empresa: 'Faltou',
      situacao: 'faltou',
      inicio: '2026-12-20T13:00:00Z',
      linkCriadoEm: ANTES,
    }),
    linha({
      empresa: 'Feita em dezembro',
      situacao: 'realizado',
      inicio: '2026-12-10T13:00:00Z',
      linkCriadoEm: ANTES,
    }),
    linha({
      empresa: 'Feita em novembro',
      situacao: 'realizado',
      inicio: '2026-11-10T13:00:00Z',
      linkCriadoEm: ANTES,
    }),
  ];

  it('os números do topo', () => {
    expect(resumir(linhas, AGORA)).toEqual({
      aguardando: 2,
      agendados: 1,
      atencao: 2,
      realizadosNoMes: 1,
    });
  });

  it('o que precisa de alguém vem primeiro; os realizados por último', () => {
    const nomes = filtrar(linhas, 'todas', AGORA).map((x) => x.linha.empresa);
    expect(nomes.slice(0, 2)).toEqual(['Faltou', 'Abriu']);
    expect(nomes.slice(-2)).toEqual(['Feita em dezembro', 'Feita em novembro']);
    expect(filtrar(linhas, 'atencao', AGORA).map((x) => x.linha.empresa)).toEqual([
      'Faltou',
      'Abriu',
    ]);
  });
});
