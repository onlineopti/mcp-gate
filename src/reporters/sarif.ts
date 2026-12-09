import { RULE_CATALOG } from '../rules/index.js';
import type { AuditReport, Severity } from '../types.js';

const SARIF_SCHEMA =
  'https://raw.githubusercontent.com/oasis-tcs/sarif-spec/main/sarif-2.1/schema/sarif-schema-2.1.0.json';

function mapSarifLevel(severity: Severity): 'error' | 'warning' | 'note' {
  if (severity === 'error') return 'error';
  if (severity === 'warn') return 'warning';
  return 'note';
}

export function formatSarifReport(report: AuditReport, artifactUri = 'mcp-server.json'): string {
  const rules = RULE_CATALOG.map((rule) => ({
    id: rule.id,
    name: rule.id,
    shortDescription: { text: rule.summary },
    defaultConfiguration: {
      level: mapSarifLevel(rule.defaultSeverity),
    },
    properties: {
      category: rule.category,
    },
  }));

  const results = report.servers.flatMap((srv) =>
    srv.diagnostics.map((diag) => {
      const fqn = [srv.serverName, diag.tool, diag.path].filter(Boolean).join('.');
      return {
        ruleId: diag.ruleId,
        level: mapSarifLevel(diag.severity),
        message: { text: diag.message },
        locations: [
          {
            physicalLocation: {
              artifactLocation: {
                uri: artifactUri,
              },
              region: {
                startLine: 1,
              },
            },
            logicalLocations: [
              {
                name: diag.tool ?? srv.serverName,
                fullyQualifiedName: fqn || srv.serverName,
                kind: diag.tool ? 'function' : 'module',
              },
            ],
          },
        ],
      };
    }),
  );

  const sarif = {
    $schema: SARIF_SCHEMA,
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'mcp-gate',
            informationUri: 'https://github.com/onlineopti/mcp-gate',
            version: report.version,
            rules,
          },
        },
        results,
      },
    ],
  };

  return `${JSON.stringify(sarif, null, 2)}\n`;
}
