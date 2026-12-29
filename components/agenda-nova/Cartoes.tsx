'use client';

import * as React from 'react';
import Link from 'next/link';
import { Clock, Copy, ExternalLink, GraduationCap, History, Link2, ListChecks, MapPin, Monitor, Pencil, Repeat, Trash2, User, UserX, Users, Video } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { localYmd } from '@/lib/agenda-engine';
import { faixaHorario, rotuloDia } from '@/lib/agenda/visao';
import { ETAPAS_DE_REUNIAO, etapaSugerida, nomeDaEtapa, type EtapaDaReuniao, type EventoDTO } from '@/lib/agenda/tipos';
import { CampoEtapaFinanceira } from './CampoEtapaFinanceira';
import { rotuloModalidade } from '@/lib/agenda/turmas';
import { Flutuante, type Ancora } from './Flutuante';
import { EscolhaCloser } from './EscolhaCloser';
import { ROTULO_SETOR, type SetorReuniao } from '@/lib/setorReuniao';

export interface Cliente {
  id: string;
  name: string;
  /** Casa Financeira ligada no Plan: a criação oferece a etapa. */
  casaFinanceira?: boolean;
  kickoffFinanceiroFeito?: boolean;
}

const STATUS: Record<string, string> = {
  live: 'Em andamento',
  ended: 'Encerrada',
  no_show: 'No-show',
};

