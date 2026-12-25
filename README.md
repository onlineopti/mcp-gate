# mcp-gate

CI quality gate for **Model Context Protocol (MCP)** servers: stdio stdout-pollution detection, cross-LLM tool JSON Schema lint (Claude, OpenAI, Gemini, Grok/xAI), context-window token budgets, tool-poisoning checks, and declarative `tools/call` smoke tests — with **zero runtime dependencies**.

## Why mcp-gate?

MCP servers silently break in real hosts for five recurring reasons that plain unit tests miss:

1. **Stdio `stdout` pollution:** A single `console.log()` or dependency banner breaks JSON-RPC framing in Claude Desktop and CLI hosts without a stack trace.
2. **LLM validator rejections:** Top-level `oneOf`/`anyOf`/`allOf`, `array` parameters missing `items`, invalid tool names, unsupported regex constructs, or unresolved `$ref` pointers pass generic JSON checks yet fail Anthropic, OpenAI, Gemini, or Grok/xAI tool registration.
3. **Context-window bloat:** Multi-server `.mcp.json` setups quietly burn 10,000+ tokens before the user types a single word.
4. **Tool poisoning / unsafe actions:** Hidden zero-width Unicode characters, prompt-override directives inside descriptions, or destructive tools missing `annotations.destructiveHint`.
5. **Broken live round-trips:** `tools/list` pagination loops, non-deterministic tool ordering, or `tools/call` regressions on deployment.

`mcp-gate` catches all five in one fast check (`pretty`, `json`, `markdown`, and **SARIF v2.1.0**).

## Quick Start

Requires **Node.js >= 20**.

```bash
# Audit a local stdio MCP server
npx @onlineopti/mcp-gate --stdio "node ./dist/server.js"

# Audit a Streamable HTTP / SSE MCP endpoint with custom auth header
npx @onlineopti/mcp-gate --http https://example.com/mcp --header "Authorization: Bearer $MCP_TOKEN"

# Audit an entire Grok Build / Cursor / Claude Code .mcp.json file with a 6,000-token budget
npx @onlineopti/mcp-gate --config .mcp.json --max-tokens 6000 --check-determinism

# Audit an exported tools/list JSON snapshot offline
npx @onlineopti/mcp-gate --schema ./tools.json

# Audit a Remote MCP endpoint against Grok/xAI schema constraints
npx @onlineopti/mcp-gate --http https://your-server.example/mcp --provider xai --max-tools 40

# Emit SARIF v2.1.0 for GitHub Code Scanning
npx @onlineopti/mcp-gate --stdio "node ./dist/server.js" --format sarif --output mcp-gate.sarif
```

## Example Output

Auditing the intentionally broken fixture (`node dist/cli.js --stdio "node test/fixtures/broken-stdio-server.mjs"`):

```text
mcp-gate v0.1.0 -- 1 server(s), 4 tool(s), ~635 tokens (0.32% of 200000)

Server: node test/fixtures/broken-stdio-server.mjs [type=stdio | tools=4 | tokens=~635 | latency=90ms | protocol=2025-11-25 | stdout-noise=1]
  Top tool token consumers:
    ##############  438 tok (68.98%)  search_docs
    ##............   78 tok (12.28%)  invalid tool name
    ##............   61 tok ( 9.61%)  delete_records
    ##............   58 tok ( 9.13%)  search_docs
  Diagnostics:
    [ERROR] stdio/stdout-pollution: Detected 1 non-JSON-RPC line(s) written to stdout (first: "BOOT_NOISE_STDOUT [debug] Loading config...").
    [ERROR] schema/required-not-in-properties (search_docs -> inputSchema.required): Required property "query" is not declared in "properties".
    [ERROR] schema/array-missing-items (search_docs -> inputSchema.properties.tags.items): Array schema must define "items".
    [ERROR] schema/empty-enum (search_docs -> inputSchema.properties.mode.enum): Schema defines an empty "enum" array.
    [INFO]  quality/missing-param-description (search_docs -> inputSchema.properties.mode.description): Parameter at "inputSchema.properties.mode" lacks a description.
    [ERROR] protocol/duplicate-tool-name (search_docs -> name): Duplicate tool name "search_docs".
    [ERROR] protocol/invalid-tool-name (invalid tool name -> name): Tool name "invalid tool name" must match ^[a-zA-Z0-9_-]{1,64}$ for cross-LLM APIs.
    [ERROR] schema/root-combinator (invalid tool name -> inputSchema): Tool "invalid tool name" uses top-level oneOf/anyOf/allOf, which Anthropic/OpenAI/Gemini reject.
    [ERROR] schema/root-not-object (invalid tool name -> inputSchema.type): Tool "invalid tool name" inputSchema root must have "type": "object" (found null).
    [ERROR] schema/unresolved-ref (invalid tool name -> inputSchema.properties.target.$ref): Unresolved or external $ref "#/definitions/DoesNotExist".
    [INFO]  quality/missing-param-description (invalid tool name -> inputSchema.properties.target.description): Parameter at "inputSchema.properties.target" lacks a description.
    [ERROR] quality/prompt-injection-pattern (delete_records -> description): Tool "delete_records" description contains hidden zero-width or bidirectional Unicode control character.
    [WARN]  quality/destructive-without-annotation (delete_records -> annotations.destructiveHint): Tool "delete_records" implies destructive action ("delete") without boolean annotations.destructiveHint.
    [INFO]  quality/missing-param-description (delete_records -> inputSchema.properties.id.description): Parameter at "inputSchema.properties.id" lacks a description.

FAIL  errors=10 warnings=1 info=3 (fail-on=error)
```

