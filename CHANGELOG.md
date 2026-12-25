# Changelog

All notable changes to `mcp-gate` will be documented in this file.

## [0.5.0] - 2026-12-25

### Added
- **Grok Remote MCP Allowlist (`mcp-gate allowlist`):** Added `buildXaiAllowlist()`, `deriveServerLabel()`, and `formatAllowlistSummary()` in `src/allowlist/xai.ts` (exported from `src/index.ts`) and CLI subcommand `mcp-gate allowlist --provider xai [--include <p>] [--exclude <p>] [--max-tokens <n>] [--max-tools <n>] [--server-label <s>] [--server-url <url>] [--out <f>]`.
- **Grok Compatibility Report (`docs/grok-compat-report.md`):** Audited popular keyless npm MCP servers against `--provider xai` and `export --provider xai --fix`, storing raw JSON outputs under `docs/compat-data/`.
- **BYO-Key Examples (`examples/grok/`):** Added `export_and_call.py`, `export_and_call.mjs`, and `remote_mcp_allowlist.py` (excluded from the npm tarball and Biome lint).
- **Grok Build & Cursor Plugin:** Added `.grok-plugin/plugin.json`, `.grok-plugin/marketplace.json`, `.cursor-plugin/plugin.json`, solid-plate `assets/logo.svg`, 3 skills (`mcp-audit`, `grok-xai-schema`, `mcp-token-budget`), 2 commands (`audit-mcp`, `grok-allowlist`), and Grok Build / Grok Bot README guidance.

### Changed
- Bumped GitHub Action examples in `README.md` to `onlineopti/mcp-gate@v0.5.0`.

## [0.4.0] - 2026-12-25

### Added
- **Grok/xAI Function-Tool Export (`mcp-gate export`):** Added `exportToolsForXai()` in `src/export/xai.ts` (exported from `src/index.ts`) and CLI subcommand `mcp-gate export [--provider xai] [--api responses|chat] [--fix] [--out <file>] <url | -- command...>`.
- **Safe `--fix` Transforms:** Converts array-valued `items` tuples to `prefixItems`, drops boolean `false` property schemas (and removes them from `required`), drops empty `anyOf`/`oneOf`/`allOf` combinators, and strips root `$schema`. Non-fixable 400-class issues (non-object/nullable roots, non-object root union branches, empty `enum`, unsupported regex patterns, >1,000 tools) fail with exit `1`.
- **Export Documentation:** Added copy-paste export instructions and OpenAI-compatible Python usage in `docs/grok.md` and `README.md`, and bumped Action examples to `onlineopti/mcp-gate@v0.4.0`.

## [0.3.0] - 2026-12-25

### Added
- **xAI / Grok Provider Profile (`--provider xai`):** Added `provider?: 'generic' | 'xai'` on `GateOptions`, `--provider <generic|xai>` CLI flag, `mcp-gate.json` `provider` field, and `action.yml` `provider` input (default `generic`).
- **8 Built-in `provider` Rules (33 Total):** `xai/root-union-non-object`, `xai/tuple-items-array`, `xai/false-property-schema`, `xai/empty-combinator`, `xai/unsupported-pattern`, `xai/unenforced-keyword`, `xai/too-many-tools`, and `xai/stdio-not-remote`, aligned with xAI's documented Function Calling, Structured Outputs, and Remote MCP specs.
- **Grok Documentation & Matrix:** Added `docs/grok.md` and a "Using mcp-gate with Grok (xAI)" section in `README.md` with Remote MCP `allowed_tools` guidance and Action example pinned to `v0.3.0`.

### Changed
- Under `--provider xai`, valid root `anyOf`/`oneOf` object unions suppress `schema/root-combinator` and `schema/root-not-object`, and `schema/unsupported-keywords` is replaced by `xai/unenforced-keyword` (leaving `patternProperties`, `propertyNames`, and `(?i)` unwarned). Default `--provider generic` behavior is unchanged.

## [0.2.0] - 2026-12-17

### Added
- **MCP `outputSchema` Validation & Token Accounting:** Added optional `title` and `outputSchema` support on `McpTool`, included `outputSchema` definitions in per-tool and total token budgets, and added 4 built-in rules (`schema/output-not-object`, `schema/output-unresolved-ref`, `schema/output-required-not-in-properties`, `schema/output-array-missing-items`) sharing a unified recursive schema walker.
- **`--list-rules` CLI Flag:** Added `--list-rules` (with `--format pretty` or `--format json`) to inspect all 25 built-in rules without requiring a live server target.

### Changed
- Added `timeout-minutes: 10` to the `CI` GitHub Actions `verify` matrix job and pinned the `README.md` Action example to `onlineopti/mcp-gate@v0.2.0`.

## [0.1.2] - 2026-12-15

### Changed
- Renamed the GitHub Action in `action.yml` to `'MCP Gate CI'` (unique GitHub Marketplace slug `mcp-gate-ci`) and pinned the `README.md` example to `onlineopti/mcp-gate@v0.1.2`.

## [0.1.1] - 2026-12-13

### Changed
- Published scoped package `@onlineopti/mcp-gate` via npm OIDC Trusted Publishing with SLSA v1 provenance attestation and GitHub Release `v0.1.1`.
- Pinned the GitHub Action workflow example in `README.md` to `onlineopti/mcp-gate@v0.1.1`.

## [0.1.0] - 2026-12-09

### Added
- **Stdio & Streamable HTTP/SSE Transports:** Spawn stdio MCP servers (`--stdio`) to detect stdout pollution and startup timeouts, or probe Streamable HTTP endpoints (`--http`) supporting JSON, `text/event-stream`, `Mcp-Session-Id` lifecycle (`DELETE` teardown), stateless servers, and `tools/list` pagination loop detection.
- **21 Built-in Gate Rules:** Protocol hygiene (`stdio/stdout-pollution`, `stdio/startup-timeout`, `protocol/pagination-cycle`, `protocol/duplicate-tool-name`, `protocol/invalid-tool-name`, `protocol/nondeterministic-tools`), cross-LLM JSON Schema validation (`schema/missing-input-schema`, `schema/root-not-object`, `schema/root-combinator`, `schema/unresolved-ref`, `schema/unsupported-keywords`, `schema/required-not-in-properties`, `schema/array-missing-items`, `schema/empty-enum`), tool quality & poisoning security checks (`quality/missing-description`, `quality/missing-param-description`, `quality/destructive-without-annotation`, `quality/prompt-injection-pattern`), and context-window budgets (`budget/tool-tokens-exceeded`, `budget/total-tokens-exceeded`, `budget/too-many-tools`).
- **Context-Window Token Estimator:** Pure TypeScript, zero-dependency per-tool and aggregate token breakdown with `%` share of context window.
- **Declarative Smoke Runner:** Live `tools/call` assertions for `isError`, substring (`contains` / `notContains`), regex (`matches`), JSON dot-paths (`jsonPath`), and `maxLatencyMs`.
- **Config Loaders & Reporters:** `.mcp.json` (`--config`), `mcp-gate.json` (`--gate`), offline JSON schemas (`--schema`), and `pretty`, `json`, `markdown`, and SARIF v2.1.0 (`sarif`) outputs.
- **Composite GitHub Action:** Root `action.yml` with Job Summary and SARIF output support.
