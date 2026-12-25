---
name: mcp-audit
description: Audit stdio, HTTP, or .mcp.json MCP servers for stdout pollution, schema bugs, poisoning, and token budgets.
---

# mcp-audit

Use `@onlineopti/mcp-gate` (zero runtime dependencies, Node.js `>= 20`) to verify local or remote MCP servers before wiring them into Grok Build, Cursor, Claude Code, or CI.

## When to use

- Debugging an MCP server that silently fails to register tools or drops JSON-RPC framing.
- Auditing a workspace `.mcp.json` configuration before shipping a plugin.
- Adding a PR quality gate or SARIF security scan for an MCP server repository.

## Commands

```bash
# Audit a local stdio MCP server
npx @onlineopti/mcp-gate --stdio "node ./dist/server.js"

# Audit a Streamable HTTP / SSE MCP endpoint
npx @onlineopti/mcp-gate --http https://example.com/mcp --header "Authorization: Bearer $MCP_TOKEN"

# Audit a Grok Build / Cursor / Claude Code .mcp.json bundle
npx @onlineopti/mcp-gate --config .mcp.json --max-tokens 6000 --check-determinism

# Audit an exported tools/list JSON snapshot offline
npx @onlineopti/mcp-gate --schema ./tools.json

# Run declarative config + smoke tests
npx @onlineopti/mcp-gate --gate mcp-gate.json

# Emit Markdown, JSON, or SARIF v2.1.0 output
npx @onlineopti/mcp-gate --stdio "node ./dist/server.js" --format markdown
npx @onlineopti/mcp-gate --stdio "node ./dist/server.js" --format sarif --output mcp-gate.sarif

# List all 33 built-in rules
npx @onlineopti/mcp-gate --list-rules
```

Add `--provider xai` when targeting Grok/xAI Function Calling or Grok Remote MCP.

## Exit codes

- `0`: Audit passed (`fail-on` threshold not met).
- `1`: Gate violation or `tools/call` smoke test failure.
- `2`: Invalid CLI usage or configuration file.

## Fixing top blocking categories

- `stdio/stdout-pollution`: Move debug logs and banners from `stdout` to `stderr`; keep `stdout` strictly JSON-RPC.
- `protocol/duplicate-tool-name` / `protocol/invalid-tool-name`: Ensure unique names matching `^[a-zA-Z0-9_-]{1,64}$`.
- `schema/*`: Ensure root `inputSchema` is `"type": "object"`, declare every `required` key in `properties`, add `items` to arrays, remove empty `enum: []`, and resolve internal `$ref` pointers.
- `quality/prompt-injection-pattern`: Strip hidden zero-width/bidi Unicode characters and prompt-override text from tool descriptions.
- `quality/destructive-without-annotation`: Add boolean `annotations.destructiveHint` to destructive tools (`delete`, `drop`, `wipe`, etc.).

## CI / GitHub Action

```yaml
- uses: onlineopti/mcp-gate@v0.5.0
  with:
    stdio: "node dist/server.js"
    max-tokens: "4000"
    max-tool-tokens: "450"
    check-determinism: "true"
    fail-on: "error"
    sarif-file: "mcp-gate.sarif"
```
