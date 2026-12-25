# Using `mcp-gate` with Grok (xAI)

Passing `--provider xai` (or setting `"provider": "xai"` in `mcp-gate.json`) checks MCP tool definitions against xAI's documented JSON Schema, function-calling, and Remote MCP constraints.

Primary references:
- [xAI Function Calling](https://docs.grok.com/developers/tools/function-calling)
- [xAI Structured Outputs (JSON Schema support)](https://docs.grok.com/developers/model-capabilities/text/structured-outputs)
- [xAI Remote MCP Tools](https://docs.grok.com/developers/tools/remote-mcp)

## Why use `--provider xai`

1. **Tool arguments are always strict.** xAI enforces your tool's `inputSchema` grammar when generating arguments; rejected schemas return HTTP `400`.
2. **All Remote MCP tools enter context by default.** Without `allowed_tools`, Grok injects every tool exposed by `server_url` into the model context. Use `mcp-gate`'s token budget report to pick the smallest tool subset you need.
3. **Transport compatibility.** Grok Remote MCP supports **Streamable HTTP** and **SSE** transports only — local `stdio` servers must be exposed over HTTP or bridged first.

## Compatibility Matrix

| xAI Documented Constraint | Status on xAI | `mcp-gate --provider xai` Rule | Severity |
| --- | --- | --- | --- |
| Root `parameters` must be `"type": "object"`, or a root `anyOf`/`oneOf` where every branch is `"type": "object"` | Valid object union allowed; scalar/array/nullable/non-object branch returns `400` | `xai/root-union-non-object` (suppresses `schema/root-combinator` & `schema/root-not-object` for valid object unions) | `error` |
| Empty `enum` | Returns `400` | `schema/empty-enum` | `error` |
| Empty `anyOf`, `oneOf`, or `allOf` | Returns `400` | `xai/empty-combinator` | `error` |
| Property schema equal to boolean `false` | Returns `400` | `xai/false-property-schema` | `error` |
| Array-valued `items` (tuple syntax) | Returns `400` (use `prefixItems`) | `xai/tuple-items-array` | `error` |
| Invalid regex `pattern`, backreferences (`\1`, `\k<name>`), Unicode property escapes (`\p{...}`, `\P{...}`), or word boundaries (`\b`, `\B`) | Returns `400` | `xai/unsupported-pattern` | `error` |
| Maximum 1,000 tools per request | Returns `400` | `xai/too-many-tools` | `error` |
| Keywords `not`, `if`, `then`, `else`, `multipleOf`, `dependentRequired`, `dependentSchemas`, `uniqueItems`, `contains`, `minContains`, `maxContains` | Accepted, not enforced | `xai/unenforced-keyword` | `warn` |
| External URL `$ref` (`http://` / `https://`) | Accepted, not enforced (also fails local resolution) | `xai/unenforced-keyword` (+ `schema/unresolved-ref`) | `warn` / `error` |
| `format` outside `date`, `time`, `date-time`, `duration`, `email`, `hostname`, `ipv4`, `ipv6`, `uuid`, `uri`, `uri-reference`, `uri-template`, `json-pointer`, `relative-json-pointer` | Accepted, not enforced | `xai/unenforced-keyword` | `warn` |
| Regex lookbehind (`(?<=...)`, `(?<!...)`), Python named groups (`(?P<name>...)`), or inline modifiers other than `i` (`(?m)`, `(?s)`, etc.) | Accepted, not enforced | `xai/unenforced-keyword` | `warn` |
| `patternProperties`, `propertyNames`, and `(?i)` / `(?i:...)` | **Enforced** | Allowed (no warning under `--provider xai`) | — |
| Remote MCP transport | Streamable HTTP and SSE only | `xai/stdio-not-remote` (on `--stdio` targets) | `info` |

> Notes:
> - Under `--provider xai`, generic `schema/unsupported-keywords` is replaced by `xai/unenforced-keyword` so keywords that xAI enforces (`patternProperties`, `propertyNames`) are not warned about.
> - Provider-specific walker checks apply to `inputSchema` only; `outputSchema` retains the standard MCP output checks.
> - Default behaviour (`--provider generic`) is unchanged.

## Quick Commands

```bash
# Audit a Remote MCP endpoint before connecting it to Grok
npx @onlineopti/mcp-gate --http https://your-server.example/mcp --provider xai --max-tools 40

# Audit an exported tools/list JSON snapshot offline
npx @onlineopti/mcp-gate --schema ./tools.json --provider xai

# Fail CI on unenforced xAI keywords as well as 400-class errors
npx @onlineopti/mcp-gate --http https://your-server.example/mcp --provider xai --fail-on warn
```

## Pairing With Grok Remote MCP (`allowed_tools`)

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

Run `mcp-gate --http https://your-server.example/mcp --provider xai --format markdown` first to inspect per-tool token costs and choose a tight `allowed_tools` allowlist.

## Export your MCP tools to Grok function calling

Use `mcp-gate export` to pull tools from any `stdio`, Streamable HTTP/SSE, or offline `--schema` target and emit xAI function-tool JSON directly:

```bash
# Responses API shape (default: { type: "function", name, description, parameters })
npx @onlineopti/mcp-gate export --provider xai -- node ./dist/server.js > grok-tools.json

# Legacy Chat Completions shape ({ type: "function", function: { ... } })
npx @onlineopti/mcp-gate export --provider xai --api chat --fix --out grok-tools.json https://your-server.example/mcp

# Offline JSON snapshot
npx @onlineopti/mcp-gate export --provider xai --fix --schema ./tools.json --out grok-tools.json
```

Passing `--fix` applies only safe, meaning-preserving transforms:
- Converts array-valued `items` tuples to `prefixItems`
- Drops properties with boolean schema `false` and removes them from `required`
- Drops empty `anyOf` / `oneOf` / `allOf` combinators
- Strips top-level `$schema`

It intentionally refuses to auto-fix non-object or nullable roots, root unions with non-object branches, empty `enum`, unsupported/invalid regex `pattern`, or servers with more than 1,000 tools — printing the matching `xai/*` findings on `stderr` and exiting `1`. Unenforced keywords are kept in the exported JSON and listed under `Warnings` on `stderr`.

### Load the exported file with the OpenAI-compatible client

```python
import json
import os
from pathlib import Path
from openai import OpenAI

tools = json.loads(Path("grok-tools.json").read_text(encoding="utf-8"))

client = OpenAI(
    api_key=os.getenv("XAI_API_KEY"),
    base_url="https://api.grok.com/v1",
)

response = client.responses.create(
    model="grok-4.7",
    input=[{"role": "user", "content": "Check service health."}],
    tools=tools,
)
```

> Note: We have not executed this snippet against the live xAI API; the exported JSON format follows xAI's published Function Calling and Structured Outputs documentation linked above. Supply your own `XAI_API_KEY`.

## Build a token-budgeted `allowed_tools` list for Grok Remote MCP

Use `mcp-gate allowlist` to rank exposed tools by token cost and emit a ready-to-paste Remote MCP tool config (`type: "mcp"`, `server_url`, `server_label`, `allowed_tools`):

```bash
# HTTP Remote MCP endpoint capped to 1,500 tokens, excluding destructive tools
npx @onlineopti/mcp-gate allowlist --provider xai --max-tokens 1500 --exclude delete_ https://your-server.example/mcp

# Local stdio server (requires --server-url for the deployed HTTPS URL)
npx @onlineopti/mcp-gate allowlist --provider xai --server-url https://your-server.example/mcp --max-tools 10 -- node ./dist/server.js

# Offline tools/list JSON snapshot
npx @onlineopti/mcp-gate allowlist --provider xai --server-url https://your-server.example/mcp --schema ./tools.json --out grok-allowlist.json
```

Notes:
- The JSON config is written to `stdout` (or `--out`); a per-tool token rank and skip-reason summary table is printed to `stderr`.
- The native xAI Python SDK uses `allowed_tool_names` and `extra_headers` instead of `allowed_tools` and `headers`.
- Tools are kept greedily in their original server order after applying `--include` / `--exclude` patterns until `--max-tools` or `--max-tokens` is reached.

## Compatibility Report & Examples

- Public compatibility report across real npm MCP servers: [`docs/grok-compat-report.md`](./grok-compat-report.md)
- BYO-key Python and Node examples: [`examples/grok/`](../examples/grok/)
