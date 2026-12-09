import { performance } from 'node:perf_hooks';
import type { SmokeTestCase, SmokeTestResult } from '../types.js';

export type CallToolFn = (name: string, args: Record<string, unknown>) => Promise<unknown>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (typeof a !== typeof b || a === null || b === null) {
    return false;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((item, idx) => deepEqual(item, b[idx]));
  }
  if (isRecord(a) && isRecord(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every((key) => Object.hasOwn(b, key) && deepEqual(a[key], b[key]));
  }
  return false;
}

function resolveDotPath(root: unknown, dotPath: string): { found: boolean; value: unknown } {
  const cleanPath = dotPath.startsWith('$.') ? dotPath.slice(2) : dotPath;
  if (!cleanPath) {
    return { found: true, value: root };
  }
  const parts = cleanPath.split('.');
  let current: unknown = root;
  for (const part of parts) {
    if (Array.isArray(current)) {
      if (part === 'length') {
        current = current.length;
        continue;
      }
      const index = Number(part);
      if (!Number.isInteger(index) || index < 0 || index >= current.length) {
        return { found: false, value: undefined };
      }
      current = current[index];
    } else if (isRecord(current)) {
      if (!Object.hasOwn(current, part)) {
        return { found: false, value: undefined };
      }
      current = current[part];
    } else {
      return { found: false, value: undefined };
    }
  }
  return { found: true, value: current };
}

function extractCallText(rawResult: unknown): {
  isError: boolean;
  text: string;
  structured: unknown;
} {
  if (!isRecord(rawResult)) {
    return {
      isError: false,
      text: rawResult === undefined ? '' : String(rawResult),
      structured: rawResult,
    };
  }

  const isError = Boolean(rawResult.isError);
  const textParts: string[] = [];

  if (Array.isArray(rawResult.content)) {
    for (const item of rawResult.content) {
      if (isRecord(item) && item.type === 'text' && typeof item.text === 'string') {
        textParts.push(item.text);
      }
    }
  }

  const structured = Object.hasOwn(rawResult, 'structuredContent')
    ? rawResult.structuredContent
    : undefined;

  let text = textParts.join('\n');
  if (!text && structured !== undefined) {
    text = JSON.stringify(structured);
  }
  if (!text && typeof rawResult.text === 'string') {
    text = rawResult.text;
  }

  return { isError, text, structured };
}

export async function runSmokeTests(
  callTool: CallToolFn,
  cases: readonly SmokeTestCase[],
): Promise<SmokeTestResult[]> {
  const results: SmokeTestResult[] = [];

  for (const testCase of cases) {
    const label = testCase.name ?? testCase.tool;
    const args = testCase.arguments ?? {};
    const expectCfg = testCase.expect ?? {};
    const errors: string[] = [];
    const startedAt = performance.now();

    let isError = false;
    let text = '';
    let structured: unknown;

    try {
      const raw = await callTool(testCase.tool, args);
      const extracted = extractCallText(raw);
      isError = extracted.isError;
      text = extracted.text;
      structured = extracted.structured;
    } catch (err) {
      const latencyMs = Math.round(performance.now() - startedAt);
      const message = err instanceof Error ? err.message : String(err);
      results.push({
        name: label,
        tool: testCase.tool,
        passed: false,
        latencyMs,
        isError: true,
        errors: [`Tool call failed: ${message}`],
      });
      continue;
    }

    const latencyMs = Math.round(performance.now() - startedAt);

    const expectedIsError = expectCfg.isError ?? false;
    if (isError !== expectedIsError) {
      errors.push(`Expected isError=${expectedIsError}, received isError=${isError}.`);
    }

    if (expectCfg.contains !== undefined && !text.includes(expectCfg.contains)) {
      errors.push(`Expected output to contain "${expectCfg.contains}".`);
    }

    if (expectCfg.notContains !== undefined && text.includes(expectCfg.notContains)) {
      errors.push(`Expected output NOT to contain "${expectCfg.notContains}".`);
    }

    if (expectCfg.matches !== undefined) {
      try {
        const re = new RegExp(expectCfg.matches);
        if (!re.test(text)) {
          errors.push(`Expected output to match /${expectCfg.matches}/.`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`Invalid assertion regex "${expectCfg.matches}": ${msg}`);
      }
    }

    if (expectCfg.jsonPath !== undefined) {
      let parsedJson: unknown = structured;
      if (parsedJson === undefined) {
        try {
          parsedJson = JSON.parse(text);
        } catch {
          errors.push('Expected valid JSON text output to evaluate jsonPath assertions.');
          parsedJson = undefined;
        }
      }
      if (parsedJson !== undefined) {
        for (const [dotPath, expectedValue] of Object.entries(expectCfg.jsonPath)) {
          const resolved = resolveDotPath(parsedJson, dotPath);
          if (!resolved.found) {
            errors.push(`JSON path "${dotPath}" not found in output.`);
          } else if (!deepEqual(resolved.value, expectedValue)) {
            errors.push(
              `JSON path "${dotPath}" expected ${JSON.stringify(expectedValue)}, got ${JSON.stringify(resolved.value)}.`,
            );
          }
        }
      }
    }

    if (expectCfg.maxLatencyMs !== undefined && latencyMs > expectCfg.maxLatencyMs) {
      errors.push(`Latency ${latencyMs}ms exceeded maxLatencyMs=${expectCfg.maxLatencyMs}ms.`);
    }

    const preview = text.length > 200 ? `${text.slice(0, 197)}...` : text;
    results.push({
      name: label,
      tool: testCase.tool,
      passed: errors.length === 0,
      latencyMs,
      isError,
      errors,
      ...(preview ? { textPreview: preview } : {}),
    });
  }

  return results;
}
