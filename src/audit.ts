import { readFileSync } from 'node:fs';
import {
  analyzeTokenBudget,
  DEFAULT_CONTEXT_WINDOW,
  DEFAULT_MAX_TOTAL_TOKENS,
  roundPercent,
} from './budget/tokens.js';
import { lintTools, resolveRuleSeverity } from './rules/index.js';
import { probeHttpServer } from './transport/http.js';
import { probeStdioServer } from './transport/stdio.js';
import type {
  AuditReport,
  Diagnostic,
  DiagnosticCounts,
  GateOptions,
  McpTool,
  NamedTarget,
  ProbeResult,
  RuleSetting,
  ServerAuditReport,
  SmokeTestResult,
  TransportTarget,
} from './types.js';

function readPackageVersion(): string {
  try {
    const pkgUrl = new URL('../package.json', import.meta.url);
    const parsed = JSON.parse(readFileSync(pkgUrl, 'utf8')) as { version?: unknown };
    return typeof parsed.version === 'string' ? parsed.version : '0.1.0';
  } catch {
    return '0.1.0';
  }
}

export const MCP_GATE_VERSION = readPackageVersion();

function countDiagnostics(diagnostics: readonly Diagnostic[]): DiagnosticCounts {
  const counts: DiagnosticCounts = { error: 0, warn: 0, info: 0 };
  for (const diag of diagnostics) {
    counts[diag.severity] += 1;
  }
  return counts;
}

function determinePassed(
  counts: DiagnosticCounts,
  smokeResults: readonly SmokeTestResult[],
  failOn: 'error' | 'warn',
): boolean {
  if (smokeResults.some((item) => !item.passed)) {
    return false;
  }
  if (failOn === 'warn') {
    return counts.error === 0 && counts.warn === 0;
  }
  return counts.error === 0;
}

function applyRuleOverrides(
  diagnostics: readonly Diagnostic[],
  rules?: Partial<Record<string, RuleSetting>>,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const diag of diagnostics) {
    const severity = resolveRuleSeverity(diag.ruleId, rules, diag.severity);
    if (!severity) {
      continue;
    }
    out.push({ ...diag, severity });
  }
  return out;
}

function buildServerReport(probe: ProbeResult, options?: GateOptions): ServerAuditReport {
  const failOn = options?.failOn ?? 'error';
  const budget = analyzeTokenBudget(probe.tools, {
    contextWindow: options?.contextWindow,
    maxTotalTokens: options?.maxTotalTokens,
    maxToolTokens: options?.maxToolTokens,
    maxTools: options?.maxTools,
  });

  const transportDiagnostics = applyRuleOverrides(probe.diagnostics, options?.rules);
  const providerDiagnostics: Diagnostic[] = [];
  if (options?.provider === 'xai' && probe.targetType === 'stdio') {
    const severity = resolveRuleSeverity('xai/stdio-not-remote', options.rules, 'info');
    if (severity) {
      providerDiagnostics.push({
        ruleId: 'xai/stdio-not-remote',
        severity,
        message:
          'Grok Remote MCP supports only Streamable HTTP and SSE; expose this server over HTTP or use a bridge.',
        server: probe.serverName,
      });
    }
  }
  const toolDiagnostics = lintTools(probe.tools, budget, {
    ...options,
    serverName: probe.serverName,
  });

  const diagnostics = [...transportDiagnostics, ...providerDiagnostics, ...toolDiagnostics];
  const counts = countDiagnostics(diagnostics);
  const passed = determinePassed(counts, probe.smokeResults, failOn);

  return {
    serverName: probe.serverName,
    targetType: probe.targetType,
    ...(probe.serverInfo ? { serverInfo: probe.serverInfo } : {}),
    ...(probe.protocolVersion ? { protocolVersion: probe.protocolVersion } : {}),
    latencyMs: probe.latencyMs,
    stdoutPollution: probe.stdoutPollution,
    stderrLines: probe.stderrLines,
    tools: probe.tools,
    tokens: budget,
    diagnostics,
    smokeResults: probe.smokeResults,
    passed,
    counts,
  };
}

