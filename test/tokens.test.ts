import { describe, expect, it } from 'vitest';
import {
  analyzeTokenBudget,
  DEFAULT_CONTEXT_WINDOW,
  estimateTokens,
  estimateToolTokens,
  TOOL_WRAPPER_OVERHEAD_TOKENS,
} from '../src/budget/tokens.js';

describe('token budget estimation', () => {
  it('returns 0 for empty strings and grows with complexity', () => {
    expect(estimateTokens('')).toBe(0);
    const short = estimateTokens('ping');
    const camel = estimateTokens('getSearchAnalyticsReportByDateRange');
    const json = estimateTokens(
      JSON.stringify({
        type: 'object',
        properties: { siteUrl: { type: 'string' }, startDate: { type: 'string' } },
        required: ['siteUrl', 'startDate'],
      }),
    );
    const unicode = estimateTokens('Analýza návštěvnosti 🚀 日本語');

    expect(short).toBeGreaterThanOrEqual(1);
    expect(camel).toBeGreaterThan(short);
    expect(json).toBeGreaterThan(15);
    expect(unicode).toBeGreaterThan(8);
  });

  it('includes wrapper overhead and breaks down name, description, and schema tokens', () => {
    const est = estimateToolTokens({
      name: 'query_analytics',
      description: 'Query search impressions and clicks for a property.',
      inputSchema: {
        type: 'object',
        properties: { siteUrl: { type: 'string' } },
      },
    });
    expect(est.nameTokens).toBeGreaterThan(0);
    expect(est.descriptionTokens).toBeGreaterThan(0);
    expect(est.schemaTokens).toBeGreaterThan(0);
    expect(est.tokens).toBe(
      TOOL_WRAPPER_OVERHEAD_TOKENS + est.nameTokens + est.descriptionTokens + est.schemaTokens,
    );
  });

  it('sorts tools descending by token cost and computes percentages against context window', () => {
    const report = analyzeTokenBudget(
      [
        { name: 'small', description: 'hi' },
        {
          name: 'large',
          description: 'Detailed description '.repeat(20),
          inputSchema: { type: 'object', properties: { a: { type: 'string' } } },
        },
      ],
      { contextWindow: 100_000 },
    );

    expect(report.toolCount).toBe(2);
    expect(report.contextWindow).toBe(100_000);
    expect(report.tools[0]?.name).toBe('large');
    expect(report.tools[1]?.name).toBe('small');
    const sumPercent =
      (report.tools[0]?.percentOfTotal ?? 0) + (report.tools[1]?.percentOfTotal ?? 0);
    expect(sumPercent).toBeGreaterThan(99.5);
    expect(sumPercent).toBeLessThanOrEqual(100.01);
    expect(report.percentOfContextWindow).toBeGreaterThan(0);

    const defaultWindowReport = analyzeTokenBudget([]);
    expect(defaultWindowReport.contextWindow).toBe(DEFAULT_CONTEXT_WINDOW);
    expect(defaultWindowReport.totalTokens).toBe(0);
    expect(defaultWindowReport.percentOfContextWindow).toBe(0);
  });
});
