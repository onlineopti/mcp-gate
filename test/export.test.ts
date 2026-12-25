import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseExportArgs, runCli } from '../src/cli.js';
import { loadSchemaFile } from '../src/config/loader.js';
import {
  exportToolsForXai,
  type XaiChatFunctionTool,
  type XaiResponsesFunctionTool,
} from '../src/export/xai.js';
import type { McpTool } from '../src/types.js';

const XAI_FIXTURE = path.resolve('test/fixtures/xai-tools.json');
const CLEAN_STDIO_FIXTURE = path.resolve('test/fixtures/clean-stdio-server.mjs');
const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'mcp-gate-export-'));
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

describe('exportToolsForXai', () => {
  it('exports valid tools in Responses API and legacy Chat Completions shapes', () => {
    const tools: McpTool[] = [
      {
        name: 'get_weather',
        description: 'Return current weather.',
        inputSchema: {
          $schema: 'https://json-schema.org/draft/2020-12/schema',
          type: 'object',
          properties: {
            city: { type: 'string', description: 'City name.' },
          },
          required: ['city'],
        },
      },
    ];

    const responses = exportToolsForXai(tools, { api: 'responses', fix: true });
    expect(responses.passed).toBe(true);
    expect(responses.errors).toEqual([]);
    expect(responses.fixes).toHaveLength(1);
    expect(responses.fixes[0]?.action).toBe('strip-root-schema');

    const respTool = responses.tools[0] as XaiResponsesFunctionTool;
    expect(respTool.type).toBe('function');
    expect(respTool.name).toBe('get_weather');
    expect(respTool.description).toBe('Return current weather.');
    expect('$schema' in respTool.parameters).toBe(false);

    const chat = exportToolsForXai(tools, { api: 'chat', fix: true });
    expect(chat.passed).toBe(true);
    const chatTool = chat.tools[0] as XaiChatFunctionTool;
    expect(chatTool.type).toBe('function');
    expect(chatTool.function.name).toBe('get_weather');
    expect(chatTool.function.description).toBe('Return current weather.');
    expect('$schema' in chatTool.function.parameters).toBe(false);

    // Original input tool must not be mutated.
    expect('$schema' in (tools[0]?.inputSchema ?? {})).toBe(true);
  });

  it('applies safe --fix transforms for tuple items, false properties, empty combinators, and $schema', () => {
    const tools: McpTool[] = [
      {
        name: 'fixable_tool',
        description: 'Tool with safe fixable xAI constructs.',
        inputSchema: {
          $schema: 'https://json-schema.org/draft/2020-12/schema',
          type: 'object',
          properties: {
            coords: {
              type: 'array',
              items: [{ type: 'number' }, { type: 'number' }],
              description: 'Coordinate pair.',
            },
            legacy: false as unknown as Record<string, unknown>,
            name: {
              type: 'string',
              anyOf: [],
              description: 'Display name.',
            },
            nested: {
              type: 'object',
              properties: {
                blocked: false as unknown as Record<string, unknown>,
              },
              required: ['blocked'],
              description: 'Nested object.',
            },
            step: {
              type: 'number',
              multipleOf: 5,
              description: 'Unenforced keyword kept as warning.',
            },
          },
          required: ['legacy', 'name'],
        },
      },
    ];

    const withoutFix = exportToolsForXai(tools, { fix: false });
    expect(withoutFix.passed).toBe(false);
    expect(withoutFix.errors.some((e) => e.ruleId === 'xai/tuple-items-array')).toBe(true);
    expect(withoutFix.errors.some((e) => e.ruleId === 'xai/false-property-schema')).toBe(true);
    expect(withoutFix.errors.some((e) => e.ruleId === 'xai/empty-combinator')).toBe(true);

    const fixed = exportToolsForXai(tools, { fix: true });
    expect(fixed.passed).toBe(true);
    expect(fixed.errors).toEqual([]);
    expect(fixed.warnings.some((w) => w.ruleId === 'xai/unenforced-keyword')).toBe(true);

    const params = (fixed.tools[0] as XaiResponsesFunctionTool).parameters as Record<
      string,
      unknown
    >;
    const props = params.properties as Record<string, Record<string, unknown>>;
    expect('$schema' in params).toBe(false);
    expect(props.coords?.items).toBeUndefined();
    expect(props.coords?.prefixItems).toEqual([{ type: 'number' }, { type: 'number' }]);
    expect('legacy' in props).toBe(false);
    expect(params.required).toEqual(['name']);
    expect(props.name?.anyOf).toBeUndefined();
    expect(props.nested?.required).toBeUndefined();
    expect(props.step?.multipleOf).toBe(5);
    expect(fixed.fixes.map((f) => f.action)).toEqual(
      expect.arrayContaining([
        'strip-root-schema',
        'tuple-items-to-prefix-items',
        'drop-false-property',
        'drop-empty-combinator',
      ]),
    );
  });

  it('refuses to auto-fix non-object roots, root unions, empty enums, unsupported patterns, and >1000 tools', async () => {
    const target = await loadSchemaFile(XAI_FIXTURE);
    const fixed = exportToolsForXai(target.tools, { fix: true });
    expect(fixed.passed).toBe(false);
    expect(fixed.errors.some((e) => e.ruleId === 'xai/root-union-non-object')).toBe(true);
    expect(fixed.errors.some((e) => e.ruleId === 'xai/unsupported-pattern')).toBe(true);
    expect(fixed.errors.some((e) => e.ruleId === 'xai/tuple-items-array')).toBe(false);
    expect(fixed.errors.some((e) => e.ruleId === 'xai/false-property-schema')).toBe(false);
    expect(fixed.errors.some((e) => e.ruleId === 'xai/empty-combinator')).toBe(false);

    const emptyEnumResult = exportToolsForXai(
      [
        {
          name: 'bad_enum',
          description: 'Empty enum.',
          inputSchema: {
            type: 'object',
            properties: {
              mode: { type: 'string', enum: [] },
            },
          },
        },
      ],
      { fix: true },
    );
    expect(emptyEnumResult.passed).toBe(false);
    expect(emptyEnumResult.errors.some((e) => e.ruleId === 'schema/empty-enum')).toBe(true);

    const nonObjectRoot = exportToolsForXai(
      [
        {
          name: 'bad_root',
          description: 'Array root.',
          inputSchema: {
            type: 'array',
            items: { type: 'string' },
          },
        },
      ],
      { fix: true },
    );
    expect(nonObjectRoot.passed).toBe(false);
    expect(nonObjectRoot.errors.some((e) => e.ruleId === 'schema/root-not-object')).toBe(true);

    const tooMany = exportToolsForXai(
      Array.from({ length: 1001 }, (_, idx) => ({
        name: `t_${idx}`,
        description: 'Tool.',
        inputSchema: { type: 'object', properties: {} },
      })),
      { fix: true },
    );
    expect(tooMany.passed).toBe(false);
    expect(tooMany.errors.some((e) => e.ruleId === 'xai/too-many-tools')).toBe(true);
  });
});

