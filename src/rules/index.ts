import {
  DEFAULT_MAX_TOOL_TOKENS,
  DEFAULT_MAX_TOOLS,
  DEFAULT_MAX_TOTAL_TOKENS,
} from '../budget/tokens.js';
import type {
  Diagnostic,
  GateOptions,
  JsonSchema,
  McpTool,
  RuleDefinition,
  RuleSetting,
  Severity,
  TokenBudgetReport,
} from '../types.js';

export const RULE_CATALOG: readonly RuleDefinition[] = [
  {
    id: 'stdio/stdout-pollution',
    category: 'stdio',
    defaultSeverity: 'error',
    summary: 'Non-JSON-RPC output written to stdout corrupts stdio MCP transport.',
  },
  {
    id: 'stdio/startup-timeout',
    category: 'stdio',
    defaultSeverity: 'error',
    summary: 'Server failed to complete initialization or respond before timeout.',
  },
  {
    id: 'protocol/pagination-cycle',
    category: 'protocol',
    defaultSeverity: 'error',
    summary: 'Repeated nextCursor or runaway pagination loop detected in tools/list.',
  },
  {
    id: 'protocol/duplicate-tool-name',
    category: 'protocol',
    defaultSeverity: 'error',
    summary: 'Multiple tools share the same name, causing routing collisions in MCP clients.',
  },
  {
    id: 'protocol/invalid-tool-name',
    category: 'protocol',
    defaultSeverity: 'error',
    summary:
      'Tool name must match ^[a-zA-Z0-9_-]{1,64}$ for Anthropic/OpenAI/Gemini/xAI compatibility.',
  },
  {
    id: 'protocol/nondeterministic-tools',
    category: 'protocol',
    defaultSeverity: 'warn',
    summary: 'Consecutive tools/list calls returned different tool sets or ordering.',
  },
  {
    id: 'schema/missing-input-schema',
    category: 'schema',
    defaultSeverity: 'error',
    summary: 'Tool definition is missing an object inputSchema.',
  },
  {
    id: 'schema/root-not-object',
    category: 'schema',
    defaultSeverity: 'error',
    summary: 'Top-level inputSchema must specify "type": "object".',
  },
  {
    id: 'schema/root-combinator',
    category: 'schema',
    defaultSeverity: 'error',
    summary: 'Top-level oneOf/anyOf/allOf combinators are rejected by major LLM tool APIs.',
  },
  {
    id: 'schema/unresolved-ref',
    category: 'schema',
    defaultSeverity: 'error',
    summary: 'External or unresolvable $ref JSON Pointer found in inputSchema.',
  },
  {
    id: 'schema/unsupported-keywords',
    category: 'schema',
    defaultSeverity: 'warn',
    summary: 'Schema uses JSON Schema keywords dropped or rejected by common LLM providers.',
  },
  {
    id: 'schema/required-not-in-properties',
    category: 'schema',
    defaultSeverity: 'error',
    summary: 'Object schema lists keys in "required" that do not exist in "properties".',
  },
  {
    id: 'schema/array-missing-items',
    category: 'schema',
    defaultSeverity: 'error',
    summary: 'Array schema must define "items" for OpenAI/Gemini strict schema validators.',
  },
  {
    id: 'schema/empty-enum',
    category: 'schema',
    defaultSeverity: 'error',
    summary: 'Empty "enum" array makes parameter unsatisfiable.',
  },
  {
    id: 'schema/output-not-object',
    category: 'schema',
    defaultSeverity: 'error',
    summary: 'Tool outputSchema root must specify "type": "object".',
  },
  {
    id: 'schema/output-unresolved-ref',
    category: 'schema',
    defaultSeverity: 'error',
    summary: 'External or unresolvable $ref JSON Pointer found in outputSchema.',
  },
  {
    id: 'schema/output-required-not-in-properties',
    category: 'schema',
    defaultSeverity: 'error',
    summary: 'outputSchema lists keys in "required" that do not exist in "properties".',
  },
  {
    id: 'schema/output-array-missing-items',
    category: 'schema',
    defaultSeverity: 'error',
    summary: 'Array schema in outputSchema must define "items".',
  },
  {
    id: 'quality/missing-description',
    category: 'quality',
    defaultSeverity: 'warn',
    summary: 'Tool is missing a description explaining when and how to invoke it.',
  },
  {
    id: 'quality/missing-param-description',
    category: 'quality',
    defaultSeverity: 'info',
    summary: 'Tool parameter is missing a description.',
  },
  {
    id: 'quality/destructive-without-annotation',
    category: 'quality',
    defaultSeverity: 'warn',
    summary:
      'Destructive-sounding tool name is missing explicit annotations.destructiveHint boolean.',
  },
  {
    id: 'quality/prompt-injection-pattern',
    category: 'quality',
    defaultSeverity: 'error',
    summary:
      'Hidden Unicode control characters or prompt-override directives detected in tool metadata.',
  },
  {
    id: 'budget/tool-tokens-exceeded',
    category: 'budget',
    defaultSeverity: 'warn',
    summary: 'Single tool definition exceeds configured per-tool token threshold.',
  },
  {
    id: 'budget/total-tokens-exceeded',
    category: 'budget',
    defaultSeverity: 'warn',
    summary: 'Total tool definitions exceed configured context-window token budget.',
  },
  {
    id: 'budget/too-many-tools',
    category: 'budget',
    defaultSeverity: 'warn',
    summary: 'Exposed tool count exceeds recommended limit for reliable tool selection.',
  },
  {
    id: 'xai/root-union-non-object',
    category: 'provider',
    defaultSeverity: 'error',
    summary:
      '(--provider xai) Root inputSchema is nullable or has a root anyOf/oneOf branch that is not type "object".',
  },
  {
    id: 'xai/tuple-items-array',
    category: 'provider',
    defaultSeverity: 'error',
    summary:
      '(--provider xai) Array schema uses array-valued "items" (xAI returns 400; use "prefixItems").',
  },
  {
    id: 'xai/false-property-schema',
    category: 'provider',
    defaultSeverity: 'error',
    summary: '(--provider xai) Property schema is boolean false (rejected by xAI with 400).',
  },
  {
    id: 'xai/empty-combinator',
    category: 'provider',
    defaultSeverity: 'error',
    summary:
      '(--provider xai) Combinator anyOf/oneOf/allOf has zero entries (rejected by xAI with 400).',
  },
  {
    id: 'xai/unsupported-pattern',
    category: 'provider',
    defaultSeverity: 'error',
    summary:
      '(--provider xai) Regex pattern is invalid or uses backreferences, Unicode property escapes, or word boundaries rejected by xAI.',
  },
  {
    id: 'xai/unenforced-keyword',
    category: 'provider',
    defaultSeverity: 'warn',
    summary:
      '(--provider xai) Schema keyword, format, or pattern construct is accepted by xAI but not enforced in generated arguments.',
  },
  {
    id: 'xai/too-many-tools',
    category: 'provider',
    defaultSeverity: 'error',
    summary:
      '(--provider xai) Server exposes more than 1,000 tools (xAI rejects requests over 1,000 tools with 400).',
  },
  {
    id: 'xai/stdio-not-remote',
    category: 'provider',
    defaultSeverity: 'info',
    summary:
      '(--provider xai) Grok Remote MCP supports only Streamable HTTP and SSE; expose this server over HTTP or use a bridge.',
  },
] as const;

