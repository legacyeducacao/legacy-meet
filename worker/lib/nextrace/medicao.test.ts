import { describe, expect, it } from 'vitest';
import {
  configDoAmbiente,
  cortarTexto,
  LIMITE_TEXTO_PARTE,
  montarGeracaoDaTranscricao,
  montarGeracaoDeChat,
  montarTrace,
  novaAcao,
  usoDaResposta,
} from './medicao';

const ANFITRIAO = '7d1c2a40-1111-4222-8333-444455556666';
const reuniao = {
  sala: 'meet_abc',
  anfitriaoId: ANFITRIAO,
  anfitriao: 'Executor de Exemplo',
  cliente: 'Padaria Exemplo',
  setor: 'executoria',
};

describe('configDoAmbiente', () => {
  const ler = (v: Record<string, string>) => (n: string) => v[n];
  const chaves = { NEXTRACE_PUBLIC_KEY: 'pk-lf-1', NEXTRACE_SECRET_KEY: 'sk-lf-1' };

  it('sem nada configurado, desliga em silêncio', () => {
    expect(configDoAmbiente(ler({}))).toEqual({
      ok: false,
      motivo: expect.any(String),
      silencioso: true,
    });
  });

  it('avisa quem usou os nomes do Langfuse', () => {
    const r = configDoAmbiente(ler({ LANGFUSE_PUBLIC_KEY: 'pk' }));
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.silencioso).toBeFalsy();
  });

  it('recusa endereço do Langfuse, inclusive com ponto no fim', () => {
    for (const url of [
      'https://cloud.langfuse.com',
      'https://us.cloud.langfuse.com.',
      'https://langfuse.com',
    ]) {
      expect(configDoAmbiente(ler({ ...chaves, NEXTRACE_URL: url })).ok).toBe(false);
    }
  });

  it('exige o endereço e https', () => {
    expect(configDoAmbiente(ler(chaves)).ok).toBe(false);
    expect(
      configDoAmbiente(ler({ ...chaves, NEXTRACE_URL: 'http://nextrace.exemplo.com' })).ok,
    ).toBe(false);
  });

  it('aceita o Nextrace e tira a barra do fim', () => {
    const r = configDoAmbiente(
      ler({ ...chaves, NEXTRACE_URL: 'https://nextrace.legacyexecutoria.com.br/' }),
    );
    expect(r).toEqual({
      ok: true,
      config: {
        publicKey: 'pk-lf-1',
        secretKey: 'sk-lf-1',
        baseUrl: 'https://nextrace.legacyexecutoria.com.br',
      },
    });
  });

  it('acusa chaves trocadas', () => {
    const r = configDoAmbiente(
      ler({
        NEXTRACE_PUBLIC_KEY: 'sk-lf-1',
        NEXTRACE_SECRET_KEY: 'pk-lf-1',
        NEXTRACE_URL: 'https://n.exemplo.com',
      }),
    );
    expect(r.ok).toBe(false);
  });
});

