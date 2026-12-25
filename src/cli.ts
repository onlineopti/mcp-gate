#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildXaiAllowlist, formatAllowlistSummary } from './allowlist/xai.js';
import { auditTargets, MCP_GATE_VERSION } from './audit.js';
import { loadGateConfig, loadMcpConfig, loadSchemaFile } from './config/loader.js';
import { exportToolsForXai, type XaiExportApi } from './export/xai.js';
import { formatJsonReport } from './reporters/json.js';
import { formatMarkdownReport } from './reporters/markdown.js';
import { formatPrettyReport } from './reporters/pretty.js';
import { formatSarifReport } from './reporters/sarif.js';
import { RULE_CATALOG } from './rules/index.js';
import { splitCommand } from './transport/command.js';
import { probeHttpServer } from './transport/http.js';
import { probeStdioServer } from './transport/stdio.js';
import type { GateOptions, McpTool, NamedTarget, Provider, RuleSetting } from './types.js';

export type OutputFormat = 'pretty' | 'json' | 'markdown' | 'sarif';

interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

interface ParsedArgs {
  stdioCmd?: string;
  httpUrl?: string;
  headers: Record<string, string>;
  schemaPath?: string;
  configPath?: string;
  gatePath?: string;
  format: OutputFormat;
  provider?: Provider;
  maxTotalTokens?: number;
  maxToolTokens?: number;
  maxTools?: number;
  contextWindow?: number;
  timeoutMs?: number;
  failOn?: 'error' | 'warn';
  checkDeterminism?: boolean;
  rules: Partial<Record<string, RuleSetting>>;
  outputPath?: string;
  listRules: boolean;
  showHelp: boolean;
  showVersion: boolean;
}

export const HELP_TEXT = `mcp-gate v${MCP_GATE_VERSION}
CI quality gate for MCP servers (stdio hygiene, schema lint, token budgets, smoke tests)

Usage:
  mcp-gate --stdio "<command>" [options]
  mcp-gate --http <url> [options]
  mcp-gate --schema <tools.json> [options]
  mcp-gate --config <.mcp.json> [options]
  mcp-gate --gate <mcp-gate.json> [options]
  mcp-gate export [--provider xai] [--api responses|chat] [--fix] [--out <file>] <url | -- command...>
  mcp-gate allowlist [--provider xai] [--include <p>] [--exclude <p>] [--max-tokens <n>] [--max-tools <n>] <url | -- command...>

Targets:
  --stdio <cmd>             Command string to spawn a stdio MCP server
  --http <url>              Streamable HTTP MCP endpoint URL
  --header <Key: Value>     Custom HTTP header (repeatable)
  --schema <file.json>      Offline JSON tools file (array, {tools}, or RPC result)
  --config <.mcp.json>      Standard mcpServers JSON config
  --gate <mcp-gate.json>    Gate config file with servers, thresholds, rules, smokeTests

Options:
  --format <fmt>            Output format: pretty (default), json, markdown, sarif
  --output <file>           Write formatted output to a file instead of stdout
  --provider <name>         Provider schema profile: generic (default) or xai
  --max-tokens <n>          Fail if total tool definition tokens exceed <n>
  --max-tool-tokens <n>     Fail if any single tool exceeds <n> tokens
  --max-tools <n>           Fail if exposed tool count exceeds <n>
  --context-window <n>      Context window size for % reporting (default: 200000)
  --timeout <ms>            Request/startup timeout in ms (default: 15000)
  --fail-on <level>         Failure threshold: error (default) or warn
  --check-determinism       Query tools/list twice and warn if order/set differs
  --rule <id=setting>       Override rule severity: error, warn, info, or off (repeatable)
  --list-rules              Print all built-in rules and exit
  --version, -v             Print version
  --help, -h                Show help
`;

function parsePositiveInt(flag: string, value: string | undefined): number {
  if (!value || !/^\d+$/.test(value)) {
    throw new Error(`Flag ${flag} requires a non-negative integer, received: ${value ?? ''}`);
  }
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new Error(`Flag ${flag} must be greater than 0.`);
  }
  return n;
}

