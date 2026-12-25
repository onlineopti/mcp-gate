import { estimateToolTokens } from '../budget/tokens.js';
import type { McpTool } from '../types.js';

export interface XaiRemoteMcpConfig {
  type: 'mcp';
  server_url: string;
  server_label: string;
  allowed_tools: string[];
}

export interface AllowlistOptions {
  serverUrl: string;
  serverLabel?: string;
  include?: readonly string[];
  exclude?: readonly string[];
  maxTokens?: number;
  maxTools?: number;
}

export interface AllowlistEntry {
  name: string;
  tokens: number;
  rank: number;
}

export interface AllowlistSkippedEntry extends AllowlistEntry {
  reason: 'excluded' | 'not-included' | 'max-tools' | 'max-tokens';
}

export interface AllowlistResult {
  config: XaiRemoteMcpConfig;
  selected: AllowlistEntry[];
  skipped: AllowlistSkippedEntry[];
  totalTokens: number;
  allToolsTokens: number;
  allToolCount: number;
  ranked: AllowlistEntry[];
}

function matchesPattern(name: string, pattern: string): boolean {
  const trimmed = pattern.trim();
  if (!trimmed) return false;
  if (trimmed.includes('*') || trimmed.includes('?')) {
    const escaped = trimmed
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*')
      .replace(/\?/g, '.');
    return new RegExp(`^${escaped}$`, 'i').test(name);
  }
  return name.toLowerCase().includes(trimmed.toLowerCase());
}

export function deriveServerLabel(serverUrl: string): string {
  try {
    const parsed = new URL(serverUrl);
    const cleaned = parsed.hostname.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
    return cleaned || 'mcp_server';
  } catch {
    return 'mcp_server';
  }
}

export function buildXaiAllowlist(
  tools: readonly McpTool[],
  options: AllowlistOptions,
): AllowlistResult {
  const includePatterns = (options.include ?? []).filter((p) => p.trim().length > 0);
  const excludePatterns = (options.exclude ?? []).filter((p) => p.trim().length > 0);
  const label = options.serverLabel?.trim() || deriveServerLabel(options.serverUrl);

  const measured = tools.map((tool) => ({
    name: tool.name,
    tokens: estimateToolTokens(tool).tokens,
  }));

  const allToolsTokens = measured.reduce((sum, item) => sum + item.tokens, 0);

  // Rank tools by token cost descending (stable tie-breaker by name) for reporting.
  const rankMap = new Map<string, number>();
  const ranked: AllowlistEntry[] = [...measured]
    .sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name))
    .map((item, idx) => {
      const rank = idx + 1;
      rankMap.set(item.name, rank);
      return { ...item, rank };
    });

  const selected: AllowlistEntry[] = [];
  const skipped: AllowlistSkippedEntry[] = [];
  let totalTokens = 0;

  // Greedily keep tools in their original server order until budgets are reached.
  for (const item of measured) {
    const entry: AllowlistEntry = {
      name: item.name,
      tokens: item.tokens,
      rank: rankMap.get(item.name) ?? 0,
    };

    if (includePatterns.length > 0 && !includePatterns.some((p) => matchesPattern(item.name, p))) {
      skipped.push({ ...entry, reason: 'not-included' });
      continue;
    }

    if (excludePatterns.some((p) => matchesPattern(item.name, p))) {
      skipped.push({ ...entry, reason: 'excluded' });
      continue;
    }

    if (options.maxTools !== undefined && selected.length >= options.maxTools) {
      skipped.push({ ...entry, reason: 'max-tools' });
      continue;
    }

    if (options.maxTokens !== undefined && totalTokens + item.tokens > options.maxTokens) {
      skipped.push({ ...entry, reason: 'max-tokens' });
      continue;
    }

    selected.push(entry);
    totalTokens += item.tokens;
  }

  return {
    config: {
      type: 'mcp',
      server_url: options.serverUrl,
      server_label: label,
      allowed_tools: selected.map((s) => s.name),
    },
    selected,
    skipped,
    totalTokens,
    allToolsTokens,
    allToolCount: tools.length,
    ranked,
  };
}

export function formatAllowlistSummary(result: AllowlistResult): string {
  const lines: string[] = [];
  lines.push(
    `Allowlist for ${result.config.server_label} (${result.config.server_url}): kept ${result.selected.length}/${result.allToolCount} tool(s), ~${result.totalTokens}/${result.allToolsTokens} tokens`,
  );
  const selectedSet = new Set(result.selected.map((s) => s.name));
  const skipReason = new Map(result.skipped.map((s) => [s.name, s.reason]));

  lines.push('  Rank  Tokens  Status        Tool');
  for (const entry of result.ranked) {
    const status = selectedSet.has(entry.name)
      ? 'keep'
      : `skip:${skipReason.get(entry.name) ?? 'skip'}`;
    lines.push(
      `  #${String(entry.rank).padEnd(3)}  ${String(entry.tokens).padStart(6)}  ${status.padEnd(13)} ${entry.name}`,
    );
  }
  return `${lines.join('\n')}\n`;
}