function aggregateAuditReport(servers: ServerAuditReport[], options?: GateOptions): AuditReport {
  const failOn = options?.failOn ?? 'error';
  const contextWindow =
    options?.contextWindow && options.contextWindow > 0
      ? options.contextWindow
      : DEFAULT_CONTEXT_WINDOW;

  const totalTokens = servers.reduce((acc, srv) => acc + srv.tokens.totalTokens, 0);
  const totalTools = servers.reduce((acc, srv) => acc + srv.tools.length, 0);

  // Enforce aggregate multi-server token budget when multiple servers share one agent context.
  if (servers.length > 1) {
    const hasExplicitMax = options?.maxTotalTokens !== undefined;
    const maxTotalTokens = options?.maxTotalTokens ?? DEFAULT_MAX_TOTAL_TOKENS;
    if (totalTokens > maxTotalTokens) {
      const severity = resolveRuleSeverity(
        'budget/total-tokens-exceeded',
        options?.rules,
        hasExplicitMax ? 'error' : 'warn',
      );
      const targetServer = servers[0];
      if (severity && targetServer) {
        const alreadyReported = targetServer.diagnostics.some(
          (d) => d.ruleId === 'budget/total-tokens-exceeded',
        );
        if (!alreadyReported) {
          targetServer.diagnostics.push({
            ruleId: 'budget/total-tokens-exceeded',
            severity,
            message: `Combined context budget across ${servers.length} servers is ~${totalTokens} tokens (${roundPercent(totalTokens, contextWindow)}% of ${contextWindow}), exceeding limit ${maxTotalTokens}.`,
            server: targetServer.serverName,
          });
          targetServer.counts = countDiagnostics(targetServer.diagnostics);
          targetServer.passed = determinePassed(
            targetServer.counts,
            targetServer.smokeResults,
            failOn,
          );
        }
      }
    }
  }

  const counts: DiagnosticCounts = { error: 0, warn: 0, info: 0 };
  for (const srv of servers) {
    counts.error += srv.counts.error;
    counts.warn += srv.counts.warn;
    counts.info += srv.counts.info;
  }

  return {
    version: MCP_GATE_VERSION,
    timestamp: new Date().toISOString(),
    passed: servers.every((s) => s.passed),
    failOn,
    totalTokens,
    totalTools,
    contextWindow,
    percentOfContextWindow: roundPercent(totalTokens, contextWindow),
    counts,
    servers,
  };
}

export function auditSchema(
  tools: McpTool[],
  options?: GateOptions & { serverName?: string; path?: string },
): AuditReport {
  const probe: ProbeResult = {
    serverName: options?.serverName ?? options?.path ?? 'schema',
    targetType: 'schema',
    latencyMs: 0,
    stdoutPollution: [],
    stderrLines: [],
    tools,
    diagnostics: [],
    smokeResults: [],
  };
  return aggregateAuditReport([buildServerReport(probe, options)], options);
}

export async function auditServer(
  target: TransportTarget,
  options?: GateOptions,
): Promise<AuditReport> {
  const name =
    target.serverName ??
    (target.type === 'stdio'
      ? target.command
      : target.type === 'http'
        ? target.url
        : (target.path ?? 'schema'));
  return auditTargets([{ name, target }], options);
}

export async function auditTargets(
  namedTargets: readonly NamedTarget[],
  options?: GateOptions,
): Promise<AuditReport> {
  const serverReports: ServerAuditReport[] = [];

  for (const { name, target } of namedTargets) {
    let probe: ProbeResult;
    if (target.type === 'stdio') {
      probe = await probeStdioServer(
        { ...target, serverName: target.serverName ?? name },
        {
          checkDeterminism: options?.checkDeterminism,
          smokeTests: options?.smokeTests,
        },
      );
    } else if (target.type === 'http') {
      probe = await probeHttpServer(
        { ...target, serverName: target.serverName ?? name },
        {
          checkDeterminism: options?.checkDeterminism,
          smokeTests: options?.smokeTests,
        },
      );
    } else {
      probe = {
        serverName: target.serverName ?? name,
        targetType: 'schema',
        latencyMs: 0,
        stdoutPollution: [],
        stderrLines: [],
        tools: target.tools,
        diagnostics: [],
        smokeResults: [],
      };
    }
    serverReports.push(buildServerReport(probe, options));
  }

  return aggregateAuditReport(serverReports, options);
}