function parseRuleOverride(raw: string): { id: string; setting: RuleSetting } {
  const eq = raw.indexOf('=');
  if (eq <= 0) {
    throw new Error(`Invalid --rule format "${raw}". Expected <ruleId>=<error|warn|info|off>.`);
  }
  const id = raw.slice(0, eq).trim();
  const setting = raw.slice(eq + 1).trim();
  if (setting !== 'error' && setting !== 'warn' && setting !== 'info' && setting !== 'off') {
    throw new Error(
      `Invalid rule setting "${setting}" for "${id}". Use error, warn, info, or off.`,
    );
  }
  return { id, setting };
}

function parseHeaderArg(raw: string): { key: string; value: string } {
  const colon = raw.indexOf(':');
  if (colon <= 0) {
    throw new Error(`Invalid --header format "${raw}". Expected "Header-Name: value".`);
  }
  return {
    key: raw.slice(0, colon).trim(),
    value: raw.slice(colon + 1).trim(),
  };
}

export function parseCliArgs(argv: readonly string[]): ParsedArgs {
  const parsed: ParsedArgs = {
    headers: {},
    format: 'pretty',
    rules: {},
    listRules: false,
    showHelp: false,
    showVersion: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === undefined) continue;

    if (arg === '--help' || arg === '-h') {
      parsed.showHelp = true;
      continue;
    }
    if (arg === '--version' || arg === '-v') {
      parsed.showVersion = true;
      continue;
    }
    if (arg === '--list-rules') {
      parsed.listRules = true;
      continue;
    }
    if (arg === '--check-determinism') {
      parsed.checkDeterminism = true;
      continue;
    }

    const eqIdx = arg.indexOf('=');
    const flag = eqIdx > 0 && arg.startsWith('--') ? arg.slice(0, eqIdx) : arg;
    const inlineVal = eqIdx > 0 && arg.startsWith('--') ? arg.slice(eqIdx + 1) : undefined;
    const nextVal = (): string => {
      if (inlineVal !== undefined) return inlineVal;
      const val = argv[++i];
      if (val === undefined) {
        throw new Error(`Missing value for flag ${flag}.`);
      }
      return val;
    };

    switch (flag) {
      case '--stdio':
        parsed.stdioCmd = nextVal();
        break;
      case '--http':
        parsed.httpUrl = nextVal();
        break;
      case '--header': {
        const hdr = parseHeaderArg(nextVal());
        parsed.headers[hdr.key] = hdr.value;
        break;
      }
      case '--schema':
        parsed.schemaPath = nextVal();
        break;
      case '--config':
        parsed.configPath = nextVal();
        break;
      case '--gate':
        parsed.gatePath = nextVal();
        break;
      case '--format': {
        const fmt = nextVal();
        if (fmt !== 'pretty' && fmt !== 'json' && fmt !== 'markdown' && fmt !== 'sarif') {
          throw new Error(
            `Unsupported --format "${fmt}". Choose pretty, json, markdown, or sarif.`,
          );
        }
        parsed.format = fmt;
        break;
      }
      case '--output':
        parsed.outputPath = nextVal();
        break;
      case '--provider': {
        const provider = nextVal();
        if (provider !== 'generic' && provider !== 'xai') {
          throw new Error(`Unsupported --provider "${provider}". Choose generic or xai.`);
        }
        parsed.provider = provider;
        break;
      }
      case '--max-tokens':
        parsed.maxTotalTokens = parsePositiveInt('--max-tokens', nextVal());
        break;
      case '--max-tool-tokens':
        parsed.maxToolTokens = parsePositiveInt('--max-tool-tokens', nextVal());
        break;
      case '--max-tools':
        parsed.maxTools = parsePositiveInt('--max-tools', nextVal());
        break;
      case '--context-window':
        parsed.contextWindow = parsePositiveInt('--context-window', nextVal());
        break;
      case '--timeout':
        parsed.timeoutMs = parsePositiveInt('--timeout', nextVal());
        break;
      case '--fail-on': {
        const level = nextVal();
        if (level !== 'error' && level !== 'warn') {
          throw new Error(`Invalid --fail-on "${level}". Choose error or warn.`);
        }
        parsed.failOn = level;
        break;
      }
      case '--rule': {
        const rule = parseRuleOverride(nextVal());
        parsed.rules[rule.id] = rule.setting;
        break;
      }
      default:
        throw new Error(`Unknown argument "${arg}". Run with --help for usage.`);
    }
  }

  return parsed;
}

