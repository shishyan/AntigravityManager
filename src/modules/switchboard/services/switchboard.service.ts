import * as fs from 'node:fs';
import * as path from 'node:path';
import { logger } from '@/shared/logging/logger';
import { ServerDiscoveryService } from '../vendor/services/serverDiscovery';
import { TokenBaseService, type TokenBaseData } from '../vendor/services/tokenBase';
import { ContextWindowService, type ContextWindowData } from '../vendor/services/contextWindow';
import { ContextDetailService } from '../vendor/services/contextDetailService';
import { UsageStatsService } from '../vendor/services/usage';
import { initPricingCatalog, resolveLiteLlmPricing } from '../vendor/services/litellmPricing';
import {
  BRAIN_DIR,
  CONVERSATIONS_DIR,
  STATE_DB_PATH,
} from '../vendor/shared/agPaths';
import { isDbAvailable } from '../vendor/shared/db';
import {
  getConversationSummariesData,
  getGlobalIndexData,
  getTitleFromBrain,
  getTitleFromTranscript,
  isGenericTitle,
} from '../vendor/shared/titleResolver';
import { callLsJson } from '../vendor/utils/lsClient';
import type { DeepUsageStats, ServerInfo } from '../vendor/types';

export interface SwitchboardConversationSummary {
  id: string;
  title: string;
  updatedAtMs: number;
}

export interface SwitchboardOverview {
  serverConnected: boolean;
  serverPort: number | null;
  tokenBase: TokenBaseData | null;
  activeContext: ContextWindowData | null;
  recentConversations: SwitchboardConversationSummary[];
  dataDir: string;
  lastCheckedAt: string;
}

export interface MissingConversationItem {
  id: string;
  title: string;
  date: string;
  fileType: 'db' | 'pb';
}

export interface ConversationHealthReport {
  mode: 'agy-2.6' | 'legacy-2.5' | 'unavailable';
  conversationsDir: string;
  onDisk: number;
  inIndex: number;
  missing: number;
  missingItems: MissingConversationItem[];
  note?: string;
}

export interface UsageStatsResponse {
  serverConnected: boolean;
  stats: DeepUsageStats | null;
  estimatedTotalCostUsd: number;
  modelCosts: Array<{
    model: string;
    displayName: string;
    input: number;
    cache: number;
    output: number;
    reasoning: number;
    calls: number;
    costUsd: number;
  }>;
  error?: string;
}

const FALLBACK_MODEL_PRICING: Record<string, { input: number; output: number; cache: number }> = {
  claude: { input: 3.0, output: 15.0, cache: 0.3 },
  opus: { input: 15.0, output: 75.0, cache: 1.5 },
  sonnet: { input: 3.0, output: 15.0, cache: 0.3 },
  gemini: { input: 1.25, output: 10.0, cache: 0.3125 },
  flash: { input: 0.15, output: 0.6, cache: 0.0375 },
  gpt: { input: 2.5, output: 10.0, cache: 1.25 },
};

function estimateModelCostUsd(
  modelId: string,
  input: number,
  output: number,
  cache: number,
  reasoning: number,
): number {
  const catalog = resolveLiteLlmPricing(modelId);
  if (catalog) {
    const cacheRate = catalog.cacheReadCostPerToken ?? catalog.inputCostPerToken * 0.1;
    const reasoningRate = catalog.reasoningCostPerToken ?? catalog.outputCostPerToken;
    return (
      input * catalog.inputCostPerToken +
      output * catalog.outputCostPerToken +
      cache * cacheRate +
      reasoning * reasoningRate
    );
  }
  const lower = modelId.toLowerCase();
  const rate =
    lower.includes('opus')
      ? FALLBACK_MODEL_PRICING.opus
      : lower.includes('flash')
        ? FALLBACK_MODEL_PRICING.flash
        : lower.includes('gemini')
          ? FALLBACK_MODEL_PRICING.gemini
          : lower.includes('gpt')
            ? FALLBACK_MODEL_PRICING.gpt
            : FALLBACK_MODEL_PRICING.claude;
  return (
    (input / 1_000_000) * rate.input +
    ((output + reasoning) / 1_000_000) * rate.output +
    (cache / 1_000_000) * rate.cache
  );
}

class SwitchboardServiceImpl {
  private readonly discovery = new ServerDiscoveryService();
  private readonly tokenBase = new TokenBaseService();
  private readonly contextWindow = new ContextWindowService();
  private readonly contextDetail = new ContextDetailService();
  private readonly usageStats = new UsageStatsService();
  private pricingInitialized = false;
  private cachedServer: { info: ServerInfo; ts: number } | null = null;
  private static readonly SERVER_CACHE_TTL_MS = 15_000;

  private ensurePricingInit(): void {
    if (this.pricingInitialized) return;
    this.pricingInitialized = true;
    void initPricingCatalog();
  }

