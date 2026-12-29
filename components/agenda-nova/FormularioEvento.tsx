'use client';

import * as React from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { cn } from '@/lib/utils';
import { expandirSerie, instante, localYmd, weekdayIso, type Ymd } from '@/lib/agenda-engine';
import {
  DIAS_CURTOS,
  descreverRepeticao,
  horaCurta,
  montarRRule,
  posicaoNoMes,
  SEM_REPETICAO,
  type Frequencia,
  type Repeticao,
} from '@/lib/agenda/visao';
import { etapaSugerida, type ConflitoDTO } from '@/lib/agenda/tipos';
import { CampoEtapaFinanceira } from './CampoEtapaFinanceira';
import { pedeSoConfirmacao } from '@/lib/agenda/regras';
import { CAPACIDADE_MAX, CAPACIDADE_MIN, CAPACIDADE_PADRAO } from '@/lib/kickoff/regras';
import { ListaConflitos } from './Dialogos';
import { EscolhaCloser } from './EscolhaCloser';
import { RestritaSwitch } from '@/components/RestritaSwitch';
import { ROTULO_SETOR, type SetorReuniao } from '@/lib/setorReuniao';
import type { Cliente } from './Cartoes';

export interface ValoresEvento {
  /** Presente = edição de uma reunião existente (só título e horário mudam). */
  id?: string;
  recorrente?: boolean;
  /** Edição de reunião em andamento: o dia e o início ficam travados. */
  emAndamento?: boolean;
  titulo: string;
  setor: SetorReuniao;
  tenantId: string;
  inicio: Date;
  fim: Date;
  repeticao: Repeticao;
  politicaFeriado: 'manter' | 'pular' | 'cancelar';
  gravar: boolean;
  transcrever: boolean;
  onboarding: boolean;
  /** Reunião restrita: gravação só dos anfitriões e admins. */
  restrita: boolean;
  coHostIds: string[];
  guestEmails: string;
  /** Modelo escolhido (ex.: Legado 1 a 1). */
  templateId?: string;
  /** Registra a jornada do Legado (previstos x realizados). */
  jornadaLegado?: boolean;
  /** Sessão de kickoff do Impulsão (só para quem gerencia kickoffs). */
  tipo?: 'kickoff_impulsao';
  /** Kickoff: empresas por sessão. */
  capacidade?: number;
  /** SDR no Comercial: Closer responsável (dono da reunião). */
  closerId?: string;
  /** Etapa da casa Financeira que a reunião cumpre (só na criação; null = nenhuma). */
  etapaId?: number | null;
}

export interface ModeloSerie {
  id: string;
  nome: string;
  produto: string;
  duracao_min: number;
  encontros_total: number | null;
  politica_feriado: string;
}

export interface Membro {
  id: string;
  name: string;
}

const ORD = ['', '1ª', '2ª', '3ª', '4ª', '5ª'];