function formatRuleCatalog(format: OutputFormat): string {
  if (format === 'json') {
    return `${JSON.stringify(RULE_CATALOG, null, 2)}\n`;
  }
  const lines = [`mcp-gate built-in rules (${RULE_CATALOG.length}):`];
  for (const rule of RULE_CATALOG) {
    lines.push(
      `  [${rule.defaultSeverity.toUpperCase()}] ${rule.id} (${rule.category}) — ${rule.summary}`,
    );
  }
  return `${lines.join('\n')}\n`;
}

export const EXPORT_HELP_TEXT = `mcp-gate export v${MCP_GATE_VERSION}
Export MCP tool definitions as Grok/xAI function-calling JSON.

Usage:
  mcp-gate export [--provider xai] [--api responses|chat] [--fix] [--out <file>] <url>
  mcp-gate export [--provider xai] [--api responses|chat] [--fix] [--out <file>] -- <command...>
  mcp-gate export --schema <tools.json> [options]

Options:
  --provider <name>         Target provider format: xai (default)
  --api <shape>             xAI tool shape: responses (default) or chat
  --fix                     Apply safe, meaning-preserving schema fixes
  --out <file>              Write JSON output to a file instead of stdout
  --stdio <cmd>             Stdio MCP server command string
  --http <url>              Streamable HTTP / SSE MCP endpoint URL
  --schema <file.json>      Offline JSON tools file (array, {tools}, or RPC result)
  --header <Key: Value>     Custom HTTP header (repeatable)
  --timeout <ms>            Request/startup timeout in ms (default: 15000)
  --help, -h                Show export help
`;

interface ParsedExportArgs {
  provider: 'xai';
  api: XaiExportApi;
  fix: boolean;
  outPath?: string;
  stdioCmd?: string;
  stdioCommandArgs?: string[];
  httpUrl?: string;
  schemaPath?: string;
  headers: Record<string, string>;
  timeoutMs?: number;
  showHelp: boolean;
}

export function parseExportArgs(argv: readonly string[]): ParsedExportArgs {
  const parsed: ParsedExportArgs = {
    provider: 'xai',
    api: 'responses',
    fix: false,
    headers: {},
    showHelp: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === undefined) continue;

    if (arg === '--') {
      const rest = argv.slice(i + 1);
      if (rest.length === 0) {
        throw new Error('Missing command after "--".');
      }
      parsed.stdioCommandArgs = rest;
      break;
    }

    if (arg === '--help' || arg === '-h') {
      parsed.showHelp = true;
      continue;
    }
    if (arg === '--fix') {
      parsed.fix = true;
      continue;
    }

    const eqIdx = arg.indexOf('=');
    const flag = eqIdx > 0 && arg.startsWith('--') ? arg.slice(0, eqIdx) : arg;
    const inlineVal = eqIdx > 0 && arg.startsWith('--') ? arg.slice(eqIdx + 1) : undefined;
    const nextVal = (): string => {
      if (inlineVal !== undefined) return inlineVal;
      const val = argv[++i];
      if (val === undefined) {
        throw new Error(`Missing value for flag ${flag}.`);
      }
      return val;
    };

    switch (flag) {
      case '--provider': {
        const provider = nextVal();
        if (provider !== 'xai') {
          throw new Error(`Unsupported export --provider "${provider}". Only "xai" is supported.`);
        }
        parsed.provider = 'xai';
        break;
      }
      case '--api': {
        const api = nextVal();
        if (api !== 'responses' && api !== 'chat') {
          throw new Error(`Unsupported --api "${api}". Choose responses or chat.`);
        }
        parsed.api = api;
        break;
      }
      case '--out':
      case '--output':
        parsed.outPath = nextVal();
        break;
      case '--stdio':
        parsed.stdioCmd = nextVal();
        break;
      case '--http':
        parsed.httpUrl = nextVal();
        break;
      case '--schema':
        parsed.schemaPath = nextVal();
        break;
      case '--header': {
        const hdr = parseHeaderArg(nextVal());
        parsed.headers[hdr.key] = hdr.value;
        break;
      }
      case '--timeout':
        parsed.timeoutMs = parsePositiveInt('--timeout', nextVal());
        break;
      default:
        if (arg.startsWith('-')) {
          throw new Error(`Unknown export argument "${arg}". Run "mcp-gate export --help".`);
        }
        if (/^https?:\/\//i.test(arg)) {
          parsed.httpUrl = arg;
        } else {
          parsed.stdioCommandArgs = argv.slice(i);
          i = argv.length;
        }
        break;
    }
  }

  return parsed;
}