  private async getServer(forceRediscover = false): Promise<ServerInfo | null> {
    if (
      !forceRediscover &&
      this.cachedServer &&
      Date.now() - this.cachedServer.ts < SwitchboardServiceImpl.SERVER_CACHE_TTL_MS
    ) {
      return this.cachedServer.info;
    }
    const info = await this.discovery.discover();
    if (info) {
      this.cachedServer = { info, ts: Date.now() };
    } else {
      this.cachedServer = null;
    }
    return info;
  }

  private listRecentConversationsFromDisk(limit = 20): SwitchboardConversationSummary[] {
    if (!fs.existsSync(CONVERSATIONS_DIR)) return [];
    try {
      const files = fs
        .readdirSync(CONVERSATIONS_DIR)
        .filter((f) => f.endsWith('.pb') || f.endsWith('.db'));
      const seen = new Map<string, number>();
      for (const file of files) {
        const id = file.slice(0, -3);
        try {
          const mtimeMs = fs.statSync(path.join(CONVERSATIONS_DIR, file)).mtimeMs;
          const prev = seen.get(id) ?? 0;
          if (mtimeMs > prev) seen.set(id, mtimeMs);
        } catch {
          // ignore unreadable entry
        }
      }
      return Array.from(seen.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, limit)
        .map(([id, updatedAtMs]) => {
          const title =
            getTitleFromBrain(id, 60) ||
            getTitleFromTranscript(id, 60) ||
            `${id.slice(0, 8)}…`;
          return { id, title, updatedAtMs };
        });
    } catch (error) {
      logger.warn('[Switchboard] Failed to scan conversations dir:', error);
      return [];
    }
  }

  async getOverview(conversationId?: string): Promise<SwitchboardOverview> {
    this.ensurePricingInit();
    const recentConversations = this.listRecentConversationsFromDisk(25);
    const server = await this.getServer();

    if (!server) {
      return {
        serverConnected: false,
        serverPort: null,
        tokenBase: null,
        activeContext: null,
        recentConversations,
        dataDir: path.dirname(CONVERSATIONS_DIR),
        lastCheckedAt: new Date().toISOString(),
      };
    }

    const targetId = conversationId || recentConversations[0]?.id;
    const [tokenBaseData, activeContext] = await Promise.all([
      this.tokenBase.fetchTokenBase(server).catch(() => null),
      targetId
        ? this.getContextForConversation(targetId).catch(() => null)
        : Promise.resolve(null),
    ]);

    return {
      serverConnected: true,
      serverPort: server.port,
      tokenBase: tokenBaseData,
      activeContext,
      recentConversations,
      dataDir: path.dirname(CONVERSATIONS_DIR),
      lastCheckedAt: new Date().toISOString(),
    };
  }

  async getContextForConversation(conversationId: string): Promise<ContextWindowData | null> {
    const server = await this.getServer();
    if (!server) return null;
    const cascadeServer =
      (await this.discovery.discoverCascadeServer(conversationId, server)) ?? server;
    return this.contextWindow.getContextForCascade(cascadeServer, conversationId);
  }

  async exportConversationMarkdown(conversationId: string): Promise<string | null> {
    const server = await this.getServer();
    if (!server) return null;
    const cascadeServer =
      (await this.discovery.discoverCascadeServer(conversationId, server)) ?? server;
    try {
      const resp = await callLsJson(
        cascadeServer,
        'ConvertTrajectoryToMarkdown',
        { cascade_id: conversationId },
        30_000,
      );
      if (typeof resp?.markdown === 'string') return resp.markdown;
      if (typeof resp?.content === 'string') return resp.content;
      return null;
    } catch (error) {
      logger.warn('[Switchboard] exportConversationMarkdown failed:', error);
      // Fallback: call contextDetail if available
      void this.contextDetail;
      return null;
    }
  }