describe('mcp-gate export CLI', () => {
  it('parses export flags and positional targets', () => {
    const httpParsed = parseExportArgs([
      '--provider',
      'xai',
      '--api',
      'chat',
      '--fix',
      '--out',
      'tools.json',
      'https://example.com/mcp',
    ]);
    expect(httpParsed.provider).toBe('xai');
    expect(httpParsed.api).toBe('chat');
    expect(httpParsed.fix).toBe(true);
    expect(httpParsed.outPath).toBe('tools.json');
    expect(httpParsed.httpUrl).toBe('https://example.com/mcp');

    const stdioParsed = parseExportArgs(['--', 'node', 'server.js']);
    expect(stdioParsed.stdioCommandArgs).toEqual(['node', 'server.js']);

    expect(() => parseExportArgs(['--api', 'invalid', 'https://example.com/mcp'])).toThrow(
      /Unsupported --api/,
    );
  });

  it('exports from stdio fake server, writes --out file, and exits 1 on unfixable xAI schemas', async () => {
    const stdioCap = makeMemoryIo();
    const code = await runCli(
      ['export', '--provider', 'xai', '--', process.execPath, CLEAN_STDIO_FIXTURE],
      stdioCap.io,
    );
    expect(code).toBe(0);
    const exported = JSON.parse(stdioCap.getOut()) as XaiResponsesFunctionTool[];
    expect(exported.map((t) => t.name)).toEqual(['ping', 'echo']);
    expect(exported[0]?.type).toBe('function');

    const dir = await makeTempDir();
    const outFile = path.join(dir, 'chat-tools.json');
    const fileCap = makeMemoryIo();
    const fileCode = await runCli(
      [
        'export',
        '--provider',
        'xai',
        '--api',
        'chat',
        '--out',
        outFile,
        '--',
        process.execPath,
        CLEAN_STDIO_FIXTURE,
      ],
      fileCap.io,
    );
    expect(fileCode).toBe(0);
    const written = JSON.parse(await readFile(outFile, 'utf8')) as XaiChatFunctionTool[];
    expect(written[0]?.function.name).toBe('ping');

    const badCap = makeMemoryIo();
    const badCode = await runCli(
      ['export', '--provider', 'xai', '--fix', '--schema', XAI_FIXTURE],
      badCap.io,
    );
    expect(badCode).toBe(1);
    expect(badCap.getErr()).toContain('xai/root-union-non-object');
    expect(badCap.getErr()).toContain('xai/unsupported-pattern');
    expect(badCap.getErr()).toContain('xai/unenforced-keyword');
    expect(badCap.getOut()).toBe('');
  });

  it('runs built dist/cli.js export smoke check when present', () => {
    const distCli = path.resolve('dist/cli.js');
    if (!existsSync(distCli)) {
      return;
    }
    const res = spawnSync(
      process.execPath,
      [distCli, 'export', '--provider', 'xai', '--', process.execPath, CLEAN_STDIO_FIXTURE],
      { encoding: 'utf8' },
    );
    expect(res.status).toBe(0);
    const tools = JSON.parse(res.stdout) as XaiResponsesFunctionTool[];
    expect(tools).toHaveLength(2);
  });
});
