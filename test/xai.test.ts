import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { auditSchema, auditServer } from '../src/audit.js';
import { loadSchemaFile } from '../src/config/loader.js';
import type { McpTool } from '../src/types.js';

const XAI_FIXTURE = path.resolve('test/fixtures/xai-tools.json');
const CLEAN_STDIO_FIXTURE = path.resolve('test/fixtures/clean-stdio-server.mjs');

describe('xAI provider profile (--provider xai)', () => {
  it('flags each documented xAI constraint on its fixture tool and passes xai_ok cleanly', async () => {
    const target = await loadSchemaFile(XAI_FIXTURE);
    const report = auditSchema(target.tools, { provider: 'xai' });
    const diags = report.servers[0]?.diagnostics ?? [];

    expect(report.passed).toBe(false);

    const byTool = (tool: string) => diags.filter((d) => d.tool === tool);

    expect(byTool('xai_ok')).toEqual([]);

    expect(byTool('xai_root_union_bad').some((d) => d.ruleId === 'xai/root-union-non-object')).toBe(
      true,
    );
    expect(byTool('xai_root_nullable').some((d) => d.ruleId === 'xai/root-union-non-object')).toBe(
      true,
    );
    expect(byTool('xai_tuple_items').some((d) => d.ruleId === 'xai/tuple-items-array')).toBe(true);
    expect(byTool('xai_false_prop').some((d) => d.ruleId === 'xai/false-property-schema')).toBe(
      true,
    );
    expect(byTool('xai_empty_combinator').some((d) => d.ruleId === 'xai/empty-combinator')).toBe(
      true,
    );
    expect(byTool('xai_bad_pattern').some((d) => d.ruleId === 'xai/unsupported-pattern')).toBe(
      true,
    );

    const unenforcedDiags = byTool('xai_unenforced').filter(
      (d) => d.ruleId === 'xai/unenforced-keyword',
    );
    expect(unenforcedDiags.length).toBeGreaterThanOrEqual(4);
    expect(unenforcedDiags.every((d) => d.severity === 'warn')).toBe(true);
    expect(diags.some((d) => d.ruleId === 'schema/unsupported-keywords')).toBe(false);
  });

  it('keeps generic provider output free of xai/* diagnostics', async () => {
    const target = await loadSchemaFile(XAI_FIXTURE);
    const report = auditSchema(target.tools);
    const diags = report.servers[0]?.diagnostics ?? [];

    expect(diags.some((d) => d.ruleId.startsWith('xai/'))).toBe(false);
    expect(diags.some((d) => d.tool === 'xai_ok' && d.ruleId === 'schema/root-combinator')).toBe(
      true,
    );
    expect(
      diags.some((d) => d.tool === 'xai_ok' && d.ruleId === 'schema/unsupported-keywords'),
    ).toBe(true);
    expect(
      diags.some((d) => d.tool === 'xai_unenforced' && d.ruleId === 'schema/unsupported-keywords'),
    ).toBe(true);
  });

  it('handles escaped backslashes, character classes, and all xAI pattern rules', () => {
    const tools: McpTool[] = [
      {
        name: 'safe_escapes',
        description: 'Patterns with literal backslash-b and backspace inside char class.',
        inputSchema: {
          type: 'object',
          properties: {
            literal: { type: 'string', pattern: 'foo\\\\bar', description: 'Literal backslash b.' },
            backspace: { type: 'string', pattern: '[\\b]x', description: 'Backspace class.' },
            ci: { type: 'string', pattern: '^(?i:hello)$', description: 'Case-insensitive group.' },
          },
        },
      },
      {
        name: 'bad_patterns',
        description: 'Backreference, unicode property, and invalid regex.',
        inputSchema: {
          type: 'object',
          properties: {
            numRef: { type: 'string', pattern: '(a)\\1', description: 'Numeric backref.' },
            namedRef: { type: 'string', pattern: '(?<x>a)\\k<x>', description: 'Named backref.' },
            unicode: { type: 'string', pattern: '^\\p{L}+$', description: 'Unicode prop.' },
            broken: { type: 'string', pattern: '[unclosed', description: 'Invalid syntax.' },
          },
        },
      },
      {
        name: 'unenforced_patterns',
        description: 'Python named group, non-i inline modifier, and external URL $ref.',
        inputSchema: {
          type: 'object',
          properties: {
            pyGroup: { type: 'string', pattern: '^(?P<id>[0-9]+)$', description: 'Python group.' },
            multiline: { type: 'string', pattern: '(?m)^abc$', description: 'Multiline mod.' },
            ext: { $ref: 'https://example.com/schema.json', description: 'External ref.' },
          },
        },
      },
    ];

    const report = auditSchema(tools, { provider: 'xai' });
    const diags = report.servers[0]?.diagnostics ?? [];

    expect(diags.filter((d) => d.tool === 'safe_escapes')).toEqual([]);

    const bad = diags.filter(
      (d) => d.tool === 'bad_patterns' && d.ruleId === 'xai/unsupported-pattern',
    );
    expect(bad).toHaveLength(4);

    const unenforced = diags.filter(
      (d) => d.tool === 'unenforced_patterns' && d.ruleId === 'xai/unenforced-keyword',
    );
    expect(unenforced).toHaveLength(3);
  });

  it('does not apply xai/* walker checks to outputSchema', () => {
    const tools: McpTool[] = [
      {
        name: 'with_output',
        description: 'Tool with outputSchema keywords that are fine for input-only xAI checks.',
        inputSchema: {
          type: 'object',
          properties: {
            q: { type: 'string', description: 'Query.' },
          },
        },
        outputSchema: {
          type: 'object',
          properties: {
            legacy: false as unknown as Record<string, unknown>,
            step: { type: 'number', multipleOf: 2 },
            items: { type: 'array', items: [{ type: 'string' }] },
          },
        },
      },
    ];

    const report = auditSchema(tools, { provider: 'xai' });
    const diags = report.servers[0]?.diagnostics ?? [];
    expect(diags.some((d) => d.ruleId.startsWith('xai/'))).toBe(false);
  });

  it('emits xai/too-many-tools only above 1,000 tools', () => {
    const makeTools = (count: number): McpTool[] =>
      Array.from({ length: count }, (_, idx) => ({
        name: `t_${idx}`,
        description: 'Tool.',
        inputSchema: { type: 'object', properties: {} },
      }));

    const atLimit = auditSchema(makeTools(1000), { provider: 'xai' });
    expect(atLimit.servers[0]?.diagnostics.some((d) => d.ruleId === 'xai/too-many-tools')).toBe(
      false,
    );

    const overLimit = auditSchema(makeTools(1001), { provider: 'xai' });
    expect(overLimit.servers[0]?.diagnostics.some((d) => d.ruleId === 'xai/too-many-tools')).toBe(
      true,
    );
    expect(overLimit.passed).toBe(false);
  });

  it('emits xai/stdio-not-remote only for stdio targets when provider is xai', async () => {
    const genericReport = await auditServer({
      type: 'stdio',
      command: process.execPath,
      args: [CLEAN_STDIO_FIXTURE],
      timeoutMs: 5000,
    });
    expect(
      genericReport.servers[0]?.diagnostics.some((d) => d.ruleId === 'xai/stdio-not-remote'),
    ).toBe(false);

    const xaiReport = await auditServer(
      {
        type: 'stdio',
        command: process.execPath,
        args: [CLEAN_STDIO_FIXTURE],
        timeoutMs: 5000,
      },
      { provider: 'xai' },
    );
    const infoDiag = xaiReport.servers[0]?.diagnostics.find(
      (d) => d.ruleId === 'xai/stdio-not-remote',
    );
    expect(infoDiag?.severity).toBe('info');
    expect(xaiReport.passed).toBe(true);
  });
});