export const ALLOWLIST_HELP_TEXT = `mcp-gate allowlist v${MCP_GATE_VERSION}
Select a budgeted Grok Remote MCP allowed_tools list ranked by token cost.

Usage:
  mcp-gate allowlist [--provider xai] [options] <url>
  mcp-gate allowlist [--provider xai] --server-url <url> [options] -- <command...>
  mcp-gate allowlist [--provider xai] --server-url <url> --schema <tools.json> [options]

Options:
  --provider <name>         Target provider format: xai (default)
  --include <pattern>       Include only matching tool names (glob or substring, repeatable)
  --exclude <pattern>       Exclude matching tool names (glob or substring, repeatable)
  --max-tokens <n>          Maximum combined token budget for kept tools
  --max-tools <n>           Maximum number of kept tools
  --server-label <label>    Remote MCP server_label (defaults to URL hostname)
  --server-url <url>        Remote MCP server_url (required for stdio and --schema targets)
  --out <file>              Write JSON output to a file instead of stdout
  --stdio <cmd>             Stdio MCP server command string
  --http <url>              Streamable HTTP / SSE MCP endpoint URL
  --schema <file.json>      Offline JSON tools file (array, {tools}, or RPC result)
  --header <Key: Value>     Custom HTTP header (repeatable)
  --timeout <ms>            Request/startup timeout in ms (default: 15000)
  --help, -h                Show allowlist help
`;

interface SingleTargetInput {
  stdioCmd?: string;
  stdioCommandArgs?: string[];
  httpUrl?: string;
  schemaPath?: string;
  headers: Record<string, string>;
  timeoutMs?: number;
}

async function resolveSingleTargetTools(input: SingleTargetInput): Promise<McpTool[]> {
  if (input.schemaPath) {
    const schemaTarget = await loadSchemaFile(input.schemaPath);
    return schemaTarget.tools;
  }
  if (input.httpUrl) {
    const probe = await probeHttpServer({
      type: 'http',
      url: input.httpUrl,
      ...(Object.keys(input.headers).length > 0 ? { headers: input.headers } : {}),
      ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
      serverName: input.httpUrl,
    });
    const probeErr = probe.diagnostics.find((d) => d.severity === 'error');
    if (probeErr) {
      throw new Error(`${probeErr.ruleId}: ${probeErr.message}`);
    }
    return probe.tools;
  }
  const cmdParts = input.stdioCommandArgs
    ? {
        command: input.stdioCommandArgs[0] ?? '',
        args: input.stdioCommandArgs.slice(1),
        name: input.stdioCommandArgs.join(' '),
      }
    : (() => {
        const split = splitCommand(input.stdioCmd ?? '');
        return { ...split, name: input.stdioCmd ?? '' };
      })();
  const probe = await probeStdioServer({
    type: 'stdio',
    command: cmdParts.command,
    args: cmdParts.args,
    ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
    serverName: cmdParts.name,
  });
  const probeErr = probe.diagnostics.find((d) => d.severity === 'error');
  if (probeErr) {
    throw new Error(`${probeErr.ruleId}: ${probeErr.message}`);
  }
  return probe.tools;
}

