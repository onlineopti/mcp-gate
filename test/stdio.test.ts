import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { splitCommand } from '../src/transport/command.js';
import { probeStdioServer } from '../src/transport/stdio.js';

const CLEAN_FIXTURE = path.resolve('test/fixtures/clean-stdio-server.mjs');
const BROKEN_FIXTURE = path.resolve('test/fixtures/broken-stdio-server.mjs');

describe('splitCommand', () => {
  it('splits commands while preserving quoted paths and Windows backslashes', () => {
    expect(splitCommand('node "C:\\Program Files\\mcp\\server.js" --port 3000')).toEqual({
      command: 'node',
      args: ['C:\\Program Files\\mcp\\server.js', '--port', '3000'],
    });
    expect(splitCommand("python -m 'my_pkg.server'")).toEqual({
      command: 'python',
      args: ['-m', 'my_pkg.server'],
    });
    expect(() => splitCommand('"unterminated')).toThrow(/Unterminated quote/);
    expect(() => splitCommand('   ')).toThrow(/cannot be empty/);
  });
});

describe('probeStdioServer', () => {
  it('connects, paginates tools/list, checks determinism, and runs smoke tests cleanly', async () => {
    const result = await probeStdioServer(
      {
        type: 'stdio',
        command: process.execPath,
        args: [CLEAN_FIXTURE],
        timeoutMs: 5000,
      },
      {
        checkDeterminism: true,
        smokeTests: [
          {
            name: 'ping ok',
            tool: 'ping',
            arguments: { verbose: true },
            expect: {
              isError: false,
              jsonPath: { status: 'ok', 'items.0.id': 1, 'items.length': 1 },
              maxLatencyMs: 3000,
            },
          },
          {
            name: 'echo matches',
            tool: 'echo',
            arguments: { message: 'hello-mcp-gate' },
            expect: {
              contains: 'hello-mcp-gate',
              notContains: 'error',
              matches: '^hello-',
            },
          },
        ],
      },
    );

    expect(result.protocolVersion).toBe('2025-11-25');
    expect(result.serverInfo?.name).toBe('clean-fixture');
    expect(result.stdoutPollution).toEqual([]);
    expect(result.diagnostics).toEqual([]);
    expect(result.tools.map((t) => t.name)).toEqual(['ping', 'echo']);
    expect(result.smokeResults).toHaveLength(2);
    expect(result.smokeResults.every((r) => r.passed)).toBe(true);
  });

  it('captures stdout pollution from broken stdio servers', async () => {
    const result = await probeStdioServer({
      type: 'stdio',
      command: process.execPath,
      args: [BROKEN_FIXTURE],
      timeoutMs: 5000,
    });

    expect(result.stdoutPollution).toContain('BOOT_NOISE_STDOUT [debug] Loading config...');
    expect(result.diagnostics.some((d) => d.ruleId === 'stdio/stdout-pollution')).toBe(true);
    expect(result.tools.length).toBeGreaterThan(0);
  });

  it('detects pagination cycles and nondeterministic tools/list responses', async () => {
    const cycleRes = await probeStdioServer({
      type: 'stdio',
      command: process.execPath,
      args: [CLEAN_FIXTURE, '--cycle'],
      timeoutMs: 5000,
    });
    expect(cycleRes.diagnostics.some((d) => d.ruleId === 'protocol/pagination-cycle')).toBe(true);

    const nondetRes = await probeStdioServer(
      {
        type: 'stdio',
        command: process.execPath,
        args: [CLEAN_FIXTURE, '--nondeterministic'],
        timeoutMs: 5000,
      },
      { checkDeterminism: true },
    );
    expect(nondetRes.diagnostics.some((d) => d.ruleId === 'protocol/nondeterministic-tools')).toBe(
      true,
    );
  });

  it('reports stdio/startup-timeout when server stops responding', async () => {
    const res = await probeStdioServer({
      type: 'stdio',
      command: process.execPath,
      args: [CLEAN_FIXTURE, '--hang'],
      timeoutMs: 250,
    });
    expect(res.diagnostics.some((d) => d.ruleId === 'stdio/startup-timeout')).toBe(true);
  });
});
