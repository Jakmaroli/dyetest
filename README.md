# DyeTest

[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=Jakmaroli_dyetest&metric=alert_status)](https://sonarcloud.io/project/overview?id=Jakmaroli_dyetest)

**[Watch the demo (2 min 32 s)](https://youtu.be/Bx_F-fA3Xho)**

**Fake customers go in at night. By morning you know where their data leaked.**

![The morning report](docs/report.png)

Plumbers pour dye into a drain to find a leak. DyeTest does the same with personal data. It puts
fake people through your app, breaks things on purpose, then searches the logs, files, responses
and outgoing calls for their names, phone numbers and voice recordings. Tirion fixes each leak.
The same steps then run again to prove the data is gone.

The first app it tested was my own, [Bol Didi](https://github.com/Jakmaroli/boldidi-dyetest-target),
where health workers record child visits by voice. All 122 of its tests passed. A child's voice
recording was still left on the server whenever the speech or language service failed.

## The nights
| Run | Cases | Places leaking | Fixed and proven | Needs a person | Total time | Longest stretch without a pause | Restarts |
|---|---|---|---|---|---|---|---|
| `night-2` | 2,674 | 2 | 2 | 0 | 6 h 30 min | 3 h 49 min | 0 |
| `night-1` | 1,785 | 6 | 3 | 3 | 9 h 24 min, 5 h 32 min of it asleep | 3 h 48 min | 0 |

In `night-2`, 420 of the first 917 cases leaked. Tirion fixed both causes on the first try
([#5](https://github.com/Jakmaroli/boldidi-dyetest-target/pull/5),
[#6](https://github.com/Jakmaroli/boldidi-dyetest-target/pull/6)). The other 1,757 cases then ran
on the fixed code with new fake people, and none leaked.

**What went wrong, from the logs.** Nobody touched the agents during `night-2`, but the laptop
paused twice, for 18 and 11 minutes (04:11 to 04:29 and 04:48 to 04:59 UTC). A case that normally
takes 61 seconds shows 1,091. The run carried on by itself both times, with the same process. Without the pauses, it was
working for 6 hours 3 minutes in all, but not in one unbroken stretch. Our
own check allows 3 minutes of silence, so `npm run verify-log -- --name night-2` **fails**, and we
left both the check and the log as they are.

`night-1` stopped for five and a half hours when the laptop went to sleep. Before that, Tirion
fixed three leaks, hit its usage limit and paused as designed. The grouping model's reply was cut
off, so one cause was split into several leaks and two of the fixes clashed. After that night, the
grouping model got retries and a better fallback, and `night-2` grouped the same six into two.

Logs: [`night-2`](runs/night-2/night-shift.log), [`night-1`](runs/night-1/night-shift.log).
Reports: [`night-2`](runs/night-2/report.md), [`night-1`](runs/night-1/report.md).

## Why you can trust it
- A leak is an exact match of a fake value, byte for byte. No model decides what counts.
- A fix counts only if the leaking cases come back clean, the app's own tests pass, and SonarQube
  passes that exact commit.
- A fix that skips tests, adds `NOSONAR`, or edits CI is refused.
- Nothing is merged. You get draft pull requests.

## The crew
Omega runs the night. Tirion is the only part that changes code.

| Role | Kind | Does |
|---|---|---|
| Planner | code | Lists the jobs, quick ones first and slow time-outs last |
| Driver | code, as Omega workflows | Starts a fresh app, plants the dye, runs the steps |
| Detective | code | Searches every place for every form of the dye |
| Triage | AI agent on Omega | Groups leaks that share one cause |
| Fixer | **Tirion**, started by Omega | Fixes one leak in its own git worktree and adds a test |
| Gatekeeper | code + SonarQube | Runs the cases again, then the app's tests, then the quality gate |
| Reporter | code | Writes the morning report from saved files |

If the gate refuses a fix, its reasons, including SonarQube's new issues, go back to Tirion. It
gets two more tries. After that, the leak goes to a person.

## Pull the plug yourself
```bash
npm run plug-test
```
It starts a short night, stops it with `kill -9`, starts it again, and checks that no finished
case ran twice. You can also do it by hand: start a night, kill it, and run the same command again.

## Run it
You need Node 22.18 or newer, Python 3, git, the [GitHub CLI](https://cli.github.com) (signed in) and Tirion (signed in).
Finding leaks and the plug test need neither Tirion nor GitHub.

```bash
# The app to test
git clone https://github.com/Jakmaroli/boldidi-dyetest-target
cd boldidi-dyetest-target && python3 -m venv .venv
.venv/bin/pip install -r backend/requirements.txt pytest
cd ..

# DyeTest
git clone https://github.com/Jakmaroli/dyetest && cd dyetest
npm ci --ignore-scripts
echo "BOLDIDI_DIR=$(cd ../boldidi-dyetest-target && pwd)" > .env
npm run check
npm run plug-test
```

A full night that also fixes what it finds, and opens pull requests on the repository named in
`targets/boldidi/target.yaml`:
```bash
npm run night -- --name my-night --targets boldidi --hours 6.5
npm run report -- --name my-night
npm run verify-log -- --name my-night
```
Add `--no-fix` to only look for leaks. Set `TRIAGE_MODEL` and `GEMINI_API_KEY` in `.env` for the
Triage agent. Without them, leaks are grouped by plain rules.

## What we knew before the first night
While choosing the idea, a small throwaway probe on Bol Didi showed that a voice recording stayed
on the server when the speech service failed, that the service's error text was written to the
log, and that unconfirmed drafts keep their recording. The test copy was left at the older commit.
These findings are not given to the crew, but the list of failures to try was written after the
probe.

## Limits
- It tests only the steps and failures we wrote for an app. A new app needs its own folder in `targets/`.
- The speech, language and voice services are stand-ins, not the real ones.
- It finds plain, URL, JSON, Base64, HTML and lower-case forms. Data that was translated, split
  or encrypted would be missed.
- One app has been tested so far.
- How long an unconfirmed draft should keep its recording is a decision for a person. The report
  asks. It does not guess.

## AI tools used
- **Tirion** (main tool, running Claude Sonnet 5.6): wrote the code in this repo, and fixes leaks each night.
- **Claude** (claude.ai): brainstorming, checking existing entries, the spec, the prompts, the
  resume pattern in `docs/VERIFIED-FACTS.md`, the early probe, code reviews, help running it,
  this README, the video script and the video editing.
- **Gemini 3.5 Flash-Lite**: the model behind the Triage agent.

## Licence
MIT