Auditing a compliant server (`node dist/cli.js --stdio "node test/fixtures/clean-stdio-server.mjs" --check-determinism`):

```text
mcp-gate v0.1.0 -- 1 server(s), 2 tool(s), ~162 tokens (0.08% of 200000)

Server: node test/fixtures/clean-stdio-server.mjs [type=stdio | tools=2 | tokens=~162 | latency=89ms | protocol=2025-11-25]
  Top tool token consumers:
    ##############   83 tok (51.23%)  echo
    #############.   79 tok (48.77%)  ping

PASS  errors=0 warnings=0 info=0 (fail-on=error)
```

## Using mcp-gate with Grok (xAI)

Grok's [Remote MCP tool](https://docs.grok.com/developers/tools/remote-mcp) injects every exposed tool definition into context unless you pass `allowed_tools`, and xAI always enforces tool `inputSchema` strictly (returning HTTP `400` on rejected schemas).

Run with `--provider xai` (see the full compatibility matrix in [`docs/grok.md`](./docs/grok.md)):

```bash
npx @onlineopti/mcp-gate --http https://your-server.example/mcp --provider xai --max-tools 40
```

GitHub Action:

```yaml
- uses: onlineopti/mcp-gate@v0.5.0
  with:
    http: "https://your-server.example/mcp"
    provider: "xai"
    max-tools: "40"
```

### Grok Build & Grok Bot Plugin

Audit MCP server bundles configured in `.mcp.json` for Grok Build / Grok Bot workflows before shipping:

```bash
npx @onlineopti/mcp-gate --config .mcp.json --provider xai --max-tokens 6000
```

This repository also ships as a ready-to-install Grok Build & Cursor plugin (`.grok-plugin/plugin.json`, `.grok-plugin/marketplace.json`, `.cursor-plugin/plugin.json`, 3 skills: `mcp-audit`, `grok-xai-schema`, `mcp-token-budget`, and 2 commands: `audit-mcp`, `grok-allowlist`):

```bash
grok plugin marketplace add onlineopti/mcp-gate
grok plugin install mcp-gate
```

### Generate a Grok Remote MCP `allowed_tools` list

Rank exposed tools by token cost and output a ready-to-paste Remote MCP config (`type: "mcp"`, `server_url`, `server_label`, `allowed_tools`):

```bash
npx @onlineopti/mcp-gate allowlist --provider xai --max-tokens 1500 --exclude delete_ https://your-server.example/mcp
```

See [`docs/grok.md`](./docs/grok.md), the [`docs/grok-compat-report.md`](./docs/grok-compat-report.md) audit across popular npm MCP servers, and [`examples/grok/`](./examples/grok/) (BYO `XAI_API_KEY`).

### Export MCP tools as Grok function-calling definitions

Convert any MCP server's `tools/list` output into xAI Responses API (default) or legacy Chat Completions (`--api chat`) function-tool JSON, with optional safe `--fix` transforms (tuple `items` → `prefixItems`, removing `false` properties, dropping empty combinators, stripping root `$schema`):

```bash
npx @onlineopti/mcp-gate export --provider xai --fix --out grok-tools.json -- node ./dist/server.js
```

Unfixable 400-class schemas exit `1` with diagnostics on `stderr`. See [`docs/grok.md`](./docs/grok.md) for the full export and Python client example.

