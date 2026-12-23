# DyeTest: what we are building

Plumbers pour dye into a drain to find where it leaks. DyeTest does that with customer data.
It creates fake customers with unique names and phone numbers, uses an app all night
(including when things go wrong), then searches everywhere for those values. Anything found
where it should not be is a leak. Tirion fixes it, and the same steps run again to prove it.

**The rule that makes it trustworthy:** a leak exists only if the exact fake value is found in a
file, log or response. No model is ever asked "is this a leak?" or "is this fixed?".

## Words used here
- **Target:** the app being tested. Each has a folder, `targets/<name>/`.
- **Dye:** the fake values for one case: child name, mother name, phone, PIN, voice-clip bytes.
- **Place:** somewhere data can end up: `log`, `files`, `database`, `response`, `outgoing`.
- **Case:** one flow + one failure + one name shape + one language, on a freshly started app.
- **Job:** all cases sharing one flow and one failure. One job is one Omega workflow.
- **Leak:** dye found in a place the target's `allowed` list does not permit.

## The crew (runs on Omega)
| Role | Kind | Does | Hands over |
|---|---|---|---|
| Planner | code | Builds the job list, quick jobs first, slow time-out jobs last | `plan.json` |
| Driver | code | Starts a fresh app, plants dye, runs the flow, stops the app | captured places |
| Detective | code | Byte-searches every place for every form of the dye | `cases.jsonl` |
| Triage | **AI agent** | Groups leaks with one cause, writes a short brief with the evidence | `brief.md` |
| Fixer | **Tirion**, started by Omega's `SubagentSupervisor` | Fixes the target in its own git worktree, adds a test | a commit |
| Gatekeeper | code | Re-runs the leaking cases, the target's own tests, then the SonarQube gate | pass, or reasons |
| Reporter | code, plus one AI-written summary | Writes the morning report from saved results | `report.html`, `report.md` |

Triage tries its model up to 3 times, 20 seconds apart, and logs each failed try. If all fail,
it joins the plain groups with the same target, place, file and fields. If the Reporter model is
unavailable, use a plain template. Log that it happened, and carry on. A model outage must not
stop the night.

## Files
```
src/core/      types.ts  dye.ts  detect.ts  ledger.ts  log.ts  files.ts
src/drive/     target.ts (loads a pack)  app.ts (start/stop)  stub.ts (fake outside services)
src/crew/      plan.ts  job.ts (Omega workflow)  triage.ts  fix.ts  gate.ts  report.ts
src/cli.ts     night | plug-test | report | verify-log
targets/<name>/target.yaml  flows.ts  stub.ts
runs/<night>/  night-shift.log  plan.json  cases.jsonl  leaks.json  jobs/<id>/checkpoint.json
               fixes/<leak>/brief.md, tirion-result.json, diff.patch, gate.json
               report.html  report.md
```

## Data shapes
```ts
type Place = "log" | "files" | "database" | "response" | "outgoing";
interface Dye { caseId: string; child: string; mother: string; phone: string; pin: string; clip: Uint8Array }
interface Hit { field: "child"|"mother"|"phone"|"pin"|"clip"; place: Place; where: string; form: string; excerpt: string }
interface CaseResult { caseId: string; jobId: string; startedAt: string; endedAt: string;
                       status: "clean" | "leak" | "error"; hits: Hit[]; httpStatus: number[]; error?: string }
interface Leak { id: string; target: string; place: Place; failure: string; flows: string[];
                 caseIds: string[]; example: Hit;
                 state: "found" | "fixing" | "proven" | "needs-human"; reason?: string }
```
- `caseId` is made only from its inputs: `boldidi.visit_confirm.llm_down.hindi.kn`.
- Dye comes from `caseId` with a hash, so a repeated case plants the same values.
- `where` is a path relative to the case folder, with random ids replaced by `<id>`.
- `excerpt` is at most 120 characters around the match.

## The search
Search the raw bytes for each value as: plain UTF-8, URL-encoded, JSON-escaped (`\u0921`),
Base64 at all three alignments, HTML-escaped, and lower case. For phones, also without the
first digits (last 8) and with spaces. Skip any form shorter than 6 bytes, except the PIN: a
4-digit PIN is searched only in `log` and `response`, with non-digits on both sides.

A target's `allowed` list says where each field is expected, for example the child's name in
`database` and in `outgoing` to the speech service. A rule can require that something is **gone**
after a flow ends, for example the voice clip after a visit is confirmed.
**The Detective must have a test where it finds planted dye in every place and every form.**
A search that cannot fail proves nothing.

