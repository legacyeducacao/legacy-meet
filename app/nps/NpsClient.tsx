'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  Cell,
  LineChart,
  Line,
  PieChart,
  Pie,
  Tooltip,
  Legend,
  ResponsiveContainer,
  XAxis,
  YAxis,
  CartesianGrid,
} from 'recharts';
import {
  ClipboardList,
  Gauge,
  Star,
  MessageSquare,
  ThumbsUp,
  ChevronLeft,
  ChevronRight,
  Search,
  TrendingUp,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { AppShell } from '@/components/AppShell';
import { PageHeader } from '@/components/patterns/PageHeader';
import { EmptyState } from '@/components/patterns/EmptyState';
import { cn } from '@/lib/utils';
import { ROTULO_TIME, TIMES_EXECUTORIA, ehTimeExecutoria } from '@/lib/nps/timeExecutoria';
import {
  applyNpsFilters,
  categoryOf,
  emptyNpsFilters,
  hostsDoTime,
  isCategorySelected,
  presetRange,
  toggleCategory,
  toggleScore,
  trendByMonth,
  type DatePreset,
  type NpsCategory,
  type NpsFilters,
  type NpsResponse,
} from './npsFilters';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

// CSS variable color tokens
const COLOR_PROMOTOR = 'hsl(var(--chart-3))'; // green
const COLOR_NEUTRO = 'hsl(var(--chart-4))';   // amber
const COLOR_DETRATOR = 'hsl(var(--chart-5))'; // red
const COLOR_TREND = 'hsl(var(--chart-1))';

const CATEGORY_CHIPS: { cat: NpsCategory; label: string; activeClass: string }[] = [
  { cat: 'detrator', label: 'Detratores (0–6)', activeClass: 'bg-red-100 text-red-800 border-red-300' },
  { cat: 'neutro', label: 'Neutros (7–8)', activeClass: 'bg-amber-100 text-amber-800 border-amber-300' },
  { cat: 'promotor', label: 'Promotores (9–10)', activeClass: 'bg-green-100 text-green-800 border-green-300' },
];

const DATE_PRESETS: { key: DatePreset; label: string }[] = [
  { key: '7d', label: '7 dias' },
  { key: '30d', label: '30 dias' },
  { key: 'month', label: 'Este mês' },
  { key: 'quarter', label: 'Trimestre' },
];

const TOOLTIP_STYLE = {
  background: 'hsl(var(--background))',
  border: '1px solid hsl(var(--border))',
  borderRadius: 8,
  fontSize: 12,
};

function barColor(score: number): string {
  const cat = categoryOf(score);
  if (cat === 'promotor') return COLOR_PROMOTOR;
  if (cat === 'neutro') return COLOR_NEUTRO;
  return COLOR_DETRATOR;
}

function scoreBadgeClass(score: number): string {
  const cat = categoryOf(score);
  if (cat === 'promotor') return 'bg-green-100 text-green-800 border-green-200';
  if (cat === 'neutro') return 'bg-amber-100 text-amber-800 border-amber-200';
  return 'bg-red-100 text-red-800 border-red-200';
}

function npsColor(nps: number): string {
  if (nps >= 50) return 'text-green-600';
  if (nps >= 0) return 'text-amber-600';
  return 'text-red-600';
}

const PAGE_SIZE = 8;

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function KpiCard({
  title,
  value,
  icon: Icon,
  valueClassName,
}: {
  title: string;
  value: string | number;
  icon: React.ComponentType<{ className?: string }>;
  valueClassName?: string;
}) {
  return (
    <Card className="rounded-xl">
      <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
        <CardTitle className="text-sm font-medium text-muted-foreground">{title}</CardTitle>
        <Icon className="h-4 w-4 text-muted-foreground" />
      </CardHeader>
      <CardContent>
        <p className={cn('text-3xl font-bold', valueClassName)}>{value}</p>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export function NpsClient({ isAdmin }: { isAdmin: boolean }) {
  // --- Data ---
  const [responses, setResponses] = useState<NpsResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // --- Filters ---
  const [filters, setFilters] = useState<NpsFilters>(emptyNpsFilters);
  const patch = (p: Partial<NpsFilters>) => setFilters((f) => ({ ...f, ...p }));

  // --- Pagination ---
  const [page, setPage] = useState(1);

  // Fetch on mount
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    (async () => {
      try {
        const res = await fetch('/api/nps');
        if (!res.ok) throw new Error(await res.text());
        const json = await res.json();
        if (active) setResponses(json.responses ?? []);
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : 'erro');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Reset page whenever any filter changes
  useEffect(() => {
    setPage(1);
  }, [filters]);

  // --- Derived data for filter dropdowns ---
  const companies = useMemo(
    () =>
      ([...new Set(responses.map((r) => r.clientName).filter(Boolean))] as string[]).sort(),
    [responses],
  );

  // Com um time escolhido, a lista de usuários mostra só quem é daquele time.
  const hosts = useMemo(() => hostsDoTime(responses, filters.team), [responses, filters.team]);

  // --- Filtered set ---
  const filtered = useMemo(() => applyNpsFilters(responses, filters), [responses, filters]);

  const hasActiveFilter = useMemo(() => {
    const e = emptyNpsFilters();
    return (Object.keys(e) as (keyof NpsFilters)[]).some((k) =>
      k === 'scores' ? filters.scores.length > 0 : filters[k] !== e[k],
    );
  }, [filters]);

  const activePreset = useMemo<DatePreset | null>(() => {
    const found = DATE_PRESETS.find(({ key }) => {
      const r = presetRange(key);
      return r.from === filters.dateFrom && r.to === filters.dateTo;
    });
    return found?.key ?? null;
  }, [filters.dateFrom, filters.dateTo]);

  // --- KPI computations ---
  const kpis = useMemo(() => {
    const n = filtered.length;
    if (n === 0)
      return { nps: null, media: null, total: 0, pctPromotor: null };
    const promotores = filtered.filter((r) => r.score >= 9).length;
    const detratores = filtered.filter((r) => r.score <= 6).length;
    const nps = Math.round(((promotores - detratores) / n) * 100);
    const media = (filtered.reduce((a, r) => a + r.score, 0) / n).toFixed(1);
    const pctPromotor = Math.round((promotores / n) * 100);
    return { nps, media, total: n, pctPromotor };
  }, [filtered]);

  // --- Bar chart data (0-10) ---
  const barData = useMemo(() => {
    const counts: Record<number, number> = {};
    for (let i = 0; i <= 10; i++) counts[i] = 0;
    filtered.forEach((r) => {
      counts[r.score] = (counts[r.score] ?? 0) + 1;
    });
    return Array.from({ length: 11 }, (_, i) => ({ nota: i, total: counts[i] }));
  }, [filtered]);

  // --- Pie chart data ---
  const pieData = useMemo(() => {
    const promotores = filtered.filter((r) => r.score >= 9).length;
    const neutros = filtered.filter((r) => r.score >= 7 && r.score <= 8).length;
    const detratores = filtered.filter((r) => r.score <= 6).length;
    return [
      { name: 'Promotores', value: promotores, color: COLOR_PROMOTOR, cat: 'promotor' as NpsCategory },
      { name: 'Neutros', value: neutros, color: COLOR_NEUTRO, cat: 'neutro' as NpsCategory },
      { name: 'Detratores', value: detratores, color: COLOR_DETRATOR, cat: 'detrator' as NpsCategory },
    ];
  }, [filtered]);

  // --- Trend (NPS por mês) ---
  const trendData = useMemo(() => trendByMonth(filtered), [filtered]);

  // --- Pagination ---
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <AppShell>
    <div className="flex flex-col gap-6">
      <PageHeader
        title="NPS"
        subtitle="Acompanhe as avaliações de satisfação das reuniões."
        className="animate-in-fade"
      />

      {/* Filters */}
      <div className="flex flex-col gap-3">
        {/* Linha 1: dimensões e período */}
        <div className="flex flex-wrap items-center gap-3">
          <SearchableSelect
            value={filters.company}
            onValueChange={(v) => patch({ company: v })}
            options={companies.map((c) => ({ value: c, label: c }))}
            placeholder="Todas as empresas"
            searchPlaceholder="Buscar empresa…"
            emptyText="Nenhuma empresa."
            clearable
            className="h-10 w-52"
          />

          {/* Time da Executoria (Gestão, Financeira, CS) — admin only */}
          {isAdmin && (
            <SearchableSelect
              value={filters.team}
              onValueChange={(v) => {
                const team = ehTimeExecutoria(v) ? v : '';
                // A pessoa escolhida que não é do novo time sai do filtro.
                const host = filters.host && hostsDoTime(responses, team).includes(filters.host) ? filters.host : '';
                patch({ team, host });
              }}
              options={TIMES_EXECUTORIA.map((t) => ({ value: t, label: ROTULO_TIME[t] }))}
              placeholder="Todos os times"
              searchPlaceholder="Buscar time…"
              emptyText="Nenhum time."
              clearable
              className="h-10 w-52"
            />
          )}

          {/* Host filter — admin only, and only if ≥2 hosts */}
          {isAdmin && hosts.length >= 2 && (
            <SearchableSelect
              value={filters.host}
              onValueChange={(v) => patch({ host: v })}
              options={hosts.map((h) => ({ value: h, label: h }))}
              placeholder="Todos os usuários"
              searchPlaceholder="Buscar usuário…"
              emptyText="Nenhum usuário."
              clearable
              className="h-10 w-52"
            />
          )}

          <Input
            type="date"
            value={filters.dateFrom}
            onChange={(e) => patch({ dateFrom: e.target.value })}
            className="w-40 h-10"
            aria-label="Data inicial"
          />
          <Input
            type="date"
            value={filters.dateTo}
            onChange={(e) => patch({ dateTo: e.target.value })}
            className="w-40 h-10"
            aria-label="Data final"
          />

          <div className="flex items-center gap-1" role="group" aria-label="Períodos rápidos">
            {DATE_PRESETS.map(({ key, label }) => (
              <Button
                key={key}
                type="button"
                variant={activePreset === key ? 'default' : 'outline'}
                size="sm"
                className="h-8"
                aria-pressed={activePreset === key}
                onClick={() => {
                  if (activePreset === key) patch({ dateFrom: '', dateTo: '' });
                  else {
                    const r = presetRange(key);
                    patch({ dateFrom: r.from, dateTo: r.to });
                  }
                }}
              >
                {label}
              </Button>
            ))}
          </div>
        </div>

        {/* Linha 2: nota, comentário e busca */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Categoria">
            {CATEGORY_CHIPS.map(({ cat, label, activeClass }) => {
              const active = isCategorySelected(filters.scores, cat);
              return (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={active}
                  onClick={() => patch({ scores: toggleCategory(filters.scores, cat) })}
                  className={cn(
                    'h-8 rounded-full border px-3 text-xs font-medium transition-colors',
                    active
                      ? activeClass
                      : 'border-border bg-background text-muted-foreground hover:bg-muted',
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Nota">
            <span className="mr-1 text-xs text-muted-foreground">Nota</span>
            {Array.from({ length: 11 }, (_, n) => {
              const active = filters.scores.includes(n);
              return (
                <button
                  key={n}
                  type="button"
                  aria-pressed={active}
                  aria-label={`Nota ${n}`}
                  onClick={() => patch({ scores: toggleScore(filters.scores, n) })}
                  className={cn(
                    'h-8 w-8 rounded-md border text-xs font-semibold transition-colors',
                    active
                      ? scoreBadgeClass(n)
                      : 'border-border bg-background text-muted-foreground hover:bg-muted',
                  )}
                >
                  {n}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <Switch
              id="nps-only-comment"
              checked={filters.onlyWithComment}
              onCheckedChange={(v) => patch({ onlyWithComment: v === true })}
            />
            <Label htmlFor="nps-only-comment" className="text-xs text-muted-foreground">
              Somente com observações
            </Label>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              value={filters.search}
              onChange={(e) => patch({ search: e.target.value })}
              placeholder="Buscar em observações, respondente, reunião…"
              aria-label="Buscar"
              className="h-10 w-72 pl-8"
            />
          </div>

          {hasActiveFilter && (
            <Button
              variant="outline"
              size="sm"
              className="h-10"
              onClick={() => setFilters(emptyNpsFilters())}
            >
              Limpar
            </Button>
          )}
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {loading ? (
          <>
            {Array.from({ length: 4 }).map((_, i) => (
              <Card key={i} className="rounded-xl">
                <CardHeader className="pb-2">
                  <Skeleton className="h-4 w-24" />
                </CardHeader>
                <CardContent>
                  <Skeleton className="h-8 w-16" />
                </CardContent>
              </Card>
            ))}
          </>
        ) : (
          <>
            <KpiCard
              title="NPS"
              icon={Gauge}
              value={kpis.nps === null ? '—' : kpis.nps}
              valueClassName={kpis.nps === null ? '' : npsColor(kpis.nps)}
            />
            <KpiCard
              title="Média"
              icon={Star}
              value={kpis.media === null ? '—' : kpis.media}
            />
            <KpiCard
              title="Total de respostas"
              icon={MessageSquare}
              value={kpis.total}
            />
            <KpiCard
              title="% Promotores"
              icon={ThumbsUp}
              value={kpis.pctPromotor === null ? '—' : `${kpis.pctPromotor}%`}
            />
          </>
        )}
      </div>

      {/* Charts */}
      {!loading && !error && filtered.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-2">
          {/* Bar chart — distribution 0-10 */}
          <Card className="rounded-xl">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                Distribuição de notas (0–10)
                <span className="ml-2 font-normal">· clique para filtrar</span>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={barData} margin={{ top: 4, right: 8, left: -20, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                  <XAxis
                    dataKey="nota"
                    tick={{ fontSize: 12, fill: 'hsl(var(--muted-foreground))' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 12, fill: 'hsl(var(--muted-foreground))' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: 'hsl(var(--muted))' }}
                    contentStyle={TOOLTIP_STYLE}
                    formatter={(value) => [value, 'respostas']}
                    labelFormatter={(label) => `Nota ${label}`}
                  />
                  <Bar
                    dataKey="total"
                    radius={[4, 4, 0, 0]}
                    cursor="pointer"
                    onClick={(_, index) => {
                      const nota = barData[index]?.nota;
                      if (typeof nota === 'number') patch({ scores: toggleScore(filters.scores, nota) });
                    }}
                  >
                    {barData.map((entry) => (
                      <Cell
                        key={`cell-${entry.nota}`}
                        fill={barColor(entry.nota)}
                        fillOpacity={filters.scores.length === 0 || filters.scores.includes(entry.nota) ? 1 : 0.3}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          {/* Donut pie chart */}
          <Card className="rounded-xl">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                Detratores / Neutros / Promotores
                <span className="ml-2 font-normal">· clique para filtrar</span>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ResponsiveContainer width="100%" height={260}>
                <PieChart>
                  <Pie
                    data={pieData}
                    cx="50%"
                    cy="50%"
                    innerRadius={60}
                    outerRadius={90}
                    paddingAngle={2}
                    dataKey="value"
                    label={({ name, value }) => (value > 0 ? `${value}` : '')}
                    labelLine={false}
                    cursor="pointer"
                    onClick={(_, index) => {
                      const cat = pieData[index]?.cat;
                      if (cat) patch({ scores: toggleCategory(filters.scores, cat) });
                    }}
                  >
                    {pieData.map((entry) => (
                      <Cell
                        key={entry.name}
                        fill={entry.color}
                        fillOpacity={filters.scores.length === 0 || isCategorySelected(filters.scores, entry.cat) ? 1 : 0.3}
                      />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={TOOLTIP_STYLE}
                    formatter={(value, name) => [value, name]}
                  />
                  <Legend
                    iconType="circle"
                    iconSize={10}
                    formatter={(value) => (
                      <span style={{ fontSize: 12, color: 'hsl(var(--muted-foreground))' }}>
                        {value}
                      </span>
                    )}
                  />
                </PieChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Trend chart — NPS por mês */}
      {!loading && !error && trendData.length > 0 && (
        <Card className="rounded-xl">
          <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Evolução do NPS por mês
            </CardTitle>
            <TrendingUp className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <ResponsiveContainer width="100%" height={240}>
              <LineChart data={trendData} margin={{ top: 8, right: 16, left: -16, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 12, fill: 'hsl(var(--muted-foreground))' }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  domain={[-100, 100]}
                  ticks={[-100, -50, 0, 50, 100]}
                  tick={{ fontSize: 12, fill: 'hsl(var(--muted-foreground))' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ stroke: 'hsl(var(--border))' }}
                  contentStyle={TOOLTIP_STYLE}
                  formatter={(value, _name, item) => {
                    const p = item?.payload as { media?: number; total?: number } | undefined;
                    return [`${value} · média ${p?.media ?? '—'} · ${p?.total ?? 0} respostas`, 'NPS'];
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="nps"
                  stroke={COLOR_TREND}
                  strokeWidth={2}
                  dot={{ r: 4, fill: COLOR_TREND, strokeWidth: 0 }}
                  activeDot={{ r: 6 }}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      )}

      {/* Loading state — list skeletons */}
      {loading && (
        <div className="flex flex-col gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <Card key={i} className="rounded-xl">
              <CardHeader className="pb-2">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="mt-1 h-3 w-1/4" />
              </CardHeader>
              <CardContent>
                <Skeleton className="h-4 w-3/4" />
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Error state */}
      {error && (
        <Card className="rounded-xl">
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            Não foi possível carregar as respostas: {error}
          </CardContent>
        </Card>
      )}

      {/* Empty state */}
      {!loading && !error && filtered.length === 0 && (
        <EmptyState
          icon={<ClipboardList className="h-10 w-10" />}
          title="Nenhuma resposta de NPS encontrada"
          description="As avaliações dos clientes aparecem aqui assim que forem enviadas."
        />
      )}

      {/* Paginated list */}
      {!loading && !error && filtered.length > 0 && (
        <div className="flex flex-col gap-3">
          {pageItems.map((r) => (
            <Card key={r.id} className="rounded-xl">
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold leading-snug text-foreground">
                      {r.title ?? 'Reunião'}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {formatDate(r.createdAt)}
                      {r.clientName && (
                        <span className="ml-1 text-muted-foreground">· {r.clientName}</span>
                      )}
                    </p>
                  </div>
                  <Badge
                    variant="outline"
                    className={cn('shrink-0 text-sm font-bold border', scoreBadgeClass(r.score))}
                  >
                    {r.score}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="flex flex-col gap-1.5">
                {r.comment && (
                  <p className="text-sm text-foreground">
                    <span className="font-medium text-muted-foreground">Observações: </span>
                    {r.comment}
                  </p>
                )}
                {r.respondentName && (
                  <p className="text-xs text-muted-foreground">
                    Respondido por: <span className="font-medium">{r.respondentName}</span>
                  </p>
                )}
                {isAdmin && r.hostName && (
                  <p className="text-xs text-muted-foreground">
                    Anfitrião: <span className="font-medium">{r.hostName}</span>
                  </p>
                )}
              </CardContent>
            </Card>
          ))}

          {/* Pagination controls */}
          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-2 pt-2">
              <Button
                variant="outline"
                size="sm"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="h-4 w-4" />
                Anterior
              </Button>
              <span className="text-sm text-muted-foreground">
                {safePage} / {totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Próxima
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
    </AppShell>
  );
}
