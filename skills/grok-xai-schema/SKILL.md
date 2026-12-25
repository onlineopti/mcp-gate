---
name: grok-xai-schema
description: Validate and fix MCP tool JSON Schemas for Grok/xAI Function Calling and Remote MCP using --provider xai.
---

# grok-xai-schema

Validate MCP tool definitions against xAI's documented Function Calling, Structured Outputs, and Remote MCP constraints, and export safe Grok-compatible function-calling JSON.

## Commands

```bash
# Audit a Remote MCP endpoint under the xAI provider profile
npx @onlineopti/mcp-gate --http https://your-server.example/mcp --provider xai --max-tools 40

# Audit a local stdio server or offline snapshot
npx @onlineopti/mcp-gate --stdio "node ./dist/server.js" --provider xai
npx @onlineopti/mcp-gate --schema ./tools.json --provider xai

# Fail CI on unenforced xAI keywords as well as 400-class errors
npx @onlineopti/mcp-gate --http https://your-server.example/mcp --provider xai --fail-on warn

# Export Responses API function tools with safe --fix transforms
npx @onlineopti/mcp-gate export --provider xai --fix --out grok-tools.json -- node ./dist/server.js

# Export legacy Chat Completions shape
npx @onlineopti/mcp-gate export --provider xai --api chat --fix --out grok-tools.json https://your-server.example/mcp
```

## Auto-fixable vs non-fixable issues

`export --provider xai --fix` applies only meaning-preserving transforms:
- Converts array-valued `items` tuples (`xai/tuple-items-array`) to `prefixItems`.
- Removes boolean `false` property schemas (`xai/false-property-schema`) and deletes them from `required`.
- Drops empty `anyOf`, `oneOf`, and `allOf` combinators (`xai/empty-combinator`).
- Strips top-level `$schema`.

These HTTP `400`-class blockers are **never** silently rewritten (the command exits `1` with diagnostics on `stderr`):
- `xai/root-union-non-object`: Root `inputSchema` is nullable or has a non-object `anyOf`/`oneOf` branch.
- `schema/empty-enum`: Empty `enum: []` array.
- `xai/unsupported-pattern`: Invalid regex, backreferences (`\1`, `\k<name>`), Unicode property escapes (`\p{...}`), or word boundaries (`\b`, `\B`).
- `xai/too-many-tools`: More than 1,000 exposed tools.

Accepted but unenforced constructs emit `xai/unenforced-keyword` warnings (`not`, `if`/`then`/`else`, `multipleOf`, `dependentRequired`, `dependentSchemas`, `uniqueItems`, `contains`, external URL `$ref`, unsupported `format`, lookbehind, Python named groups, non-`i` inline modifiers). `patternProperties`, `propertyNames`, and `(?i)` are enforced and pass without warnings.

## Transport note

- **Grok Remote MCP API** requires **Streamable HTTP** or **SSE**. Running `--provider xai` on `--stdio` emits an `xai/stdio-not-remote` info note as a reminder.
- **Local Grok Build plugins** can run `stdio` servers via `.mcp.json` directly.