interface ParsedAllowlistArgs extends SingleTargetInput {
  provider: 'xai';
  include: string[];
  exclude: string[];
  maxTokens?: number;
  maxTools?: number;
  serverLabel?: string;
  serverUrl?: string;
  outPath?: string;
  showHelp: boolean;
}

export function parseAllowlistArgs(argv: readonly string[]): ParsedAllowlistArgs {
  const parsed: ParsedAllowlistArgs = {
    provider: 'xai',
    include: [],
    exclude: [],
    headers: {},
    showHelp: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === undefined) continue;

    if (arg === '--') {
      const rest = argv.slice(i + 1);
      if (rest.length === 0) {
        throw new Error('Missing command after "--".');
      }
      parsed.stdioCommandArgs = rest;
      break;
    }

    if (arg === '--help' || arg === '-h') {
      parsed.showHelp = true;
      continue;
    }

    const eqIdx = arg.indexOf('=');
    const flag = eqIdx > 0 && arg.startsWith('--') ? arg.slice(0, eqIdx) : arg;
    const inlineVal = eqIdx > 0 && arg.startsWith('--') ? arg.slice(eqIdx + 1) : undefined;
    const nextVal = (): string => {
      if (inlineVal !== undefined) return inlineVal;
      const val = argv[++i];
      if (val === undefined) {
        throw new Error(`Missing value for flag ${flag}.`);
      }
      return val;
    };

    switch (flag) {
      case '--provider': {
        const provider = nextVal();
        if (provider !== 'xai') {
          throw new Error(
            `Unsupported allowlist --provider "${provider}". Only "xai" is supported.`,
          );
        }
        parsed.provider = 'xai';
        break;
      }
      case '--include':
        parsed.include.push(nextVal());
        break;
      case '--exclude':
        parsed.exclude.push(nextVal());
        break;
      case '--max-tokens':
        parsed.maxTokens = parsePositiveInt('--max-tokens', nextVal());
        break;
      case '--max-tools':
        parsed.maxTools = parsePositiveInt('--max-tools', nextVal());
        break;
      case '--server-label':
        parsed.serverLabel = nextVal();
        break;
      case '--server-url':
        parsed.serverUrl = nextVal();
        break;
      case '--out':
      case '--output':
        parsed.outPath = nextVal();
        break;
      case '--stdio':
        parsed.stdioCmd = nextVal();
        break;
      case '--http':
        parsed.httpUrl = nextVal();
        break;
      case '--schema':
        parsed.schemaPath = nextVal();
        break;
      case '--header': {
        const hdr = parseHeaderArg(nextVal());
        parsed.headers[hdr.key] = hdr.value;
        break;
      }
      case '--timeout':
        parsed.timeoutMs = parsePositiveInt('--timeout', nextVal());
        break;
      default:
        if (arg.startsWith('-')) {
          throw new Error(`Unknown allowlist argument "${arg}". Run "mcp-gate allowlist --help".`);
        }
        if (/^https?:\/\//i.test(arg)) {
          parsed.httpUrl = arg;
        } else {
          parsed.stdioCommandArgs = argv.slice(i);
          i = argv.length;
        }
        break;
    }
  }

  return parsed;
}

