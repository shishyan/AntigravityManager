import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  BarChart3,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  Gauge,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { ipc } from '@/ipc/manager';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/use-toast';

function formatTokens(n: number): string {
  if (!Number.isFinite(n)) return '0';
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

function formatUsd(n: number): string {
  if (!Number.isFinite(n)) return '$0.00';
  if (n >= 100) return `$${n.toFixed(0)}`;
  if (n >= 1) return `$${n.toFixed(2)}`;
  return `$${n.toFixed(4)}`;
}

export const SwitchboardPage: React.FC = () => {
  const { toast } = useToast();
  const [selectedConvoId, setSelectedConvoId] = useState<string | undefined>(undefined);
  const [exportingMd, setExportingMd] = useState(false);

  const overviewQuery = useQuery({
    queryKey: ['switchboard', 'overview', selectedConvoId],
    queryFn: () => ipc.client.switchboard.getOverview({ conversationId: selectedConvoId }),
    refetchInterval: 30_000,
  });

  const usageQuery = useQuery({
    queryKey: ['switchboard', 'usage'],
    queryFn: () => ipc.client.switchboard.getUsageStats({ forceRefresh: false }),
    staleTime: 60_000,
  });

  const healthQuery = useQuery({
    queryKey: ['switchboard', 'health'],
    queryFn: () => ipc.client.switchboard.getConversationHealth(),
    staleTime: 60_000,
  });

  const overview = overviewQuery.data;
  const activeContext = overview?.activeContext;
  const tokenBase = overview?.tokenBase;
  const usage = usageQuery.data;
  const health = healthQuery.data;

  const recentDaily = useMemo(() => {
    const daily = usage?.stats?.daily ?? [];
    return daily.slice(-14);
  }, [usage?.stats?.daily]);

  const maxDailyTokens = useMemo(() => {
    return Math.max(
      1,
      ...recentDaily.map((d) => d.input + d.output + d.cache + d.reasoning),
    );
  }, [recentDaily]);

  const handleRefreshAll = async () => {
    await Promise.all([
      overviewQuery.refetch(),
      usageQuery.refetch(),
      healthQuery.refetch(),
    ]);
  };

  const handleForceRefreshUsage = async () => {
    try {
      await ipc.client.switchboard.getUsageStats({ forceRefresh: true });
      await usageQuery.refetch();
      toast({
        title: 'Usage stats refreshed',
        description: 'Re-synced local Antigravity trajectory telemetry.',
      });
    } catch (error) {
      toast({
        title: 'Refresh failed',
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive',
      });
    }
  };

  const handleExportMarkdown = async () => {
    const id = activeContext?.conversationId || selectedConvoId;
    if (!id) return;
    setExportingMd(true);
    try {
      const res = await ipc.client.switchboard.exportConversationMarkdown({ conversationId: id });
      if (!res.markdown) {
        toast({
          title: 'Markdown export unavailable',
          description: 'The local Antigravity server returned no markdown for this conversation.',
          variant: 'destructive',
        });
        return;
      }
      await navigator.clipboard.writeText(res.markdown);
      toast({
        title: 'Copied to clipboard',
        description: `Exported ${res.markdown.length.toLocaleString()} characters of conversation Markdown.`,
      });
    } catch (error) {
      toast({
        title: 'Export failed',
        description: error instanceof Error ? error.message : String(error),
        variant: 'destructive',
      });
    } finally {
      setExportingMd(false);
    }
  };

  const cacheHitRate = useMemo(() => {
    const s = usage?.stats;
    if (!s) return 0;
    const denom = s.totalInput + s.totalCache;
    return denom > 0 ? Math.round((s.totalCache / denom) * 100) : 0;
  }, [usage?.stats]);

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <Gauge className="text-primary h-6 w-6" />
            <h1 className="text-2xl font-semibold tracking-tight">Switchboard Insights</h1>
            {overview?.serverConnected ? (
              <Badge variant="outline" className="gap-1.5 border-emerald-500/40 text-emerald-600 dark:text-emerald-400">
                <Wifi className="h-3.5 w-3.5" />
                LS Connected :{overview.serverPort}
              </Badge>
            ) : (
              <Badge variant="outline" className="gap-1.5 border-amber-500/40 text-amber-600 dark:text-amber-400">
                <WifiOff className="h-3.5 w-3.5" />
                IDE / Hub Offline
              </Badge>
            )}
          </div>
          <p className="text-muted-foreground text-sm">
            Unified context-window token budget, all-time usage &amp; cost analytics, and conversation index guard.
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={handleRefreshAll}
          disabled={overviewQuery.isFetching || usageQuery.isFetching || healthQuery.isFetching}
        >
          <RefreshCw
            className={`mr-2 h-4 w-4 ${
              overviewQuery.isFetching || usageQuery.isFetching || healthQuery.isFetching
                ? 'animate-spin'
                : ''
            }`}
          />
          Refresh
        </Button>
      </div>

      <Tabs defaultValue="budget" className="space-y-4">
        <TabsList>
          <TabsTrigger value="budget" className="gap-2">
            <Cpu className="h-4 w-4" />
            Token Budget &amp; Context
          </TabsTrigger>
          <TabsTrigger value="usage" className="gap-2">
            <BarChart3 className="h-4 w-4" />
            Usage Stats &amp; Costs
          </TabsTrigger>
          <TabsTrigger value="guard" className="gap-2">
            {health && health.missing > 0 ? (
              <ShieldAlert className="h-4 w-4 text-amber-500" />
            ) : (
              <ShieldCheck className="h-4 w-4" />
            )}
            Conversation Guard
            {health && health.missing > 0 ? (
              <Badge variant="destructive" className="ml-1 px-1.5 py-0 text-[10px]">
                {health.missing}
              </Badge>
            ) : null}
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: TOKEN BUDGET & CONTEXT */}
        <TabsContent value="budget" className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            {/* Customization Budget */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Customization Token Budget</CardTitle>
                <CardDescription>
                  MCP tools, rules, skills, and workflows loaded by the active Antigravity server
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {tokenBase ? (
                  <>
                    <div className="space-y-1.5">
                      <div className="flex items-baseline justify-between text-sm">
                        <span className="font-medium">
                          {formatTokens(tokenBase.totalTokens)} /{' '}
                          {formatTokens(tokenBase.customizationBudget)} tokens
                        </span>
                        <span className="text-muted-foreground">{tokenBase.usedPercent}% used</span>
                      </div>
                      <div className="bg-muted h-2.5 w-full overflow-hidden rounded-full">
                        <div
                          className="bg-primary h-full rounded-full transition-all"
                          style={{ width: `${Math.min(100, Math.max(0, tokenBase.usedPercent))}%` }}
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      {tokenBase.categories.map((cat) => (
                        <details
                          key={cat.name}
                          className="border-border rounded-lg border px-3 py-2 text-sm"
                        >
                          <summary className="flex cursor-pointer items-center justify-between font-medium">
                            <span>{cat.name}</span>
                            <span className="text-muted-foreground">
                              {formatTokens(cat.totalTokens)} ({cat.items.length})
                            </span>
                          </summary>
                          <div className="mt-2 space-y-1 border-t pt-2 text-xs">
                            {cat.items.slice(0, 25).map((item) => (
                              <div key={item.name} className="flex items-center justify-between gap-2">
                                <span className="truncate">{item.name}</span>
                                <span className="text-muted-foreground shrink-0 font-mono">
                                  {formatTokens(item.tokens)}
                                </span>
                              </div>
                            ))}
                          </div>
                        </details>
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="text-muted-foreground text-sm">
                    {overview?.serverConnected
                      ? 'No customization token budget returned by this server.'
                      : 'Open Antigravity IDE or Antigravity App to inspect live MCP, rule, and skill token budgets.'}
                  </p>
                )}
              </CardContent>
            </Card>

            {/* Active Conversation Context Window */}
            <Card>
              <CardHeader>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <CardTitle className="text-base">Conversation Context Window</CardTitle>
                    <CardDescription>
                      Per-category token breakdown for any recent conversation
                    </CardDescription>
                  </div>
                  {activeContext ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleExportMarkdown}
                      disabled={exportingMd}
                    >
                      {exportingMd ? (
                        <Download className="mr-1.5 h-3.5 w-3.5 animate-pulse" />
                      ) : (
                        <Copy className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      Copy MD
                    </Button>
                  ) : null}
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {overview?.recentConversations && overview.recentConversations.length > 0 ? (
                  <select
                    className="border-input bg-background w-full rounded-md border px-3 py-1.5 text-sm"
                    value={selectedConvoId || overview.recentConversations[0]?.id || ''}
                    onChange={(e) => setSelectedConvoId(e.target.value)}
                  >
                    {overview.recentConversations.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                ) : null}

                {activeContext ? (
                  <>
                    <div className="space-y-1.5">
                      <div className="flex items-baseline justify-between text-sm">
                        <span className="truncate font-medium">
                          {formatTokens(activeContext.usedTokens)} /{' '}
                          {formatTokens(activeContext.maxTokens)} tokens
                        </span>
                        <span className="text-muted-foreground shrink-0">
                          {activeContext.percentage.toFixed(1)}% · {activeContext.model || 'Unknown model'}
                        </span>
                      </div>
                      <div className="bg-muted flex h-2.5 w-full overflow-hidden rounded-full">
                        {activeContext.categories.map((cat) => (
                          <div
                            key={cat.name}
                            title={`${cat.name}: ${formatTokens(cat.tokens)}`}
                            style={{
                              width: `${Math.max(1, cat.percentage)}%`,
                              backgroundColor: cat.color,
                            }}
                          />
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      {activeContext.categories.map((cat) => (
                        <div
                          key={cat.name}
                          className="flex items-center justify-between text-xs"
                        >
                          <div className="flex items-center gap-2">
                            <span
                              className="h-2.5 w-2.5 rounded-full"
                              style={{ backgroundColor: cat.color }}
                            />
                            <span>{cat.name}</span>
                            <span className="text-muted-foreground">({cat.count})</span>
                          </div>
                          <span className="font-mono">
                            {formatTokens(cat.tokens)} ({cat.percentage.toFixed(1)}%)
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-wrap gap-2 pt-1">
                      <Badge variant="secondary">
                        Max Out: {formatTokens(activeContext.completionConfig.maxOutputTokens)}
                      </Badge>
                      <Badge variant="secondary">
                        Temp: {activeContext.completionConfig.temperature}
                      </Badge>
                      <Badge variant="secondary">
                        TopP: {activeContext.completionConfig.topP}
                      </Badge>
                    </div>
                  </>
                ) : (
                  <p className="text-muted-foreground text-sm">
                    {overview?.serverConnected
                      ? 'Select a conversation with active trajectory metadata.'
                      : 'Start Antigravity IDE or Antigravity App to inspect live context windows.'}
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* TAB 2: USAGE STATS & COSTS */}
        <TabsContent value="usage" className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-muted-foreground text-sm">
              Aggregated across all local Antigravity conversations (cached on disk for fast reload).
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={handleForceRefreshUsage}
              disabled={usageQuery.isFetching}
            >
              <RefreshCw className={`mr-2 h-3.5 w-3.5 ${usageQuery.isFetching ? 'animate-spin' : ''}`} />
              Force Full Rescan
            </Button>
          </div>

          {usage?.stats ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Card>
                  <CardHeader className="pb-2">
                    <CardDescription>Total Tokens</CardDescription>
                    <CardTitle className="text-2xl">{formatTokens(usage.stats.totalTokens)}</CardTitle>
                  </CardHeader>
                  <CardContent className="text-muted-foreground text-xs">
                    In {formatTokens(usage.stats.totalInput)} · Out {formatTokens(usage.stats.totalOutput)}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2">
                    <CardDescription>Estimated API Cost</CardDescription>
                    <CardTitle className="text-2xl">{formatUsd(usage.estimatedTotalCostUsd)}</CardTitle>
                  </CardHeader>
                  <CardContent className="text-muted-foreground text-xs">
                    Priced via LiteLLM catalog
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2">
                    <CardDescription>Total API Calls</CardDescription>
                    <CardTitle className="text-2xl">{usage.stats.totalCalls.toLocaleString()}</CardTitle>
                  </CardHeader>
                  <CardContent className="text-muted-foreground text-xs">
                    {usage.stats.cascades.length} top conversations tracked
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2">
                    <CardDescription>Prompt Cache Hit Rate</CardDescription>
                    <CardTitle className="text-2xl">{cacheHitRate}%</CardTitle>
                  </CardHeader>
                  <CardContent className="text-muted-foreground text-xs">
                    Cache {formatTokens(usage.stats.totalCache)} · Reason {formatTokens(usage.stats.totalReasoning)}
                  </CardContent>
                </Card>
              </div>

              {/* 14-day Activity Bar Chart */}
              {recentDaily.length > 0 ? (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Recent Daily Token Activity</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="flex h-36 items-end gap-2">
                      {recentDaily.map((d) => {
                        const total = d.input + d.output + d.cache + d.reasoning;
                        const pct = Math.max(4, Math.round((total / maxDailyTokens) * 100));
                        return (
                          <div
                            key={d.date}
                            className="flex flex-1 flex-col items-center gap-1"
                            title={`${d.date}: ${formatTokens(total)} tokens (${d.calls} calls)`}
                          >
                            <div className="flex h-28 w-full items-end">
                              <div
                                className="bg-primary/80 hover:bg-primary w-full rounded-t transition-all"
                                style={{ height: `${pct}%` }}
                              />
                            </div>
                            <span className="text-muted-foreground text-[10px]">
                              {d.date.slice(5)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </CardContent>
                </Card>
              ) : null}

              {/* Per-Model Breakdown */}
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Model Breakdown &amp; Estimated Cost</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="text-muted-foreground border-b text-xs">
                        <tr>
                          <th className="py-2 pr-4">Model</th>
                          <th className="py-2 pr-4 text-right">Calls</th>
                          <th className="py-2 pr-4 text-right">Input</th>
                          <th className="py-2 pr-4 text-right">Cache</th>
                          <th className="py-2 pr-4 text-right">Output</th>
                          <th className="py-2 text-right">Est. Cost</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {usage.modelCosts.map((m) => (
                          <tr key={m.model}>
                            <td className="py-2 pr-4 font-medium">{m.displayName}</td>
                            <td className="py-2 pr-4 text-right font-mono">{m.calls.toLocaleString()}</td>
                            <td className="py-2 pr-4 text-right font-mono">{formatTokens(m.input)}</td>
                            <td className="py-2 pr-4 text-right font-mono">{formatTokens(m.cache)}</td>
                            <td className="py-2 pr-4 text-right font-mono">{formatTokens(m.output)}</td>
                            <td className="py-2 text-right font-mono">{formatUsd(m.costUsd)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            </>
          ) : (
            <Card>
              <CardContent className="py-8 text-center text-sm">
                <p className="text-muted-foreground">
                  {usageQuery.isLoading
                    ? 'Scanning local Antigravity usage telemetry...'
                    : usage?.error || 'No usage data available yet.'}
                </p>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* TAB 3: CONVERSATION GUARD */}
        <TabsContent value="guard" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base">Conversation Index Health</CardTitle>
                  <CardDescription>
                    Compares conversation files on disk against Antigravity&apos;s sidebar index
                  </CardDescription>
                </div>
                {health ? <Badge variant="outline">{health.mode}</Badge> : null}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {health ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="rounded-lg border p-3">
                      <div className="text-muted-foreground text-xs">On Disk</div>
                      <div className="mt-1 text-2xl font-semibold">{health.onDisk}</div>
                    </div>
                    <div className="rounded-lg border p-3">
                      <div className="text-muted-foreground text-xs">In Sidebar Index</div>
                      <div className="mt-1 text-2xl font-semibold">{health.inIndex}</div>
                    </div>
                    <div className="rounded-lg border p-3">
                      <div className="text-muted-foreground text-xs">Orphaned / Missing</div>
                      <div
                        className={`mt-1 text-2xl font-semibold ${
                          health.missing > 0 ? 'text-amber-500' : 'text-emerald-500'
                        }`}
                      >
                        {health.missing}
                      </div>
                    </div>
                  </div>

                  <div className="bg-muted/50 flex items-start gap-2.5 rounded-lg border p-3 text-sm">
                    {health.missing > 0 ? (
                      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                    ) : (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                    )}
                    <div className="space-y-1">
                      <div>{health.note}</div>
                      <div className="text-muted-foreground font-mono text-xs">
                        {health.conversationsDir}
                      </div>
                    </div>
                  </div>

                  {health.missingItems.length > 0 ? (
                    <div className="overflow-x-auto rounded-lg border">
                      <table className="w-full text-left text-sm">
                        <thead className="bg-muted/40 text-muted-foreground border-b text-xs">
                          <tr>
                            <th className="px-3 py-2">Title</th>
                            <th className="px-3 py-2">Date</th>
                            <th className="px-3 py-2">Format</th>
                            <th className="px-3 py-2">ID</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {health.missingItems.map((item) => (
                            <tr key={item.id}>
                              <td className="px-3 py-2 font-medium">{item.title}</td>
                              <td className="text-muted-foreground px-3 py-2">{item.date}</td>
                              <td className="px-3 py-2">
                                <Badge variant="secondary">.{item.fileType}</Badge>
                              </td>
                              <td className="text-muted-foreground px-3 py-2 font-mono text-xs">
                                {item.id}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                </>
              ) : (
                <p className="text-muted-foreground text-sm">Checking conversation index...</p>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
};
