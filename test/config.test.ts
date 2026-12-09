import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  extractToolsFromSchemaPayload,
  loadGateConfig,
  loadMcpConfig,
  loadSchemaFile,
} from '../src/config/loader.js';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'mcp-gate-cfg-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('config and schema loaders', () => {
  it('parses raw array, { tools }, and JSON-RPC { result: { tools } } payloads', () => {
    const tool = { name: 'ping', inputSchema: { type: 'object', properties: {} } };
    expect(extractToolsFromSchemaPayload([tool])).toHaveLength(1);
    expect(extractToolsFromSchemaPayload({ tools: [tool] })).toHaveLength(1);
    expect(
      extractToolsFromSchemaPayload({ jsonrpc: '2.0', id: 1, result: { tools: [tool] } }),
    ).toHaveLength(1);
    expect(() => extractToolsFromSchemaPayload({ nope: true })).toThrow(/Schema JSON must be/);
  });

  it('loads sample schema file and .mcp.json ignoring disabled entries', async () => {
    const schemaTarget = await loadSchemaFile(path.resolve('test/fixtures/sample-tools.json'));
    expect(schemaTarget.type).toBe('schema');
    expect(schemaTarget.tools).toHaveLength(2);

    const mcpTargets = await loadMcpConfig(path.resolve('test/fixtures/sample-mcp.json'));
    expect(mcpTargets).toHaveLength(1);
    expect(mcpTargets[0]?.name).toBe('clean-local');
    expect(mcpTargets[0]?.target.type).toBe('stdio');
  });

  it('loads full mcp-gate.json with servers, rules, thresholds, and smokeTests', async () => {
    const dir = await makeTempDir();
    const schemaFile = path.join(dir, 'tools.json');
    await writeFile(schemaFile, JSON.stringify([{ name: 'ok', description: 'Ok tool.' }]), 'utf8');

    const gateFile = path.join(dir, 'mcp-gate.json');
    await writeFile(
      gateFile,
      JSON.stringify({
        servers: {
          remote: {
            url: 'https://example.com/mcp',
            headers: { Authorization: 'Bearer tok' },
            timeoutMs: 8000,
          },
          offline: {
            schema: './tools.json',
          },
        },
        maxTotalTokens: 3000,
        maxToolTokens: 400,
        maxTools: 15,
        failOn: 'warn',
        checkDeterminism: true,
        rules: { 'quality/missing-param-description': 'off' },
        smokeTests: [{ tool: 'ok', expect: { isError: false } }],
      }),
      'utf8',
    );

    const { targets, options } = await loadGateConfig(gateFile);
    expect(targets).toHaveLength(2);
    expect(targets[0]?.target.type).toBe('http');
    expect(targets[1]?.target.type).toBe('schema');
    expect(options.maxTotalTokens).toBe(3000);
    expect(options.failOn).toBe('warn');
    expect(options.checkDeterminism).toBe(true);
    expect(options.rules?.['quality/missing-param-description']).toBe('off');
    expect(options.smokeTests).toHaveLength(1);
  });

  it('throws clear errors on invalid configs', async () => {
    const dir = await makeTempDir();
    const badMcp = path.join(dir, 'bad-mcp.json');
    await writeFile(badMcp, JSON.stringify({ other: {} }), 'utf8');
    await expect(loadMcpConfig(badMcp)).rejects.toThrow(/missing "mcpServers"/);

    const emptyMcp = path.join(dir, 'empty-mcp.json');
    await writeFile(
      emptyMcp,
      JSON.stringify({ mcpServers: { off: { command: 'node', disabled: true } } }),
      'utf8',
    );
    await expect(loadMcpConfig(emptyMcp)).rejects.toThrow(/No enabled servers/);
  });
});
