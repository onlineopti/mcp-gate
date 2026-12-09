import type { AuditReport, Diagnostic, Severity } from '../types.js';

interface Colorizer {
  bold: (s: string) => string;
  dim: (s: string) => string;
  red: (s: string) => string;
  yellow: (s: string) => string;
  cyan: (s: string) => string;
  green: (s: string) => string;
}

function makeColors(enabled: boolean): Colorizer {
  if (!enabled) {
    const id = (s: string) => s;
    return { bold: id, dim: id, red: id, yellow: id, cyan: id, green: id };
  }
  return {
    bold: (s) => `\x1b[1m${s}\x1b[0m`,
    dim: (s) => `\x1b[2m${s}\x1b[0m`,
    red: (s) => `\x1b[31m${s}\x1b[0m`,
    yellow: (s) => `\x1b[33m${s}\x1b[0m`,
    cyan: (s) => `\x1b[36m${s}\x1b[0m`,
    green: (s) => `\x1b[32m${s}\x1b[0m`,
  };
}

function formatSeverityTag(severity: Severity, c: Colorizer): string {
  if (severity === 'error') return c.red('[ERROR]');
  if (severity === 'warn') return c.yellow('[WARN] ');
  return c.cyan('[INFO] ');
}

function renderBar(ratio: number, width = 14): string {
  const clamped = Math.max(0, Math.min(1, ratio));
  const filled = Math.round(clamped * width);
  return `${'#'.repeat(filled)}${'.'.repeat(width - filled)}`;
}

function formatLocation(diag: Diagnostic): string {
  const parts: string[] = [];
  if (diag.tool) parts.push(diag.tool);
  if (diag.path) parts.push(diag.path);
  return parts.length > 0 ? ` (${parts.join(' -> ')})` : '';
}

export function formatPrettyReport(report: AuditReport, options?: { color?: boolean }): string {
  const colorEnabled = options?.color ?? (Boolean(process.stdout.isTTY) && !process.env.NO_COLOR);
  const c = makeColors(colorEnabled);
  const lines: string[] = [];

  lines.push(
    c.bold(
      `mcp-gate v${report.version} -- ${report.servers.length} server(s), ${report.totalTools} tool(s), ~${report.totalTokens} tokens (${report.percentOfContextWindow}% of ${report.contextWindow})`,
    ),
  );

  for (const srv of report.servers) {
    lines.push('');
    const metaParts: string[] = [
      `type=${srv.targetType}`,
      `tools=${srv.tools.length}`,
      `tokens=~${srv.tokens.totalTokens}`,
    ];
    if (srv.targetType !== 'schema') {
      metaParts.push(`latency=${srv.latencyMs}ms`);
    }
    if (srv.protocolVersion) {
      metaParts.push(`protocol=${srv.protocolVersion}`);
    }
    if (srv.stdoutPollution.length > 0) {
      metaParts.push(`stdout-noise=${srv.stdoutPollution.length}`);
    }
    lines.push(`${c.bold(`Server: ${srv.serverName}`)} ${c.dim(`[${metaParts.join(' | ')}]`)}`);

    if (srv.tokens.tools.length > 0) {
      lines.push(c.dim('  Top tool token consumers:'));
      const top = srv.tokens.tools.slice(0, 8);
      const maxToolTok = top[0]?.tokens ?? 1;
      for (const tool of top) {
        const bar = renderBar(tool.tokens / Math.max(1, maxToolTok));
        lines.push(
          `    ${bar} ${String(tool.tokens).padStart(4, ' ')} tok (${String(tool.percentOfTotal).padStart(5, ' ')}%)  ${tool.name}`,
        );
      }
      if (srv.tokens.tools.length > 8) {
        lines.push(c.dim(`    ... and ${srv.tokens.tools.length - 8} more tool(s)`));
      }
    }

    if (srv.diagnostics.length > 0) {
      lines.push(c.dim('  Diagnostics:'));
      for (const diag of srv.diagnostics) {
        lines.push(
          `    ${formatSeverityTag(diag.severity, c)} ${c.dim(diag.ruleId)}${formatLocation(diag)}: ${diag.message}`,
        );
      }
    }

    if (srv.smokeResults.length > 0) {
      lines.push(c.dim('  Smoke tests:'));
      for (const smoke of srv.smokeResults) {
        const tag = smoke.passed ? c.green('[PASS]') : c.red('[FAIL]');
        lines.push(`    ${tag} ${smoke.name} (${smoke.tool}, ${smoke.latencyMs}ms)`);
        for (const err of smoke.errors) {
          lines.push(`      - ${err}`);
        }
      }
    }
  }

  lines.push('');
  const status = report.passed ? c.green('PASS') : c.red('FAIL');
  lines.push(
    `${status}  errors=${report.counts.error} warnings=${report.counts.warn} info=${report.counts.info} (fail-on=${report.failOn})`,
  );

  return `${lines.join('\n')}\n`;
}