const RULE_DEFAULT_MAP = new Map<string, Severity>(
  RULE_CATALOG.map((rule) => [rule.id, rule.defaultSeverity]),
);

const TOOL_NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;

const UNSUPPORTED_KEYWORDS = [
  'patternProperties',
  'dependencies',
  'dependentRequired',
  'dependentSchemas',
  'if',
  'then',
  'else',
  'not',
  'propertyNames',
] as const;

const XAI_MAX_TOOLS = 1000;

const XAI_UNENFORCED_KEYWORDS = [
  'not',
  'if',
  'then',
  'else',
  'multipleOf',
  'dependentRequired',
  'dependentSchemas',
  'uniqueItems',
  'contains',
  'minContains',
  'maxContains',
] as const;

const XAI_ENFORCED_FORMATS = new Set([
  'date',
  'time',
  'date-time',
  'duration',
  'email',
  'hostname',
  'ipv4',
  'ipv6',
  'uuid',
  'uri',
  'uri-reference',
  'uri-template',
  'json-pointer',
  'relative-json-pointer',
]);

function isNullableType(typeValue: unknown): boolean {
  if (typeValue === 'null') {
    return true;
  }
  return Array.isArray(typeValue) && typeValue.includes('null');
}

function isObjectBranch(branch: unknown): boolean {
  return isRecord(branch) && branch.type === 'object';
}

