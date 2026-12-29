'use client';

import { useRouter } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { Video } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { PageHeader } from '@/components/patterns/PageHeader';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { OnboardingSwitch } from '@/components/OnboardingSwitch';
import { RestritaSwitch } from '@/components/RestritaSwitch';
import { ROTULO_SETOR, type SetorReuniao } from '@/lib/setorReuniao';
import { CampoEtapaFinanceira } from '@/components/agenda-nova/CampoEtapaFinanceira';
import { etapaSugerida } from '@/lib/agenda/tipos';

type Client = { id: string; name: string; casaFinanceira?: boolean; kickoffFinanceiroFeito?: boolean };

export default function Page() {
  const router = useRouter();
  const [sector, setSector] = useState<SetorReuniao>('executoria');
  const [title, setTitle] = useState('');
  const [clients, setClients] = useState<Client[]>([]);
  const [tenantId, setTenantId] = useState('');
  const [record, setRecord] = useState(true);
  const [transcribe, setTranscribe] = useState(true);
  const [onboarding, setOnboarding] = useState(false);
  const [restrita, setRestrita] = useState(false);
  const [etapaId, setEtapaId] = useState<number | null>(null);
  const [daFinanceira, setDaFinanceira] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Setor e permissões do usuário logado
  const [meIsAdmin, setMeIsAdmin] = useState(false);
  const [meIsStaff, setMeIsStaff] = useState(false);
  const [meSector, setMeSector] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/me')
      .then((r) => r.json())
      .then((json) => {
        const u = json?.user;
        if (u) {
          setMeIsAdmin(!!u.isAdmin);
          setMeIsStaff(!!u.isStaff);
          setMeSector(u.sector ?? null);
          setDaFinanceira(!!u.daFinanceira);
        }
      })
      .catch(() => {});
  }, []);

  // Derivar abas permitidas. Todo usuário da Legacy cria reunião: quem ainda
  // não tem setor definido pelo admin usa as duas abas (o setor continua
  // decidindo o que a pessoa VÊ em gravações e NPS, não o que ela cria).
  const semSetor = meIsStaff && !meIsAdmin && !meSector;
  const canCom = meIsAdmin || meSector === 'comercial' || meSector === 'ambos' || semSetor;
  const canExe = meIsAdmin || meSector === 'executoria' || meSector === 'ambos' || semSetor;

  // Abas permitidas: Executoria e Comercial conforme o acesso; a avulsa (sem
  // cliente) vale para toda a equipe.
  const setores: SetorReuniao[] = [
    ...(canExe ? (['executoria'] as const) : []),
    ...(canCom ? (['comercial'] as const) : []),
    'avulsa',
  ];
  // Aba inicial: a do setor da pessoa (Comercial só vê o Comercial antes da avulsa).
  useEffect(() => {
    if (canCom && !canExe) setSector('comercial');
    else if (canExe && !canCom) setSector('executoria');
  }, [canCom, canExe]);

  // Transcrição depende da gravação (transcrevemos o arquivo gravado).
  const onRecordChange = (checked: boolean) => {
    setRecord(checked);
    if (!checked) setTranscribe(false);
  };
  const onTranscribeChange = (checked: boolean) => {
    setTranscribe(checked);
    if (checked) setRecord(true);
  };

  // Carrega clientes quando o setor é executoria e o usuário pode ver Executoria
  useEffect(() => {
    if (sector !== 'executoria') return;
    if (!canExe) return;
    fetch('/api/clients')
      .then((r) => r.json())
      .then((json) => {
        const list: Client[] = json.clients ?? [];
        setClients(list);
        setTenantId(list[0]?.id ?? '');
      })
      .catch(() => setClients([]));
  }, [sector, canExe]);

  // Executoria com cliente da casa Financeira: oferece a etapa (a Financeira já recebe a sugestão).
  const cliente = clients.find((c) => c.id === tenantId);
  const pedeEtapa = sector === 'executoria' && !!cliente?.casaFinanceira;
  useEffect(() => {
    setEtapaId(etapaSugerida(daFinanceira, cliente));
  }, [tenantId, daFinanceira, cliente]);

  const createMeeting = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setBusy(true);

    if (!title.trim()) {
      setError('Informe o título da reunião.');
      setBusy(false);
      return;
    }
    const body: Record<string, unknown> = {
      sector,
      record,
      transcribe,
      restrita,
      title: title.trim(),
    };
    if (sector === 'executoria') {
      if (!tenantId) {
        setError('Selecione um cliente para a reunião de Executoria.');
        setBusy(false);
        return;
      }
      body.tenantId = tenantId;
      body.onboarding = onboarding;
      if (pedeEtapa && etapaId) body.etapa = { casa: 'financeira', etapaId };
    }

    try {
      const res = await fetch('/api/meetings/local', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const text = await res.text();
        setError(text || 'Erro ao criar reunião.');
        setBusy(false);
        return;
      }
      const { roomName } = await res.json();
      const params = new URLSearchParams();
      params.set('rec', record ? '1' : '0');
      params.set('tx', transcribe ? '1' : '0');
      router.push(`/rooms/${roomName}?${params.toString()}`);
    } catch {
      setError('Erro de rede ao criar reunião.');
      setBusy(false);
    }
  };

  return (
    <AppShell>
      <div className="flex min-h-[calc(100dvh-9rem)] items-center justify-center">
        <div className="w-full max-w-xl">
        <PageHeader title="Seja bem-vindo!" subtitle="Crie uma reunião da Legacy." className="mb-6 animate-in-fade" />

        <Card className="animate-in-fade stagger-1">
          <CardHeader>
            <CardTitle>Nova reunião</CardTitle>
            <CardDescription>Escolha o setor e os detalhes da reunião.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={createMeeting} className="space-y-6">
              {(meIsStaff || meIsAdmin) && (
                <div className="space-y-2">
                  <Label>Setor</Label>
                  <Tabs value={sector} onValueChange={(v) => setSector(v as SetorReuniao)}>
                    <TabsList className={setores.length === 3 ? 'grid w-full grid-cols-3' : 'grid w-full grid-cols-2'}>
                      {setores.map((x) => (
                        <TabsTrigger key={x} value={x}>
                          {ROTULO_SETOR[x]}
                        </TabsTrigger>
                      ))}
                    </TabsList>
                  </Tabs>
                  {sector === 'avulsa' && (
                    <p className="text-xs text-muted-foreground">
                      Reunião sem cliente (interna, parceiro, entrevista). Não entra no ExecScore, no NPS nem no painel; a gravação fica só com os anfitriões.
                    </p>
                  )}
                </div>
              )}

              {sector === 'executoria' && (
                <div className="space-y-2">
                  <Label htmlFor="tenant">Cliente</Label>
                  <SearchableSelect
                    value={tenantId}
                    onValueChange={setTenantId}
                    options={clients.map((c) => ({ value: c.id, label: c.name }))}
                    placeholder={clients.length ? 'Selecione um cliente' : 'Carregando clientes…'}
                    searchPlaceholder="Buscar cliente…"
                    emptyText="Nenhum cliente encontrado."
                  />
                  {clients.length === 0 && (
                    <p className="text-xs text-muted-foreground">
                      Nenhum cliente disponível para a sua conta.
                    </p>
                  )}
                </div>
              )}

              {pedeEtapa && (
                <CampoEtapaFinanceira id="etapa" valor={etapaId} onChange={setEtapaId} grande />
              )}

              <div className="space-y-2">
                <Label htmlFor="title">Título da reunião</Label>
                <Input
                  id="title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={
                    sector === 'comercial'
                      ? 'Ex: Reunião com João Silva'
                      : sector === 'avulsa'
                        ? 'Ex: Alinhamento do time'
                        : 'Ex: Planejamento mensal'
                  }
                  required
                />
                <p className="text-xs text-muted-foreground">Define o nome da pasta no Drive.</p>
              </div>

              <div className="space-y-4 rounded-lg border border-border/60 bg-muted/30 p-4">
                <div className="flex items-center justify-between gap-4">
                  <Label htmlFor="record" className="cursor-pointer font-normal">
                    Gravar reunião
                  </Label>
                  <Switch id="record" checked={record} onCheckedChange={onRecordChange} />
                </div>
                <div className="flex items-center justify-between gap-4">
                  <Label htmlFor="transcribe" className="cursor-pointer font-normal">
                    Transcrever reunião
                  </Label>
                  <Switch
                    id="transcribe"
                    checked={transcribe}
                    onCheckedChange={onTranscribeChange}
                  />
                </div>
                {sector === 'executoria' && (
                  <OnboardingSwitch id="onboarding" checked={onboarding} onChange={setOnboarding} />
                )}
                <RestritaSwitch id="restrita" checked={restrita} onChange={setRestrita} />
              </div>

              {error && <p className="text-sm font-medium text-destructive">{error}</p>}

              <Button type="submit" disabled={busy} className="w-full gap-2">
                <Video className="h-4 w-4" />
                {busy ? 'Criando…' : 'Criar reunião'}
              </Button>
            </form>
          </CardContent>
        </Card>
        </div>
      </div>
    </AppShell>
  );
}
