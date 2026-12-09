import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { probeHttpServer } from '../src/transport/http.js';

const servers: http.Server[] = [];

async function startServer(
  handler: http.RequestListener,
): Promise<{ url: string; server: http.Server }> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind ephemeral port.');
  }
  return { url: `http://127.0.0.1:${addr.port}/mcp`, server };
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>);
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

afterEach(async () => {
  while (servers.length > 0) {
    const srv = servers.pop();
    if (srv) {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }
});

describe('probeHttpServer', () => {
  it('supports JSON Streamable HTTP with Mcp-Session-Id, custom auth headers, DELETE cleanup, and smoke tests', async () => {
    let sawAuth = false;
    let sawSessionInToolsList = false;
    let sawDelete = false;

    const { url } = await startServer(async (req, res) => {
      if (req.method === 'DELETE') {
        sawDelete = req.headers['mcp-session-id'] === 'sess-42';
        res.statusCode = 204;
        res.end();
        return;
      }

      sawAuth = req.headers.authorization === 'Bearer secret-token';
      const body = await readJsonBody(req);
      const id = body.id;

      if (body.method === 'initialize') {
        res.setHeader('content-type', 'application/json');
        res.setHeader('mcp-session-id', 'sess-42');
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id,
            result: {
              protocolVersion: '2025-11-25',
              serverInfo: { name: 'http-json-fixture', version: '1.2.3' },
            },
          }),
        );
        return;
      }

      if (body.method === 'notifications/initialized') {
        res.statusCode = 202;
        res.end();
        return;
      }

      if (body.method === 'tools/list') {
        sawSessionInToolsList = req.headers['mcp-session-id'] === 'sess-42';
        const cursor = (body.params as { cursor?: string } | undefined)?.cursor;
        res.setHeader('content-type', 'application/json');
        if (!cursor) {
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id,
              result: {
                tools: [
                  {
                    name: 'health',
                    description: 'Check server status.',
                    inputSchema: { type: 'object', properties: {} },
                  },
                ],
                nextCursor: 'p2',
              },
            }),
          );
        } else {
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id,
              result: {
                tools: [
                  {
                    name: 'sum',
                    description: 'Add two numbers.',
                    inputSchema: { type: 'object', properties: {} },
                  },
                ],
              },
            }),
          );
        }
        return;
      }

      if (body.method === 'tools/call') {
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: '{"ok":true,"count":2}' }],
              isError: false,
            },
          }),
        );
      }
    });

    const result = await probeHttpServer(
      {
        type: 'http',
        url,
        headers: { Authorization: 'Bearer secret-token' },
      },
      {
        checkDeterminism: true,
        smokeTests: [
          {
            name: 'health check',
            tool: 'health',
            expect: { jsonPath: { ok: true, count: 2 } },
          },
        ],
      },
    );

    expect(sawAuth).toBe(true);
    expect(sawSessionInToolsList).toBe(true);
    expect(sawDelete).toBe(true);
    expect(result.serverInfo?.name).toBe('http-json-fixture');
    expect(result.tools.map((t) => t.name)).toEqual(['health', 'sum']);
    expect(result.diagnostics).toEqual([]);
    expect(result.smokeResults[0]?.passed).toBe(true);
  });

  it('parses text/event-stream SSE responses and supports stateless servers without initialize', async () => {
    let callCount = 0;

    const { url } = await startServer(async (req, res) => {
      const body = await readJsonBody(req);
      const id = body.id;

      if (body.method === 'initialize') {
        res.setHeader('content-type', 'application/json');
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id,
            error: { code: -32601, message: 'Stateless endpoint does not require initialize' },
          }),
        );
        return;
      }

      if (body.method === 'tools/list') {
        callCount++;
        res.setHeader('content-type', 'text/event-stream');
        const names = callCount === 1 ? ['alpha', 'beta'] : ['beta', 'alpha'];
        const eventPayload = {
          jsonrpc: '2.0',
          id,
          result: {
            tools: names.map((name) => ({
              name,
              description: `Tool ${name}`,
              inputSchema: { type: 'object', properties: {} },
            })),
          },
        };
        res.end(`event: message\ndata: ${JSON.stringify(eventPayload)}\n\n`);
      }
    });

    const result = await probeHttpServer({ type: 'http', url }, { checkDeterminism: true });
    expect(result.tools.map((t) => t.name)).toEqual(['alpha', 'beta']);
    expect(result.diagnostics.some((d) => d.ruleId === 'protocol/nondeterministic-tools')).toBe(
      true,
    );
  });

  it('detects SSE pagination loops and unreachable endpoints', async () => {
    const { url } = await startServer(async (req, res) => {
      const body = await readJsonBody(req);
      res.setHeader('content-type', 'application/json');
      if (body.method === 'initialize') {
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: { protocolVersion: '2025-11-25' },
          }),
        );
        return;
      }
      if (body.method === 'tools/list') {
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: { tools: [], nextCursor: 'stuck' },
          }),
        );
        return;
      }
      res.statusCode = 204;
      res.end();
    });

    const loopRes = await probeHttpServer({ type: 'http', url });
    expect(loopRes.diagnostics.some((d) => d.ruleId === 'protocol/pagination-cycle')).toBe(true);

    const closedRes = await probeHttpServer({
      type: 'http',
      url: 'http://127.0.0.1:1/mcp',
      timeoutMs: 400,
    });
    expect(closedRes.diagnostics.some((d) => d.ruleId === 'stdio/startup-timeout')).toBe(true);
  });
});
