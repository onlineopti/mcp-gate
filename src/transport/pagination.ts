import type { Diagnostic, McpTool } from '../types.js';

const MAX_PAGINATION_PAGES = 50;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function listPaginatedTools(
  fetchPage: (cursor?: string) => Promise<Record<string, unknown>>,
): Promise<{ tools: McpTool[]; cycleDetected: boolean }> {
  const collected: McpTool[] = [];
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  let pages = 0;

  while (true) {
    pages++;
    if (pages > MAX_PAGINATION_PAGES) {
      return { tools: collected, cycleDetected: true };
    }
    const res = await fetchPage(cursor);
    if (Array.isArray(res.tools)) {
      for (const item of res.tools) {
        if (isRecord(item)) {
          collected.push(item as McpTool);
        }
      }
    }
    const nextCursor = typeof res.nextCursor === 'string' ? res.nextCursor : undefined;
    if (!nextCursor) {
      return { tools: collected, cycleDetected: false };
    }
    if (seenCursors.has(nextCursor)) {
      return { tools: collected, cycleDetected: true };
    }
    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }
}

export async function collectToolsAndCheckDeterminism(
  fetchPage: (cursor?: string) => Promise<Record<string, unknown>>,
  serverName: string,
  checkDeterminism?: boolean,
): Promise<{ tools: McpTool[]; diagnostics: Diagnostic[] }> {
  const diagnostics: Diagnostic[] = [];
  const firstPass = await listPaginatedTools(fetchPage);
  const tools = firstPass.tools;

  if (firstPass.cycleDetected) {
    diagnostics.push({
      ruleId: 'protocol/pagination-cycle',
      severity: 'error',
      message: 'Pagination loop or repeated nextCursor detected in tools/list.',
      server: serverName,
    });
  }

  if (checkDeterminism) {
    const secondPass = await listPaginatedTools(fetchPage);
    const firstNames = tools.map((t) => String(t.name ?? ''));
    const secondNames = secondPass.tools.map((t) => String(t.name ?? ''));
    if (JSON.stringify(firstNames) !== JSON.stringify(secondNames)) {
      diagnostics.push({
        ruleId: 'protocol/nondeterministic-tools',
        severity: 'warn',
        message: 'Consecutive tools/list calls returned different tool lists or ordering.',
        server: serverName,
        detail: `First: [${firstNames.join(', ')}] vs Second: [${secondNames.join(', ')}]`,
      });
    }
  }

  return { tools, diagnostics };
}