/** Detalhes do evento com ações rápidas. */
export function DetalhesEvento({
  evento,
  ancora,
  tz,
  cor,
  meId,
  onFechar,
  onEntrar,
  onCopiarLink,
  onEditar,
  onDuplicar,
  onExcluir,
  onRemoverBloqueio,
  onUltimaReuniao,
  onNoShow,
  onEtapa,
  equipeDaReuniao,
}: {
  /** Quem da equipe participa (e convidar), já montado pela agenda. */
  equipeDaReuniao?: React.ReactNode;
  /** Marca (ou desmarca) a etapa da casa que a reunião cumpre. */
  onEtapa?: (etapa: EtapaDaReuniao | null) => void;
  onRemoverBloqueio: () => void;
  /** Abre o resumo da última reunião com o mesmo cliente. */
  onUltimaReuniao: () => void;
  /** Marca (ou desfaz) o no-show. */
  onNoShow: (desfazer: boolean) => void;
  evento: EventoDTO;
  ancora: Ancora;
  tz: string;
  cor: string;
  meId: string;
  onFechar: () => void;
  onEntrar: () => void;
  onCopiarLink: () => void;
  onEditar: () => void;
  /** Sem a função, o botão Duplicar não aparece (ex.: reunião do Comercial para quem não tem acesso). */
  onDuplicar?: () => void;
  onExcluir: () => void;
}) {
  const ini = new Date(evento.inicio);
  const fim = new Date(evento.fim);
  const reuniao = evento.tipo === 'reuniao';
  const turma = evento.tipo === 'turma';
  const modalidade = turma ? rotuloModalidade(evento.modalidade) : null;
  const podeEntrar = reuniao && !!evento.roomName && (evento.status === 'scheduled' || evento.status === 'live');
  // No-show: depois do horário de início (cliente não veio); desfazer quando já marcado.
  const jaComecou = ini.getTime() <= Date.now();
  // Sessão de kickoff: a ausência é por empresa (reservas), não da sessão.
  const kickoff = evento.tipoEvento === 'kickoff_impulsao';
  const podeNoShow = reuniao && !kickoff && evento.podeEditar && jaComecou && ['scheduled', 'live', 'ended'].includes(evento.status ?? '');
  const podeDesfazerNoShow = reuniao && !kickoff && evento.podeEditar && evento.status === 'no_show';
  const temUltima = reuniao && evento.setor === 'executoria' && !!evento.tenantId;
  return (
    <Flutuante ancora={ancora} onClose={onFechar} titulo={evento.titulo} largura={380}>
      <div className="space-y-3 p-4 pr-10">
        <div className="flex items-start gap-3">
          <span className="mt-1.5 h-3.5 w-3.5 shrink-0 rounded" style={{ backgroundColor: cor }} />
          <div className="min-w-0">
            <h2 className="text-lg font-semibold leading-snug">
              {evento.rotulo && <Badge variant="secondary" className="mr-1.5 align-middle">{evento.rotulo}</Badge>}
              {evento.titulo}
            </h2>
            <p className="text-sm text-muted-foreground first-letter:uppercase">
              {rotuloDia(localYmd(ini, tz))}
              {evento.diaInteiro ? ' · dia todo' : ` · ${faixaHorario(ini, fim, tz)}`}
            </p>
          </div>
        </div>
        <ul className="space-y-1.5 pl-[26px] text-sm">
          {evento.serieId && (
            <li className="flex items-center gap-2 text-muted-foreground">
              <Repeat className="h-4 w-4" /> Faz parte de uma série
            </li>
          )}
          {evento.cliente && (
            <li className="flex items-center gap-2">
              <Users className="h-4 w-4 text-muted-foreground" /> {evento.cliente}
            </li>
          )}
          {evento.executorNome && evento.executorId !== meId && (
            <li className="flex items-center gap-2">
              <User className="h-4 w-4 text-muted-foreground" /> {evento.executorNome}
            </li>
          )}
          {reuniao && (
            <li className="flex flex-wrap items-center gap-1.5">
              <Clock className="h-4 w-4 text-muted-foreground" />
              {evento.status && STATUS[evento.status] && <Badge variant="outline">{STATUS[evento.status]}</Badge>}
              {kickoff && <Badge variant="outline">Kickoff Impulsão</Badge>}
              {evento.onboarding && <Badge variant="outline">Onboarding</Badge>}
              {evento.etapa && <Badge variant="outline">{nomeDaEtapa(evento.etapa)}</Badge>}
              <span className="text-xs text-muted-foreground">
                {kickoff ? 'Zoom (sem sala do Meet)' : evento.gravar ? (evento.transcrever ? 'Grava e transcreve' : 'Grava') : 'Sem gravação'}
              </span>
            </li>
          )}
          {reuniao && evento.podeMarcarEtapa && onEtapa && (
            <li className="flex items-center gap-2">
              <ListChecks className="h-4 w-4 text-muted-foreground" />
              <select
                className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm"
                value={evento.etapa ? `${evento.etapa.casa}:${evento.etapa.etapaId}` : ''}
                onChange={(e) => {
                  const x = ETAPAS_DE_REUNIAO.find((o) => `${o.casa}:${o.etapaId}` === e.target.value);
                  onEtapa(x ? { casa: x.casa, etapaId: x.etapaId } : null);
                }}
                aria-label="Etapa da casa Financeira"
              >
                <option value="">Sem etapa da casa Financeira</option>
                {ETAPAS_DE_REUNIAO.map((o) => (
                  <option key={`${o.casa}:${o.etapaId}`} value={`${o.casa}:${o.etapaId}`}>
                    {o.nome}
                  </option>
                ))}
              </select>
            </li>
          )}
          {kickoff && evento.kickoff && (
            <li className="flex items-center gap-2">
              <Users className="h-4 w-4 text-muted-foreground" /> {evento.kickoff.ocupadas} de {evento.kickoff.capacidade} empresas inscritas
              {!evento.kickoff.aceitaReservas && <span className="text-xs text-muted-foreground">(sem novas reservas)</span>}
            </li>
          )}
          {kickoff && evento.kickoff && (
            <li className="flex items-center gap-2">
              <Link href={`/agenda/kickoffs#sessao-${evento.id}`} className="text-sm text-primary underline-offset-4 hover:underline">
                Ver empresas e reservas
              </Link>
            </li>
          )}
          {turma && evento.turma && (
            <li className="flex items-center gap-2">
              <GraduationCap className="h-4 w-4 text-muted-foreground" /> {evento.turma}
            </li>
          )}
          {turma && modalidade && (
            <li className="flex items-center gap-2">
              {evento.modalidade === 'online' ? <Monitor className="h-4 w-4 text-muted-foreground" /> : <Users className="h-4 w-4 text-muted-foreground" />}
              {modalidade}
            </li>
          )}
          {turma && evento.local && (
            <li className="flex items-center gap-2">
              <MapPin className="h-4 w-4 text-muted-foreground" /> {evento.local}
            </li>
          )}
        </ul>
        {reuniao && !kickoff && equipeDaReuniao}
        {/* Atalho da equipe para a sala Zoom (só quem gerencia kickoffs recebe evento.kickoff). */}
        {kickoff && evento.kickoff && evento.status === 'scheduled' && (
          <div className="space-y-1 pt-1">
            <Button size="sm" asChild>
              <a href="/api/agenda/kickoffs/zoom/entrar" target="_blank" rel="noopener noreferrer">
                <Video className="h-4 w-4" /> Entrar na reunião
              </a>
            </Button>
            <p className="text-xs text-muted-foreground">Abre a sala no Zoom como anfitrião, sem precisar de login no Zoom.</p>
          </div>
        )}
        {turma && (
          <div className="space-y-2 pt-1">
            {evento.link && (
              <Button size="sm" asChild>
                <a href={evento.link} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="h-4 w-4" /> Abrir link da aula
                </a>
              </Button>
            )}
            <p className="text-xs text-muted-foreground">Gerenciada no Legacy Plan</p>
          </div>
        )}
        {evento.tipo === 'bloqueio' && evento.podeEditar && (
          <Button size="sm" variant="outline" className="text-destructive" onClick={onRemoverBloqueio}>
            <Trash2 className="h-4 w-4" /> Remover bloqueio
          </Button>
        )}
        {reuniao && (
          <div className="flex flex-wrap gap-2 pt-1">
            {podeEntrar && (
              <Button size="sm" onClick={onEntrar}>
                <Video className="h-4 w-4" /> Entrar na sala
              </Button>
            )}
            {evento.roomName && (
              <Button size="sm" variant="outline" onClick={onCopiarLink} aria-label="Copiar link do convidado">
                <Link2 className="h-4 w-4" /> Link
              </Button>
            )}
            {(evento.podeEditar || evento.podeEditarEmAndamento) && (
              <Button size="sm" variant="outline" onClick={onEditar} aria-label="Editar">
                <Pencil className="h-4 w-4" /> Editar
              </Button>
            )}
            {onDuplicar && (
              <Button size="sm" variant="outline" onClick={onDuplicar} aria-label="Duplicar">
                <Copy className="h-4 w-4" /> Duplicar
              </Button>
            )}
            {temUltima && (
              <Button size="sm" variant="outline" onClick={onUltimaReuniao}>
                <History className="h-4 w-4" /> Última reunião
              </Button>
            )}
            {podeNoShow && (
              <Button size="sm" variant="outline" className="text-muted-foreground hover:text-destructive" onClick={() => onNoShow(false)}>
                <UserX className="h-4 w-4" /> No-show
              </Button>
            )}
            {podeDesfazerNoShow && (
              <Button size="sm" variant="outline" onClick={() => onNoShow(true)}>
                <UserX className="h-4 w-4" /> Desfazer no-show
              </Button>
            )}
            {evento.podeEditar && (
              <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={onExcluir} aria-label="Cancelar reunião">
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
          </div>
        )}
      </div>
    </Flutuante>
  );
}

/** Criação rápida: título, cliente e horário; "Mais opções" abre o formulário completo. */
export function CriacaoRapida({
  ancora,
  inicio,
  fim,
  tz,
  setor,
  setores,
  sdr = false,
  clientes,
  daFinanceira = false,
  onFechar,
  onSalvar,
  onMaisOpcoes,
  onBloquear,
}: {
  onBloquear: (motivo: string) => Promise<boolean>;
  ancora: Ancora;
  inicio: Date;
  fim: Date;
  tz: string;
  setor: SetorReuniao;
  /** Setores que a pessoa pode escolher (a avulsa vale para toda a equipe). */
  setores: SetorReuniao[];
  /** Quem cria é SDR: no Comercial escolhe o Closer responsável. */
  sdr?: boolean;
  clientes: Cliente[];
  /** Quem cria é da Executoria Financeira: a etapa já vem sugerida. */
  daFinanceira?: boolean;
  onFechar: () => void;
  onSalvar: (v: { titulo: string; setor: SetorReuniao; tenantId: string; closerId?: string; etapaId?: number | null }) => Promise<boolean>;
  onMaisOpcoes: (v: { titulo: string; setor: SetorReuniao; tenantId: string; closerId?: string; etapaId?: number | null }) => void;
}) {
  const [titulo, setTitulo] = React.useState('');
  const [tipo, setTipo] = React.useState<'reuniao' | 'bloqueio'>('reuniao');
  const [s, setS] = React.useState(setor);
  const [tenantId, setTenantId] = React.useState('');
  const [etapaId, setEtapaId] = React.useState<number | null>(null);
  const cliente = clientes.find((c) => c.id === tenantId);
  const pedeEtapa = tipo === 'reuniao' && s === 'executoria' && !!cliente?.casaFinanceira;
  const escolherCliente = (id: string) => {
    setTenantId(id);
    setEtapaId(etapaSugerida(daFinanceira, clientes.find((c) => c.id === id)));
  };
  const [closerId, setCloserId] = React.useState('');
  const pedeCloser = sdr && s === 'comercial';
  const [busy, setBusy] = React.useState(false);
  const [erro, setErro] = React.useState('');

  const salvar = async () => {
    if (tipo === 'bloqueio') {
      setBusy(true);
      const ok = await onBloquear(titulo.trim());
      setBusy(false);
      if (ok) onFechar();
      return;
    }
    if (!titulo.trim()) return setErro('Informe o título.');
    if (s === 'executoria' && !tenantId) return setErro('Selecione o cliente.');
    if (pedeCloser && !closerId) return setErro('Escolha o Closer responsável.');
    setErro('');
    setBusy(true);
    const ok = await onSalvar({
      titulo: titulo.trim(),
      setor: s,
      tenantId,
      ...(pedeCloser ? { closerId } : {}),
      etapaId: pedeEtapa ? etapaId : null,
    });
    setBusy(false);
    if (ok) onFechar();
  };

  return (
    <Flutuante ancora={ancora} onClose={onFechar} titulo="Nova reunião" largura={380}>
      <form
        className="space-y-3 p-4 pr-10"
        onSubmit={(e) => {
          e.preventDefault();
          void salvar();
        }}
      >
        <div className="flex gap-1 text-sm" role="tablist" aria-label="Tipo">
          {(
            [
              ['reuniao', 'Reunião'],
              ['bloqueio', 'Bloquear horário'],
            ] as const
          ).map(([k, rotulo]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tipo === k}
              onClick={() => setTipo(k)}
              className={tipo === k ? 'rounded-md bg-primary/10 px-2.5 py-1 font-medium text-primary' : 'rounded-md px-2.5 py-1 text-muted-foreground hover:bg-muted'}
            >
              {rotulo}
            </button>
          ))}
        </div>
        <Input
          autoFocus
          placeholder={tipo === 'bloqueio' ? 'Motivo (só você e os admins veem)' : 'Adicionar título'}
          value={titulo}
          onChange={(e) => setTitulo(e.target.value)}
          className="text-base font-medium"
        />
        <p className="text-sm text-muted-foreground first-letter:uppercase">
          {rotuloDia(localYmd(inicio, tz))} · {faixaHorario(inicio, fim, tz)}
        </p>
        {tipo === 'reuniao' && setores.length > 1 && (
          <div className="flex gap-1 rounded-lg bg-muted p-1 text-sm">
            {setores.map((x) => (
              <button
                key={x}
                type="button"
                onClick={() => setS(x)}
                className={`flex-1 rounded-md px-2 py-1 ${s === x ? 'bg-background font-medium shadow-sm' : 'text-muted-foreground'}`}
              >
                {ROTULO_SETOR[x]}
              </button>
            ))}
          </div>
        )}
        {tipo === 'reuniao' && s === 'executoria' && (
          <SearchableSelect
            value={tenantId}
            onValueChange={escolherCliente}
            options={clientes.map((c) => ({ value: c.id, label: c.name }))}
            placeholder={clientes.length ? 'Cliente' : 'Carregando clientes…'}
            searchPlaceholder="Buscar cliente…"
            emptyText="Nenhum cliente encontrado."
          />
        )}
        {pedeEtapa && <CampoEtapaFinanceira id="r-etapa" valor={etapaId} onChange={setEtapaId} />}
        {tipo === 'reuniao' && pedeCloser && <EscolhaCloser id="r-closer" inicio={inicio} fim={fim} valor={closerId} onChange={setCloserId} />}
        {erro && <p className="text-sm text-destructive">{erro}</p>}
        <div className="flex justify-end gap-2 pt-1">
          {tipo === 'reuniao' && (
            <Button
              type="button"
              variant="ghost"
              onClick={() =>
                onMaisOpcoes({
                  titulo: titulo.trim(),
                  setor: s,
                  tenantId,
                  ...(pedeCloser && closerId ? { closerId } : {}),
                  etapaId: pedeEtapa ? etapaId : null,
                })
              }
            >
              Mais opções
            </Button>
          )}
          <Button type="submit" disabled={busy}>
            {busy ? 'Salvando…' : 'Salvar'}
          </Button>
        </div>
      </form>
    </Flutuante>
  );
}
