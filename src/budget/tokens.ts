import type { McpTool, TokenBudgetReport, ToolTokenUsage } from '../types.js';

export const DEFAULT_CONTEXT_WINDOW = 200_000;
export const DEFAULT_MAX_TOOL_TOKENS = 500;
export const DEFAULT_MAX_TOTAL_TOKENS = 8_000;
export const DEFAULT_MAX_TOOLS = 40;
export const TOOL_WRAPPER_OVERHEAD_TOKENS = 18;

const WORD_SEGMENT_RE = /[A-Z]+(?=[A-Z][a-z])|[A-Z]?[a-z]+|[A-Z]+/g;

function countWordTokens(word: string): number {
  const segments = word.match(WORD_SEGMENT_RE);
  if (!segments) {
    return Math.max(1, Math.ceil(word.length / 4));
  }
  let total = 0;
  for (const seg of segments) {
    if (seg.length <= 6) {
      total += 1;
    } else {
      total += Math.ceil(seg.length / 4);
    }
  }
  return Math.max(1, total);
}

/**
 * Deterministic BPE-calibrated token estimator requiring zero native/runtime
 * dependencies. Splits ASCII words along camelCase boundaries, handles numbers,
 * JSON punctuation pairs, whitespace runs, and multi-byte Unicode characters.
 */
export function estimateTokens(text: string): number {
  if (!text) {
    return 0;
  }

  let tokens = 0;
  let i = 0;
  const len = text.length;

  while (i < len) {
    const code = text.charCodeAt(i);

    // ASCII whitespace
    if (code === 32 || code === 9 || code === 10 || code === 13) {
      let end = i + 1;
      let newlines = code === 10 ? 1 : 0;
      while (end < len) {
        const next = text.charCodeAt(end);
        if (next === 32 || next === 9 || next === 10 || next === 13) {
          if (next === 10) newlines++;
          end++;
        } else {
          break;
        }
      }
      const runLen = end - i;
      // Single spaces normally merge with adjacent tokens in BPE; only count
      // newlines or longer indentation runs.
      if (newlines > 0) {
        tokens += newlines + Math.floor((runLen - newlines) / 4);
      } else if (runLen > 1) {
        tokens += Math.ceil((runLen - 1) / 4);
      }
      i = end;
      continue;
    }

    // ASCII letters / underscores (identifiers and prose words)
    if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95) {
      let end = i + 1;
      while (end < len) {
        const next = text.charCodeAt(end);
        if ((next >= 65 && next <= 90) || (next >= 97 && next <= 122) || next === 95) {
          end++;
        } else {
          break;
        }
      }
      const chunk = text.slice(i, end);
      const parts = chunk.split('_');
      for (let p = 0; p < parts.length; p++) {
        const part = parts[p];
        if (part && part.length > 0) {
          tokens += countWordTokens(part);
        } else if (p > 0) {
          tokens += 1;
        }
      }
      // Underscore separators after the first segment cost roughly 0.5 token each.
      const underscores = parts.length - 1;
      if (underscores > 0) {
        tokens += Math.floor(underscores / 2);
      }
      i = end;
      continue;
    }

    // ASCII digits
    if (code >= 48 && code <= 57) {
      let end = i + 1;
      while (end < len) {
        const next = text.charCodeAt(end);
        if (next >= 48 && next <= 57) {
          end++;
        } else {
          break;
        }
      }
      tokens += Math.ceil((end - i) / 3);
      i = end;
      continue;
    }

    // ASCII punctuation / JSON syntax characters
    if (code < 128) {
      let end = i + 1;
      while (end < len) {
        const next = text.charCodeAt(end);
        const isSpace = next === 32 || next === 9 || next === 10 || next === 13;
        const isAlpha = (next >= 65 && next <= 90) || (next >= 97 && next <= 122) || next === 95;
        const isDigit = next >= 48 && next <= 57;
        if (next < 128 && !isSpace && !isAlpha && !isDigit) {
          end++;
        } else {
          break;
        }
      }
      tokens += Math.ceil((end - i) / 2);
      i = end;
      continue;
    }

    // Non-ASCII / multi-byte Unicode runs
    let end = i + 1;
    while (end < len && text.charCodeAt(end) >= 128) {
      end++;
    }
    const byteLength = Buffer.byteLength(text.slice(i, end), 'utf8');
    tokens += Math.max(1, Math.ceil(byteLength / 2));
    i = end;
  }

  return tokens;
}

function safeStringifySchema(value: unknown): string {
  const seen = new WeakSet<object>();
  return JSON.stringify(value, (_key: string, val: unknown) => {
    if (typeof val === 'object' && val !== null) {
      if (seen.has(val)) {
        return '[Circular]';
      }
      seen.add(val);
    }
    return val;
  });
}

export function estimateToolTokens(tool: McpTool): Omit<ToolTokenUsage, 'name' | 'percentOfTotal'> {
  const nameTokens = estimateTokens(typeof tool.name === 'string' ? tool.name : '');
  const descriptionTokens = estimateTokens(
    typeof tool.description === 'string' ? tool.description : '',
  );
  let schemaTokens = 0;
  if (tool.inputSchema !== undefined) {
    try {
      schemaTokens = estimateTokens(JSON.stringify(tool.inputSchema));
    } catch {
      // Fallback for programmatic callers passing circular JS object graphs
      schemaTokens = estimateTokens(safeStringifySchema(tool.inputSchema));
    }
  }

  return {
    nameTokens,
    descriptionTokens,
    schemaTokens,
    tokens: TOOL_WRAPPER_OVERHEAD_TOKENS + nameTokens + descriptionTokens + schemaTokens,
  };
}

export function roundPercent(part: number, total: number): number {
  if (total <= 0) {
    return 0;
  }
  return Math.round((part / total) * 10_000) / 100;
}

export function analyzeTokenBudget(
  tools: McpTool[],
  options?: {
    contextWindow?: number;
    maxTotalTokens?: number;
    maxToolTokens?: number;
    maxTools?: number;
  },
): TokenBudgetReport {
  const contextWindow =
    options?.contextWindow && options.contextWindow > 0
      ? options.contextWindow
      : DEFAULT_CONTEXT_WINDOW;

  const rawUsages = tools.map((tool) => {
    const est = estimateToolTokens(tool);
    return {
      name: typeof tool.name === 'string' ? tool.name : '<unnamed>',
      ...est,
    };
  });

  const totalTokens = rawUsages.reduce((acc, item) => acc + item.tokens, 0);

  const sortedTools: ToolTokenUsage[] = rawUsages
    .map((item) => ({
      ...item,
      percentOfTotal: roundPercent(item.tokens, totalTokens),
    }))
    .sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));

  return {
    totalTokens,
    toolCount: tools.length,
    contextWindow,
    percentOfContextWindow: roundPercent(totalTokens, contextWindow),
    maxTotalTokens: options?.maxTotalTokens,
    maxToolTokens: options?.maxToolTokens,
    maxTools: options?.maxTools,
    tools: sortedTools,
  };
}