Pair the token budget report with `allowed_tools` in the Responses API (`https://api.grok.com/v1`):

```python
import os
from openai import OpenAI

client = OpenAI(
    api_key=os.getenv("XAI_API_KEY"),
    base_url="https://api.grok.com/v1",
)

response = client.responses.create(
    model="grok-4.7",
    input=[{"role": "user", "content": "Summarize recent issues."}],
    tools=[
        {
            "type": "mcp",
            "server_url": "https://your-server.example/mcp",
            "server_label": "my_mcp",
            "allowed_tools": ["list_issues", "get_issue"],
        }
    ],
)
```

## GitHub Action

Drop `mcp-gate` into any pull-request workflow to enforce budgets, post Markdown summaries, and upload SARIF alerts:

```yaml
name: MCP Quality Gate

on: [pull_request]

jobs:
  mcp-gate:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      security-events: write
    steps:
      - uses: actions/checkout@v4
      - run: npm ci && npm run build

      - uses: onlineopti/mcp-gate@v0.5.0
        with:
          stdio: "node dist/server.js"
          max-tokens: "4000"
          max-tool-tokens: "450"
          check-determinism: "true"
          fail-on: "error"
          sarif-file: "mcp-gate.sarif"

      - uses: github/codeql-action/upload-sarif@v3
        if: always()
        with:
          sarif-file: mcp-gate.sarif
```

## Config File (`mcp-gate.json`) & Live Smoke Tests

Create an `mcp-gate.json` file to configure servers, custom rule severities, token limits, and live `tools/call` assertions:

```json
{
  "servers": {
    "local-mcp": {
      "command": "node",
      "args": ["./dist/server.js"],
      "timeoutMs": 10000
    }
  },
  "maxTotalTokens": 5000,
  "maxToolTokens": 450,
  "maxTools": 25,
  "checkDeterminism": true,
  "failOn": "error",
  "rules": {
    "quality/missing-param-description": "warn",
    "schema/unsupported-keywords": "error"
  },
  "smokeTests": [
    {
      "name": "ping returns ok status",
      "tool": "ping",
      "arguments": { "verbose": true },
      "expect": {
        "isError": false,
        "jsonPath": { "status": "ok", "items.0.id": 1 },
        "maxLatencyMs": 1500
      }
    }
  ]
}
```

Run with:

```bash
npx @onlineopti/mcp-gate --gate mcp-gate.json
```

## CLI Options

| Flag | Description |
| --- | --- |
| `--stdio <cmd>` | Spawn a stdio MCP server using the given command string |
| `--http <url>` | Connect to a Streamable HTTP / SSE MCP endpoint |
| `--header <Key: Value>` | Add custom HTTP header to `--http` requests (repeatable) |
| `--schema <file.json>` | Audit an offline JSON tools file (`Tool[]`, `{ tools }`, or RPC result) |
| `--config <.mcp.json>` | Audit all enabled `mcpServers` entries in `.mcp.json` / desktop config |
| `--gate <mcp-gate.json>` | Load servers, rule overrides, budgets, and smoke tests from config |
| `--format <fmt>` | `pretty` (default), `json`, `markdown`, or `sarif` |
| `--output <file>` | Write output to a file instead of stdout |
| `--provider <name>` | Schema compatibility profile: `generic` (default) or `xai` |
| `--max-tokens <n>` | Fail if total tool definition tokens exceed `<n>` (default warn at `8000`) |
| `--max-tool-tokens <n>` | Fail if any single tool exceeds `<n>` tokens (default warn at `500`) |
| `--max-tools <n>` | Fail if tool count exceeds `<n>` (default warn at `40`) |
| `--context-window <n>` | Context window denominator for `%` calculation (default `200000`) |
| `--timeout <ms>` | Startup / HTTP timeout in ms (default `15000`) |
| `--fail-on <error\|warn>` | Minimum severity that triggers exit code `1` (default `error`) |
| `--check-determinism` | Call `tools/list` twice and warn if names or order change |
| `--rule <id=setting>` | Override rule severity: `error`, `warn`, `info`, or `off` (repeatable) |
| `--list-rules` | Print all built-in rules (`pretty` or `json`) and exit |

Exit codes: `0` pass, `1` gate violation or smoke test failure, `2` invalid CLI usage/config.

## Built-in Rules (33)