## First target: Bol Didi (`targets/boldidi`)
A FastAPI app for home-visit voice notes. The owner's own project, copied at commit `726795d`.
- **Start:** `python -m uvicorn backend.app.main:app --host 127.0.0.1 --port <port>` in the repo root
- **Environment:** `SARVAM_API_KEY=fake`, `DATA_DIR=<case folder>/data`, `SEED_DEMO=0`,
  `SUPERVISOR_CODE=dye-code`, `PYTHONUNBUFFERED=1`, `STT_URL`, `LLM_URL` and `TTS_URL` pointing at the stub
- **Ready when:** `GET /api/health` answers
- **Places:** `log` = stdout and stderr, `files` = everything in `DATA_DIR` except the database,
  `database` = `DATA_DIR/boldidi.sqlite3*`, `outgoing` = what the stub received
- **Log in:** `POST /api/signup` JSON `{name, centre, phone, pin, role, lang, invite_code}`.
  Phone is 10 digits starting 6 to 9. PIN is 4 digits and not a simple one. Send the cookie back yourself.
- **Flows:** `signup`, `login_wrong_pin`, `visit_confirm`, `visit_discard`, `visit_draft`,
  `visit_field`, `visit_correct`, `export_register`, `supervisor_team`
- **Failures (visit flows only):** `none`, `stt_down` (503), `stt_timeout`, `llm_down` (503),
  `llm_timeout`, `llm_echo` (422 that repeats the input), `llm_bad_json`, `tts_timeout`
- **Name shapes:** plain English, Hindi script, quotes and apostrophe, very long
- **Languages:** the 7 in `frontend/i18n.json`
- **Time-out failures use plain English names only.** The name's shape cannot change how a time-out behaves.

The app waits 60 seconds for a silent service. Do **not** shorten that. It is how the real app
behaves, and it is why this belongs in a night shift. Expect about 812 quick cases (roughly a second each) and
105 time-out cases (over a minute each), so about 2 hours for one full pass.

**The night in order:** full pass, then fixes, then a second full pass with the fixes in place.

## The fix loop
1. Triage groups leaks by cause and writes `brief.md`: what was found, where, how to repeat it,
   what must stay true. It must not suggest the code change.
2. Create a git worktree on branch `dyetest/<leak-id>` in the target.
3. Omega starts Tirion with the command in `docs/VERIFIED-FACTS.md`.
4. The Gatekeeper refuses the fix if the diff is empty, touches more than 6 files, removes or
   skips a test, or edits CI or Sonar settings. Then it checks, in order: leaking cases now
   clean, the target's own tests pass, every other quick case for that flow still clean.
5. Push the branch, open a **draft** pull request, wait for SonarQube's result **for that commit**.
6. If anything fails, send the reasons (including Sonar's issues) back to Tirion. Two retries,
   then mark it `needs-human` with the reason.
7. A decision about policy, such as how long to keep something, always goes to `needs-human`.

## Surviving a crash
- One Omega checkpoint file per job, written after every step.
- One line in `cases.jsonl` per finished case. On restart, listed cases are skipped.
- At most one case, the one in progress, is ever repeated.
- Before pushing or opening a pull request, check whether it already exists.
- `night` started again with the same `--name` continues that night. It never starts over.
- On start, stop any target app or stub left behind by the killed run, using saved process ids.

## The log
`runs/<night>/night-shift.log`, one line per event, UTC time first, written as it happens:
```
<time> pid=<n> [driver] job=<id> case=<n>/<total> clean 0.8s
<time> pid=<n> [night] RESUME job=<id> step=<step> cases already done=<n>
```
Add a `[night] alive` line each minute with cases done and jobs left. `verify-log` checks: times
only go forward, first to last is at least 6 hours, no gap over 3 minutes, and the counts match
`cases.jsonl`. After a restart the 6 hours count from the restart.

## Morning report
One HTML file that works offline. Someone with coffee should understand it in 30 seconds.
1. One sentence: how many places data leaked, how many are fixed and proven, how many need you.
2. **Your turn:** decisions only a person can make, first.
3. Each leak as a card: the fake person, where they turned up, the real excerpt, before and after, and the pull request link.
4. A grid of flows by failures, green or red, so the clean results count too.
5. **What I could not check**, in plain words.
6. Small print: start, end, cases, restarts, model cost if Tirion reported it.

Every number is read from saved files. The report must be able to say "nothing found".

## Commands
```
npm run night -- --name night-1 --targets boldidi,garmahat --hours 6.5
npm run plug-test            # starts a short night, kill -9 midway, restarts, checks nothing repeated
npm run report -- --name night-1
npm run verify-log -- --name night-1
npm run check                # types, lint, tests with coverage
```
The second pass runs on a local branch that combines the proven fixes. If two fixes clash, say so in
the report and test them separately. `--hours` is the least time to run: if both passes end early,
start another pass with different dye. Never sleep to use up time.

## Not in this version
Web dashboard, login, database, browser automation, merging, more than 3 targets.
