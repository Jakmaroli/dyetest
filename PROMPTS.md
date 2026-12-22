# Prompts for Tirion, in order

Open `tirion` in the repo and paste one prompt at a time. After each one, run the check yourself,
then commit. Do not move on while a check fails: paste the error back to Tirion instead.

Record your screen for a minute during prompts 4 and 5. The video must show Tirion working.

---
## 1. Skeleton
```
Read AGENTS.md, SPEC.md and docs/VERIFIED-FACTS.md fully before writing anything.
Task: set up the project only.
- package.json (type module, Node >=22.18), tsconfig (strict), eslint, vitest with v8 coverage writing coverage/lcov.info
- scripts: check, test, night, plug-test, report, verify-log (the last four may say "not built yet" and exit 1)
- src/core/types.ts with the shapes from SPEC.md
- src/core/files.ts (write to a temp name then rename), src/core/log.ts and src/core/ledger.ts (append one JSON line, read back, ignore a half-written last line), each with tests
- .gitignore (.env, node_modules, coverage, work/), .env.example, MIT LICENSE
- .github/workflows/ci.yml: npm ci, npm run check, then a SonarQube Cloud scan using SONAR_TOKEN
- sonar-project.properties using coverage/lcov.info. Do not exclude any source file.
Finish with npm run check passing.
```
**Check:** `npm run check` passes. Push it, and SonarQube Cloud shows the project.

---
## 2. The dye and the search
```
Task: src/core/dye.ts and src/core/detect.ts exactly as "The search" and "Data shapes" in SPEC.md.
Write the tests first. They must show the search finds dye in every form and every place,
including Hindi names, Base64 at all three alignments, and inside binary files, and that it
stays quiet for a different case's dye. Add a test for the PIN rule and the "must be gone" rule.
Stream or read files as bytes. Do not decode binary files as text.
```
**Check:** break one form in `detect.ts` on purpose. A test must fail. Undo it.

---
## 3. Drive Bol Didi
```
Task: src/drive/* and targets/boldidi/* from "First target: Bol Didi" in SPEC.md.
The target's code is at the path in BOLDIDI_DIR (.env). Never edit it in this task.
- stub.ts: one local server standing in for speech-to-text, the language model and text-to-speech, with a mode per failure. A time-out mode accepts the request and never answers.
- app.ts: start on a free port with a fresh folder per case, wait until ready, capture stdout and stderr, stop it cleanly, and always clean up.
- flows.ts: the nine flows.
- a temporary script, scripts/one-case.ts <caseId>, that runs one case and prints its CaseResult.
Read the target's own code to get requests right. Report what the search finds. Do not judge or fix it.
```
**Check:** run `boldidi.visit_confirm.none.english.en` and one with `llm_down`. Look in the case folder and confirm the result yourself.

---
## 4. The Omega night, and pulling the plug
```
Task: src/crew/plan.ts, src/crew/job.ts, and the night, plug-test and verify-log commands.
- One Omega workflow per job, using the resume pattern in docs/VERIFIED-FACTS.md. Steps: prepare, drive, detect, record.
- Follow "Surviving a crash" and "The log" in SPEC.md exactly.
- Quick jobs first, time-out jobs last. Support --name, --targets, --hours and --only <jobId>.
- plug-test: start a real short night in a child process, wait until at least 5 cases are saved, kill -9 it, start it again, then print a table: cases before the kill, cases skipped after, cases run after, repeated (must be 0 or 1). Exit 1 if any finished case ran twice.
Test verify-log against logs with a gap, with time going backwards and with wrong counts.
```
**Check:** `npm run plug-test` passes 3 times in a row. Then do it by hand with Ctrl+C and `kill -9`.

---
## 5. Triage and Tirion as the fixer
```
Task: src/crew/triage.ts and src/crew/fix.ts from "The fix loop", steps 1 to 4.
- Triage is an Omega agent with structured output. Model from TRIAGE_MODEL. It gets the hits and the flow names, never the whole repo. Use the plain grouping if the call fails or the reply is invalid.
- The fixer uses Omega's SubagentSupervisor, FileSubagentSessionStore, createShellSubagentProfile and LocalSandbox to run the exact Tirion command in docs/VERIFIED-FACTS.md inside a git worktree.
- Pass only the environment Tirion needs. Never pass SONAR_TOKEN or a GitHub token to it.
- Save brief.md, tirion-result.json and diff.patch for every attempt.
- The local gate from step 4, with a test for each reason to refuse.
Use a fake "tirion" script in tests. Then do one real run on one leak and show me the diff.
```
**Check:** read the real diff yourself. Would you accept it?

---
## 6. SonarQube as the judge
```
Task: src/crew/gate.ts, steps 5 to 7 of "The fix loop".
- Push the branch and open a draft pull request with gh, only if they do not exist yet.
- Wait for SonarQube's analysis of that exact commit. An older result is not a pass. Give up after 15 minutes and mark needs-human.
- When the gate fails, fetch the new issues and send them to Tirion as the next attempt's brief.
- Tests with a fake Sonar server: pass, fail then pass, old commit, never arrives.
Then run it once for real.
```
**Check:** a draft pull request exists on the target with a SonarQube result on it.

---
## 7. The morning report
```
Task: src/crew/report.ts and the report command, from "Morning report" in SPEC.md.
One HTML file, no outside links or fonts, readable on a phone, light and dark.
Calm and plain, like a note a careful night nurse leaves for the day team. No gradients, no emoji, no stock dashboard cards.
Every number comes from saved files. Test it with: leaks fixed, one needing a person, nothing found, and an unfinished night.
```
**Check:** show it to someone who does not know the project. Can they say what happened in 30 seconds?

---
## 8. Second target, then rehearse
```
Task: add targets/garmahat for the app at GARMAHAT_DIR. Start it with "python backend/local_server.py --port <port>". It keeps data in memory, so there is no database place.
Plant a donor name, donor phone, home phone and address. Read backend/src/app.py for the routes and which fields it says are private.
Use the same core and crew code. If the core needs a change to support it, make that change general, not special to one app.
```
**Check:** `npm run night -- --name rehearsal --hours 0.3`, then `report` and the numbers in `verify-log`. Fix everything you find **before** the real night.

---
## If Tirion gets stuck
```
Stop. Explain in 5 lines what fails, what you tried, and the smallest change that could work. Do not write code yet.
```
