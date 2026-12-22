# Rules for Tirion in this repo

DyeTest is an overnight crew. It puts fake customers ("dye") through an app, finds places
their data should not be, gets each leak fixed, and proves the fix. Read `SPEC.md` before
any task. `docs/VERIFIED-FACTS.md` lists tool behaviour that was tested; trust it over memory.

## How to work
- Do only the task in the prompt. Do not start the next one.
- TypeScript, ES modules, Node 22.18 or later. No framework, no database server, no web server.
- Runtime packages allowed: `@future-agi/omega-core`, `yaml`. Ask before adding any other.
- Dev packages allowed: `typescript`, `tsx`, `vitest`, `@vitest/coverage-v8`, `eslint`, `typescript-eslint`.
- Small files (under 250 lines), small functions, plain names. No `any`.
- Every task ends with `npm run check` passing. That is type check, lint, and tests with coverage.
- New code needs tests. Keep coverage above 85%, because the SonarQube gate looks at new code.
- If something in `SPEC.md` cannot work, stop and say so. Do not quietly build something else.

## Never
- Never invent results. No made-up log lines, counts, timings or "example" output in `runs/`.
- Never let a model decide whether a leak exists or is fixed. Only the byte search decides.
- Never use real personal data. Dye values are generated and obviously fake.
- Never hard-code a finding, a file name or a line number from a target app in this repo.
- Never weaken the quality gate, add `NOSONAR`, skip a test, or exclude files to get a pass.
- Never push to a target's `main`, never merge a pull request, never force-push.
- Never print or commit tokens. Secrets come from `.env`, which is git-ignored.
- Never call a live site. Targets run on 127.0.0.1 with outside services replaced by stubs.

## Omega
- Import from `@future-agi/omega-core`. The docs in Omega's repo say `@omega/core`; that is the same thing.
- Build `AgentWorkflowRunner` with `journal: false`. With the journal on, a step that was
  interrupted refuses to run again and the resume fails.
- So every step must be safe to run twice: check for its saved result first, and write files
  to a temporary name, then rename.
