---
name: grok-allowlist
description: Generate a token-budgeted Grok Remote MCP allowed_tools config and check xAI schema compatibility.
---

Produce a clean, token-budgeted Grok Remote MCP `allowed_tools` configuration and check tool schemas for xAI compatibility:

1. Identify the target MCP server (HTTP URL, stdio command + deployed `--server-url`, or offline `--schema` snapshot + `--server-url`), plus any desired `--max-tokens` (default `1500`), `--max-tools`, `--include`, or `--exclude` filters.
2. Run `npx @onlineopti/mcp-gate --provider xai <target-flag>` to check for 400-class xAI schema blockers and `xai/unenforced-keyword` warnings.
3. If fixable blockers appear (`xai/tuple-items-array`, `xai/false-property-schema`, `xai/empty-combinator`), note that `npx @onlineopti/mcp-gate export --provider xai --fix` can produce sanitized function-tool JSON; report any non-fixable blockers clearly.
4. Run `npx @onlineopti/mcp-gate allowlist --provider xai --max-tokens 1500 ...` and return:
   - The ready-to-paste Remote MCP JSON config (`type: "mcp"`, `server_url`, `server_label`, `allowed_tools`).
   - The total tokens kept vs skipped and why each skipped tool was excluded.
   - A short reminder that the native xAI Python SDK uses `allowed_tool_names` and `extra_headers`.
