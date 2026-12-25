---
name: audit-mcp
description: Run mcp-gate on a workspace .mcp.json, stdio command, or HTTP MCP endpoint and propose fixes.
---

Audit the target MCP server(s) with `@onlineopti/mcp-gate` and report actionable fixes:

1. Determine the target from the user's request. If none is given, look for `.mcp.json` or `mcp-gate.json` in the workspace root; if neither exists, ask which `--stdio` command, `--http` URL, or `--schema` JSON file to audit.
2. Run the appropriate command with `--provider xai --format markdown`:
   - `.mcp.json`: `npx @onlineopti/mcp-gate --config .mcp.json --provider xai --max-tokens 6000 --format markdown`
   - `mcp-gate.json`: `npx @onlineopti/mcp-gate --gate mcp-gate.json --format markdown`
   - stdio command: `npx @onlineopti/mcp-gate --stdio "<cmd>" --provider xai --check-determinism --format markdown`
   - HTTP endpoint: `npx @onlineopti/mcp-gate --http "<url>" --provider xai --format markdown`
   - offline snapshot: `npx @onlineopti/mcp-gate --schema "<file>" --provider xai --format markdown`
3. Summarize the pass/fail status, tool count, estimated token usage, and top token-consuming tools.
4. For every `error` diagnostic (and any `xai/unenforced-keyword` warning), explain the exact rule ID, offending path, and minimal source fix. Do not modify files unless the user asks.
