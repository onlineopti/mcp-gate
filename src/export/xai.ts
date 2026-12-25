import { auditSchema } from '../audit.js';
import type { Diagnostic, JsonSchema, McpTool } from '../types.js';

export type XaiExportApi = 'responses' | 'chat';

export interface XaiResponsesFunctionTool {
  type: 'function';
  name: string;
  description?: string;
  parameters: JsonSchema;
}

export interface XaiChatFunctionTool {
  type: 'function';
  function: {
    name: string;
    description?: string;
    parameters: JsonSchema;
  };
}

export type XaiFunctionTool = XaiResponsesFunctionTool | XaiChatFunctionTool;

export interface XaiFixNote {
  tool: string;
  path: string;
  action:
    | 'strip-root-schema'
    | 'tuple-items-to-prefix-items'
    | 'drop-false-property'
    | 'drop-empty-combinator';
  message: string;
}

export interface XaiExportOptions {
  api?: XaiExportApi;
  fix?: boolean;
}

export interface XaiExportResult {
  api: XaiExportApi;
  tools: XaiFunctionTool[];
  fixes: XaiFixNote[];
  errors: Diagnostic[];
  warnings: Diagnostic[];
  passed: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cloneJson<T>(value: T): T {
  return structuredClone(value);
}

function fixSchemaNode(
  node: unknown,
  path: string,
  toolName: string,
  fixes: XaiFixNote[],
  isRoot: boolean,
): unknown {
  if (!isRecord(node)) {
    return node;
  }

  if (isRoot && Object.hasOwn(node, '$schema')) {
    delete node.$schema;
    fixes.push({
      tool: toolName,
      path: `${path}.$schema`,
      action: 'strip-root-schema',
      message: 'Removed root "$schema" keyword from exported parameters.',
    });
  }

  if (Array.isArray(node.items)) {
    if (!Object.hasOwn(node, 'prefixItems')) {
      node.prefixItems = node.items.map((entry, idx) =>
        fixSchemaNode(entry, `${path}.prefixItems[${idx}]`, toolName, fixes, false),
      );
      delete node.items;
      fixes.push({
        tool: toolName,
        path: `${path}.items`,
        action: 'tuple-items-to-prefix-items',
        message: 'Converted array-valued "items" tuple syntax to "prefixItems".',
      });
    } else {
      node.items.forEach((entry, idx) => {
        fixSchemaNode(entry, `${path}.items[${idx}]`, toolName, fixes, false);
      });
    }
  } else if (isRecord(node.items)) {
    fixSchemaNode(node.items, `${path}.items`, toolName, fixes, false);
  }

  if (Array.isArray(node.prefixItems)) {
    node.prefixItems.forEach((entry, idx) => {
      fixSchemaNode(entry, `${path}.prefixItems[${idx}]`, toolName, fixes, false);
    });
  }

  for (const combinator of ['anyOf', 'oneOf', 'allOf'] as const) {
    const value = node[combinator];
    if (Array.isArray(value)) {
      if (value.length === 0) {
        delete node[combinator];
        fixes.push({
          tool: toolName,
          path: `${path}.${combinator}`,
          action: 'drop-empty-combinator',
          message: `Removed empty "${combinator}" combinator array.`,
        });
      } else {
        value.forEach((entry, idx) => {
          fixSchemaNode(entry, `${path}.${combinator}[${idx}]`, toolName, fixes, false);
        });
      }
    }
  }

  if (isRecord(node.properties)) {
    const removedProps = new Set<string>();
    for (const [propName, propSchema] of Object.entries(node.properties)) {
      if (propSchema === false) {
        delete node.properties[propName];
        removedProps.add(propName);
        fixes.push({
          tool: toolName,
          path: `${path}.properties.${propName}`,
          action: 'drop-false-property',
          message: `Removed property "${propName}" with boolean schema false.`,
        });
      } else {
        fixSchemaNode(propSchema, `${path}.properties.${propName}`, toolName, fixes, false);
      }
    }

    if (removedProps.size > 0 && Array.isArray(node.required)) {
      const nextRequired = node.required.filter(
        (key) => typeof key !== 'string' || !removedProps.has(key),
      );
      if (nextRequired.length > 0) {
        node.required = nextRequired;
      } else {
        delete node.required;
      }
    }
  }

  if (isRecord(node.additionalProperties)) {
    fixSchemaNode(
      node.additionalProperties,
      `${path}.additionalProperties`,
      toolName,
      fixes,
      false,
    );
  }

  for (const defKey of ['$defs', 'definitions'] as const) {
    const defs = node[defKey];
    if (isRecord(defs)) {
      for (const [defName, defSchema] of Object.entries(defs)) {
        fixSchemaNode(defSchema, `${path}.${defKey}.${defName}`, toolName, fixes, false);
      }
    }
  }

  return node;
}

const BLOCKING_ERROR_RULES = new Set([
  'xai/root-union-non-object',
  'xai/tuple-items-array',
  'xai/false-property-schema',
  'xai/empty-combinator',
  'xai/unsupported-pattern',
  'xai/too-many-tools',
  'schema/empty-enum',
  'schema/missing-input-schema',
  'schema/root-not-object',
  'schema/root-combinator',
  'protocol/invalid-tool-name',
  'protocol/duplicate-tool-name',
]);

export function exportToolsForXai(
  tools: readonly McpTool[],
  options?: XaiExportOptions,
): XaiExportResult {
  const api: XaiExportApi = options?.api ?? 'responses';
  const applyFixes = Boolean(options?.fix);
  const fixes: XaiFixNote[] = [];

  const preparedTools: McpTool[] = tools.map((tool) => {
    const clonedSchema = isRecord(tool.inputSchema) ? cloneJson(tool.inputSchema) : undefined;
    const parameters: JsonSchema =
      clonedSchema !== undefined
        ? applyFixes
          ? (fixSchemaNode(clonedSchema, 'parameters', tool.name, fixes, true) as JsonSchema)
          : clonedSchema
        : { type: 'object', properties: {} };

    return {
      ...tool,
      inputSchema: parameters,
    };
  });

  const report = auditSchema(preparedTools, { provider: 'xai' });
  const diagnostics = report.servers[0]?.diagnostics ?? [];

  const errors = diagnostics.filter(
    (d) =>
      d.severity === 'error' && (d.ruleId.startsWith('xai/') || BLOCKING_ERROR_RULES.has(d.ruleId)),
  );
  const warnings = diagnostics.filter((d) => d.ruleId === 'xai/unenforced-keyword');

  const exported: XaiFunctionTool[] = preparedTools.map((tool) => {
    const parameters = isRecord(tool.inputSchema)
      ? tool.inputSchema
      : { type: 'object', properties: {} };
    const base = {
      name: tool.name,
      ...(typeof tool.description === 'string' && tool.description.length > 0
        ? { description: tool.description }
        : {}),
      parameters,
    };
    if (api === 'chat') {
      return {
        type: 'function',
        function: base,
      };
    }
    return {
      type: 'function',
      ...base,
    };
  });

  return {
    api,
    tools: exported,
    fixes,
    errors,
    warnings,
    passed: errors.length === 0,
  };
}
