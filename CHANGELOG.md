# Changelog

All notable changes to `mcp-gate` will be documented in this file.

## [0.1.0] - 2026-12-09

### Added
- **Stdio & Streamable HTTP/SSE Transports:** Spawn stdio MCP servers (`--stdio`) to detect stdout pollution and startup timeouts, or probe Streamable HTTP endpoints (`--http`) supporting JSON, `text/event-stream`, `Mcp-Session-Id` lifecycle (`DELETE` teardown), stateless servers, and `tools/list` pagination loop detection.
- **21 Built-in Gate Rules:** Protocol hygiene (`stdio/stdout-pollution`, `stdio/startup-timeout`, `protocol/pagination-cycle`, `protocol/duplicate-tool-name`, `protocol/invalid-tool-name`, `protocol/nondeterministic-tools`), cross-LLM JSON Schema validation (`schema/missing-input-schema`, `schema/root-not-object`, `schema/root-combinator`, `schema/unresolved-ref`, `schema/unsupported-keywords`, `schema/required-not-in-properties`, `schema/array-missing-items`, `schema/empty-enum`), tool quality & poisoning security checks (`quality/missing-description`, `quality/missing-param-description`, `quality/destructive-without-annotation`, `quality/prompt-injection-pattern`), and context-window budgets (`budget/tool-tokens-exceeded`, `budget/total-tokens-exceeded`, `budget/too-many-tools`).
- **Context-Window Token Estimator:** Pure TypeScript, zero-dependency per-tool and aggregate token breakdown with `%` share of context window.
- **Declarative Smoke Runner:** Live `tools/call` assertions for `isError`, substring (`contains` / `notContains`), regex (`matches`), JSON dot-paths (`jsonPath`), and `maxLatencyMs`.
- **Config Loaders & Reporters:** `.mcp.json` (`--config`), `mcp-gate.json` (`--gate`), offline JSON schemas (`--schema`), and `pretty`, `json`, `markdown`, and SARIF v2.1.0 (`sarif`) outputs.
- **Composite GitHub Action:** Root `action.yml` with Job Summary and SARIF output support.
