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
      'Tool name must match ^[a-zA-Z0-9_-]{1,64}$ for Anthropic/OpenAI/Gemini compatibility.',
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

export function lintTools(
  tools: McpTool[],
  budget: TokenBudgetReport,
  options?: GateOptions & { serverName?: string },
): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const rules = options?.rules;
  const server = options?.serverName;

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
      continue;
    }

    const rootSchema = tool.inputSchema;

    if (
      Array.isArray(rootSchema.oneOf) ||
      Array.isArray(rootSchema.anyOf) ||
      Array.isArray(rootSchema.allOf)
    ) {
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

    // Recursive schema traversal
    const visited = new WeakSet<object>();

    const walkSchema = (node: unknown, path: string, isPropertyNode: boolean): void => {
      if (!isRecord(node)) {
        return;
      }
      if (visited.has(node)) {
        return;
      }
      visited.add(node);

      if (typeof node.$ref === 'string') {
        if (!resolveJsonPointer(rootSchema, node.$ref)) {
          push('schema/unresolved-ref', `Unresolved or external $ref "${node.$ref}".`, {
            tool: toolName,
            path: `${path}.$ref`,
          });
        }
      }

      for (const kw of UNSUPPORTED_KEYWORDS) {
        if (Object.hasOwn(node, kw) && node[kw] !== undefined) {
          push(
            'schema/unsupported-keywords',
            `Unsupported JSON Schema keyword "${kw}" may be rejected or ignored by LLM providers.`,
            { tool: toolName, path: `${path}.${kw}` },
          );
        }
      }

      if (Array.isArray(node.enum) && node.enum.length === 0) {
        push('schema/empty-enum', 'Schema defines an empty "enum" array.', {
          tool: toolName,
          path: `${path}.enum`,
        });
      }

      if (
        isArrayType(node.type) &&
        (node.items === undefined || node.items === null || typeof node.items !== 'object')
      ) {
        push('schema/array-missing-items', 'Array schema must define "items".', {
          tool: toolName,
          path: `${path}.items`,
        });
      }

      const props = isRecord(node.properties) ? node.properties : undefined;
      if (Array.isArray(node.required)) {
        for (const reqKey of node.required) {
          if (typeof reqKey === 'string' && (!props || !Object.hasOwn(props, reqKey))) {
            push(
              'schema/required-not-in-properties',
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
      } else if (isPropertyNode) {
        push('quality/missing-param-description', `Parameter at "${path}" lacks a description.`, {
          tool: toolName,
          path: `${path}.description`,
        });
      }

      if (props) {
        for (const [propName, propSchema] of Object.entries(props)) {
          walkSchema(propSchema, `${path}.properties.${propName}`, true);
        }
      }

      if (isRecord(node.additionalProperties)) {
        walkSchema(node.additionalProperties, `${path}.additionalProperties`, false);
      }

      if (isRecord(node.items)) {
        walkSchema(node.items, `${path}.items`, false);
      } else if (Array.isArray(node.items)) {
        node.items.forEach((item, idx) => {
          walkSchema(item, `${path}.items[${idx}]`, false);
        });
      }

      if (Array.isArray(node.prefixItems)) {
        node.prefixItems.forEach((item, idx) => {
          walkSchema(item, `${path}.prefixItems[${idx}]`, false);
        });
      }

      for (const combinator of ['oneOf', 'anyOf', 'allOf'] as const) {
        const list = node[combinator];
        if (Array.isArray(list)) {
          list.forEach((sub, idx) => {
            walkSchema(sub, `${path}.${combinator}[${idx}]`, false);
          });
        }
      }

      for (const defKey of ['$defs', 'definitions'] as const) {
        const defs = node[defKey];
        if (isRecord(defs)) {
          for (const [defName, defSchema] of Object.entries(defs)) {
            walkSchema(defSchema, `${path}.${defKey}.${defName}`, false);
          }
        }
      }
    };

    walkSchema(rootSchema, 'inputSchema', false);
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

  return diagnostics;
}