async function runAllowlistCli(argv: readonly string[], io: CliIo): Promise<number> {
  let args: ParsedAllowlistArgs;
  try {
    args = parseAllowlistArgs(argv);
  } catch (err) {
    io.stderr(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }

  if (args.showHelp) {
    io.stdout(ALLOWLIST_HELP_TEXT);
    return 0;
  }

  const targetCount =
    Number(Boolean(args.stdioCmd)) +
    Number(Boolean(args.stdioCommandArgs)) +
    Number(Boolean(args.httpUrl)) +
    Number(Boolean(args.schemaPath));
  if (targetCount !== 1) {
    io.stderr(
      'Error: Provide exactly one target (<url>, -- <command...>, --stdio, --http, or --schema).\n',
    );
    return 2;
  }

  const serverUrl = args.serverUrl ?? args.httpUrl;
  if (!serverUrl) {
    io.stderr('Error: --server-url is required for --schema and stdio targets.\n');
    return 2;
  }

  try {
    const tools = await resolveSingleTargetTools(args);
    const result = buildXaiAllowlist(tools, {
      serverUrl,
      serverLabel: args.serverLabel,
      include: args.include,
      exclude: args.exclude,
      maxTokens: args.maxTokens,
      maxTools: args.maxTools,
    });

    io.stderr(formatAllowlistSummary(result));
    const json = `${JSON.stringify(result.config, null, 2)}\n`;
    if (args.outPath) {
      await writeFile(path.resolve(args.outPath), json, 'utf8');
    } else {
      io.stdout(json);
    }
    return 0;
  } catch (err) {
    io.stderr(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }
}

async function runExportCli(argv: readonly string[], io: CliIo): Promise<number> {
  let args: ParsedExportArgs;
  try {
    args = parseExportArgs(argv);
  } catch (err) {
    io.stderr(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }

  if (args.showHelp) {
    io.stdout(EXPORT_HELP_TEXT);
    return 0;
  }

  const targetCount =
    Number(Boolean(args.stdioCmd)) +
    Number(Boolean(args.stdioCommandArgs)) +
    Number(Boolean(args.httpUrl)) +
    Number(Boolean(args.schemaPath));
  if (targetCount !== 1) {
    io.stderr(
      'Error: Provide exactly one target (<url>, -- <command...>, --stdio, --http, or --schema).\n',
    );
    return 2;
  }

  try {
    const tools = await resolveSingleTargetTools(args);

    const result = exportToolsForXai(tools, { api: args.api, fix: args.fix });

    if (result.fixes.length > 0) {
      io.stderr(`Applied ${result.fixes.length} fix(es):\n`);
      for (const fix of result.fixes) {
        io.stderr(`  [FIX] ${fix.tool} (${fix.path}): ${fix.message}\n`);
      }
    }

    if (result.warnings.length > 0) {
      io.stderr(`Warnings (${result.warnings.length}):\n`);
      for (const warn of result.warnings) {
        const loc = warn.tool ? ` (${warn.tool}${warn.path ? ` -> ${warn.path}` : ''})` : '';
        io.stderr(`  [WARN] ${warn.ruleId}${loc}: ${warn.message}\n`);
      }
    }

    if (!result.passed) {
      io.stderr(`Errors (${result.errors.length}) — export blocked:\n`);
      for (const err of result.errors) {
        const loc = err.tool ? ` (${err.tool}${err.path ? ` -> ${err.path}` : ''})` : '';
        io.stderr(`  [ERROR] ${err.ruleId}${loc}: ${err.message}\n`);
      }
      return 1;
    }

    const json = `${JSON.stringify(result.tools, null, 2)}\n`;
    if (args.outPath) {
      await writeFile(path.resolve(args.outPath), json, 'utf8');
    } else {
      io.stdout(json);
    }
    return 0;
  } catch (err) {
    io.stderr(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }
}

export async function runCli(argv: readonly string[], customIo?: Partial<CliIo>): Promise<number> {
  const io: CliIo = {
    stdout: customIo?.stdout ?? ((s) => process.stdout.write(s)),
    stderr: customIo?.stderr ?? ((s) => process.stderr.write(s)),
  };

  if (argv[0] === 'export') {
    return runExportCli(argv.slice(1), io);
  }
  if (argv[0] === 'allowlist') {
    return runAllowlistCli(argv.slice(1), io);
  }

  let args: ParsedArgs;
  try {
    args = parseCliArgs(argv);
  } catch (err) {
    io.stderr(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }

  if (args.showHelp) {
    io.stdout(HELP_TEXT);
    return 0;
  }

  if (args.showVersion) {
    io.stdout(`${MCP_GATE_VERSION}\n`);
    return 0;
  }

  if (args.listRules) {
    io.stdout(formatRuleCatalog(args.format));
    return 0;
  }

  try {
    const targets: NamedTarget[] = [];
    let fileOptions: GateOptions = {};

    if (args.gatePath) {
      const loaded = await loadGateConfig(args.gatePath);
      targets.push(...loaded.targets);
      fileOptions = loaded.options;
    }

    if (args.configPath) {
      targets.push(...(await loadMcpConfig(args.configPath)));
    }

    if (args.schemaPath) {
      const schemaTarget = await loadSchemaFile(args.schemaPath);
      targets.push({ name: schemaTarget.serverName ?? 'schema', target: schemaTarget });
    }

    if (args.stdioCmd) {
      const { command, args: cmdArgs } = splitCommand(args.stdioCmd);
      targets.push({
        name: args.stdioCmd,
        target: {
          type: 'stdio',
          command,
          args: cmdArgs,
          ...(args.timeoutMs !== undefined ? { timeoutMs: args.timeoutMs } : {}),
          serverName: args.stdioCmd,
        },
      });
    }

    if (args.httpUrl) {
      targets.push({
        name: args.httpUrl,
        target: {
          type: 'http',
          url: args.httpUrl,
          ...(Object.keys(args.headers).length > 0 ? { headers: args.headers } : {}),
          ...(args.timeoutMs !== undefined ? { timeoutMs: args.timeoutMs } : {}),
          serverName: args.httpUrl,
        },
      });
    }

    if (targets.length === 0) {
      io.stderr('Error: Provide one target (--stdio, --http, --schema, --config, or --gate).\n');
      io.stderr('Run "mcp-gate --help" for usage.\n');
      return 2;
    }

    // Apply CLI timeout to targets loaded from config if explicitly passed
    if (args.timeoutMs !== undefined) {
      for (const entry of targets) {
        if (entry.target.type === 'stdio' || entry.target.type === 'http') {
          entry.target.timeoutMs = args.timeoutMs;
        }
      }
    }

    const mergedOptions: GateOptions = {
      ...fileOptions,
      rules: { ...fileOptions.rules, ...args.rules },
      ...(args.provider !== undefined ? { provider: args.provider } : {}),
      ...(args.maxTotalTokens !== undefined ? { maxTotalTokens: args.maxTotalTokens } : {}),
      ...(args.maxToolTokens !== undefined ? { maxToolTokens: args.maxToolTokens } : {}),
      ...(args.maxTools !== undefined ? { maxTools: args.maxTools } : {}),
      ...(args.contextWindow !== undefined ? { contextWindow: args.contextWindow } : {}),
      ...(args.failOn !== undefined ? { failOn: args.failOn } : {}),
      ...(args.checkDeterminism !== undefined ? { checkDeterminism: args.checkDeterminism } : {}),
    };

    const report = await auditTargets(targets, mergedOptions);

    let output: string;
    if (args.format === 'json') {
      output = formatJsonReport(report);
    } else if (args.format === 'markdown') {
      output = formatMarkdownReport(report);
    } else if (args.format === 'sarif') {
      const artifactUri = args.schemaPath
        ? path.basename(args.schemaPath)
        : args.configPath
          ? path.basename(args.configPath)
          : 'mcp-server.json';
      output = formatSarifReport(report, artifactUri);
    } else {
      output = formatPrettyReport(report);
    }

    if (args.outputPath) {
      await writeFile(path.resolve(args.outputPath), output, 'utf8');
    } else {
      io.stdout(output);
    }

    return report.passed ? 0 : 1;
  } catch (err) {
    io.stderr(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }
}

function isExecutedDirectly(): boolean {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(path.resolve(argv1));
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
