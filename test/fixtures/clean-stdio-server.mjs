import readline from 'node:readline';

const flag = process.argv[2];
let listCallCount = 0;

const TOOLS_PAGE_1 = [
  {
    name: 'ping',
    description: 'Health check returning service status and sample items.',
    inputSchema: {
      type: 'object',
      properties: {
        verbose: {
          type: 'boolean',
          description: 'Include diagnostic item payload.',
        },
      },
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
    },
  },
];

const TOOLS_PAGE_2 = [
  {
    name: 'echo',
    description: 'Echo a UTF-8 message back to the caller.',
    inputSchema: {
      type: 'object',
      properties: {
        message: {
          type: 'string',
          description: 'Text string to echo back.',
        },
      },
      required: ['message'],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
    },
  },
];

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY });

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  const req = JSON.parse(trimmed);
  if (req.id === undefined) {
    return;
  }

  if (req.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: req.id,
      result: {
        protocolVersion: '2025-11-25',
        capabilities: { tools: {} },
        serverInfo: { name: 'clean-fixture', version: '1.0.0' },
      },
    });
    return;
  }

  if (req.method === 'tools/list') {
    if (flag === '--hang') {
      return;
    }
    const cursor = req.params?.cursor;
    if (flag === '--cycle') {
      send({
        jsonrpc: '2.0',
        id: req.id,
        result: { tools: TOOLS_PAGE_1, nextCursor: 'repeat-cursor' },
      });
      return;
    }
    if (flag === '--nondeterministic') {
      listCallCount++;
      const tools =
        listCallCount % 2 === 1
          ? [...TOOLS_PAGE_1, ...TOOLS_PAGE_2]
          : [...TOOLS_PAGE_2, ...TOOLS_PAGE_1];
      send({ jsonrpc: '2.0', id: req.id, result: { tools } });
      return;
    }

    if (!cursor) {
      send({
        jsonrpc: '2.0',
        id: req.id,
        result: { tools: TOOLS_PAGE_1, nextCursor: 'page-2' },
      });
    } else if (cursor === 'page-2') {
      send({
        jsonrpc: '2.0',
        id: req.id,
        result: { tools: TOOLS_PAGE_2 },
      });
    }
    return;
  }

  if (req.method === 'tools/call') {
    const toolName = req.params?.name;
    const args = req.params?.arguments ?? {};
    if (toolName === 'ping') {
      send({
        jsonrpc: '2.0',
        id: req.id,
        result: {
          content: [{ type: 'text', text: JSON.stringify({ status: 'ok', items: [{ id: 1 }] }) }],
          isError: false,
        },
      });
      return;
    }
    if (toolName === 'echo') {
      send({
        jsonrpc: '2.0',
        id: req.id,
        result: {
          content: [{ type: 'text', text: String(args.message ?? '') }],
          isError: false,
        },
      });
      return;
    }
    send({
      jsonrpc: '2.0',
      id: req.id,
      result: {
        content: [{ type: 'text', text: `Unknown tool: ${toolName}` }],
        isError: true,
      },
    });
  }
});
