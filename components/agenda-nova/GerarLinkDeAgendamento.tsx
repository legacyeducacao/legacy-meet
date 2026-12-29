'use client';

import * as React from 'react';
import Link from 'next/link';
import { Check, Copy, Link2, Loader2, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { toast } from '@/components/ui/custom-toast';
import { nomeDaEtapa } from '@/lib/agenda/tipos';
import type { TipoDeAgendamento } from '@/lib/agendamento/equipeRegras';

type Empresa = { id: string; nome: string };
type Gerado = { empresa: string; link: string; expiraEm: string; reutilizado: boolean };

/** O selo do tipo: a etapa da casa que ele cumpre, ou "Geral". */
export function seloDoTipo(t: Pick<TipoDeAgendamento, 'etapa'>): string {
  return t.etapa ? `Casa Financeira · ${nomeDaEtapa(t.etapa)}` : 'Geral';
}

/**
 * Gera o link de agendamento de uma empresa sem sair da agenda: escolhe o
 * agendamento e a empresa, e o link sai copiado.
 */
export function GerarLinkDeAgendamento({
  aberto,
  fechar,
  tipos,
  tipoInicial,
}: {
  aberto: boolean;
  fechar: () => void;
  tipos: TipoDeAgendamento[];
  tipoInicial?: string | null;
}) {
  const ativos = tipos.filter((t) => t.ativo);
  const [tipoId, setTipoId] = React.useState<string | null>(null);
  const [termo, setTermo] = React.useState('');
  const [achadas, setAchadas] = React.useState<Empresa[] | null>(null);
  const [ocupado, setOcupado] = React.useState('');
  const [gerado, setGerado] = React.useState<Gerado | null>(null);
  const [copiado, setCopiado] = React.useState(false);

  React.useEffect(() => {
    if (!aberto) return;
    setTipoId(
      tipoInicial && ativos.some((t) => t.id === tipoInicial)
        ? tipoInicial
        : (ativos[0]?.id ?? null),
    );
    setTermo('');
    setAchadas(null);
    setGerado(null);
    setCopiado(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto, tipoInicial]);

  React.useEffect(() => {
    const t = termo.trim();
    if (t.length < 2) return setAchadas(null);
    const ctl = new AbortController();
    const id = setTimeout(() => {
      fetch(`/api/agenda/agendamentos/empresas?q=${encodeURIComponent(t)}`, { signal: ctl.signal })
        .then(async (r) => (r.ok ? ((await r.json()) as { empresas: Empresa[] }).empresas : []))
        .then(setAchadas)
        .catch(() => undefined);
    }, 250);
    return () => {
      clearTimeout(id);
      ctl.abort();
    };
  }, [termo]);

  const copiar = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      setCopiado(true);
      window.setTimeout(() => setCopiado(false), 3000);
    } catch {
      /* o link fica à vista para copiar à mão */
    }
  };

  const gerar = async (e: Empresa) => {
    if (!tipoId) return;
    setOcupado(e.id);
    const res = await fetch('/api/agenda/agendamentos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ acao: 'gerar', tipoId, tenantId: e.id }),
    });
    setOcupado('');
    if (!res.ok) {
      toast.error('Não foi possível gerar o link', {
        description: (await res.text().catch(() => '')) || 'Tente de novo.',
      });
      return;
    }
    const r = (await res.json()) as { link: string; expiraEm: string; reutilizado: boolean };
    setGerado({ empresa: e.nome, link: r.link, expiraEm: r.expiraEm, reutilizado: r.reutilizado });
    void copiar(r.link);
  };

  const tipo = ativos.find((t) => t.id === tipoId);

  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && fechar()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Link de agendamento para cliente</DialogTitle>
          <DialogDescription>
            O cliente escolhe um horário livre na sua agenda, sem login. A reunião entra na agenda
            do Meet.
          </DialogDescription>
        </DialogHeader>

        {ativos.length === 0 ? (
          <div className="space-y-3 text-sm">
            <p className="text-muted-foreground">
              Você ainda não tem um agendamento ligado. Crie o seu: nome, duração e quanto tempo
              antes o cliente pode marcar.
            </p>
            <Button asChild>
              <Link href="/agenda/agendamentos?novo=1">Criar meu agendamento</Link>
            </Button>
          </div>
        ) : gerado ? (
          <div className="space-y-4">
            <p className="text-sm">
              {gerado.reutilizado ? 'Link em vigor de' : 'Link novo para'}{' '}
              <strong>{gerado.empresa}</strong>
              {tipo ? ` · ${tipo.nome}` : ''}
            </p>
            <Input
              readOnly
              value={gerado.link}
              aria-label="Link de agendamento"
              onFocus={(e) => e.currentTarget.select()}
              className="text-sm"
            />
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void copiar(gerado.link)} className="flex-1">
                {copiado ? <Check className="mr-1 h-4 w-4" /> : <Copy className="mr-1 h-4 w-4" />}
                {copiado ? 'Link copiado!' : 'Copiar link'}
              </Button>
              <Button asChild variant="outline">
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(`Escolha o melhor horário para a nossa reunião: ${gerado.link}`)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Enviar no WhatsApp
                </a>
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Vale até {new Date(gerado.expiraEm).toLocaleDateString('pt-BR')}. A situação de cada
              empresa fica em{' '}
              <Link href={`/agenda/agendamentos?tipo=${tipoId}`} className="underline">
                Links de agendamento
              </Link>
              .
            </p>
            <Button variant="ghost" size="sm" onClick={() => setGerado(null)}>
              Gerar para outra empresa
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            {ativos.length > 1 && (
              <div className="grid gap-1.5">
                <Label htmlFor="gl-tipo">Agendamento</Label>
                <Select value={tipoId ?? undefined} onValueChange={setTipoId}>
                  <SelectTrigger id="gl-tipo">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ativos.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.nome} · {t.hostNome ?? '—'}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {ativos.length === 1 && tipo && (
              <p className="text-sm">
                <strong>{tipo.nome}</strong>{' '}
                <span className="text-muted-foreground">
                  · {tipo.duracaoMin} min · {seloDoTipo(tipo)}
                </span>
              </p>
            )}
            <div className="grid gap-1.5">
              <Label htmlFor="gl-empresa">Empresa</Label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  id="gl-empresa"
                  autoFocus
                  className="pl-8"
                  placeholder="Digite ao menos 2 letras do nome"
                  value={termo}
                  onChange={(e) => setTermo(e.target.value)}
                />
              </div>
            </div>
            {achadas && (
              <ul
                className="max-h-60 overflow-y-auto rounded-md border"
                aria-label="Empresas encontradas"
              >
                {achadas.length === 0 && (
                  <li className="px-3 py-2 text-sm text-muted-foreground">
                    Nenhuma empresa encontrada.
                  </li>
                )}
                {achadas.map((e) => (
                  <li key={e.id}>
                    <button
                      type="button"
                      disabled={!!ocupado}
                      onClick={() => void gerar(e)}
                      className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted disabled:opacity-60"
                    >
                      <span className="min-w-0 truncate font-medium">{e.nome}</span>
                      {ocupado === e.id ? (
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                      ) : (
                        <span className="inline-flex shrink-0 items-center gap-1 text-xs text-primary">
                          <Link2 className="h-3.5 w-3.5" /> Gerar link
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
