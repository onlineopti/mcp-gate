import { describe, expect, it } from 'vitest';
import { auditSchema } from '../src/audit.js';
import { formatJsonReport } from '../src/reporters/json.js';
import { formatMarkdownReport } from '../src/reporters/markdown.js';
import { formatPrettyReport } from '../src/reporters/pretty.js';
import { formatSarifReport } from '../src/reporters/sarif.js';
import { RULE_CATALOG } from '../src/rules/index.js';
import type { AuditReport } from '../src/types.js';

function makeMixedReport(): AuditReport {
  const base = auditSchema(
    [
      {
        name: 'bad tool',
        description: '',
        inputSchema: { type: 'object', properties: { limit: { type: 'integer' } } },
      },
      {
        name: 'ok_tool',
        description: 'Reads public status.',
        inputSchema: {
          type: 'object',
          properties: { verbose: { type: 'boolean', description: 'Verbose output.' } },
        },
      },
    ],
    { serverName: 'demo|server' },
  );

  const first = base.servers[0];
  if (first) {
    first.smokeResults.push({
      name: 'ping test',
      tool: 'ok_tool',
      passed: false,
      latencyMs: 12,
      isError: true,
      errors: ['Expected isError=false'],
    });
    first.passed = false;
    base.passed = false;
  }
  return base;
}

describe('reporters (pretty, json, markdown, sarif)', () => {
  it('formats plain and ANSI pretty reports with diagnostics, bars, and smoke tests', () => {
    const report = makeMixedReport();
    const plain = formatPrettyReport(report, { color: false });
    expect(plain).toContain('mcp-gate v');
    expect(plain).toContain('Server: demo|server');
    expect(plain).toContain('[ERROR] protocol/invalid-tool-name');
    expect(plain).toContain('[FAIL] ping test');
    expect(plain).toContain('FAIL  errors=');

    const ansi = formatPrettyReport(report, { color: true });
    expect(ansi).toContain('\x1b[');
  });

  it('formats valid JSON and GitHub-flavored Markdown tables', () => {
    const report = makeMixedReport();
    const parsedJson = JSON.parse(formatJsonReport(report)) as AuditReport;
    expect(parsedJson.totalTools).toBe(2);
    expect(parsedJson.passed).toBe(false);

    const md = formatMarkdownReport(report);
    expect(md).toContain('## mcp-gate Audit: FAIL');
    expect(md).toContain('`demo\\|server`');
    expect(md).toContain('| Severity | Rule | Tool / Path | Message |');
    expect(md).toContain('| ping test | `ok_tool` | FAIL |');
  });

  it('formats spec-compliant SARIF v2.1.0 with all rules and locations', () => {
    const report = makeMixedReport();
    const sarif = JSON.parse(formatSarifReport(report, 'tools.json')) as {
      version: string;
      $schema: string;
      runs: Array<{
        tool: { driver: { name: string; rules: unknown[] } };
        results: Array<{
          ruleId: string;
          level: string;
          locations: Array<{ physicalLocation: { artifactLocation: { uri: string } } }>;
        }>;
      }>;
    };

    expect(sarif.version).toBe('2.1.0');
    expect(sarif.$schema).toContain('sarif-schema-2.1.0.json');
    expect(sarif.runs).toHaveLength(1);
    expect(sarif.runs[0]?.tool.driver.name).toBe('mcp-gate');
    expect(sarif.runs[0]?.tool.driver.rules).toHaveLength(RULE_CATALOG.length);
    expect(sarif.runs[0]?.results.length).toBeGreaterThanOrEqual(3);
    expect(sarif.runs[0]?.results[0]?.locations[0]?.physicalLocation.artifactLocation.uri).toBe(
      'tools.json',
    );
  });
});
