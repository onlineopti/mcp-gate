# Grok (xAI) Compatibility Report — Popular MCP Servers

Tested on **`2026-12-25`** using `@onlineopti/mcp-gate` (`v0.5.0` local build) against **11 keyless MCP servers** (10 published on npm + `seo-diff` `v0.2.0` local build).

> **Disclaimer:** This is **static schema analysis** against xAI's documented Function Calling, Structured Outputs, and Remote MCP constraints (`docs.grok.com`), **not** live requests to the xAI API. Raw JSON outputs are stored under [`docs/compat-data/`](./compat-data/).

## Summary Table

| Server | Version | Tools | Est. Tokens | % of 200k | Audit (`--provider xai`) | Warnings | `export --provider xai --fix` | Notes |
| --- | --- | ---: | ---: | ---: | --- | --- | --- | --- |
| `chrome-devtools-mcp` | `1.17.0` | 38 | ~11,329 | 5.66% | PASS (0 errors) | `budget/tool-tokens-exceeded` ×4, `budget/total-tokens-exceeded` ×1 | 38 exported (`38` `$schema` stripped) | Largest tool footprint — strong fit for `allowlist` |
| `@modelcontextprotocol/server-filesystem` | `2.5.0` | 18 | ~6,155 | 3.08% | PASS (0 errors) | `budget/tool-tokens-exceeded` ×1 | 18 exported (`18` `$schema` stripped) | Tested with an empty temp dir |
| `@playwright/mcp` | `0.0.88` | 25 | ~6,048 | 3.02% | PASS (0 errors) | `budget/tool-tokens-exceeded` ×1 | 25 exported (`25` `$schema` stripped) | — |
| `@modelcontextprotocol/server-memory` | `2.2.4` | 9 | ~4,498 | 2.25% | PASS (0 errors) | `budget/tool-tokens-exceeded` ×4 | 9 exported (`9` `$schema` stripped) | — |
| `@modelcontextprotocol/server-everything` | `2.5.0` | 16 | ~2,761 | 1.38% | PASS (0 errors) | none | 16 exported (`16` `$schema` stripped) | — |
| `@upstash/context7-mcp` | `4.9.20` | 2 | ~1,648 | 0.82% | PASS (0 errors) | `budget/tool-tokens-exceeded` ×2 | 2 exported (`2` `$schema` stripped) | — |
| `@modelcontextprotocol/server-sequential-thinking` | `2.2.2` | 1 | ~828 | 0.41% | PASS (0 errors) | `budget/tool-tokens-exceeded` ×1 | 1 exported (`1` `$schema` stripped) | — |
| `seo-diff` (`mcp`) | `0.2.0` (local) | 2 | ~486 | 0.24% | PASS (0 errors) | none | 2 exported (`0` fixes needed) | Companion zero-dep MCP server |
| `@modelcontextprotocol/server-puppeteer` | `2025.5.12` | 7* | — | — | timeout on cold `npx` (60s) | — | 7 exported (`0` fixes) on warm cache | Heavy download on cold Windows `npx` |
| `duckduckgo-mcp-server` | `0.1.2` | 1* | — | — | timeout on cold `npx` (60s) | — | 1 exported (`0` fixes) on warm cache | Timed out during cold `npx` install |
| `mcp-mermaid` | `0.4.1` | 1* | — | — | timeout on cold `npx` (60s) | — | 1 exported (`1` `$schema` stripped) on warm cache | Timed out during cold `npx` install |

\* Tool counts marked `*` came from the second warm-cache `export --provider xai --fix` run after the initial cold `npx --yes` audit hit the 60-second startup timeout.

## Key Takeaways

1. **Zero 400-class xAI schema blockers in the 8 servers that completed the initial audit** (and all 11 exported cleanly with `export --provider xai --fix`, with `0` `xai/unenforced-keyword` warnings).
2. **Root `$schema` was the single most common fix:** 110 total root `$schema` properties were stripped across 8 servers (`chrome-devtools-mcp`, `@playwright/mcp`, `server-filesystem`, `server-everything`, `server-memory`, `context7-mcp`, `server-sequential-thinking`, `mcp-mermaid`).
3. **Token budget is the practical bottleneck for Grok Remote MCP:** without `allowed_tools`, `chrome-devtools-mcp` alone consumes ~11,329 tokens (5.66% of a 200k window), `server-filesystem` ~6,155 tokens, and `@playwright/mcp` ~6,048 tokens. Connecting all three without allowlisting uses ~23,532 tokens before the first user turn.
4. **Transport note:** Every tested server emitted `[INFO] xai/stdio-not-remote` because they were run over `stdio`. Grok Remote MCP requires Streamable HTTP or SSE.

## Methodology & Reproduce Commands

- Environment: Windows 11, Node.js, cold `npx --yes` cache with `--timeout 60000`.
- For each server:
  ```bash
  npx @onlineopti/mcp-gate --stdio "npx --yes <package>" --provider xai --timeout 60000 --format json --output docs/compat-data/<slug>.audit.json
  npx @onlineopti/mcp-gate export --provider xai --fix --timeout 60000 --stdio "npx --yes <package>" --out docs/compat-data/<slug>.export.json
  ```
- Token counts come from `mcp-gate`'s deterministic, zero-dependency BPE-calibrated estimator (`src/budget/tokens.ts`).
- Raw outputs in `docs/compat-data/` have local temp/user paths scrubbed (`<tmp-dir>`, `<user-home>`).
- No external xAI-rejected schema bugs were found that warranted filing upstream PRs in this batch.
