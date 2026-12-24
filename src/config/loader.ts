import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type {
  GateOptions,
  HttpTarget,
  McpTool,
  NamedTarget,
  Provider,
  RuleSetting,
  SchemaTarget,
  SmokeTestCase,
  StdioTarget,
  TransportTarget,
} from '../types.js';

export interface GateFileServerEntry {
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  url?: string;
  headers?: Record<string, string>;
  schema?: string;
  timeoutMs?: number;
  disabled?: boolean;
}

export interface GateFileConfig extends GateOptions {
  mcpConfig?: string;
  servers?: Record<string, GateFileServerEntry>;
  stdio?: {
    command: string;
    args?: string[];
    env?: Record<string, string>;
    cwd?: string;
    timeoutMs?: number;
    serverName?: string;
  };
  http?: {
    url: string;
    headers?: Record<string, string>;
    timeoutMs?: number;
    serverName?: string;
  };
  schema?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toStringRecord(value: unknown): Record<string, string> | undefined {
  if (!isRecord(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === 'string') {
      out[k] = v;
    }
  }
  return out;
}

function toStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === 'string');
}

function resolveOptionalPath(baseDir: string, maybePath: string | undefined): string | undefined {
  if (!maybePath) return undefined;
  return path.isAbsolute(maybePath) ? maybePath : path.resolve(baseDir, maybePath);
}

async function parseJsonFile(filePath: string): Promise<unknown> {
  const abs = path.resolve(filePath);
  const raw = await readFile(abs, 'utf8');
  return JSON.parse(raw) as unknown;
}

export function extractToolsFromSchemaPayload(payload: unknown): McpTool[] {
  if (Array.isArray(payload)) {
    return payload.filter(isRecord) as McpTool[];
  }
  if (isRecord(payload)) {
    if (Array.isArray(payload.tools)) {
      return payload.tools.filter(isRecord) as McpTool[];
    }
    if (isRecord(payload.result) && Array.isArray(payload.result.tools)) {
      return payload.result.tools.filter(isRecord) as McpTool[];
    }
  }
  throw new Error(
    'Schema JSON must be an array of tools, { "tools": [...] }, or a JSON-RPC { "result": { "tools": [...] } } object.',
  );
}

export async function loadSchemaFile(filePath: string): Promise<SchemaTarget> {
  const abs = path.resolve(filePath);
  const payload = await parseJsonFile(abs);
  const tools = extractToolsFromSchemaPayload(payload);
  return {
    type: 'schema',
    path: abs,
    tools,
    serverName: path.basename(abs),
  };
}

async function parseServerEntry(
  name: string,
  entry: unknown,
  baseDir: string,
): Promise<TransportTarget | null> {
  if (!isRecord(entry)) {
    throw new Error(`Server entry "${name}" must be an object.`);
  }
  if (entry.disabled === true) {
    return null;
  }

  const timeoutMs = typeof entry.timeoutMs === 'number' ? entry.timeoutMs : undefined;

  if (typeof entry.url === 'string' && entry.url.trim()) {
    const target: HttpTarget = {
      type: 'http',
      url: entry.url.trim(),
      serverName: name,
      ...(toStringRecord(entry.headers) ? { headers: toStringRecord(entry.headers) } : {}),
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    };
    return target;
  }

  if (typeof entry.command === 'string' && entry.command.trim()) {
    const cwd = typeof entry.cwd === 'string' ? resolveOptionalPath(baseDir, entry.cwd) : undefined;
    const args = toStringArray(entry.args);
    const env = toStringRecord(entry.env);
    const target: StdioTarget = {
      type: 'stdio',
      command: entry.command.trim(),
      serverName: name,
      ...(args ? { args } : {}),
      ...(env ? { env } : {}),
      ...(cwd ? { cwd } : {}),
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    };
    return target;
  }

  if (typeof entry.schema === 'string' && entry.schema.trim()) {
    const schemaAbs = path.resolve(baseDir, entry.schema.trim());
    const schemaTarget = await loadSchemaFile(schemaAbs);
    schemaTarget.serverName = name;
    return schemaTarget;
  }

  throw new Error(
    `Server "${name}" must define either "command" (stdio), "url" (http), or "schema" (json).`,
  );
}

