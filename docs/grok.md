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
