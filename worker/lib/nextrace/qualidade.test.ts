import { describe, expect, it } from 'vitest';
import {
  defeitosDaTranscricao,
  defeitosDoResumo,
  defeitosDosFalantes,
  montarConferencia,
  montarDesfecho,
} from './qualidade';

describe('defeitosDaTranscricao', () => {
  it('vazia por falha nos trechos é grave; trecho pulado, menor', () => {
    expect(defeitosDaTranscricao(0, 1)).toEqual(['transcricao_vazia', 'trecho_pulado']);
    expect(defeitosDaTranscricao(10, 2)).toEqual(['trecho_pulado', 'trecho_pulado']);
    expect(defeitosDaTranscricao(10, 0)).toEqual([]);
  });

  it('gravação sem fala e sem falha não é defeito da IA', () => {
    expect(defeitosDaTranscricao(0, 0)).toEqual([]);
  });
});

describe('defeitosDosFalantes', () => {
  const participantes = ['Ana Souza', 'Bruno Lima'];
  const rotulos = ['A', 'B'];
  const amostra = 'Bom dia, Bruno! Aqui é a Carla, do financeiro.';
  const min = 0.7;
  const e = (label: string, name: string, inferredName = '', confidence = 0.9) => ({
    label,
    name,
    inferredName,
    confidence,
  });
  const conferir = (
    entradas: ReturnType<typeof e>[] | null,
    mapa: Record<string, string>,
    voz = rotulos,
  ) => defeitosDosFalantes(entradas, voz, participantes, mapa, amostra, min);

  it('mapa certo: sem defeitos', () => {
    expect(
      conferir([e('A', 'Ana Souza'), e('B', 'Bruno Lima')], { A: 'Ana Souza', B: 'Bruno Lima' }),
    ).toEqual([]);
  });

  it('resposta sem o mapa', () => {
    expect(conferir(null, { A: 'Falante A', B: 'Falante B' })).toEqual(['sem_mapa']);
  });

  it('mesmo nome em duas vozes (com confiança) e voz sem nome', () => {
    expect(
      conferir([e('A', 'Ana Souza'), e('B', 'ana souza')], { A: 'Ana Souza', B: 'Falante B' }),
    ).toEqual(['nome_repetido', 'voz_sem_nome']);
  });

  it('nome repetido com confiança baixa numa das vozes não é conflito (o Meet ignora)', () => {
    expect(
      conferir([e('A', 'Ana Souza'), e('B', 'Ana Souza', '', 0.2)], {
        A: 'Ana Souza',
        B: 'Falante B',
      }),
    ).toEqual(['voz_sem_nome']);
  });

  it('nome fora da lista e nome que não aparece na conversa', () => {
    expect(
      conferir([e('A', 'Fulano'), e('B', 'desconhecido', 'Mariana')], {
        A: 'Falante A',
        B: 'Falante B',
      }),
    ).toEqual(['nome_fora_da_lista', 'nome_inventado', 'voz_sem_nome', 'voz_sem_nome']);
  });

  it('nome de fora da lista que está escrito na conversa não é defeito', () => {
    expect(
      conferir([e('A', 'Ana Souza'), e('B', 'desconhecido', 'Carla')], {
        A: 'Ana Souza',
        B: 'Carla',
      }),
    ).toEqual([]);
  });

  it('o que o Meet ignora não é defeito: "desconhecido" no nome inferido, inferido em voz com nome da lista, confiança baixa', () => {
    expect(
      conferir([e('A', 'Ana Souza', 'Mariana'), e('B', 'desconhecido', 'desconhecido')], {
        A: 'Ana Souza',
        B: 'Falante B',
      }),
    ).toEqual(['voz_sem_nome']);
    expect(conferir([e('A', 'Fulano', '', 0.3)], { A: 'Falante A' }, ['A'])).toEqual([
      'voz_sem_nome',
    ]);
  });

  it('vale a resposta de maior confiança de cada voz', () => {
    expect(
      conferir([e('A', 'Fulano', '', 0.75), e('A', 'Ana Souza', '', 0.95)], { A: 'Ana Souza' }, [
        'A',
      ]),
    ).toEqual([]);
  });

  it('"desconhecido" sem nome é só menor (a IA disse que não sabia)', () => {
    expect(conferir([e('A', 'desconhecido')], { A: 'Falante A' }, ['A'])).toEqual(['voz_sem_nome']);
  });
});

describe('defeitosDoResumo', () => {
  it('vazio é grave', () => {
    expect(defeitosDoResumo({}, { sugestoes: [] }, true)).toEqual(['resumo_vazio']);
  });

  it('itens sem texto e sugestão sem pilar são menores', () => {
    const cru = {
      assuntos: [{ titulo: 'Caixa' }, { titulo: '' }],
      decisoes: ['ok', '  '],
      proximos_passos: [{ acao: '' }],
      retomar: [],
    };
    expect(
      defeitosDoResumo(cru, { sugestoes: [{ pilar: '' }, { pilar: 'Financeiro' }] }, false),
    ).toEqual(['item_incompleto', 'item_incompleto', 'item_incompleto', 'sugestao_sem_pilar']);
  });
});

describe('montarConferencia', () => {
  const quando = new Date('2026-12-15T10:00:00Z');

  it('só defeito menor: aprovado, com os menores no comentário', () => {
    const { evento, nota } = montarConferencia(
      'a transcrição',
      quando,
      ['trecho_pulado', 'trecho_pulado'],
      'ev-1',
    );
    expect(nota).toEqual({
      id: 'ev-1-revisao',
      name: 'revisao-da-ia',
      dataType: 'CATEGORICAL',
      value: 'APROVADO',
      observationId: 'ev-1',
      comment: '2 defeitos menores: Trecho do áudio pulado',
    });
    expect(evento.output.defeitos).toEqual([
      { categoria: 'Trecho do áudio pulado', gravidade: 'menor' },
      { categoria: 'Trecho do áudio pulado', gravidade: 'menor' },
    ]);
    expect(evento.startTime).toBe(quando);
  });

  it('defeito grave: reprovado', () => {
    const { evento, nota } = montarConferencia('o resumo', quando, ['resumo_vazio'], 'ev-2');
    expect(nota.value).toBe('REPROVADO');
    expect(nota.comment).toBe('1 defeito: Resumo vazio');
    expect(evento.output.veredito).toBe('REPROVADO');
  });

  it('sem defeitos: aprovado, sem comentário', () => {
    const { nota } = montarConferencia('o resumo', quando, [], 'ev-3');
    expect(nota.value).toBe('APROVADO');
    expect(nota).not.toHaveProperty('comment');
  });
});

describe('montarDesfecho', () => {
  it('id fixo por trace, motivo do código', () => {
    expect(montarDesfecho('acao-1', 'ENTREGOU', 'A transcrição ficou pronta')).toEqual({
      id: 'acao-1-desfecho',
      name: 'desfecho',
      dataType: 'CATEGORICAL',
      value: 'ENTREGOU',
      comment: 'A transcrição ficou pronta',
    });
  });
});
