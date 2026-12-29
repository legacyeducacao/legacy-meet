'use client';
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Search, Trash2, UserPlus } from 'lucide-react';
import { toast } from '@/components/ui/custom-toast';

import { AppShell } from '@/components/AppShell';
import { PageHeader } from '@/components/patterns/PageHeader';
import { EmptyState } from '@/components/patterns/EmptyState';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

type Sector = 'comercial' | 'executoria' | 'ambos';
type Funcao = 'sdr' | 'closer';
/** Função só existe para quem tem acesso ao Comercial. */
const temComercial = (s: Sector | null) => s === 'comercial' || s === 'ambos';
const SEM_FUNCAO = 'nenhuma';
/** Time da Executoria (NPS por time). null = automático pelo Plan. */
type Time = 'gestao' | 'financeira' | 'cs';
type EscolhaTime = Time | 'nenhum' | null;
const TIME_AUTOMATICO = 'auto';
const ROTULO_TIME_CURTO: Record<Time, string> = { gestao: 'Gestão', financeira: 'Financeira', cs: 'CS' };
type UserRow = {
  id: string;
  name: string | null;
  email: string;
  isAdmin: boolean;
  sector: Sector | null;
  /** Permissão 'kickoff_impulsao.manage'. */
  kickoffImpulsao?: boolean;
  /** Comercial: SDR agenda para um Closer; Closer conduz. */
  funcaoComercial?: Funcao | null;
  /** Permissão "Ver todas as gravações" (sem ser admin). */
  verTodasGravacoes?: boolean;
  /** Permissão "Gerenciar agendamentos pelo link". */
  agendamentos?: boolean;
  /** Permissão "Ver a agenda da equipe" (liderança). */
  verAgendaEquipe?: boolean;
  /** Time escolhido no Meet (null = automático). */
  timeExecutoria?: EscolhaTime;
  /** Time que o automático dá (executor financeiro no Plan, executor, ou nenhum). */
  timeAutomatico?: Time | null;
};

function getInitials(name: string | null, email: string): string {
  if (name) {
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    return parts[0].slice(0, 2).toUpperCase();
  }
  return email.slice(0, 2).toUpperCase();
}