export async function loadMcpConfig(filePath: string): Promise<NamedTarget[]> {
  const abs = path.resolve(filePath);
  const baseDir = path.dirname(abs);
  const parsed = await parseJsonFile(abs);

  if (!isRecord(parsed) || !isRecord(parsed.mcpServers)) {
    throw new Error(`Invalid MCP config "${filePath}": missing "mcpServers" object.`);
  }

  const targets: NamedTarget[] = [];
  for (const [name, entry] of Object.entries(parsed.mcpServers)) {
    const target = await parseServerEntry(name, entry, baseDir);
    if (target) {
      targets.push({ name, target });
    }
  }

  if (targets.length === 0) {
    throw new Error(`No enabled servers found in "${filePath}".`);
  }

  return targets;
}

export async function loadGateConfig(
  filePath: string,
): Promise<{ targets: NamedTarget[]; options: GateOptions }> {
  const abs = path.resolve(filePath);
  const baseDir = path.dirname(abs);
  const parsed = await parseJsonFile(abs);

  if (!isRecord(parsed)) {
    throw new Error(`Invalid gate config "${filePath}": expected JSON object.`);
  }

  const targets: NamedTarget[] = [];

  if (typeof parsed.mcpConfig === 'string' && parsed.mcpConfig.trim()) {
    const mcpPath = path.resolve(baseDir, parsed.mcpConfig.trim());
    targets.push(...(await loadMcpConfig(mcpPath)));
  }

  if (isRecord(parsed.servers)) {
    for (const [name, entry] of Object.entries(parsed.servers)) {
      const target = await parseServerEntry(name, entry, baseDir);
      if (target) {
        targets.push({ name, target });
      }
    }
  }

  if (isRecord(parsed.stdio)) {
    const name =
      typeof parsed.stdio.serverName === 'string' && parsed.stdio.serverName
        ? parsed.stdio.serverName
        : 'stdio';
    const target = await parseServerEntry(name, parsed.stdio, baseDir);
    if (target) targets.push({ name, target });
  }

  if (isRecord(parsed.http)) {
    const name =
      typeof parsed.http.serverName === 'string' && parsed.http.serverName
        ? parsed.http.serverName
        : parsed.http.url && typeof parsed.http.url === 'string'
          ? parsed.http.url
          : 'http';
    const target = await parseServerEntry(name, parsed.http, baseDir);
    if (target) targets.push({ name, target });
  }

  if (typeof parsed.schema === 'string' && parsed.schema.trim()) {
    const schemaTarget = await loadSchemaFile(path.resolve(baseDir, parsed.schema.trim()));
    targets.push({ name: schemaTarget.serverName ?? 'schema', target: schemaTarget });
  }

  const rules: Partial<Record<string, RuleSetting>> | undefined = isRecord(parsed.rules)
    ? (Object.fromEntries(
        Object.entries(parsed.rules).filter(
          ([, v]) => v === 'error' || v === 'warn' || v === 'info' || v === 'off',
        ),
      ) as Partial<Record<string, RuleSetting>>)
    : undefined;

  const smokeTests = Array.isArray(parsed.smokeTests)
    ? (parsed.smokeTests.filter(isRecord) as unknown as SmokeTestCase[])
    : undefined;

  const failOn = parsed.failOn === 'warn' || parsed.failOn === 'error' ? parsed.failOn : undefined;
  let provider: Provider | undefined;
  if (parsed.provider !== undefined) {
    if (parsed.provider !== 'generic' && parsed.provider !== 'xai') {
      throw new Error(
        `Invalid provider "${String(parsed.provider)}" in "${filePath}". Use "generic" or "xai".`,
      );
    }
    provider = parsed.provider;
  }

  const options: GateOptions = {
    ...(provider ? { provider } : {}),
    ...(rules ? { rules } : {}),
    ...(typeof parsed.maxTotalTokens === 'number' ? { maxTotalTokens: parsed.maxTotalTokens } : {}),
    ...(typeof parsed.maxToolTokens === 'number' ? { maxToolTokens: parsed.maxToolTokens } : {}),
    ...(typeof parsed.maxTools === 'number' ? { maxTools: parsed.maxTools } : {}),
    ...(typeof parsed.contextWindow === 'number' ? { contextWindow: parsed.contextWindow } : {}),
    ...(failOn ? { failOn } : {}),
    ...(typeof parsed.checkDeterminism === 'boolean'
      ? { checkDeterminism: parsed.checkDeterminism }
      : {}),
    ...(smokeTests ? { smokeTests } : {}),
  };

  return { targets, options };
}