| Rule ID | Category | Default | Description |
| --- | --- | --- | --- |
| `stdio/stdout-pollution` | stdio | `error` | Non-JSON-RPC line written to `stdout` |
| `stdio/startup-timeout` | stdio | `error` | Server failed to initialize or timed out |
| `protocol/pagination-cycle` | protocol | `error` | Repeated `nextCursor` or runaway pagination loop |
| `protocol/duplicate-tool-name` | protocol | `error` | Two or more tools share the same name |
| `protocol/invalid-tool-name` | protocol | `error` | Name violates `^[a-zA-Z0-9_-]{1,64}$` |
| `protocol/nondeterministic-tools` | protocol | `warn` | Two `tools/list` calls returned different lists |
| `schema/missing-input-schema` | schema | `error` | Tool lacks an object `inputSchema` |
| `schema/root-not-object` | schema | `error` | Top-level `inputSchema.type !== "object"` |
| `schema/root-combinator` | schema | `error` | Top-level `oneOf` / `anyOf` / `allOf` present |
| `schema/unresolved-ref` | schema | `error` | External or broken `#/...` `$ref` JSON Pointer |
| `schema/unsupported-keywords` | schema | `warn` | `patternProperties`, `dependencies`, `if`/`then`/`else`, `not`, `propertyNames` |
| `schema/required-not-in-properties` | schema | `error` | Key in `required` missing from `properties` |
| `schema/array-missing-items` | schema | `error` | `array` schema missing `items` |
| `schema/empty-enum` | schema | `error` | Empty `enum: []` array |
| `schema/output-not-object` | schema | `error` | `outputSchema` root missing `"type": "object"` |
| `schema/output-unresolved-ref` | schema | `error` | External or broken `#/...` `$ref` JSON Pointer in `outputSchema` |
| `schema/output-required-not-in-properties` | schema | `error` | Key in `outputSchema.required` missing from `properties` |
| `schema/output-array-missing-items` | schema | `error` | `array` schema in `outputSchema` missing `items` |
| `quality/missing-description` | quality | `warn` | Tool missing a `description` |
| `quality/missing-param-description` | quality | `info` | Property inside `properties` missing `description` |
| `quality/destructive-without-annotation` | quality | `warn` | Destructive verb (`delete`, `drop`, `wipe`, etc.) lacks boolean `destructiveHint` |
| `quality/prompt-injection-pattern` | quality | `error` | Hidden zero-width/bidi Unicode or prompt-override text |
| `budget/tool-tokens-exceeded` | budget | `warn`* | Tool exceeds per-tool limit (`error` when `--max-tool-tokens` is set) |
| `budget/total-tokens-exceeded` | budget | `warn`* | Total tools exceed total limit (`error` when `--max-tokens` is set) |
| `budget/too-many-tools` | budget | `warn`* | Exposed tools exceed count limit (`error` when `--max-tools` is set) |
| `xai/root-union-non-object` | provider | `error` | (`--provider xai`) Root `inputSchema` is nullable or has a non-object `anyOf`/`oneOf` branch |
| `xai/tuple-items-array` | provider | `error` | (`--provider xai`) Array `items` is an array instead of `prefixItems` |
| `xai/false-property-schema` | provider | `error` | (`--provider xai`) Property schema is boolean `false` |
| `xai/empty-combinator` | provider | `error` | (`--provider xai`) Empty `anyOf`, `oneOf`, or `allOf` array |
| `xai/unsupported-pattern` | provider | `error` | (`--provider xai`) Invalid regex or backreference / Unicode property / word boundary |
| `xai/unenforced-keyword` | provider | `warn` | (`--provider xai`) Keyword, `format`, external `$ref`, or regex construct accepted but not enforced |
| `xai/too-many-tools` | provider | `error` | (`--provider xai`) More than 1,000 exposed tools |
| `xai/stdio-not-remote` | provider | `info` | (`--provider xai`) `stdio` target noted as unsupported directly by Grok Remote MCP |

## Programmatic API

```ts
import { auditServer, auditSchema, formatMarkdownReport } from '@onlineopti/mcp-gate';

const report = await auditServer(
  {
    type: 'stdio',
    command: 'node',
    args: ['./dist/server.js'],
  },
  {
    maxTotalTokens: 4000,
    checkDeterminism: true,
    smokeTests: [
      { tool: 'ping', expect: { isError: false, jsonPath: { status: 'ok' } } },
    ],
  },
);

if (!report.passed) {
  console.error(formatMarkdownReport(report));
  process.exit(1);
}
```

## License

[MIT](./LICENSE) © 2026 onlineopti
