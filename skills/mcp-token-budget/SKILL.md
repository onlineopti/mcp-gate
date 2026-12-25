---
name: mcp-token-budget
description: Measure MCP tool context bloat and generate token-budgeted Grok Remote MCP allowed_tools configurations.
---

# mcp-token-budget

Measure how many context-window tokens MCP tool definitions consume and produce a minimal `allowed_tools` allowlist for Grok Remote MCP.

## Why this matters

Without `allowed_tools`, Grok Remote MCP injects every tool definition exposed by `server_url` into the model context before the first user prompt.

## Audit token usage across `.mcp.json`

```bash
# Enforce total and per-tool budgets on a workspace .mcp.json
npx @onlineopti/mcp-gate --config .mcp.json --provider xai --max-tokens 6000 --max-tool-tokens 450

# Markdown report for review or PR comments
npx @onlineopti/mcp-gate --http https://your-server.example/mcp --provider xai --format markdown
```

## Generate a Grok Remote MCP `allowed_tools` config

```bash
# Cap total tool definitions at 1,500 tokens and exclude destructive tools
npx @onlineopti/mcp-gate allowlist --provider xai --max-tokens 1500 --exclude delete_ https://your-server.example/mcp

# Generate from a local stdio server (provide the deployed HTTPS --server-url)
npx @onlineopti/mcp-gate allowlist --provider xai --server-url https://your-server.example/mcp --max-tools 10 -- node ./dist/server.js

# Generate from an offline tools/list JSON snapshot
npx @onlineopti/mcp-gate allowlist --provider xai --server-url https://your-server.example/mcp --schema ./tools.json --out grok-allowlist.json
```

Useful filters:
- `--include <pattern>` / `--exclude <pattern>` to keep or drop tools before budget packing.
- `--max-tokens <n>` and `--max-tools <n>` to bound context cost.
- `--server-label <name>` to set a custom label.

## API output notes

- JSON config is written to `stdout` (or `--out`); per-tool token rank and skip reasons print to `stderr`.
- Tools are packed greedily in original server order after filtering until `--max-tools` or `--max-tokens` is reached.
- OpenAI-compatible Responses API uses `allowed_tools` and `headers`. The native xAI Python SDK uses `allowed_tool_names` and `extra_headers`.