export default function UsuariosClient({ meId }: { meId: string }) {
  const router = useRouter();
  const [users, setUsers] = React.useState<UserRow[]>([]);
  const [loadError, setLoadError] = React.useState('');
  const [loading, setLoading] = React.useState(true);

  // form state
  const [name, setName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [sector, setSector] = React.useState<Sector>('ambos');
  const [funcao, setFuncao] = React.useState<Funcao | null>(null);
  const [formError, setFormError] = React.useState('');
  const [formMsg, setFormMsg] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  // Busca (nome ou e-mail) e filtro por setor da lista.
  const [busca, setBusca] = React.useState('');
  const [filtroSetor, setFiltroSetor] = React.useState<'todos' | Sector>('todos');
  const semAcento = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const visiveis = React.useMemo(() => {
    const q = semAcento(busca.trim());
    return users.filter(
      (u) =>
        (filtroSetor === 'todos' || (u.sector ?? 'ambos') === filtroSetor) &&
        (!q || semAcento(`${u.name ?? ''} ${u.email}`).includes(q)),
    );
  }, [users, busca, filtroSetor]);

  // Remoção de quem saiu da empresa (confirmação antes).
  const [remover, setRemover] = React.useState<UserRow | null>(null);
  const [removendo, setRemovendo] = React.useState(false);
  const confirmarRemocao = async () => {
    if (!remover) return;
    setRemovendo(true);
    try {
      const res = await fetch(`/api/admin/users?userId=${encodeURIComponent(remover.id)}`, { method: 'DELETE' });
      if (!res.ok) {
        toast.error('Não foi possível remover: ' + ((await res.text()) || 'erro desconhecido'));
        return;
      }
      toast.success(`${remover.name ?? remover.email} foi removido.`);
      setRemover(null);
      await loadUsers();
    } catch {
      toast.error('Erro de rede ao remover. Tente de novo.');
    } finally {
      setRemovendo(false);
    }
  };

  // per-row saving state: userId → 'saving' | undefined
  const [saving, setSaving] = React.useState<Record<string, boolean>>({});

  const loadUsers = React.useCallback(async () => {
    setLoadError('');
    setLoading(true);
    try {
      const res = await fetch('/api/admin/users');
      if (!res.ok) { setLoadError('Erro ao carregar usuários.'); return; }
      const json = await res.json();
      setUsers(json.users ?? []);
    } catch {
      setLoadError('Erro de rede ao carregar usuários.');
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => { loadUsers(); }, [loadUsers]);

  const patchUser = React.useCallback(
    async (
      u: UserRow,
      mudancas: {
        isAdmin?: boolean;
        sector?: Sector;
        kickoffImpulsao?: boolean;
        funcaoComercial?: Funcao | null;
        verTodasGravacoes?: boolean;
        agendamentos?: boolean;
        verAgendaEquipe?: boolean;
        timeExecutoria?: EscolhaTime;
      },
    ) => {
      const userId = u.id;
      setSaving((prev) => ({ ...prev, [userId]: true }));
      try {
        const res = await fetch('/api/admin/users', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId,
            isAdmin: mudancas.isAdmin ?? u.isAdmin,
            sector: mudancas.sector ?? u.sector ?? 'ambos',
            ...(typeof mudancas.kickoffImpulsao === 'boolean' ? { kickoffImpulsao: mudancas.kickoffImpulsao } : {}),
            ...('funcaoComercial' in mudancas ? { funcaoComercial: mudancas.funcaoComercial } : {}),
            ...(typeof mudancas.verTodasGravacoes === 'boolean' ? { verTodasGravacoes: mudancas.verTodasGravacoes } : {}),
            ...(typeof mudancas.agendamentos === 'boolean' ? { agendamentos: mudancas.agendamentos } : {}),
            ...(typeof mudancas.verAgendaEquipe === 'boolean' ? { verAgendaEquipe: mudancas.verAgendaEquipe } : {}),
            ...('timeExecutoria' in mudancas ? { timeExecutoria: mudancas.timeExecutoria } : {}),
          }),
        });
        if (!res.ok) {
          const text = await res.text();
          console.error('Falha ao salvar usuário:', text);
          toast.error('Falha ao salvar usuário: ' + (text || 'erro desconhecido'));
          await loadUsers();
          return;
        }
        await loadUsers();
      } catch (err) {
        console.error('Erro de rede ao salvar usuário:', err);
      } finally {
        setSaving((prev) => ({ ...prev, [userId]: false }));
      }
    },
    [loadUsers],
  );

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFormError('');
    setFormMsg('');
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          password,
          name: name.trim(),
          sector,
          funcaoComercial: temComercial(sector) ? funcao : null,
        }),
      });
      if (!res.ok) {
        const text = await res.text();
        setFormError(text || 'Falha ao criar usuário.');
        return;
      }
      setFormMsg('Usuário criado com sucesso.');
      setName(''); setEmail(''); setPassword(''); setSector('ambos'); setFuncao(null);
      await loadUsers();
      router.refresh();
    } catch {
      setFormError('Erro de rede. Tente novamente.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell>
      <div className="flex flex-col gap-6 lg:h-[calc(100dvh-9rem)]">
        <PageHeader
          title="Usuários"
          subtitle="Gerencie quem acessa o Legacy Meet."
          className="animate-in-fade"
        />

        <div className="grid gap-6 lg:grid-cols-3 lg:min-h-0 lg:flex-1">
          {/* Create-user form */}
          <Card className="lg:col-span-1">
            <CardHeader>
              <CardTitle>Novo usuário</CardTitle>
              <CardDescription>Preencha os dados para criar um acesso.</CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={onSubmit} className="space-y-4">
                <div className="space-y-1">
                  <Label htmlFor="u-name">Nome</Label>
                  <Input
                    id="u-name"
                    type="text"
                    placeholder="Nome completo"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                    autoComplete="off"
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="u-email">E-mail</Label>
                  <Input
                    id="u-email"
                    type="email"
                    placeholder="usuario@email.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    autoComplete="off"
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="u-password">Senha</Label>
                  <Input
                    id="u-password"
                    type="password"
                    placeholder="Senha inicial"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    autoComplete="new-password"
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="u-sector">Setor</Label>
                  <Select
                    value={sector}
                    onValueChange={(v) => setSector(v as Sector)}
                  >
                    <SelectTrigger id="u-sector">
                      <SelectValue placeholder="Selecione o setor" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="comercial">Comercial</SelectItem>
                      <SelectItem value="executoria">Executoria</SelectItem>
                      <SelectItem value="ambos">Acesso geral</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {temComercial(sector) && (
                  <div className="space-y-1">
                    <Label htmlFor="u-funcao">Função no Comercial</Label>
                    <Select
                      value={funcao ?? SEM_FUNCAO}
                      onValueChange={(v) => setFuncao(v === SEM_FUNCAO ? null : (v as Funcao))}
                    >
                      <SelectTrigger id="u-funcao">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={SEM_FUNCAO}>Nenhuma</SelectItem>
                        <SelectItem value="sdr">SDR</SelectItem>
                        <SelectItem value="closer">Closer</SelectItem>
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">
                      O SDR escolhe o Closer ao agendar. O sistema não deixa marcar o mesmo Closer duas vezes no mesmo horário.
                    </p>
                  </div>
                )}

                {formError && (
                  <p className="text-sm font-medium text-destructive">{formError}</p>
                )}
                {formMsg && (
                  <p className="text-sm text-primary font-medium">{formMsg}</p>
                )}

                <Button type="submit" disabled={busy} className="w-full gap-2">
                  <UserPlus className="h-4 w-4" />
                  {busy ? 'Criando…' : 'Criar usuário'}
                </Button>
              </form>
            </CardContent>
          </Card>

          {/* User list */}
          <Card className="lg:col-span-2 lg:flex lg:min-h-0 lg:flex-col">
            <CardHeader>
              <CardTitle>Usuários cadastrados</CardTitle>
              <CardDescription>Todos os usuários com acesso à plataforma.</CardDescription>
              <div className="flex flex-col gap-2 pt-2 sm:flex-row">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={busca}
                    onChange={(e) => setBusca(e.target.value)}
                    placeholder="Buscar por nome ou e-mail"
                    aria-label="Buscar usuários"
                    className="pl-8"
                  />
                </div>
                <Select value={filtroSetor} onValueChange={(v) => setFiltroSetor(v as 'todos' | Sector)}>
                  <SelectTrigger className="sm:w-44" aria-label="Filtrar por setor">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="todos">Todos os setores</SelectItem>
                    <SelectItem value="comercial">Comercial</SelectItem>
                    <SelectItem value="executoria">Executoria</SelectItem>
                    <SelectItem value="ambos">Acesso geral</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardHeader>
            <CardContent className="lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
              {loadError && (
                <p className="text-sm font-medium text-destructive">{loadError}</p>
              )}

              {loading && !loadError && (
                <div className="space-y-2">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <Skeleton key={i} className="h-10 w-full rounded-md" />
                  ))}
                </div>
              )}

              {!loading && !loadError && users.length === 0 && (
                <EmptyState
                  icon={<UserPlus className="h-8 w-8" />}
                  title="Nenhum usuário encontrado"
                  description="Convide o primeiro pelo formulário ao lado."
                />
              )}

              {!loading && !loadError && users.length > 0 && (
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-card">
                    <TableRow>
                      <TableHead>Nome</TableHead>
                      <TableHead>E-mail</TableHead>
                      <TableHead>Admin</TableHead>
                      <TableHead>Setor</TableHead>
                      <TableHead title="SDR agenda para um Closer; o Closer conduz a reunião">Função</TableHead>
                      <TableHead title="Time na Executoria, usado no NPS por time. Automático: executor financeiro do Plan vai para Financeira; os demais executores, para Gestão">Time</TableHead>
                      <TableHead title="Gerenciar os kickoffs do Impulsão (admin já tem)">Kickoffs</TableHead>
                      <TableHead title="Vê as gravações de todos os setores, como um admin (admin já tem)">Todas gravações</TableHead>
                      <TableHead title="Gera e troca os links de agendamento das empresas e cancela agendamentos (admin e quem conduz o agendamento já podem)">Agendamentos</TableHead>
                      <TableHead title="Vê a agenda completa dos colegas: título, cliente e participantes (admin já vê). Sem ela, a agenda de um colega mostra só os horários ocupados">Agenda da equipe</TableHead>
                      <TableHead className="w-10"><span className="sr-only">Remover</span></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visiveis.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={11} className="py-6 text-center text-sm text-muted-foreground">
                          Nenhum usuário com esse filtro.
                        </TableCell>
                      </TableRow>
                    )}
                    {visiveis.map((u) => (
                      <TableRow key={u.id}>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <Avatar className="h-7 w-7 text-xs">
                              <AvatarFallback>{getInitials(u.name, u.email)}</AvatarFallback>
                            </Avatar>
                            <span>{u.name ?? '—'}</span>
                          </div>
                        </TableCell>
                        <TableCell className="text-muted-foreground">{u.email}</TableCell>
                        <TableCell>
                          <Switch
                            checked={u.isAdmin}
                            disabled={saving[u.id]}
                            onCheckedChange={(checked) => patchUser(u, { isAdmin: checked })}
                          />
                        </TableCell>
                        <TableCell>
                          <Select
                            value={u.sector ?? 'ambos'}
                            disabled={saving[u.id]}
                            onValueChange={(v) => patchUser(u, { sector: v as Sector })}
                          >
                            <SelectTrigger className="h-8 w-32">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="comercial">Comercial</SelectItem>
                              <SelectItem value="executoria">Executoria</SelectItem>
                              <SelectItem value="ambos">Acesso geral</SelectItem>
                            </SelectContent>
                          </Select>
                        </TableCell>
                        <TableCell>
                          {temComercial(u.sector ?? 'ambos') ? (
                            <Select
                              value={u.funcaoComercial ?? SEM_FUNCAO}
                              disabled={saving[u.id]}
                              onValueChange={(v) => patchUser(u, { funcaoComercial: v === SEM_FUNCAO ? null : (v as Funcao) })}
                            >
                              <SelectTrigger className="h-8 w-28" aria-label={`Função no Comercial: ${u.name ?? u.email}`}>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value={SEM_FUNCAO}>Nenhuma</SelectItem>
                                <SelectItem value="sdr">SDR</SelectItem>
                                <SelectItem value="closer">Closer</SelectItem>
                              </SelectContent>
                            </Select>
                          ) : (
                            <span className="text-xs text-muted-foreground">Só Comercial</span>
                          )}
                        </TableCell>
                        <TableCell>
                          {(u.sector ?? 'ambos') !== 'comercial' ? (
                            <Select
                              value={u.timeExecutoria ?? TIME_AUTOMATICO}
                              disabled={saving[u.id]}
                              onValueChange={(v) =>
                                patchUser(u, { timeExecutoria: v === TIME_AUTOMATICO ? null : (v as EscolhaTime) })
                              }
                            >
                              <SelectTrigger className="h-8 w-40" aria-label={`Time na Executoria: ${u.name ?? u.email}`}>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value={TIME_AUTOMATICO}>
                                  {`Automático (${u.timeAutomatico ? ROTULO_TIME_CURTO[u.timeAutomatico] : 'sem time'})`}
                                </SelectItem>
                                <SelectItem value="gestao">Gestão</SelectItem>
                                <SelectItem value="financeira">Financeira</SelectItem>
                                <SelectItem value="cs">CS</SelectItem>
                                <SelectItem value="nenhum">Nenhum time</SelectItem>
                              </SelectContent>
                            </Select>
                          ) : (
                            <span className="text-xs text-muted-foreground">Só Executoria</span>
                          )}
                        </TableCell>
                        <TableCell>
                          <Switch
                            aria-label={`Kickoffs Impulsão: ${u.name ?? u.email}`}
                            checked={!!u.kickoffImpulsao}
                            disabled={saving[u.id]}
                            onCheckedChange={(checked) => patchUser(u, { kickoffImpulsao: checked })}
                          />
                        </TableCell>
                        <TableCell>
                          <Switch
                            aria-label={`Ver todas as gravações: ${u.name ?? u.email}`}
                            title={u.isAdmin ? 'Admin já vê todas' : 'Ver todas as gravações'}
                            checked={u.isAdmin || !!u.verTodasGravacoes}
                            disabled={saving[u.id] || u.isAdmin}
                            onCheckedChange={(checked) => patchUser(u, { verTodasGravacoes: checked })}
                          />
                        </TableCell>
                        <TableCell>
                          <Switch
                            aria-label={`Gerenciar agendamentos: ${u.name ?? u.email}`}
                            title={u.isAdmin ? 'Admin já gerencia' : 'Gerenciar agendamentos pelo link'}
                            checked={u.isAdmin || !!u.agendamentos}
                            disabled={saving[u.id] || u.isAdmin}
                            onCheckedChange={(checked) => patchUser(u, { agendamentos: checked })}
                          />
                        </TableCell>
                        <TableCell>
                          <Switch
                            aria-label={`Ver a agenda da equipe: ${u.name ?? u.email}`}
                            title={u.isAdmin ? 'Admin já vê' : 'Ver a agenda completa dos colegas'}
                            checked={u.isAdmin || !!u.verAgendaEquipe}
                            disabled={saving[u.id] || u.isAdmin}
                            onCheckedChange={(checked) => patchUser(u, { verAgendaEquipe: checked })}
                          />
                        </TableCell>
                        <TableCell>
                          {u.id !== meId && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-muted-foreground hover:text-destructive"
                              aria-label={`Remover ${u.name ?? u.email}`}
                              title="Remover (saiu da empresa)"
                              disabled={saving[u.id]}
                              onClick={() => setRemover(u)}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
      <AlertDialog open={!!remover} onOpenChange={(open) => { if (!open && !removendo) setRemover(null); }}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Remover {remover?.name ?? remover?.email}?</AlertDialogTitle>
            <AlertDialogDescription>
              O acesso é apagado em todos os projetos (Meet, Plan, ExecScore, LegacyFin): a pessoa não entra mais e o
              e-mail {remover?.email} fica livre. As reuniões, gravações e NPS antigos continuam com o nome dela. Não dá
              para desfazer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removendo}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={removendo}
              onClick={(e) => {
                e.preventDefault();
                void confirmarRemocao();
              }}
            >
              {removendo ? 'Removendo…' : 'Remover'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppShell>
  );
}