  async getUsageStats(forceRefresh = false): Promise<UsageStatsResponse> {
    this.ensurePricingInit();
    const server = await this.getServer(forceRefresh);
    if (!server) {
      return {
        serverConnected: false,
        stats: null,
        estimatedTotalCostUsd: 0,
        modelCosts: [],
        error: 'No running Antigravity Language Server / hub detected. Open Antigravity IDE or App and refresh.',
      };
    }

    try {
      const stats = await this.usageStats.fetchDeepStats(server, forceRefresh);
      if (!stats) {
        return {
          serverConnected: true,
          stats: null,
          estimatedTotalCostUsd: 0,
          modelCosts: [],
          error: 'Could not read usage statistics from the local Antigravity server.',
        };
      }

      let estimatedTotalCostUsd = 0;
      const modelCosts = (stats.models || [])
        .map((bucket) => {
          const model = bucket.displayName || 'unknown';
          const costUsd = estimateModelCostUsd(
            model,
            bucket.input,
            bucket.output,
            bucket.cache,
            bucket.reasoning,
          );
          estimatedTotalCostUsd += costUsd;
          return {
            model,
            displayName: model,
            input: bucket.input,
            cache: bucket.cache,
            output: bucket.output,
            reasoning: bucket.reasoning,
            calls: bucket.calls,
            costUsd,
          };
        })
        .sort((a, b) => b.costUsd - a.costUsd);

      return {
        serverConnected: true,
        stats,
        estimatedTotalCostUsd,
        modelCosts,
      };
    } catch (error) {
      return {
        serverConnected: true,
        stats: null,
        estimatedTotalCostUsd: 0,
        modelCosts: [],
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async getConversationHealth(): Promise<ConversationHealthReport> {
    if (!fs.existsSync(CONVERSATIONS_DIR)) {
      return {
        mode: 'unavailable',
        conversationsDir: CONVERSATIONS_DIR,
        onDisk: 0,
        inIndex: 0,
        missing: 0,
        missingItems: [],
        note: 'Conversations directory not found on disk yet.',
      };
    }

    const dbBackend = isDbAvailable();
    const settledBefore = Date.now() - 2 * 60_000;
    const rawFiles = fs
      .readdirSync(CONVERSATIONS_DIR)
      .filter((f) => f.endsWith('.db') || f.endsWith('.pb'));

    const diskMap = new Map<string, { fileType: 'db' | 'pb'; mtimeMs: number }>();
    for (const file of rawFiles) {
      const id = file.slice(0, -3);
      const fileType = file.endsWith('.db') ? 'db' : 'pb';
      try {
        const mtimeMs = fs.statSync(path.join(CONVERSATIONS_DIR, file)).mtimeMs;
        if (mtimeMs < settledBefore) {
          const existing = diskMap.get(id);
          if (!existing || mtimeMs > existing.mtimeMs) {
            diskMap.set(id, { fileType, mtimeMs });
          }
        }
      } catch {
        // ignore
      }
    }

    // Try 2.6+ conversation_summaries.db first
    const summaries26 = await getConversationSummariesData().catch(() => ({
      allIds: new Set<string>(),
      titleMap: new Map<string, string>(),
    }));
    if (summaries26.allIds.size > 0) {
      const missingItems = this.buildMissingItems(diskMap, summaries26.allIds, summaries26.titleMap);
      return {
        mode: 'agy-2.6',
        conversationsDir: CONVERSATIONS_DIR,
        onDisk: diskMap.size,
        inIndex: summaries26.allIds.size,
        missing: missingItems.length,
        missingItems,
        note:
          missingItems.length > 0
            ? 'Orphaned conversations detected. Restarting Antigravity IDE / hub reindexes missing rows automatically.'
            : 'All settled conversations on disk are indexed in conversation_summaries.db.',
      };
    }

    // Fallback to <= 2.5 state.vscdb trajectorySummaries
    if (dbBackend && fs.existsSync(STATE_DB_PATH)) {
      const legacy = await getGlobalIndexData().catch(() => ({
        allIds: new Set<string>(),
        titleMap: new Map<string, string>(),
      }));
      const missingItems = this.buildMissingItems(diskMap, legacy.allIds, legacy.titleMap);
      return {
        mode: 'legacy-2.5',
        conversationsDir: CONVERSATIONS_DIR,
        onDisk: diskMap.size,
        inIndex: legacy.allIds.size,
        missing: missingItems.length,
        missingItems,
        note:
          missingItems.length > 0
            ? 'Orphaned .pb conversations detected against state.vscdb.'
            : 'All settled .pb conversations are present in state.vscdb.',
      };
    }

    return {
      mode: 'unavailable',
      conversationsDir: CONVERSATIONS_DIR,
      onDisk: diskMap.size,
      inIndex: 0,
      missing: 0,
      missingItems: [],
      note: `Found ${diskMap.size} conversation files on disk (${BRAIN_DIR}), but no readable sidebar index DB was found.`,
    };
  }

  private buildMissingItems(
    diskMap: Map<string, { fileType: 'db' | 'pb'; mtimeMs: number }>,
    indexIds: Set<string>,
    titleMap: Map<string, string>,
  ): MissingConversationItem[] {
    const items: MissingConversationItem[] = [];
    for (const [id, meta] of diskMap.entries()) {
      if (indexIds.has(id)) continue;
      let title = titleMap.get(id) || '';
      if (!title || isGenericTitle(title)) {
        title = getTitleFromBrain(id, 60) || getTitleFromTranscript(id, 60) || `Conversation ${id.slice(0, 8)}`;
      }
      items.push({
        id,
        title,
        date: new Date(meta.mtimeMs).toLocaleDateString('en-US', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        }),
        fileType: meta.fileType,
      });
    }
    return items.sort((a, b) => b.date.localeCompare(a.date));
  }
}

export const switchboardService = new SwitchboardServiceImpl();