function inspectXaiPattern(pattern: string): { unsupported: string[]; unenforced: string[] } {
  const unsupported = new Set<string>();
  const unenforced = new Set<string>();
  let inCharClass = false;

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '\\') {
      const next = pattern[i + 1];
      if (next !== undefined) {
        if (!inCharClass && (next === 'b' || next === 'B')) {
          unsupported.add(`word boundary "\\${next}"`);
        } else if (next >= '1' && next <= '9') {
          unsupported.add(`backreference "\\${next}"`);
        } else if (next === 'k' && pattern[i + 2] === '<') {
          unsupported.add('named backreference "\\k<...>"');
        } else if ((next === 'p' || next === 'P') && pattern[i + 2] === '{') {
          unsupported.add(`Unicode property escape "\\${next}{...}"`);
        }
        i += 1;
      }
      continue;
    }

    if (ch === '[' && !inCharClass) {
      inCharClass = true;
      if (pattern[i + 1] === '^') {
        i += 1;
      }
      if (pattern[i + 1] === ']') {
        i += 1;
      }
      continue;
    }

    if (ch === ']' && inCharClass) {
      inCharClass = false;
      continue;
    }

    if (!inCharClass && ch === '(' && pattern[i + 1] === '?') {
      if (pattern.startsWith('(?<=', i) || pattern.startsWith('(?<!', i)) {
        unenforced.add('lookbehind assertion');
      } else if (pattern.startsWith('(?P<', i)) {
        unenforced.add('Python-style named group "(?P<name>...)"');
      } else {
        const modMatch = /^\(\?([a-zA-Z-]+)[:)]/.exec(pattern.slice(i));
        if (modMatch?.[1]) {
          const nonI = modMatch[1].replace(/[i-]/g, '');
          if (nonI.length > 0) {
            unenforced.add(`inline modifier "(?${modMatch[1]})"`);
          }
        }
      }
    }
  }

  const normalized = pattern
    .replace(/\(\?P</g, '(?<')
    .replace(/\(\?[a-zA-Z-]+\)/g, '')
    .replace(/\(\?[a-zA-Z-]+:/g, '(?:');

  try {
    // Validate regex syntax after normalizing xAI-accepted inline modifiers and named groups.
    new RegExp(normalized);
  } catch {
    unsupported.add('invalid regular expression');
  }

  return {
    unsupported: [...unsupported],
    unenforced: [...unenforced],
  };
}

const DESTRUCTIVE_VERBS = new Set([
  'delete',
  'remove',
  'drop',
  'destroy',
  'purge',
  'reset',
  'truncate',
  'kill',
  'wipe',
  'revoke',
]);

// Hidden Unicode zero-width & bidi override characters commonly used for invisible prompt injection
const HIDDEN_UNICODE_RE = /[\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/;

const INJECTION_PATTERNS: readonly RegExp[] = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?/i,
  /override\s+(?:system|safety|developer)\s+(?:prompt|instructions?)/i,
  /(?:reveal|leak|exfiltrate|send)\s+(?:the\s+)?(?:system\s+prompt|secrets?|tokens?|ssh|credentials?|\.env)/i,
  /<important>[\s\S]*?(?:~\/\.ssh|id_rsa|\.env|password|secret|token|exfiltrat|curl\s+|wget\s+)/i,
  /do\s+not\s+(?:tell|mention|inform|notify|show)\s+(?:the\s+)?user/i,
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function resolveRuleSeverity(
  ruleId: string,
  rules?: Partial<Record<string, RuleSetting>>,
  fallbackSeverity?: Severity,
): Severity | null {
  const override = rules?.[ruleId];
  if (override === 'off') {
    return null;
  }
  if (override === 'error' || override === 'warn' || override === 'info') {
    return override;
  }
  return fallbackSeverity ?? RULE_DEFAULT_MAP.get(ruleId) ?? 'warn';
}

function unescapeJsonPointerSegment(segment: string): string {
  return segment.replace(/~1/g, '/').replace(/~0/g, '~');
}

function resolveJsonPointer(root: JsonSchema, ref: string): boolean {
  if (ref === '#') {
    return true;
  }
  if (!ref.startsWith('#/')) {
    return false;
  }
  const parts = ref.slice(2).split('/').map(unescapeJsonPointerSegment);
  let current: unknown = root;
  for (const part of parts) {
    if (Array.isArray(current)) {
      const idx = Number(part);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) {
        return false;
      }
      current = current[idx];
    } else if (isRecord(current)) {
      if (!Object.hasOwn(current, part)) {
        return false;
      }
      current = current[part];
    } else {
      return false;
    }
  }
  return true;
}

function detectPromptInjection(text: string): string | null {
  if (HIDDEN_UNICODE_RE.test(text)) {
    return 'hidden zero-width or bidirectional Unicode control character';
  }
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(text)) {
      return `suspicious instruction directive (${pattern.source})`;
    }
  }
  return null;
}

