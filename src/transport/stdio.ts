import { spawn } from 'node:child_process';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { runSmokeTests } from '../smoke/runner.js';
import type {
  Diagnostic,
  McpServerInfo,
  McpTool,
  ProbeResult,
  SmokeTestCase,
  SmokeTestResult,
  StdioTarget,
} from '../types.js';
import { collectToolsAndCheckDeterminism } from './pagination.js';

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_CAPTURE_LINES = 200;
const PROTOCOL_VERSION = '2025-11-25';
const WINDOWS_SHIM_COMMANDS = new Set(['npx', 'npm', 'pnpm', 'yarn', 'uvx']);

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id?: number | string | null;
  result?: Record<string, unknown>;
  error?: { code?: number; message?: string; data?: unknown };
}

interface PendingRequest {
  resolve: (value: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function shouldUseShellOnWindows(command: string): boolean {
  if (process.platform !== 'win32') {
    return false;
  }
  const base = path.basename(command).toLowerCase();
  return /\.(cmd|bat)$/i.test(base) || WINDOWS_SHIM_COMMANDS.has(base);
}

export async function probeStdioServer(
  target: StdioTarget,
  options?: {
    checkDeterminism?: boolean;
    smokeTests?: SmokeTestCase[];
  },
): Promise<ProbeResult> {
  const timeoutMs =
    target.timeoutMs && target.timeoutMs > 0 ? target.timeoutMs : DEFAULT_TIMEOUT_MS;
  const serverName =
    target.serverName ?? `${target.command} ${(target.args ?? []).join(' ')}`.trim();
  const startedAt = performance.now();

  const stdoutPollution: string[] = [];
  const stderrLines: string[] = [];
  const diagnostics: Diagnostic[] = [];
  let tools: McpTool[] = [];
  let smokeResults: SmokeTestResult[] = [];
  let serverInfo: McpServerInfo | undefined;
  let protocolVersion: string | undefined;

  const child = spawn(target.command, target.args ?? [], {
    stdio: ['pipe', 'pipe', 'pipe'],
    cwd: target.cwd,
    env: target.env ? { ...process.env, ...target.env } : process.env,
    shell: shouldUseShellOnWindows(target.command),
    windowsHide: true,
  });

  const pending = new Map<number, PendingRequest>();
  let nextId = 1;
  let closed = false;
  let closeReason: string | null = null;
  let stdoutBuffer = '';
  let stderrBuffer = '';

  const rejectAllPending = (err: Error) => {
    for (const [id, entry] of pending.entries()) {
      clearTimeout(entry.timer);
      pending.delete(id);
      entry.reject(err);
    }
  };

  child.stdin?.on('error', () => {
    // Ignore EPIPE when child exits while writing
  });

  child.on('error', (err) => {
    closed = true;
    closeReason = err.message;
    rejectAllPending(err);
  });

  child.on('close', (code, signal) => {
    closed = true;
    if (!closeReason) {
      closeReason = `Process exited early (code=${code ?? 'null'}, signal=${signal ?? 'none'})`;
    }
    rejectAllPending(new Error(closeReason));
  });

  const handleStdoutLine = (rawLine: string) => {
    const trimmed = rawLine.replace(/\r$/, '');
    if (!trimmed.trim()) {
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      if (stdoutPollution.length < MAX_CAPTURE_LINES) {
        stdoutPollution.push(trimmed);
      }
      return;
    }

    if (!isRecord(parsed) || parsed.jsonrpc !== '2.0') {
      if (stdoutPollution.length < MAX_CAPTURE_LINES) {
        stdoutPollution.push(trimmed);
      }
      return;
    }

    const msg = parsed as unknown as JsonRpcResponse;
    if (typeof msg.id === 'number') {
      const entry = pending.get(msg.id);
      if (entry) {
        pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) {
          entry.reject(
            new Error(`JSON-RPC error ${msg.error.code ?? ''}: ${msg.error.message ?? 'Unknown'}`),
          );
        } else {
          entry.resolve(isRecord(msg.result) ? msg.result : {});
        }
      }
    }
  };

  child.stdout?.on('data', (chunk: Buffer) => {
    stdoutBuffer += chunk.toString('utf8');
    let newlineIndex = stdoutBuffer.indexOf('\n');
    while (newlineIndex !== -1) {
      const line = stdoutBuffer.slice(0, newlineIndex);
      stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
      handleStdoutLine(line);
      newlineIndex = stdoutBuffer.indexOf('\n');
    }
  });

  child.stderr?.on('data', (chunk: Buffer) => {
    stderrBuffer += chunk.toString('utf8');
    let newlineIndex = stderrBuffer.indexOf('\n');
    while (newlineIndex !== -1) {
      const line = stderrBuffer.slice(0, newlineIndex).replace(/\r$/, '');
      stderrBuffer = stderrBuffer.slice(newlineIndex + 1);
      if (line.trim() && stderrLines.length < MAX_CAPTURE_LINES) {
        stderrLines.push(line);
      }
      newlineIndex = stderrBuffer.indexOf('\n');
    }
  });

  const sendNotification = (method: string, params?: Record<string, unknown>) => {
    if (closed || !child.stdin?.writable) return;
    const payload = JSON.stringify({ jsonrpc: '2.0', method, ...(params ? { params } : {}) });
    child.stdin.write(`${payload}\n`);
  };

  const sendRequest = (
    method: string,
    params?: Record<string, unknown>,
  ): Promise<Record<string, unknown>> => {
    if (closed || !child.stdin?.writable) {
      return Promise.reject(new Error(closeReason ?? 'Stdio pipe is closed.'));
    }
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timed out waiting for "${method}" response after ${timeoutMs}ms.`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      const payload = JSON.stringify({
        jsonrpc: '2.0',
        id,
        method,
        ...(params ? { params } : {}),
      });
      child.stdin?.write(`${payload}\n`);
    });
  };

  try {
    const initResult = await sendRequest('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'mcp-gate', version: '0.1.0' },
    });

    if (typeof initResult.protocolVersion === 'string') {
      protocolVersion = initResult.protocolVersion;
    }
    if (isRecord(initResult.serverInfo) && typeof initResult.serverInfo.name === 'string') {
      serverInfo = {
        name: initResult.serverInfo.name,
        ...(typeof initResult.serverInfo.version === 'string'
          ? { version: initResult.serverInfo.version }
          : {}),
        ...(protocolVersion ? { protocolVersion } : {}),
      };
    }

    sendNotification('notifications/initialized');

    const discovered = await collectToolsAndCheckDeterminism(
      (cursor) => sendRequest('tools/list', cursor ? { cursor } : {}),
      serverName,
      options?.checkDeterminism,
    );
    tools = discovered.tools;
    diagnostics.push(...discovered.diagnostics);

    if (options?.smokeTests && options.smokeTests.length > 0) {
      smokeResults = await runSmokeTests(
        (name, args) => sendRequest('tools/call', { name, arguments: args }),
        options.smokeTests,
      );
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const stderrHint =
      stderrLines.length > 0 ? ` Stderr: ${stderrLines.slice(-3).join(' | ')}` : '';
    diagnostics.push({
      ruleId: 'stdio/startup-timeout',
      severity: 'error',
      message: `${message}${stderrHint}`,
      server: serverName,
    });
  } finally {
    rejectAllPending(new Error('Probe finished.'));

    // Flush any trailing partial stdout line without trailing newline
    if (stdoutBuffer.trim()) {
      handleStdoutLine(stdoutBuffer);
      stdoutBuffer = '';
    }
    if (stderrBuffer.trim() && stderrLines.length < MAX_CAPTURE_LINES) {
      stderrLines.push(stderrBuffer.replace(/\r$/, ''));
    }

    try {
      child.stdin?.end();
    } catch {
      // ignore
    }

    if (!closed) {
      await new Promise<void>((resolve) => {
        const killTimer = setTimeout(() => {
          try {
            child.kill();
          } catch {
            // ignore
          }
          resolve();
        }, 250);
        child.once('exit', () => {
          clearTimeout(killTimer);
          resolve();
        });
      });
    }
  }

  if (stdoutPollution.length > 0) {
    diagnostics.push({
      ruleId: 'stdio/stdout-pollution',
      severity: 'error',
      message: `Detected ${stdoutPollution.length} non-JSON-RPC line(s) written to stdout (first: ${JSON.stringify(stdoutPollution[0])}).`,
      server: serverName,
      detail: stdoutPollution.slice(0, 5).join('\n'),
    });
  }

  return {
    serverName,
    targetType: 'stdio',
    ...(serverInfo ? { serverInfo } : {}),
    ...(protocolVersion ? { protocolVersion } : {}),
    latencyMs: Math.round(performance.now() - startedAt),
    stdoutPollution,
    stderrLines,
    tools,
    diagnostics,
    smokeResults,
  };
}
