import { performance } from 'node:perf_hooks';
import { runSmokeTests } from '../smoke/runner.js';
import type {
  Diagnostic,
  HttpTarget,
  McpServerInfo,
  McpTool,
  ProbeResult,
  SmokeTestCase,
  SmokeTestResult,
} from '../types.js';
import { collectToolsAndCheckDeterminism } from './pagination.js';

const DEFAULT_TIMEOUT_MS = 15_000;
const PROTOCOL_VERSION = '2025-11-25';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseSseMessages(rawText: string): Record<string, unknown>[] {
  const messages: Record<string, unknown>[] = [];
  const blocks = rawText.split(/\r?\n\r?\n/);

  for (const block of blocks) {
    if (!block.trim()) continue;
    const dataLines: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) continue;
    const joined = dataLines.join('\n').trim();
    if (!joined || joined === '[DONE]') continue;
    try {
      const parsed: unknown = JSON.parse(joined);
      if (isRecord(parsed)) {
        messages.push(parsed);
      }
    } catch {
      // Ignore malformed SSE comment/event data
    }
  }

  return messages;
}

class RpcStatusError extends Error {
  readonly httpStatus?: number;
  readonly rpcCode?: number;

  constructor(message: string, opts?: { httpStatus?: number; rpcCode?: number }) {
    super(message);
    this.httpStatus = opts?.httpStatus;
    this.rpcCode = opts?.rpcCode;
  }
}

export async function probeHttpServer(
  target: HttpTarget,
  options?: {
    checkDeterminism?: boolean;
    smokeTests?: SmokeTestCase[];
  },
): Promise<ProbeResult> {
  const timeoutMs =
    target.timeoutMs && target.timeoutMs > 0 ? target.timeoutMs : DEFAULT_TIMEOUT_MS;
  const serverName = target.serverName ?? target.url;
  const startedAt = performance.now();

  const diagnostics: Diagnostic[] = [];
  let tools: McpTool[] = [];
  let smokeResults: SmokeTestResult[] = [];
  let serverInfo: McpServerInfo | undefined;
  let protocolVersion: string | undefined;
  let sessionId: string | undefined;
  let nextId = 1;

  const baseHeaders: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    ...target.headers,
  };

  const buildHeaders = (): Record<string, string> => {
    if (!sessionId) {
      return { ...baseHeaders };
    }
    return { ...baseHeaders, 'mcp-session-id': sessionId };
  };

  const postRpc = async (
    method: string,
    params?: Record<string, unknown>,
    isNotification = false,
  ): Promise<Record<string, unknown>> => {
    const id = isNotification ? undefined : nextId++;
    const payload = {
      jsonrpc: '2.0',
      ...(id !== undefined ? { id } : {}),
      method,
      ...(params ? { params } : {}),
    };

    const response = await fetch(target.url, {
      method: 'POST',
      headers: buildHeaders(),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });

    const returnedSession = response.headers.get('mcp-session-id');
    if (returnedSession) {
      sessionId = returnedSession;
    }

    if (!response.ok) {
      const bodyText = await response.text().catch(() => '');
      throw new RpcStatusError(
        `HTTP ${response.status} on ${method}${bodyText ? `: ${bodyText.slice(0, 160)}` : ''}`,
        { httpStatus: response.status },
      );
    }

    if (isNotification || response.status === 202 || response.status === 204) {
      return {};
    }

    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    const rawBody = await response.text();

    let messages: Record<string, unknown>[] = [];
    if (contentType.includes('text/event-stream')) {
      messages = parseSseMessages(rawBody);
    } else {
      const parsed: unknown = JSON.parse(rawBody);
      messages = Array.isArray(parsed) ? parsed.filter(isRecord) : isRecord(parsed) ? [parsed] : [];
    }

    const matched = messages.find((m) => m.id === id) ?? messages[0];
    if (!matched) {
      throw new Error(`Empty or invalid JSON-RPC response for ${method}.`);
    }
    if (isRecord(matched.error)) {
      const code = typeof matched.error.code === 'number' ? matched.error.code : undefined;
      const msg =
        typeof matched.error.message === 'string' ? matched.error.message : 'Unknown error';
      throw new RpcStatusError(`JSON-RPC error ${code ?? ''}: ${msg}`, { rpcCode: code });
    }

    return isRecord(matched.result) ? matched.result : {};
  };

  try {
    let initialized = false;
    try {
      const initRes = await postRpc('initialize', {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'mcp-gate', version: '0.1.0' },
      });
      initialized = true;
      if (typeof initRes.protocolVersion === 'string') {
        protocolVersion = initRes.protocolVersion;
      }
      if (isRecord(initRes.serverInfo) && typeof initRes.serverInfo.name === 'string') {
        serverInfo = {
          name: initRes.serverInfo.name,
          ...(typeof initRes.serverInfo.version === 'string'
            ? { version: initRes.serverInfo.version }
            : {}),
          ...(protocolVersion ? { protocolVersion } : {}),
        };
      }
    } catch (err) {
      // Stateless Streamable HTTP servers (2025/2026 spec) may reject `initialize` with
      // Method Not Found (-32601) or HTTP 400/404/405 and accept `tools/list` directly.
      const isStatelessReject =
        err instanceof RpcStatusError &&
        (err.rpcCode === -32601 ||
          err.httpStatus === 400 ||
          err.httpStatus === 404 ||
          err.httpStatus === 405);
      if (!isStatelessReject) {
        throw err;
      }
    }

    if (initialized) {
      try {
        await postRpc('notifications/initialized', undefined, true);
      } catch {
        // Best-effort notification for servers that don't handle notification POSTs
      }
    }

    const discovered = await collectToolsAndCheckDeterminism(
      (cursor) => postRpc('tools/list', cursor ? { cursor } : {}),
      serverName,
      options?.checkDeterminism,
    );
    tools = discovered.tools;
    diagnostics.push(...discovered.diagnostics);

    if (options?.smokeTests && options.smokeTests.length > 0) {
      smokeResults = await runSmokeTests(
        (name, args) => postRpc('tools/call', { name, arguments: args }),
        options.smokeTests,
      );
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    diagnostics.push({
      ruleId: 'stdio/startup-timeout',
      severity: 'error',
      message: `HTTP MCP endpoint error: ${message}`,
      server: serverName,
    });
  } finally {
    if (sessionId) {
      try {
        await fetch(target.url, {
          method: 'DELETE',
          headers: buildHeaders(),
          signal: AbortSignal.timeout(2_000),
        });
      } catch {
        // Best-effort session teardown
      }
    }
  }

  return {
    serverName,
    targetType: 'http',
    ...(serverInfo ? { serverInfo } : {}),
    ...(protocolVersion ? { protocolVersion } : {}),
    latencyMs: Math.round(performance.now() - startedAt),
    stdoutPollution: [],
    stderrLines: [],
    tools,
    diagnostics,
    smokeResults,
  };
}