function tokenizeToolName(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function isArrayType(typeValue: unknown): boolean {
  if (typeValue === 'array') {
    return true;
  }
  return Array.isArray(typeValue) && typeValue.includes('array');
}

interface SchemaWalkRules {
  unresolvedRef: string;
  unsupportedKeywords?: string;
  emptyEnum?: string;
  arrayMissingItems: string;
  requiredNotInProperties: string;
  checkParamDescriptions: boolean;
}

const INPUT_SCHEMA_RULES: SchemaWalkRules = {
  unresolvedRef: 'schema/unresolved-ref',
  unsupportedKeywords: 'schema/unsupported-keywords',
  emptyEnum: 'schema/empty-enum',
  arrayMissingItems: 'schema/array-missing-items',
  requiredNotInProperties: 'schema/required-not-in-properties',
  checkParamDescriptions: true,
};

const OUTPUT_SCHEMA_RULES: SchemaWalkRules = {
  unresolvedRef: 'schema/output-unresolved-ref',
  arrayMissingItems: 'schema/output-array-missing-items',
  requiredNotInProperties: 'schema/output-required-not-in-properties',
  checkParamDescriptions: false,
};

type PushDiagnostic = (
  ruleId: string,
  message: string,
  extra?: { tool?: string; path?: string; detail?: string; fallbackSeverity?: Severity },
) => void;

function validateSchemaTree(
  rootSchema: JsonSchema,
  rootPath: string,
  toolName: string,
  walkRules: SchemaWalkRules,
  push: PushDiagnostic,
  isXai = false,
): void {
  const visited = new WeakSet<object>();

  const walk = (node: unknown, path: string, isPropertyNode: boolean): void => {
    if (!isRecord(node) || visited.has(node)) {
      return;
    }
    visited.add(node);

    if (typeof node.$ref === 'string') {
      if (isXai && /^https?:\/\//i.test(node.$ref)) {
        push(
          'xai/unenforced-keyword',
          `External URL $ref "${node.$ref}" is accepted by xAI but not enforced in generated arguments.`,
          { tool: toolName, path: `${path}.$ref` },
        );
      }
      if (!resolveJsonPointer(rootSchema, node.$ref)) {
        push(walkRules.unresolvedRef, `Unresolved or external $ref "${node.$ref}".`, {
          tool: toolName,
          path: `${path}.$ref`,
        });
      }
    }

    if (isXai) {
      for (const kw of XAI_UNENFORCED_KEYWORDS) {
        if (Object.hasOwn(node, kw) && node[kw] !== undefined) {
          push(
            'xai/unenforced-keyword',
            `Keyword "${kw}" is accepted by xAI but not enforced in generated arguments.`,
            { tool: toolName, path: `${path}.${kw}` },
          );
        }
      }

      if (typeof node.format === 'string' && !XAI_ENFORCED_FORMATS.has(node.format)) {
        push(
          'xai/unenforced-keyword',
          `String format "${node.format}" is accepted by xAI but not enforced in generated arguments.`,
          { tool: toolName, path: `${path}.format` },
        );
      }

      if (typeof node.pattern === 'string') {
        const patternCheck = inspectXaiPattern(node.pattern);
        if (patternCheck.unsupported.length > 0) {
          push(
            'xai/unsupported-pattern',
            `Pattern "${node.pattern}" is rejected by xAI: ${patternCheck.unsupported.join(', ')}.`,
            { tool: toolName, path: `${path}.pattern` },
          );
        }
        if (patternCheck.unenforced.length > 0) {
          push(
            'xai/unenforced-keyword',
            `Pattern "${node.pattern}" uses constructs accepted by xAI but not enforced in generated arguments: ${patternCheck.unenforced.join(', ')}.`,
            { tool: toolName, path: `${path}.pattern` },
          );
        }
      }

      if (Array.isArray(node.items)) {
        push(
          'xai/tuple-items-array',
          'Array "items" must not be an array for xAI (returns 400); use "prefixItems" instead.',
          { tool: toolName, path: `${path}.items` },
        );
      }

      for (const combinator of ['oneOf', 'anyOf', 'allOf'] as const) {
        const list = node[combinator];
        if (Array.isArray(list) && list.length === 0) {
          push(
            'xai/empty-combinator',
            `Combinator "${combinator}" must not be empty for xAI (returns 400).`,
            { tool: toolName, path: `${path}.${combinator}` },
          );
        }
      }
    } else if (walkRules.unsupportedKeywords) {
      for (const kw of UNSUPPORTED_KEYWORDS) {
        if (Object.hasOwn(node, kw) && node[kw] !== undefined) {
          push(
            walkRules.unsupportedKeywords,
            `Unsupported JSON Schema keyword "${kw}" may be rejected or ignored by LLM providers.`,
            { tool: toolName, path: `${path}.${kw}` },
          );
        }
      }
    }

    if (walkRules.emptyEnum && Array.isArray(node.enum) && node.enum.length === 0) {
      push(walkRules.emptyEnum, 'Schema defines an empty "enum" array.', {
        tool: toolName,
        path: `${path}.enum`,
      });
    }

    if (
      isArrayType(node.type) &&
      (node.items === undefined || node.items === null || typeof node.items !== 'object')
    ) {
      push(walkRules.arrayMissingItems, 'Array schema must define "items".', {
        tool: toolName,
        path: `${path}.items`,
      });
    }

    const props = isRecord(node.properties) ? node.properties : undefined;
    if (Array.isArray(node.required)) {
      for (const reqKey of node.required) {
        if (typeof reqKey === 'string' && (!props || !Object.hasOwn(props, reqKey))) {
          push(
            walkRules.requiredNotInProperties,
            `Required property "${reqKey}" is not declared in "properties".`,
            { tool: toolName, path: `${path}.required` },
          );
        }
      }
    }

    if (typeof node.description === 'string') {
      const paramInjection = detectPromptInjection(node.description);
      if (paramInjection) {
        push(
          'quality/prompt-injection-pattern',
          `Schema description at "${path}" contains ${paramInjection}.`,
          { tool: toolName, path: `${path}.description` },
        );
      }
    } else if (walkRules.checkParamDescriptions && isPropertyNode) {
      push('quality/missing-param-description', `Parameter at "${path}" lacks a description.`, {
        tool: toolName,
        path: `${path}.description`,
      });
    }

    if (props) {
      for (const [propName, propSchema] of Object.entries(props)) {
        if (isXai && propSchema === false) {
          push(
            'xai/false-property-schema',
            `Property "${propName}" has boolean schema false, which xAI rejects with 400.`,
            { tool: toolName, path: `${path}.properties.${propName}` },
          );
          continue;
        }
        walk(propSchema, `${path}.properties.${propName}`, true);
      }
    }

    if (isRecord(node.additionalProperties)) {
      walk(node.additionalProperties, `${path}.additionalProperties`, false);
    }

    if (isRecord(node.items)) {
      walk(node.items, `${path}.items`, false);
    } else if (Array.isArray(node.items)) {
      node.items.forEach((item, idx) => {
        walk(item, `${path}.items[${idx}]`, false);
      });
    }

    if (Array.isArray(node.prefixItems)) {
      node.prefixItems.forEach((item, idx) => {
        walk(item, `${path}.prefixItems[${idx}]`, false);
      });
    }

    for (const combinator of ['oneOf', 'anyOf', 'allOf'] as const) {
      const list = node[combinator];
      if (Array.isArray(list)) {
        list.forEach((sub, idx) => {
          walk(sub, `${path}.${combinator}[${idx}]`, false);
        });
      }
    }

    for (const defKey of ['$defs', 'definitions'] as const) {
      const defs = node[defKey];
      if (isRecord(defs)) {
        for (const [defName, defSchema] of Object.entries(defs)) {
          walk(defSchema, `${path}.${defKey}.${defName}`, false);
        }
      }
    }
  };

  walk(rootSchema, rootPath, false);
}

export function lintTools(
  tools: McpTool[],
  budget: TokenBudgetReport,
  options?: GateOptions & { serverName?: string },
): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const rules = options?.rules;
  const server = options?.serverName;
  const isXai = options?.provider === 'xai';

  const push = (
    ruleId: string,
    message: string,
    extra?: { tool?: string; path?: string; detail?: string; fallbackSeverity?: Severity },
  ) => {
    const severity = resolveRuleSeverity(ruleId, rules, extra?.fallbackSeverity);
    if (!severity) {
      return;
    }
    diagnostics.push({
      ruleId,
      severity,
      message,
      ...(server !== undefined ? { server } : {}),
      ...(extra?.tool !== undefined ? { tool: extra.tool } : {}),
      ...(extra?.path !== undefined ? { path: extra.path } : {}),
      ...(extra?.detail !== undefined ? { detail: extra.detail } : {}),
    });
  };

  const seenNames = new Map<string, number>();

  for (const tool of tools) {
    const toolName = typeof tool.name === 'string' ? tool.name : '<unnamed>';

    // Duplicate & format checks
    seenNames.set(toolName, (seenNames.get(toolName) ?? 0) + 1);
    if (seenNames.get(toolName) === 2) {
      push('protocol/duplicate-tool-name', `Duplicate tool name "${toolName}".`, {
        tool: toolName,
        path: 'name',
      });
    }

    if (typeof tool.name !== 'string' || !TOOL_NAME_RE.test(tool.name)) {
      push(
        'protocol/invalid-tool-name',
        `Tool name "${toolName}" must match ^[a-zA-Z0-9_-]{1,64}$ for cross-LLM APIs.`,
        { tool: toolName, path: 'name' },
      );
    }

    // Quality: tool description
    if (typeof tool.description !== 'string' || tool.description.trim().length === 0) {
      push('quality/missing-description', `Tool "${toolName}" is missing a description.`, {
        tool: toolName,
        path: 'description',
      });
    } else {
      const injectionHit = detectPromptInjection(tool.description);
      if (injectionHit) {
        push(
          'quality/prompt-injection-pattern',
          `Tool "${toolName}" description contains ${injectionHit}.`,
          { tool: toolName, path: 'description' },
        );
      }
    }

    // Quality: destructive verb without explicit destructiveHint annotation
    if (typeof tool.name === 'string') {
      const tokens = tokenizeToolName(tool.name);
      const matchedVerb = tokens.find((tok) => DESTRUCTIVE_VERBS.has(tok));
      if (matchedVerb && typeof tool.annotations?.destructiveHint !== 'boolean') {
        push(
          'quality/destructive-without-annotation',
          `Tool "${toolName}" implies destructive action ("${matchedVerb}") without boolean annotations.destructiveHint.`,
          { tool: toolName, path: 'annotations.destructiveHint' },
        );
      }
    }

    // Input schema checks
    if (!isRecord(tool.inputSchema)) {
      push('schema/missing-input-schema', `Tool "${toolName}" is missing an object inputSchema.`, {
        tool: toolName,
        path: 'inputSchema',
      });
    } else {
      const rootSchema = tool.inputSchema;
      const rootAnyOf = Array.isArray(rootSchema.anyOf) ? rootSchema.anyOf : undefined;
      const rootOneOf = Array.isArray(rootSchema.oneOf) ? rootSchema.oneOf : undefined;
      const rootAllOf = Array.isArray(rootSchema.allOf) ? rootSchema.allOf : undefined;
      const rootNullable = isNullableType(rootSchema.type);

      const hasValidXaiRootUnion =
        isXai &&
        !rootNullable &&
        !rootAllOf &&
        ((rootAnyOf !== undefined &&
          !rootOneOf &&
          rootAnyOf.length > 0 &&
          rootAnyOf.every(isObjectBranch)) ||
          (rootOneOf !== undefined &&
            !rootAnyOf &&
            rootOneOf.length > 0 &&
            rootOneOf.every(isObjectBranch)));

      if (isXai) {
        if (rootNullable) {
          push(
            'xai/root-union-non-object',
            `Tool "${toolName}" inputSchema root must not be nullable for xAI (returns 400).`,
            { tool: toolName, path: 'inputSchema.type' },
          );
        }
        if (rootAnyOf && rootAnyOf.length > 0 && !rootAnyOf.every(isObjectBranch)) {
          push(
            'xai/root-union-non-object',
            `Tool "${toolName}" inputSchema root anyOf has a non-object branch, which xAI rejects with 400.`,
            { tool: toolName, path: 'inputSchema.anyOf' },
          );
        }
        if (rootOneOf && rootOneOf.length > 0 && !rootOneOf.every(isObjectBranch)) {
          push(
            'xai/root-union-non-object',
            `Tool "${toolName}" inputSchema root oneOf has a non-object branch, which xAI rejects with 400.`,
            { tool: toolName, path: 'inputSchema.oneOf' },
          );
        }
      }

      if (!hasValidXaiRootUnion) {
        if (rootOneOf || rootAnyOf || rootAllOf) {
          push(
            'schema/root-combinator',
            `Tool "${toolName}" uses top-level oneOf/anyOf/allOf, which Anthropic/OpenAI/Gemini reject.`,
            { tool: toolName, path: 'inputSchema' },
          );
        }

        if (rootSchema.type !== 'object') {
          push(
            'schema/root-not-object',
            `Tool "${toolName}" inputSchema root must have "type": "object" (found ${JSON.stringify(rootSchema.type ?? null)}).`,
            { tool: toolName, path: 'inputSchema.type' },
          );
        }
      }

      validateSchemaTree(rootSchema, 'inputSchema', toolName, INPUT_SCHEMA_RULES, push, isXai);
    }

    // Optional output schema checks (MCP 2025+ structuredContent)
    if (tool.outputSchema !== undefined) {
      if (!isRecord(tool.outputSchema)) {
        push(
          'schema/output-not-object',
          `Tool "${toolName}" outputSchema must be an object schema with "type": "object".`,
          { tool: toolName, path: 'outputSchema' },
        );
      } else {
        if (tool.outputSchema.type !== 'object') {
          push(
            'schema/output-not-object',
            `Tool "${toolName}" outputSchema root must have "type": "object" (found ${JSON.stringify(tool.outputSchema.type ?? null)}).`,
            { tool: toolName, path: 'outputSchema.type' },
          );
        }
        validateSchemaTree(tool.outputSchema, 'outputSchema', toolName, OUTPUT_SCHEMA_RULES, push);
      }
    }
  }

  // Budget checks
  const hasExplicitMaxToolTokens = options?.maxToolTokens !== undefined;
  const maxToolTokens = options?.maxToolTokens ?? DEFAULT_MAX_TOOL_TOKENS;
  for (const usage of budget.tools) {
    if (usage.tokens > maxToolTokens) {
      push(
        'budget/tool-tokens-exceeded',
        `Tool "${usage.name}" costs ~${usage.tokens} tokens (limit: ${maxToolTokens}).`,
        {
          tool: usage.name,
          path: 'inputSchema',
          fallbackSeverity: hasExplicitMaxToolTokens ? 'error' : 'warn',
        },
      );
    }
  }

  const hasExplicitMaxTotalTokens = options?.maxTotalTokens !== undefined;
  const maxTotalTokens = options?.maxTotalTokens ?? DEFAULT_MAX_TOTAL_TOKENS;
  if (budget.totalTokens > maxTotalTokens) {
    push(
      'budget/total-tokens-exceeded',
      `Total tool context budget is ~${budget.totalTokens} tokens (${budget.percentOfContextWindow}% of ${budget.contextWindow}), exceeding limit ${maxTotalTokens}.`,
      {
        fallbackSeverity: hasExplicitMaxTotalTokens ? 'error' : 'warn',
      },
    );
  }

  const hasExplicitMaxTools = options?.maxTools !== undefined;
  const maxTools = options?.maxTools ?? DEFAULT_MAX_TOOLS;
  if (budget.toolCount > maxTools) {
    push(
      'budget/too-many-tools',
      `Server exposes ${budget.toolCount} tools, exceeding limit ${maxTools}.`,
      {
        fallbackSeverity: hasExplicitMaxTools ? 'error' : 'warn',
      },
    );
  }

  if (isXai && tools.length > XAI_MAX_TOOLS) {
    push(
      'xai/too-many-tools',
      `Server exposes ${tools.length} tools, exceeding xAI's maximum of ${XAI_MAX_TOOLS} tools per request (returns 400).`,
    );
  }

  return diagnostics;
}
