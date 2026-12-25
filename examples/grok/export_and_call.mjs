// BYO XAI_API_KEY, not executed by maintainers.
// Generate grok-tools.json first:
//   npx @onlineopti/mcp-gate export --provider xai --fix --out grok-tools.json -- node ./dist/server.js

import { readFileSync } from 'node:fs';

const apiKey = process.env.XAI_API_KEY;
if (!apiKey) {
  throw new Error('Set XAI_API_KEY before running this example.');
}

const tools = JSON.parse(readFileSync('grok-tools.json', 'utf8'));

const res = await fetch('https://api.grok.com/v1/responses', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
  },
  body: JSON.stringify({
    model: 'grok-4.7',
    input: [{ role: 'user', content: 'Check service health using the available tools.' }],
    tools,
  }),
});

if (!res.ok) {
  throw new Error(`HTTP ${res.status}: ${await res.text()}`);
}

console.log(await res.json());
