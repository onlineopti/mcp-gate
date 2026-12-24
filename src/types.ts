export type JsonSchema = Record<string, unknown>;

export interface McpToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface McpTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: JsonSchema;
  outputSchema?: JsonSchema;
  annotations?: McpToolAnnotations;
  [key: string]: unknown;
}

export interface McpServerInfo {
  name: string;
  version?: string;
  protocolVersion?: string;
}

export interface StdioTarget {
  type: 'stdio';
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  timeoutMs?: number;
  serverName?: string;
}

export interface HttpTarget {
  type: 'http';
  url: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  serverName?: string;
}

export interface SchemaTarget {
  type: 'schema';
  path?: string;
  tools: McpTool[];
  serverName?: string;
}

export type TransportTarget = StdioTarget | HttpTarget | SchemaTarget;

export interface NamedTarget {
  name: string;
  target: TransportTarget;
}

export type Severity = 'error' | 'warn' | 'info';
export type RuleSetting = Severity | 'off';
export type RuleCategory = 'stdio' | 'protocol' | 'schema' | 'quality' | 'budget' | 'provider';
export type Provider = 'generic' | 'xai';

export interface RuleDefinition {
  id: string;
  category: RuleCategory;
  defaultSeverity: Severity;
  summary: string;
  helpUrl?: string;
}

export interface Diagnostic {
  ruleId: string;
  severity: Severity;
  message: string;
  server?: string;
  tool?: string;
  path?: string;
  detail?: string;
}

export interface ToolTokenUsage {
  name: string;
  tokens: number;
  nameTokens: number;
  descriptionTokens: number;
  schemaTokens: number;
  percentOfTotal: number;
}

export interface TokenBudgetReport {
  totalTokens: number;
  toolCount: number;
  contextWindow: number;
  percentOfContextWindow: number;
  maxTotalTokens?: number;
  maxToolTokens?: number;
  maxTools?: number;
  tools: ToolTokenUsage[];
}

export interface SmokeTestExpect {
  isError?: boolean;
  contains?: string;
  notContains?: string;
  matches?: string;
  jsonPath?: Record<string, unknown>;
  maxLatencyMs?: number;
}

export interface SmokeTestCase {
  name?: string;
  tool: string;
  arguments?: Record<string, unknown>;
  expect?: SmokeTestExpect;
}

export interface SmokeTestResult {
  name: string;
  tool: string;
  passed: boolean;
  latencyMs: number;
  isError: boolean;
  errors: string[];
  textPreview?: string;
}

export interface GateOptions {
  provider?: Provider;
  rules?: Partial<Record<string, RuleSetting>>;
  maxTotalTokens?: number;
  maxToolTokens?: number;
  maxTools?: number;
  contextWindow?: number;
  failOn?: 'error' | 'warn';
  checkDeterminism?: boolean;
  smokeTests?: SmokeTestCase[];
}

export interface DiagnosticCounts {
  error: number;
  warn: number;
  info: number;
}

export interface ProbeResult {
  serverName: string;
  targetType: 'stdio' | 'http' | 'schema';
  serverInfo?: McpServerInfo;
  protocolVersion?: string;
  latencyMs: number;
  stdoutPollution: string[];
  stderrLines: string[];
  tools: McpTool[];
  diagnostics: Diagnostic[];
  smokeResults: SmokeTestResult[];
}

export interface ServerAuditReport {
  serverName: string;
  targetType: 'stdio' | 'http' | 'schema';
  serverInfo?: McpServerInfo;
  protocolVersion?: string;
  latencyMs: number;
  stdoutPollution: string[];
  stderrLines: string[];
  tools: McpTool[];
  tokens: TokenBudgetReport;
  diagnostics: Diagnostic[];
  smokeResults: SmokeTestResult[];
  passed: boolean;
  counts: DiagnosticCounts;
}

export interface AuditReport {
  version: string;
  timestamp: string;
  passed: boolean;
  failOn: 'error' | 'warn';
  totalTokens: number;
  totalTools: number;
  contextWindow: number;
  percentOfContextWindow: number;
  counts: DiagnosticCounts;
  servers: ServerAuditReport[];
}
