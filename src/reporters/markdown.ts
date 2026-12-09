import type { AuditReport } from '../types.js';

function esc(cell: string): string {
  return cell.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

export function formatMarkdownReport(report: AuditReport): string {
  const lines: string[] = [];
  const verdict = report.passed ? 'PASS' : 'FAIL';

  lines.push(`## mcp-gate Audit: ${verdict}`);
  lines.push('');
  lines.push(
    `- **Servers:** ${report.servers.length} | **Tools:** ${report.totalTools} | **Total Tokens:** ~${report.totalTokens} (${report.percentOfContextWindow}% of ${report.contextWindow})`,
  );
  lines.push(
    `- **Findings:** ${report.counts.error} error(s), ${report.counts.warn} warning(s), ${report.counts.info} info (\`failOn: ${report.failOn}\`)`,
  );

  for (const srv of report.servers) {
    lines.push('');
    lines.push(`### Server: \`${esc(srv.serverName)}\` (${srv.passed ? 'PASS' : 'FAIL'})`);
    lines.push('');
    lines.push(
      `Type: \`${srv.targetType}\` | Tools: **${srv.tools.length}** | Tokens: **~${srv.tokens.totalTokens}** | Latency: ${srv.latencyMs}ms`,
    );

    if (srv.tokens.tools.length > 0) {
      lines.push('');
      lines.push('| Tool | Total Tokens | Name | Description | Schema | % of Server |');
      lines.push('| --- | ---: | ---: | ---: | ---: | ---: |');
      for (const tool of srv.tokens.tools.slice(0, 15)) {
        lines.push(
          `| \`${esc(tool.name)}\` | ${tool.tokens} | ${tool.nameTokens} | ${tool.descriptionTokens} | ${tool.schemaTokens} | ${tool.percentOfTotal}% |`,
        );
      }
    }

    if (srv.diagnostics.length > 0) {
      lines.push('');
      lines.push('| Severity | Rule | Tool / Path | Message |');
      lines.push('| --- | --- | --- | --- |');
      for (const diag of srv.diagnostics) {
        const target = [diag.tool, diag.path].filter(Boolean).join(' -> ') || '-';
        lines.push(
          `| ${diag.severity.toUpperCase()} | \`${esc(diag.ruleId)}\` | \`${esc(target)}\` | ${esc(diag.message)} |`,
        );
      }
    }

    if (srv.smokeResults.length > 0) {
      lines.push('');
      lines.push('| Smoke Test | Tool | Result | Latency | Details |');
      lines.push('| --- | --- | --- | ---: | --- |');
      for (const smoke of srv.smokeResults) {
        lines.push(
          `| ${esc(smoke.name)} | \`${esc(smoke.tool)}\` | ${smoke.passed ? 'PASS' : 'FAIL'} | ${smoke.latencyMs}ms | ${esc(smoke.errors.join('; ') || 'ok')} |`,
        );
      }
    }
  }

  return `${lines.join('\n')}\n`;
}
