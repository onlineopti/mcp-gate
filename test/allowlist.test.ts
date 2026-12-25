import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildXaiAllowlist, type XaiRemoteMcpConfig } from '../src/allowlist/xai.js';
import { parseAllowlistArgs, runCli } from '../src/cli.js';
import type { McpTool } from '../src/types.js';

const CLEAN_STDIO_FIXTURE = path.resolve('test/fixtures/clean-stdio-server.mjs');
const SAMPLE_TOOLS_FIXTURE = path.resolve('test/fixtures/sample-tools.json');
const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'mcp-gate-allowlist-'));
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

describe('buildXaiAllowlist', () => {
  const tools: McpTool[] = [
    {
      name: 'list_items',
      description: 'List items in the workspace.',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'get_item_details',
      description: 'Fetch a detailed item record with metadata and full history entries.',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Unique item identifier.' },
          include_history: { type: 'boolean', description: 'Include audit history array.' },
        },
        required: ['id'],
      },
    },
    {
      name: 'delete_item',
      description: 'Delete an item permanently.',
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string', description: 'Item ID.' } },
      },
    },
  ];

  it('applies include/exclude glob and substring patterns and records skip reasons', () => {
    const res = buildXaiAllowlist(tools, {
      serverUrl: 'https://mcp.example.com/mcp',
      serverLabel: 'workspace_mcp',
      include: ['*item*'],
      exclude: ['delete'],
    });
    expect(res.config).toEqual({
      type: 'mcp',
      server_url: 'https://mcp.example.com/mcp',
      server_label: 'workspace_mcp',
      allowed_tools: ['list_items', 'get_item_details'],
    });
    expect(res.skipped).toHaveLength(1);
    expect(res.skipped[0]?.name).toBe('delete_item');
    expect(res.skipped[0]?.reason).toBe('excluded');
    expect(res.ranked[0]?.name).toBe('get_item_details');
    expect(res.ranked[0]?.rank).toBe(1);
  });

  it('enforces maxTools and maxTokens greedily in original server order', () => {
    const byTools = buildXaiAllowlist(tools, {
      serverUrl: 'https://mcp.example.com/mcp',
      maxTools: 1,
    });
    expect(byTools.config.allowed_tools).toEqual(['list_items']);
    expect(byTools.skipped.every((s) => s.reason === 'max-tools')).toBe(true);

    const firstCost = byTools.selected[0]?.tokens ?? 0;
    const byTokens = buildXaiAllowlist(tools, {
      serverUrl: 'https://mcp.example.com/mcp',
      maxTokens: firstCost + 5,
    });
    expect(byTokens.config.allowed_tools).toEqual(['list_items']);
    expect(
      byTokens.skipped.some((s) => s.name === 'get_item_details' && s.reason === 'max-tokens'),
    ).toBe(true);
    expect(byTokens.totalTokens).toBeLessThanOrEqual(firstCost + 5);
  });
});

describe('mcp-gate allowlist CLI', () => {
  it('parses repeatable include/exclude flags and validates missing target', async () => {
    const parsed = parseAllowlistArgs([
      '--provider',
      'xai',
      '--include',
      'get_*',
      '--include',
      'list_*',
      '--exclude',
      'delete_*',
      '--max-tokens',
      '500',
      '--max-tools',
      '10',
      '--server-label',
      'my_server',
      '--server-url',
      'https://example.com/mcp',
      '--schema',
      SAMPLE_TOOLS_FIXTURE,
    ]);
    expect(parsed.include).toEqual(['get_*', 'list_*']);
    expect(parsed.exclude).toEqual(['delete_*']);
    expect(parsed.maxTokens).toBe(500);
    expect(parsed.maxTools).toBe(10);
    expect(parsed.serverLabel).toBe('my_server');

    const missingCap = makeMemoryIo();
    expect(await runCli(['allowlist', '--provider', 'xai'], missingCap.io)).toBe(2);
    expect(missingCap.getErr()).toContain('Provide exactly one target');

    const missingUrlCap = makeMemoryIo();
    expect(
      await runCli(
        ['allowlist', '--provider', 'xai', '--schema', SAMPLE_TOOLS_FIXTURE],
        missingUrlCap.io,
      ),
    ).toBe(2);
    expect(missingUrlCap.getErr()).toContain('--server-url');
  });

  it('builds allowlist from stdio fake server, writes --out file, and prints summary on stderr', async () => {
    const cap = makeMemoryIo();
    const code = await runCli(
      [
        'allowlist',
        '--provider',
        'xai',
        '--server-url',
        'https://example.com/mcp',
        '--max-tools',
        '1',
        '--',
        process.execPath,
        CLEAN_STDIO_FIXTURE,
      ],
      cap.io,
    );
    expect(code).toBe(0);
    const config = JSON.parse(cap.getOut()) as XaiRemoteMcpConfig;
    expect(config.type).toBe('mcp');
    expect(config.server_url).toBe('https://example.com/mcp');
    expect(config.allowed_tools).toEqual(['ping']);
    expect(cap.getErr()).toContain('Allowlist for');
    expect(cap.getErr()).toContain('skip:max-tools');

    const dir = await makeTempDir();
    const outFile = path.join(dir, 'allowlist.json');
    const fileCap = makeMemoryIo();
    expect(
      await runCli(
        [
          'allowlist',
          '--provider',
          'xai',
          '--server-url',
          'https://example.com/mcp',
          '--out',
          outFile,
          '--',
          process.execPath,
          CLEAN_STDIO_FIXTURE,
        ],
        fileCap.io,
      ),
    ).toBe(0);
    const written = JSON.parse(await readFile(outFile, 'utf8')) as XaiRemoteMcpConfig;
    expect(written.allowed_tools).toEqual(['ping', 'echo']);
  });

  it('runs built dist/cli.js allowlist smoke check when present', () => {
    const distCli = path.resolve('dist/cli.js');
    if (!existsSync(distCli)) {
      return;
    }
    const res = spawnSync(
      process.execPath,
      [
        distCli,
        'allowlist',
        '--provider',
        'xai',
        '--server-url',
        'https://example.com/mcp',
        '--',
        process.execPath,
        CLEAN_STDIO_FIXTURE,
      ],
      { encoding: 'utf8' },
    );
    expect(res.status).toBe(0);
    const config = JSON.parse(res.stdout) as XaiRemoteMcpConfig;
    expect(config.allowed_tools).toEqual(['ping', 'echo']);
  });
});
