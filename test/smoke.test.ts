import { describe, expect, it } from 'vitest';
import { runSmokeTests } from '../src/smoke/runner.js';

describe('runSmokeTests', () => {
  it('passes valid assertions across text, regex, jsonPath, and maxLatencyMs', async () => {
    const results = await runSmokeTests(
      async (name, args) => {
        if (name === 'get_user') {
          return {
            isError: false,
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  user: { name: 'onlineopti', roles: ['maintainer', 'contributor'] },
                  query: args.id,
                }),
              },
            ],
          };
        }
        return {
          isError: true,
          content: [{ type: 'text', text: 'Validation failed: bad id' }],
        };
      },
      [
        {
          name: 'valid user payload',
          tool: 'get_user',
          arguments: { id: 7 },
          expect: {
            isError: false,
            contains: 'onlineopti',
            notContains: 'exception',
            matches: '"roles":\\["maintainer"',
            jsonPath: {
              'user.name': 'onlineopti',
              'user.roles.1': 'contributor',
              'user.roles.length': 2,
              query: 7,
            },
            maxLatencyMs: 2000,
          },
        },
        {
          name: 'expected tool error passes when expect.isError=true',
          tool: 'bad_call',
          expect: {
            isError: true,
            contains: 'Validation failed',
          },
        },
      ],
    );

    expect(results).toHaveLength(2);
    expect(results[0]?.passed).toBe(true);
    expect(results[1]?.passed).toBe(true);
  });

  it('reports assertion failures, structuredContent mismatch, invalid regex, latency budget, and thrown errors', async () => {
    const results = await runSmokeTests(
      async (name) => {
        if (name === 'throws') {
          throw new Error('RPC timeout');
        }
        if (name === 'slow') {
          await new Promise((resolve) => setTimeout(resolve, 25));
          return { structuredContent: { status: 'ready' }, isError: false };
        }
        return {
          isError: false,
          content: [{ type: 'text', text: 'unexpected SECRET plain text' }],
        };
      },
      [
        {
          tool: 'throws',
        },
        {
          tool: 'slow',
          expect: {
            jsonPath: { '$.status': 'down', missingKey: true },
            maxLatencyMs: 1,
          },
        },
        {
          tool: 'plain',
          expect: {
            isError: true,
            contains: 'missing',
            notContains: 'SECRET',
            matches: '[invalid-regex',
          },
        },
      ],
    );

    expect(results[0]?.passed).toBe(false);
    expect(results[0]?.errors[0]).toContain('RPC timeout');

    expect(results[1]?.passed).toBe(false);
    expect(results[1]?.errors.some((e) => e.includes('expected "down"'))).toBe(true);
    expect(results[1]?.errors.some((e) => e.includes('"missingKey" not found'))).toBe(true);
    expect(results[1]?.errors.some((e) => e.includes('exceeded maxLatencyMs'))).toBe(true);

    expect(results[2]?.passed).toBe(false);
    expect(results[2]?.errors).toHaveLength(4);
  });
});
