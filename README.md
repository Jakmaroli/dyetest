# DyeTest

**Fake customers go in at night. By morning you know where their data leaked.**

<!-- One real screenshot of the morning report here. -->

Plumbers pour dye into a drain to find a leak. DyeTest does the same with personal data. It puts
fake people through your app, breaks things on purpose, then searches the logs, files, responses
and outgoing calls for their names, phone numbers and voice clips. Tirion fixes each leak. The
same steps then run again to prove the data is gone.

## Last night
<!-- Fill in from runs/<night>/report.md. Real numbers only. -->
| Cases run | Places leaking | Fixed and proven | Needs a person | Hours | Restarts |
|---|---|---|---|---|---|
| | | | | | |

## Why you can trust it
- A leak is an exact match of a fake value. No model decides what counts.
- A fix counts only if the same case comes back clean, the app's own tests pass, and SonarQube passes that exact commit.
- Nothing is merged. You get draft pull requests.

## The crew
<!-- Copy the table from SPEC.md. Correct anything that changed. -->

## Run it
<!-- Exact commands, tested from a fresh clone. -->

## Pull the plug yourself
```bash
npm run plug-test
```
Or start a night, `kill -9` it after a few cases, and run the same command again.

## What we knew before the first night
While choosing the idea, a small throwaway probe on Bol Didi (my own app) showed that a voice clip
stayed on the server when the speech service failed, that the service's error text was written to
the log, and that unconfirmed drafts keep their clip. The live app was fixed for the first two. The
test copy was left at the older commit. These findings are not given to the crew, but the list of failures to try was written after
the probe.

## Limits
<!-- Be honest. For example: tests only the flows we wrote, outside services are stand-ins. -->

## AI tools used
- **Tirion** (main tool): wrote the code in this repo, and fixes leaks each night. Model: <!-- name -->
- **Claude** (claude.ai): brainstorming, checking existing entries, the spec, the prompts in `PROMPTS.md`, the tested resume pattern in `docs/VERIFIED-FACTS.md`, and the early probe above
- <!-- Add anything else you use -->

## Licence
MIT
