# Medição da IA do Meet no Nextrace

O Nextrace é a plataforma interna da Legacy que mostra o custo, o tempo, o modelo, os erros e a qualidade da IA de
cada sistema. O padrão é o mesmo em todos os sistemas: `docs/legacy/PADRAO-CONEXAO.md`, no repositório
`legacy-ai-operations`.

## O que é medido

O Meet tem dois serviços com IA no EasyPanel. Cada um manda a SUA medição para o SEU projeto do Nextrace:

| Serviço (EasyPanel)         | Projeto no Nextrace       | Tarefa (nome do trace) | Chamadas dentro do trace                                        |
| --------------------------- | ------------------------- | ---------------------- | --------------------------------------------------------------- |
| `legacy-meet-transcription` | Legacy Meet Transcription | `transcrever-reuniao`  | `transcricao` (AssemblyAI) e `nomes-dos-falantes` (LLM Gateway) |
| `legacy-meet`               | Legacy Meet               | `resumo-da-reuniao`    | `resumo` (LLM Gateway)                                          |

O `legacy-meet-minio` só guarda arquivos: não tem IA.

- **Uma gravação transcrita = um trace.** A transcrição vai com o custo calculado pela tabela da AssemblyAI e os
  minutos de áudio nos metadados (não no `usage`: o Nextrace guarda o `usage` nas colunas de tokens). Veja "Preços". O **texto da transcrição não vai**: só os
  números (falas, vozes, trechos pulados). A identificação de quem fala vai com o pedido e a resposta, como nos outros
  sistemas (o pedido tem os primeiros minutos da conversa, cortados em 20 mil caracteres; o Nextrace apaga em 90 dias).
- **Um resumo = um trace,** com a tag `origem:resumo-automatico` (o worker avisou) ou `origem:resumo-pelo-botao`.
- **A pessoa é o anfitrião da reunião,** pelo id dele no banco do Meet (o mesmo do Legacy Plan) e pelo nome
  cadastrado (não o nome digitado na sala, que pode ser de um co-anfitrião). A empresa
  cliente vai na tag `cliente:<nome>` e o setor em `setor:<executoria|comercial>`. O worker não lê o banco: o app
  grava o id e o nome do anfitrião e o setor no `meta/<sala>.json` quando a gravação começa (`app/api/record/start`). Reunião
  gravada antes disso vai sem pessoa.
- **Custo do LLM Gateway:** a AssemblyAI devolve os tokens, mas não o custo. O Nextrace calcula pelo preço do modelo
  cadastrado em **Modelos e preços** de cada projeto. Veja "Preços". A chamada que falhou mas foi cobrada (resposta
  vazia ou cortada) vai com os tokens, e o custo aparece.
- **Cada tentativa é uma chamada:** o Meet tenta de novo sozinho em 429/5xx; cada tentativa aparece no trace (a
  segunda com `-nova-tentativa` no nome).
- **Fica de fora:** a transcrição reaproveitada de um txt antigo (não chama a IA) e o mapeamento de falantes feito só
  pela atividade de voz (também não chama a IA). A gravação que falha antes de chegar ao provedor (MinIO fora, por
  exemplo) também não vai: não houve chamada de IA.
- **Limites conhecidos:** no caminho de reserva (`TRANSCRIPTION_PROVIDER=gemini`, pelo OpenRouter) a transcrição vai
  com custo desconhecido (0). Se o worker não conseguir salvar uma transcrição pronta e tentar de novo, as chamadas
  de nomes das vozes das tentativas que falharam não são registradas.

## Preços (tabela da AssemblyAI em 15/12/2026, atualizada por ela em 11/12/2026)

Para o Nextrace mostrar o valor mais perto da fatura:

- **Transcrição** (`PRICE_USD_PER_HOUR` e `estimateCostUsd`, em `../assemblyai.ts`): preço por hora de áudio, cobrado
  por segundo, do modelo que a AssemblyAI diz ter usado (`speech_model_used`):

  | Modelo                            | Base | Separar as vozes    | Keyterms            | Total por hora (como o Meet pede) |
  | --------------------------------- | ---- | ------------------- | ------------------- | --------------------------------- |
  | `universal-3-5-pro` (o de hoje)   | 0,21 | +0,02 (pela fatura) | +0,05 (pela fatura) | US$ 0,28                          |
  | `assemblyai-stt-3-7` (substituto) | 0,21 | +0,02 ("standard")  | +0,05               | US$ 0,28                          |

  O Universal-3.5 Pro está descontinuado: quando a AssemblyAI o aposentar, os pedidos vão sozinhos para o STT-3.7, e
  o preço segue o modelo usado. Para o 3.5 Pro, a página de preços fala em separar as vozes "experimental" a +0,065 e
  não diz o preço dos keyterms; a fatura (painel da AssemblyAI, Cost and Usage, por produto, conferido em 18/12/2026)
  cobra +0,02 e +0,05, e é ela que vale. Sentimento (+0,02) e entidades (+0,08) só entram se ligados. Se a conta tiver preço
  diferente da tabela, `ASSEMBLYAI_RATE_USD_PER_HOUR` fixa a tarifa total por hora.

