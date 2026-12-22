# Tool facts that were tested

Tested on 22 December 2026 on Linux with Node 22.24, `@future-agi/omega-core` 1.9.0 and
Tirion 0.6.0.998. Anything not listed here was not tested.

## Omega
| Fact | How it was checked |
|---|---|
| Omega supports macOS and Linux. Use WSL2 on Windows. | Omega README |
| A workflow made only of tool steps runs with `providers: []` and no API key | Ran it |
| `onEvent` receives `workflow.checkpointed` after each step, and is awaited before the next | Ran it |
| After `kill -9`, `runner.resume(workflow, { input }, { checkpoint })` skips finished steps | Killed it, resumed it |
| The step that was running when the process died runs again from its start | Killed it, resumed it |
| With the tool journal on, that resume **fails** with "external effect is indeterminate" | Killed it, resumed it |
| With `journal: false` plus one ledger line per case: 3 kills, 60 cases, 0 repeated | Killed it 3 times |
| Importing Omega takes over a second, so do not kill in the first 2 seconds of a demo | Saw it |
| `agent({ model: "google:gemini-3.5-flash" })` and `createProviderFromModel(...)` build | Built them, made no model call |
| These are exported: `SubagentSupervisor`, `CommandSubagentRunner`, `createShellSubagentProfile`, `FileSubagentSessionStore`, `LocalSandbox` | Listed the exports |

### Resume pattern that passed the kill test
```js
const runner = new AgentWorkflowRunner({
  runtime: app.runtime,
  agents: [],
  journal: false,
  onEvent: async (event) => {
    if (event.kind !== "workflow.checkpointed") return;
    await writeFile(`${file}.tmp`, JSON.stringify(event.checkpoint));
    await rename(`${file}.tmp`, file);
  },
});
const run = existsSync(file)
  ? await runner.resume(wf.workflow, { input: saved.state.input }, { checkpoint: saved })
  : await runner.run(wf.workflow, { input: { jobId } });
```
Inside the long step, each finished case appends one JSON line to `cases.jsonl`. On restart the
step reads that file and skips every `caseId` already there. A half-written last line is ignored.

## Tirion
| Fact | How it was checked |
|---|---|
| Runs on Windows, Linux and macOS | Tirion README |
| Provider ids include `openai_codex`, `claude_code`, `google`, `groq`, `ollama` | `tirion help providers` |
| `tirion auth login --setup` chooses provider and model; `--device` gives a code for ChatGPT sign-in | `tirion auth login --help` |
| `AGENTS.md` is read as project instructions | `tirion help sessions` |
| Exit code 143 means `--timeout` ran out | `tirion --help` |
| The command below is accepted (it stopped only because no model was signed in) | Ran it |

```sh
tirion --prompt "@brief.md" --cd <worktree> --access workspace \
  --prompt-permission-mode allow-and-record --shell-sandbox best-effort \
  --timeout 900 \
  --format result-json --result-file tirion-result.json --no-memory-auto-save
```
Do not add `--allow-network`: without it, network requests are refused.

Do not add `--output-schema`: with provider `claude_code` and model `claude-sonnet-5-6`, Tirion
0.6.0.998 exits 1 before doing any work, saying the provider does not support it (ran it).

**Vortex** is Tirion's own link to SonarQube. It checks changed files when a task completes.
`tirion vortex setup --cloud eu --organization <org> --project <key> < token.txt`, then
`tirion vortex status --json`. The help says availability depends on your organisation.

## SonarQube Cloud
- Gate result for a pull request:
  `GET https://sonarcloud.io/api/qualitygates/project_status?projectKey=<key>&pullRequest=<number>`
  with `Authorization: Bearer <token>`. Not tested here. Other entries use this endpoint.
- Always confirm the analysis belongs to the commit just pushed. An old pass is not a pass.