/** Formulário completo ("Mais opções"): repetição, feriados, gravação, anfitriões e prévia de conflitos. */
export function FormularioEvento({
  inicial,
  tz,
  setores,
  podeKickoff = false,
  sdr = false,
  clientes,
  equipe,
  meId,
  modelos = [],
  daFinanceira = false,
  onFechar,
  onSalvar,
}: {
  /** Quem cria é da Executoria Financeira: a etapa já vem sugerida. */
  daFinanceira?: boolean;
  modelos?: ModeloSerie[];
  inicial: ValoresEvento;
  tz: string;
  /** Setores que a pessoa pode escolher (a avulsa vale para toda a equipe). */
  setores: SetorReuniao[];
  /** Mostra a opção "Kickoff Impulsão" (o servidor confere a permissão de novo). */
  podeKickoff?: boolean;
  /** Quem cria é SDR: no Comercial escolhe o Closer responsável. */
  sdr?: boolean;
  clientes: Cliente[];
  equipe: Membro[];
  meId: string;
  onFechar: () => void;
  onSalvar: (v: ValoresEvento, justificativa?: string, confirmado?: boolean) => Promise<boolean>;
}) {
  const [v, setV] = React.useState<ValoresEvento>(inicial);
  const [data, setData] = React.useState<Ymd>(localYmd(inicial.inicio, tz));
  const [horaIni, setHoraIni] = React.useState(horaCurta(inicial.inicio, tz));
  const [horaFim, setHoraFim] = React.useState(horaCurta(inicial.fim, tz));
  const [conflitos, setConflitos] = React.useState<ConflitoDTO[]>([]);
  const [podeSobrepor, setPodeSobrepor] = React.useState(false);
  const [just, setJust] = React.useState('');
  const [erro, setErro] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const edicao = !!v.id;
  const emAndamento = edicao && v.emAndamento === true;
  const kickoff = v.tipo === 'kickoff_impulsao';
  const pedeCloser = sdr && !edicao && !kickoff && v.setor === 'comercial';
  const escolherCloser = React.useCallback((id: string) => setV((x) => ({ ...x, closerId: id || undefined })), []);
  const set = <K extends keyof ValoresEvento>(k: K, val: ValoresEvento[K]) => setV((x) => ({ ...x, [k]: val }));
  const cliente = clientes.find((c) => c.id === v.tenantId);
  const pedeEtapa = !edicao && !kickoff && v.setor === 'executoria' && !!cliente?.casaFinanceira;
  const rep = v.repeticao;
  const setRep = (r: Partial<Repeticao>) => set('repeticao', { ...rep, ...r });

  const inicio = React.useMemo(() => {
    // Em andamento o início não muda: mantém o instante exato (pode ter segundos).
    if (emAndamento) return inicial.inicio;
    try {
      return instante(data, horaIni, tz);
    } catch {
      return null;
    }
  }, [data, horaIni, tz, emAndamento, inicial.inicio]);
  const fim = React.useMemo(() => {
    try {
      const f = instante(data, horaFim, tz);
      return inicio && f <= inicio ? new Date(f.getTime() + 86_400_000) : f;
    } catch {
      return null;
    }
  }, [data, horaFim, tz, inicio]);

  // Ocorrências para a prévia de conflitos (o servidor revalida ao salvar).
  const candidatas = React.useMemo(() => {
    if (!inicio || !fim) return [];
    const rrule = edicao ? null : montarRRule(rep, data);
    if (!rrule) return [{ inicio, fim }];
    const dur = Math.round((fim.getTime() - inicio.getTime()) / 60_000);
    const ate = new Date(inicio.getTime() + 366 * 86_400_000);
    try {
      return expandirSerie({ rrule, inicioLocal: `${data}T${horaIni}`, fuso: tz, duracaoMin: dur }, { de: new Date(inicio.getTime() - 60_000), ate }, { maxOcorrencias: 200 })
        .slice(0, 200)
        .map((o) => ({ inicio: o.inicio, fim: o.fim }));
    } catch {
      return [];
    }
  }, [inicio, fim, rep, data, horaIni, tz, edicao]);

  React.useEffect(() => {
    if (!candidatas.length) return setConflitos([]);
    // SDR: o que conta é a agenda do Closer; sem Closer escolhido não há o que conferir.
    if (pedeCloser && !v.closerId) return setConflitos([]);
    const ctrl = new AbortController();
    const t = window.setTimeout(async () => {
      try {
        const res = await fetch('/api/agenda/validar', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify({
            candidatas: candidatas.map((c) => ({ inicio: c.inicio.toISOString(), fim: c.fim.toISOString(), substituiEventoId: v.id })),
            ...(pedeCloser && v.closerId ? { closerId: v.closerId } : {}),
          }),
        });
        if (!res.ok) return;
        const j = (await res.json()) as { conflitos: ConflitoDTO[]; podeSobreporBloqueante?: boolean };
        setConflitos(j.conflitos);
        setPodeSobrepor(!!j.podeSobreporBloqueante);
      } catch {
        /* abortado ou sem rede: o servidor confere ao salvar */
      }
    }, 400);
    return () => {
      ctrl.abort();
      window.clearTimeout(t);
    };
  }, [candidatas, v.id, pedeCloser, v.closerId]);

  const temBloqueante = conflitos.some((c) => c.nivel === 'bloqueante');
  const travado = temBloqueante && !podeSobrepor;
  // Só feriado ou fora do expediente: avisa e pede confirmação, sem motivo.
  const soConfirmar = conflitos.length > 0 && conflitos.every(pedeSoConfirmacao);

  const salvar = async () => {
    if (!v.titulo.trim()) return setErro('Informe o título.');
    if (!edicao && !kickoff && v.setor === 'executoria' && !v.tenantId) return setErro('Selecione o cliente.');
    if (pedeCloser && !v.closerId) return setErro('Escolha o Closer responsável.');
    if (!edicao && kickoff) {
      const c = v.capacidade ?? CAPACIDADE_PADRAO;
      if (!Number.isInteger(c) || c < CAPACIDADE_MIN || c > CAPACIDADE_MAX) return setErro('A capacidade deve ser de 1 a 50 empresas.');
    }
    if (!inicio || !fim) return setErro('Confira a data e os horários.');
    if (conflitos.length && !soConfirmar && !just.trim()) return setErro('Há conflitos: escreva o motivo para salvar mesmo assim.');
    setErro('');
    setBusy(true);
    // Quem salva com os avisos na tela confirmou (o servidor confere de novo).
    const ok = await onSalvar({ ...v, titulo: v.titulo.trim(), inicio, fim }, just.trim() || undefined, conflitos.length > 0);
    setBusy(false);
    if (ok) onFechar();
  };

  const freqs: Array<{ v: Frequencia; rotulo: string }> = [
    { v: 'nenhuma', rotulo: 'Não se repete' },
    { v: 'diaria', rotulo: 'Todos os dias' },
    { v: 'semanal', rotulo: 'Semanal' },
    { v: 'mensal_dia', rotulo: `Mensal no dia ${Number(data.slice(8))}` },
    {
      v: 'mensal_semana',
      rotulo: `Mensal na ${posicaoNoMes(data) === -1 ? 'última' : ORD[posicaoNoMes(data)]} ${['segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo'][weekdayIso(data) - 1]}`,
    },
  ];

  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {edicao ? (kickoff ? 'Editar sessão de kickoff' : 'Editar reunião') : kickoff ? 'Nova sessão de kickoff' : 'Nova reunião'}
          </DialogTitle>
        </DialogHeader>

        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void salvar();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="f-titulo">Título</Label>
            <Input id="f-titulo" autoFocus value={v.titulo} onChange={(e) => set('titulo', e.target.value)} />
          </div>

          {!edicao && podeKickoff && (
            <div className="flex gap-1 rounded-lg bg-muted p-1 text-sm" role="radiogroup" aria-label="Tipo de evento">
              {(
                [
                  ['reuniao', 'Reunião'],
                  ['kickoff', 'Kickoff Impulsão'],
                ] as const
              ).map(([k, rotulo]) => {
                const ativo = k === 'kickoff' ? kickoff : !kickoff;
                return (
                  <button
                    key={k}
                    type="button"
                    role="radio"
                    aria-checked={ativo}
                    onClick={() =>
                      setV((x) =>
                        k === 'kickoff'
                          ? { ...x, tipo: 'kickoff_impulsao', setor: 'executoria', tenantId: '', templateId: undefined, jornadaLegado: false, capacidade: x.capacidade ?? CAPACIDADE_PADRAO }
                          : { ...x, tipo: undefined },
                      )
                    }
                    className={cn('flex-1 rounded-md px-2 py-1', ativo ? 'bg-background font-medium shadow-sm' : 'text-muted-foreground')}
                  >
                    {rotulo}
                  </button>
                );
              })}
            </div>
          )}

          {!edicao && kickoff && (
            <div className="space-y-1.5">
              <Label htmlFor="f-capacidade">Empresas por sessão</Label>
              <Input
                id="f-capacidade"
                type="number"
                min={CAPACIDADE_MIN}
                max={CAPACIDADE_MAX}
                className="w-28"
                value={v.capacidade ?? CAPACIDADE_PADRAO}
                onChange={(e) => set('capacidade', e.target.value === '' ? undefined : Number(e.target.value))}
              />
              <p className="text-xs text-muted-foreground">
                Sessão coletiva na sua agenda, sem sala do Meet e sem Google Agenda. O Zoom e as reservas das empresas entram nas próximas etapas.
              </p>
            </div>
          )}

          {!edicao && setores.length > 1 && !kickoff && (
            <div className="flex gap-1 rounded-lg bg-muted p-1 text-sm">
              {setores.map((x) => (
                <button
                  key={x}
                  type="button"
                  onClick={() => set('setor', x)}
                  className={cn('flex-1 rounded-md px-2 py-1', v.setor === x ? 'bg-background font-medium shadow-sm' : 'text-muted-foreground')}
                >
                  {ROTULO_SETOR[x]}
                </button>
              ))}
            </div>
          )}

          {!edicao && !kickoff && v.setor === 'avulsa' && (
            <p className="text-xs text-muted-foreground">
              Reunião sem cliente (interna, parceiro, entrevista). Não entra no ExecScore, no NPS nem no painel; a gravação fica só com os anfitriões.
            </p>
          )}

          {!edicao && !kickoff && v.setor === 'executoria' && modelos.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="f-modelo">Modelo</Label>
              <select
                id="f-modelo"
                className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                value={v.templateId ?? ''}
                onChange={(e) => {
                  const m = modelos.find((x) => x.id === e.target.value);
                  if (!m) return setV((x) => ({ ...x, templateId: undefined, jornadaLegado: false }));
                  // Preenche a série pelo modelo: semanal no dia escolhido, N encontros, feriado do modelo.
                  setHoraFim(horaCurta(new Date((inicio ?? inicial.inicio).getTime() + m.duracao_min * 60_000), tz));
                  setV((x) => ({
                    ...x,
                    templateId: m.id,
                    jornadaLegado: m.produto === 'legado',
                    repeticao: { ...SEM_REPETICAO, frequencia: 'semanal', diasSemana: [weekdayIso(data)], termino: 'contagem', contagem: m.encontros_total ?? 12 },
                    politicaFeriado: (['pular', 'cancelar', 'manter'].includes(m.politica_feriado) ? m.politica_feriado : 'pular') as ValoresEvento['politicaFeriado'],
                  }));
                }}
              >
                <option value="">Personalizado</option>
                {modelos.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.nome}
                  </option>
                ))}
              </select>
              {v.jornadaLegado && <p className="text-xs text-muted-foreground">A jornada do cliente fica acompanhada: encontros previstos e realizados, e aviso se ficar em risco.</p>}
            </div>
          )}

          {!edicao && !kickoff && v.setor === 'executoria' && (
            <div className="space-y-1.5">
              <Label>Cliente</Label>
              <SearchableSelect
                value={v.tenantId}
                onValueChange={(x) =>
                  setV((atual) => ({ ...atual, tenantId: x, etapaId: etapaSugerida(daFinanceira, clientes.find((c) => c.id === x)) }))
                }
                options={clientes.map((c) => ({ value: c.id, label: c.name }))}
                placeholder={clientes.length ? 'Selecione o cliente' : 'Carregando clientes…'}
                searchPlaceholder="Buscar cliente…"
                emptyText="Nenhum cliente encontrado."
              />
            </div>
          )}
          {pedeEtapa && <CampoEtapaFinanceira id="f-etapa" valor={v.etapaId ?? null} onChange={(x) => set('etapaId', x)} />}

          <div className="grid grid-cols-[1fr_auto_auto] gap-2">
            <div className="space-y-1.5">
              <Label htmlFor="f-data">Data</Label>
              <Input id="f-data" type="date" value={data} disabled={emAndamento} onChange={(e) => e.target.value && setData(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="f-ini">Início</Label>
              <Input id="f-ini" type="time" value={horaIni} disabled={emAndamento} onChange={(e) => e.target.value && setHoraIni(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="f-fim">Fim</Label>
              <Input id="f-fim" type="time" value={horaFim} onChange={(e) => e.target.value && setHoraFim(e.target.value)} />
            </div>
          </div>
          {emAndamento && (
            <p className="text-xs text-muted-foreground">A reunião já está em andamento: dá para mudar o título e o horário de término.</p>
          )}

          {pedeCloser && <EscolhaCloser inicio={inicio} fim={fim} valor={v.closerId ?? ''} onChange={escolherCloser} />}

          {!edicao && (
            <div className="space-y-3 rounded-lg border p-3">
              <div className="space-y-1.5">
                <Label htmlFor="f-rep">Repetição</Label>
                <select
                  id="f-rep"
                  className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                  value={rep.frequencia}
                  onChange={(e) => setRep({ frequencia: e.target.value as Frequencia })}
                >
                  {freqs.map((f) => (
                    <option key={f.v} value={f.v}>
                      {f.rotulo}
                    </option>
                  ))}
                </select>
              </div>
              {rep.frequencia !== 'nenhuma' && (
                <>
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span>A cada</span>
                    <Input
                      type="number"
                      min={1}
                      max={52}
                      value={rep.intervalo}
                      onChange={(e) => setRep({ intervalo: Number(e.target.value) || 1 })}
                      className="h-8 w-16"
                      aria-label="Intervalo"
                    />
                    <span>{rep.frequencia === 'diaria' ? 'dia(s)' : rep.frequencia === 'semanal' ? 'semana(s)' : 'mês(es)'}</span>
                  </div>
                  {rep.frequencia === 'semanal' && (
                    <div className="flex flex-wrap gap-1" role="group" aria-label="Dias da semana">
                      {DIAS_CURTOS.map((d, i) => {
                        const dia = i + 1;
                        const ativo = (rep.diasSemana.length ? rep.diasSemana : [weekdayIso(data)]).includes(dia);
                        return (
                          <button
                            key={d}
                            type="button"
                            aria-pressed={ativo}
                            onClick={() => {
                              const atual = rep.diasSemana.length ? rep.diasSemana : [weekdayIso(data)];
                              const novo = ativo ? atual.filter((x) => x !== dia) : [...atual, dia];
                              setRep({ diasSemana: novo.length ? novo : atual });
                            }}
                            className={cn('h-8 w-10 rounded-full border text-xs capitalize', ativo ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}
                          >
                            {d}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span>Termina</span>
                    <select
                      className="h-8 rounded-md border bg-background px-2"
                      value={rep.termino}
                      onChange={(e) => setRep({ termino: e.target.value as Repeticao['termino'] })}
                      aria-label="Término"
                    >
                      <option value="contagem">após</option>
                      <option value="data">em</option>
                      <option value="nunca">nunca</option>
                    </select>
                    {rep.termino === 'contagem' && (
                      <>
                        <Input type="number" min={1} max={200} value={rep.contagem} onChange={(e) => setRep({ contagem: Number(e.target.value) || 1 })} className="h-8 w-20" aria-label="Quantidade" />
                        <span>vezes</span>
                      </>
                    )}
                    {rep.termino === 'data' && (
                      <Input type="date" value={rep.ate ?? ''} min={data} onChange={(e) => setRep({ ate: e.target.value || null })} className="h-8 w-40" aria-label="Até" />
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span>Em feriado</span>
                    <select
                      className="h-8 rounded-md border bg-background px-2"
                      value={v.politicaFeriado}
                      onChange={(e) => set('politicaFeriado', e.target.value as ValoresEvento['politicaFeriado'])}
                      aria-label="Em feriado"
                    >
                      <option value="pular">pular e colocar no fim</option>
                      <option value="cancelar">não marcar</option>
                      <option value="manter">marcar assim mesmo</option>
                    </select>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {descreverRepeticao(rep, data)} · {candidatas.length} {candidatas.length === 1 ? 'reunião' : 'reuniões'}
                  </p>
                </>
              )}
            </div>
          )}

          {!edicao && !kickoff && (
            <div className="space-y-3 rounded-lg border p-3">
              {(
                [
                  ['gravar', 'Gravar reunião'],
                  ['transcrever', 'Transcrever reunião'],
                  ...(v.setor === 'executoria' ? [['onboarding', 'Reunião de onboarding']] : []),
                ] as Array<['gravar' | 'transcrever' | 'onboarding', string]>
              ).map(([k, rotulo]) => (
                <div key={k} className="flex items-center justify-between gap-4">
                  <Label htmlFor={`f-${k}`} className="font-normal">
                    {rotulo}
                  </Label>
                  <Switch
                    id={`f-${k}`}
                    checked={v[k]}
                    onCheckedChange={(c) =>
                      setV((x) => ({
                        ...x,
                        [k]: c,
                        ...(k === 'gravar' && !c ? { transcrever: false } : {}),
                        ...(k === 'transcrever' && c ? { gravar: true } : {}),
                      }))
                    }
                  />
                </div>
              ))}
              <RestritaSwitch id="f-restrita" checked={v.restrita} onChange={(c) => set('restrita', c)} />
            </div>
          )}

          {!edicao && equipe.length > 0 && (
            <details className="rounded-lg border p-3 text-sm">
              <summary className="cursor-pointer select-none font-medium">
                Outros anfitriões{v.coHostIds.length ? ` (${v.coHostIds.length})` : ''}
              </summary>
              <div className="mt-2 max-h-40 space-y-1 overflow-y-auto">
                {equipe
                  .filter((m) => m.id !== meId && m.id !== (pedeCloser ? v.closerId : undefined))
                  .map((m) => (
                    <label key={m.id} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={v.coHostIds.includes(m.id)}
                        onChange={(e) => set('coHostIds', e.target.checked ? [...v.coHostIds, m.id] : v.coHostIds.filter((x) => x !== m.id))}
                      />
                      {m.name}
                    </label>
                  ))}
              </div>
            </details>
          )}

          {!edicao && !kickoff && v.setor === 'avulsa' && (
            <div className="space-y-1.5">
              <Label htmlFor="f-emails">Convidados (opcional)</Label>
              <Input
                id="f-emails"
                type="text"
                placeholder="nome@empresa.com.br, outro@email.com"
                value={v.guestEmails}
                onChange={(e) => set('guestEmails', e.target.value)}
              />
              <p className="text-xs text-muted-foreground">Recebem o convite do Google Agenda com o link da reunião.</p>
            </div>
          )}

          {conflitos.length > 0 && (
            <div className="space-y-2">
              <p className="text-sm font-medium">{travado ? 'Este horário não pode ser usado' : soConfirmar ? 'Atenção a este horário' : 'Conflitos encontrados'}</p>
              <ListaConflitos conflitos={conflitos} />
              {soConfirmar && <p className="text-sm text-muted-foreground">Dá para marcar normalmente. Confira se é isso mesmo e clique em “Salvar mesmo assim”.</p>}
              {!travado && !soConfirmar && (
                <Textarea value={just} onChange={(e) => setJust(e.target.value)} rows={2} placeholder="Motivo para salvar mesmo assim (fica registrado)" aria-label="Motivo" />
              )}
            </div>
          )}

          {erro && <p className="text-sm text-destructive">{erro}</p>}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onFechar}>
              Cancelar
            </Button>
            <Button type="submit" disabled={busy || travado}>
              {busy ? 'Salvando…' : soConfirmar ? 'Salvar mesmo assim' : 'Salvar'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function valoresIniciais(inicio: Date, fim: Date, setor: SetorReuniao): ValoresEvento {
  return {
    titulo: '',
    setor,
    tenantId: '',
    inicio,
    fim,
    repeticao: { ...SEM_REPETICAO },
    politicaFeriado: 'pular',
    gravar: true,
    transcrever: true,
    onboarding: false,
    restrita: false,
    coHostIds: [],
    guestEmails: '',
  };
}