describe('montarTrace', () => {
  it('a pessoa é o anfitrião, o cliente e o setor vão em tag', () => {
    const t = montarTrace(novaAcao('resumo-da-reuniao', 'resumo-automatico', reuniao, 'acao-1'));
    expect(t).toEqual({
      id: 'acao-1',
      name: 'resumo-da-reuniao',
      userId: ANFITRIAO,
      tags: ['origem:resumo-automatico', 'cliente:Padaria Exemplo', 'setor:executoria'],
      metadata: { nextrace: { pessoa: 'Executor de Exemplo' }, sala: 'meet_abc' },
    });
  });

  it('sem id do anfitrião (reunião antiga), não há usuário nem nome de pessoa', () => {
    const t = montarTrace(
      novaAcao('transcrever-reuniao', 'worker-transcricao', { ...reuniao, anfitriaoId: null }, 'a'),
    );
    expect(t).not.toHaveProperty('userId');
    expect(t.metadata).toEqual({ sala: 'meet_abc' });
  });

  it('o id da gravação vai nos metadados, junto da sala', () => {
    const t = montarTrace(
      novaAcao(
        'transcrever-reuniao',
        'worker-transcricao',
        { ...reuniao, gravacao: 'meet_abc__2026-12-16T20-08-00' },
        'a',
      ),
    );
    expect(t.metadata).toEqual({
      nextrace: { pessoa: 'Executor de Exemplo' },
      sala: 'meet_abc',
      gravacao: 'meet_abc__2026-12-16T20-08-00',
    });
  });

  it('nunca põe nome de pessoa em tag', () => {
    const t = montarTrace(novaAcao('transcrever-reuniao', 'worker-transcricao', reuniao, 'a'));
    expect(t.tags.join(' ')).not.toContain('Executor de Exemplo');
  });

  it('id novo a cada ação', () => {
    const a = novaAcao('transcrever-reuniao', 'w', {});
    const b = novaAcao('transcrever-reuniao', 'w', {});
    expect(a.acaoId).not.toBe(b.acaoId);
    expect(a.acaoId).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('usoDaResposta', () => {
  it('LLM Gateway da AssemblyAI: tokens sem custo (o Nextrace calcula pelo preço cadastrado)', () => {
    expect(usoDaResposta({ input_tokens: 15, output_tokens: 8, total_tokens: 23 })).toEqual({
      input: 15,
      output: 8,
      total: 23,
      unit: 'TOKENS',
    });
  });

  it('OpenRouter: tokens e o custo cobrado', () => {
    expect(usoDaResposta({ prompt_tokens: 10, completion_tokens: 5, cost: 0.0012 })).toEqual({
      input: 10,
      output: 5,
      total: 15,
      unit: 'TOKENS',
      totalCost: 0.0012,
    });
  });

  it('sem usage, nada', () => {
    expect(usoDaResposta(undefined)).toBeUndefined();
  });
});

describe('montarGeracaoDeChat', () => {
  const pedido = {
    modelo: 'gemini-2.5-flash',
    provedor: 'assemblyai' as const,
    prompt: 'p'.repeat(30_000),
  };
  const inicio = new Date('2026-12-15T10:00:00Z');
  const fim = new Date('2026-12-15T10:00:05Z');

  it('resposta certa: saída, tokens e prompt cortado no teto', () => {
    const g = montarGeracaoDeChat('resumo', pedido, {
      inicio,
      fim,
      status: 200,
      dados: {
        request_id: 'req-1',
        choices: [{ message: { content: '{"resumo":"ok"}' }, finish_reason: 'stop' }],
        usage: { input_tokens: 100, output_tokens: 20, total_tokens: 120 },
      },
    });
    expect(g.level).toBe('DEFAULT');
    expect(g.output).toBe('{"resumo":"ok"}');
    expect(g.usage).toEqual({ input: 100, output: 20, total: 120, unit: 'TOKENS' });
    expect(g.metadata).toMatchObject({
      status: 200,
      idNoProvedor: 'req-1',
      finishReason: 'stop',
      provedor: 'assemblyai',
    });
    const conteudo = (g.input[0] as { content: string }).content;
    expect(conteudo.length).toBeLessThan(LIMITE_TEXTO_PARTE + 100);
    expect(conteudo).toContain('[cortado: 30.000 caracteres no total]');
  });

  it('falha sem resposta: erro com custo 0 e o aviso de custo desconhecido', () => {
    const g = montarGeracaoDeChat('resumo', pedido, {
      inicio,
      fim,
      status: 0,
      erro: 'tempo esgotado',
    });
    expect(g.level).toBe('ERROR');
    expect(g.statusMessage).toBe('tempo esgotado');
    expect(g.usage).toEqual({ totalCost: 0 });
    expect(g.metadata).toMatchObject({ custo: 'desconhecido' });
  });

  it('falha COM tokens (resposta vazia ou cortada, cobrada): vai com os tokens, sem custo 0', () => {
    const g = montarGeracaoDeChat('resumo', pedido, {
      inicio,
      fim,
      status: 200,
      erro: 'resposta que não é JSON',
      dados: {
        choices: [{ message: { content: '{"resumo":"cort' }, finish_reason: 'length' }],
        usage: { input_tokens: 100, output_tokens: 8000, total_tokens: 8100 },
      },
    });
    expect(g.level).toBe('ERROR');
    expect(g.usage).toEqual({ input: 100, output: 8000, total: 8100, unit: 'TOKENS' });
    expect(g.metadata).not.toHaveProperty('custo');
  });
});

describe('usoDaResposta — pensamento do Gemini', () => {
  it('a diferença entre o total e entrada + saída entra na saída (é cobrada como saída)', () => {
    expect(usoDaResposta({ input_tokens: 100, output_tokens: 20, total_tokens: 620 })).toEqual({
      input: 100,
      output: 520,
      total: 620,
      unit: 'TOKENS',
    });
  });
});

describe('montarGeracaoDaTranscricao', () => {
  const base = {
    modelo: 'universal-3-5-pro',
    provedor: 'assemblyai',
    inicio: new Date('2026-12-15T10:00:00Z'),
    fim: new Date('2026-12-15T10:03:00Z'),
    falas: 120,
    vozes: 2,
    trechosPulados: 0,
    participantes: 2,
  };

  it('vai só com números: segundos de áudio, custo estimado, falas e vozes; nada do texto', () => {
    const g = montarGeracaoDaTranscricao({
      ...base,
      segundosDeAudio: 3600.4,
      custoEstimadoUsd: 0.28,
      idNoProvedor: 't-1',
    });
    // Só o custo: segundos de áudio nas colunas de tokens somariam com tokens nos gráficos.
    expect(g.usage).toEqual({ totalCost: 0.28 });
    expect(g.output).toEqual({ falas: 120, vozes: 2, trechosPulados: 0 });
    expect(g.input).toEqual({
      audio: '[áudio da reunião não enviado ao Nextrace: ~60 min]',
      participantesRegistrados: 2,
    });
    expect(JSON.stringify(g.input)).not.toMatch(/"data"|data:/);
    expect(g.metadata).toMatchObject({
      custo: 'estimado pela tabela do provedor',
      idNoProvedor: 't-1',
      segundosDeAudio: 3600,
    });
  });

  it('sem custo estimado (caminho de reserva), custo 0 com o aviso', () => {
    const g = montarGeracaoDaTranscricao({
      ...base,
      provedor: 'gemini',
      modelo: 'google/gemini-2.5-flash',
    });
    expect(g.usage).toEqual({ totalCost: 0 });
    expect(g.metadata).toMatchObject({ custo: 'desconhecido' });
  });

  it('falha: erro, sem saída', () => {
    const g = montarGeracaoDaTranscricao({
      ...base,
      falas: 0,
      vozes: 0,
      erro: 'O provedor não respondeu no prazo',
    });
    expect(g.level).toBe('ERROR');
    expect(g.statusMessage).toBe('O provedor não respondeu no prazo');
    expect(g).not.toHaveProperty('output');
    // Prazo esgotado: o provedor pode ter terminado depois e cobrado, então o custo fica desconhecido.
    expect(g.metadata).toMatchObject({ custo: 'desconhecido' });
  });

  it('falha que o provedor não cobra: custo zero conhecido, não desconhecido', () => {
    const g = montarGeracaoDaTranscricao({
      ...base,
      falas: 0,
      vozes: 0,
      custoEstimadoUsd: 0.5,
      erro: 'O provedor não conseguiu transcrever',
      semCobranca: true,
    });
    expect(g.usage).toEqual({ totalCost: 0 });
    expect(g.metadata).toMatchObject({
      custo: 'sem cobrança: o provedor não cobra a transcrição que falhou',
    });
  });

  it('semCobranca só vale para falha', () => {
    const g = montarGeracaoDaTranscricao({ ...base, custoEstimadoUsd: 0.28, semCobranca: true });
    expect(g.usage).toEqual({ totalCost: 0.28 });
    expect(g.metadata).toMatchObject({ custo: 'estimado pela tabela do provedor' });
  });
});

describe('cortarTexto', () => {
  it('tira o caractere nulo e não parte emoji', () => {
    expect(cortarTexto('a\u0000b', 10)).toBe('ab');
    const t = cortarTexto('ab😀cd', 3);
    expect(t.startsWith('ab\n')).toBe(true);
  });
});
