# Contributing to mcp-gate

Contributions are welcome! Whether you are adding a new cross-LLM schema rule, improving stdio/Streamable-HTTP transport compatibility, or fixing a false positive, please follow this workflow:

## Local Setup

Requires **Node.js >= 20**.

```bash
git clone https://github.com/onlineopti/mcp-gate.git
cd mcp-gate
npm install
```

## Development Checks

Every PR must pass formatting, linting, strict typechecking, build, and the full Vitest suite:

```bash
npm run lint
npm run typecheck
npm run build
npm test
```

## Adding a Lint Rule

1. Register the rule metadata in `RULE_CATALOG` in `src/rules/index.ts`.
2. Keep zero runtime dependencies (`package.json` `dependencies` must stay empty).
3. Add positive and negative test cases in `test/rules.test.ts` (and update `README.md` rule reference table if applicable).
4. Keep commits focused using Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`).
