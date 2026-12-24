import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MCP_GATE_VERSION } from '../src/audit.js';
import { parseCliArgs, runCli } from '../src/cli.js';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'mcp-gate-cli-'));
  tempDirs.push(dir);
  return dir;
}

function makeMemoryIo() {
  let out = '';
  let err = '';
  return {
    io: {
      stdout: (chunk: string) => {
        out += chunk;
      },
      stderr: (chunk: string) => {
        err += chunk;
      },
    },
    getOut: () => out,
    getErr: () => err,
  };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('CLI parser and runner', () => {
  it('parses equals flags, repeatable headers and rules, and rejects invalid arguments', () => {
    const parsed = parseCliArgs([
      '--http=https://example.com/mcp',
      '--header',
      'Authorization: Bearer abc',
      '--rule=quality/missing-description=off',
      '--max-tokens',
      '2500',
      '--fail-on',
      'warn',
      '--check-determinism',
    ]);
    expect(parsed.httpUrl).toBe('https://example.com/mcp');
    expect(parsed.headers.Authorization).toBe('Bearer abc');
    expect(parsed.rules['quality/missing-description']).toBe('off');
    expect(parsed.maxTotalTokens).toBe(2500);
    expect(parsed.failOn).toBe('warn');
    expect(parsed.checkDeterminism).toBe(true);

    expect(() => parseCliArgs(['--unknown'])).toThrow(/Unknown argument/);
    expect(() => parseCliArgs(['--max-tokens', 'abc'])).toThrow(/non-negative integer/);
    expect(() => parseCliArgs(['--rule', 'bad'])).toThrow(/Invalid --rule/);
    expect(() => parseCliArgs(['--provider', 'invalid'])).toThrow(/Unsupported --provider/);
    expect(parseCliArgs(['--provider', 'xai']).provider).toBe('xai');
  });

  it('handles --help, --version, missing targets, and offline --schema passes', async () => {
    const helpCap = makeMemoryIo();
    expect(await runCli(['--help'], helpCap.io)).toBe(0);
    expect(helpCap.getOut()).toContain('mcp-gate v');

    const verCap = makeMemoryIo();
    expect(await runCli(['--version'], verCap.io)).toBe(0);
    expect(verCap.getOut().trim()).toBe(MCP_GATE_VERSION);

    const rulesPrettyCap = makeMemoryIo();
    expect(await runCli(['--list-rules'], rulesPrettyCap.io)).toBe(0);
    expect(rulesPrettyCap.getOut()).toContain('mcp-gate built-in rules (33):');
    expect(rulesPrettyCap.getOut()).toContain('schema/output-not-object');
    expect(rulesPrettyCap.getOut()).toContain('xai/root-union-non-object');

    const rulesJsonCap = makeMemoryIo();
    expect(await runCli(['--list-rules', '--format', 'json'], rulesJsonCap.io)).toBe(0);
    const rulesList = JSON.parse(rulesJsonCap.getOut()) as Array<{ id: string }>;
    expect(rulesList).toHaveLength(33);
    expect(rulesList.some((r) => r.id === 'schema/output-required-not-in-properties')).toBe(true);
    expect(rulesList.some((r) => r.id === 'xai/unsupported-pattern')).toBe(true);

    const xaiSchemaCap = makeMemoryIo();
    expect(
      await runCli(
        ['--schema', path.resolve('test/fixtures/xai-tools.json'), '--provider', 'xai'],
        xaiSchemaCap.io,
      ),
    ).toBe(1);
    expect(xaiSchemaCap.getOut()).toContain('xai/root-union-non-object');

    const missingCap = makeMemoryIo();
    expect(await runCli([], missingCap.io)).toBe(2);
    expect(missingCap.getErr()).toContain('Provide one target');

    const schemaCap = makeMemoryIo();
    const schemaCode = await runCli(
      ['--schema', path.resolve('test/fixtures/sample-tools.json'), '--format', 'json'],
      schemaCap.io,
    );
    expect(schemaCode).toBe(0);
    const jsonReport = JSON.parse(schemaCap.getOut()) as { passed: boolean; totalTools: number };
    expect(jsonReport.passed).toBe(true);
    expect(jsonReport.totalTools).toBe(2);
  });

  it('audits live clean and broken stdio servers, applies --config, and writes --output SARIF', async () => {
    const cfgCap = makeMemoryIo();
    const cfgCode = await runCli(
      ['--config', path.resolve('test/fixtures/sample-mcp.json'), '--format', 'markdown'],
      cfgCap.io,
    );
    expect(cfgCode).toBe(0);
    expect(cfgCap.getOut()).toContain('## mcp-gate Audit: PASS');

    const dir = await makeTempDir();
    const sarifFile = path.join(dir, 'results.sarif');
    const brokenCmd = `node "${path.resolve('test/fixtures/broken-stdio-server.mjs')}"`;

    const failCap = makeMemoryIo();
    const failCode = await runCli(
      ['--stdio', brokenCmd, '--format', 'sarif', '--output', sarifFile],
      failCap.io,
    );
    expect(failCode).toBe(1);
    const sarifRaw = await readFile(sarifFile, 'utf8');
    const sarifObj = JSON.parse(sarifRaw) as {
      version: string;
      runs: Array<{ results: unknown[] }>;
    };
    expect(sarifObj.version).toBe('2.1.0');
    expect(sarifObj.runs[0]?.results.length).toBeGreaterThanOrEqual(5);
  });

  it('executes built dist/cli.js when present', () => {
    const distCli = path.resolve('dist/cli.js');
    if (!existsSync(distCli)) {
      return;
    }
    const res = spawnSync(process.execPath, [distCli, '--version'], { encoding: 'utf8' });
    expect(res.status).toBe(0);
    expect(res.stdout.trim()).toBe(MCP_GATE_VERSION);
  });
});