- **Transcrição que falhou:** a AssemblyAI não cobra. Quando o provedor recusa o pedido ou devolve erro, o custo vai
  como zero conhecido (`custo: sem cobrança`). No prazo esgotado ele fica desconhecido: o provedor pode ter
  terminado depois.
- **LLM Gateway** (nomes das vozes e resumo): o Meet não manda `model_region`, então o pedido roda na região (EUA) e
  custa 10% a mais que a tabela ("In-region (US/EU) +10%", desde 01/07/2026). O preço a cadastrar em **Modelos e
  preços**, por milhão de tokens:

  | Modelo                  | Entrada  | Saída    |
  | ----------------------- | -------- | -------- |
  | `gemini-2.5-flash`      | US$ 0,33 | US$ 2,75 |
  | `gemini-2.5-flash-lite` | US$ 0,11 | US$ 0,44 |

  O "pensamento" do Gemini já vem dentro dos tokens de saída e é cobrado como saída. Cadastre só o modelo em uso
  (`SPEAKER_MAP_MODEL` e `MEETING_SUMMARY_MODEL`; o padrão dos dois é `gemini-2.5-flash`). Se o modelo mudar,
  cadastre o novo antes de publicar: chamada de modelo sem preço entra com custo zero.

## Qualidade (seção 11 do padrão)

**Qual conferência vira a revisão (`revisao-da-ia`)?** As que o Meet já faz no código, cada uma num evento
`conferencia` (detalhes em `qualidade.ts`):

- **transcrição:** "Transcrição vazia" (o provedor falhou em trechos e não sobrou fala) é grave; "Trecho do áudio
  pulado" é menor. Gravação sem fala e sem falha (ninguém falou) não é defeito da IA;
- **nomes das vozes:** o Meet só aceita da IA um nome da lista de participantes, um nome por voz e, de fora da lista,
  só um nome escrito na conversa (`validateMapping`, em `../speakerMap.ts`). Fora disso é grave ("Nome fora da
  lista", "Mesmo nome em duas vozes", "Nome que não aparece na conversa", "Resposta sem o mapa das vozes"). A voz que
  ficou "Falante A" é menor. Resposta com confiança abaixo do mínimo (`SPEAKER_MAP_MIN_CONFIDENCE`) não é defeito: o
  Meet ignora, e a IA disse que não tinha certeza;
- **resumo:** "Resumo vazio" é grave (o Meet descarta); "Item sem título ou ação" e "Sugestão sem pilar válido" são
  menores (o Meet tira o item ou o pilar e guarda o resto).

**Como se mede o desfecho (`desfecho`)?**

- transcrição: `ENTREGOU` quando o manifesto foi gravado com falas; `NÃO ENTREGOU` quando saiu vazia (motivo "A
  transcrição saiu vazia" ou "A gravação não tinha fala"); `ERRO` quando
  a gravação foi marcada como falha (provedor recusou, não respondeu no prazo, tentativas esgotadas, transcrição pronta que não foi
  salva, esta com o custo da transcrição);
- resumo: `ENTREGOU` quando foi salvo; `NÃO ENTREGOU` quando veio vazio; `ERRO` quando a IA não respondeu ou o
  resumo não foi salvo.

O motivo é sempre uma frase fixa do código, nunca o texto de um erro (o erro do provedor pode trazer o endereço
assinado do áudio).

## Variáveis

Em cada serviço do EasyPanel (Ambiente), com as chaves do projeto daquele serviço:

```
NEXTRACE_PUBLIC_KEY=pk-lf-...
NEXTRACE_SECRET_KEY=sk-lf-...
NEXTRACE_URL=https://nextrace.legacyexecutoria.com.br
```

Sem as três, a medição fica desligada e nada muda no Meet. O endereço é obrigatório e nunca pode ser `langfuse.com`:
sem ele, o SDK mandaria os dados aos servidores do Langfuse, o que é proibido na Legacy. Quem criar `LANGFUSE_*`
(nomes da documentação do Langfuse) recebe um aviso no log.

**Por que aparece "langfuse":** o Nextrace é feito a partir do Langfuse 2.95 (MIT). O pacote que entrega os dados é o
SDK deles, na versão fixa `3.39.2` (a 4 ou mais nova não funciona com o Nextrace). Ele não fala com a empresa
Langfuse: manda só para `NEXTRACE_URL`.

## Arquivos

- `medicao.ts`: puro (sem rede); configuração, trace, chamadas, custo, limites de texto;
- `qualidade.ts`: puro; conferências, notas e desfecho;
- `enviar.ts`: o envio em segundo plano com o SDK (`MedicaoDaAcao`). Nunca lança erro nem atrasa a IA;
- ganchos: `../chatJson.ts` e `lib/llm.ts` (aviso de cada tentativa), `../../transcribe.ts` (transcrição, nomes das
  vozes, falhas) e `lib/meetingSummary.ts` (resumo).

## Como conferir

1. Testes: `npx vitest run` (na raiz e em `worker/`).
2. Depois de publicar: grave uma reunião de teste da Executoria. No Nextrace, no projeto de cada serviço, confira o
   trace com o nome certo, as chamadas com o nome do passo, o custo (a transcrição igual ao painel da AssemblyAI), o
   anfitrião pelo nome, a tag do cliente e as notas `revisao-da-ia` e `desfecho`.
