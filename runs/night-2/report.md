# Data leaked in 2 places: 2 fixed and proven, 0 need you.

DyeTest morning report, night-2

## Your turn

- Decide how long to keep the voice recording of a draft nobody confirmed. 560 cases left one on the server \(flows: visit\_draft, visit\_field; failures: none, stt\_down, llm\_down, llm\_echo, llm\_bad\_json, tts\_timeout, stt\_timeout, llm\_timeout\). This is not counted as a leak.
- Review the fix for Audio clips found in files at data/audio/&lt;id&gt;.wav [pull request](https://github.com/Jakmaroli/boldidi-dyetest-target/pull/5)
- Review the fix for Child and mother details found in log at log/stdout.log [pull request](https://github.com/Jakmaroli/boldidi-dyetest-target/pull/6)

## Leaks

### Audio clips found in files at data/audio/&lt;id&gt;.wav

**Fixed and proven** [pull request](https://github.com/Jakmaroli/boldidi-dyetest-target/pull/5)

Dyevubivuzu, child of Dyemiluvuya, phone 6003790021 (made up)

clip in files: data/audio/&lt;id&gt;.wav

Before: Found in 392 cases, such as boldidi.visit\_confirm.stt\_down.english.hi. The voice recording itself was there, byte for byte.

After: The 392 leaking cases ran again on the fixed code and did not show it. 616 cases ran in all, and the app's own tests passed. Later passes ran 749 cases of these again with new dye: 0 showed it.

### Child and mother details found in log at log/stdout.log

**Fixed and proven** [pull request](https://github.com/Jakmaroli/boldidi-dyetest-target/pull/6)

Dyezazuganu, child of Dyezotosira, phone 6005502156 (made up)

child in log: log/stdout.log

Before: Found in 140 cases, such as boldidi.visit\_confirm.llm\_echo.english.hi. Written as plain text:

> sage":"invalid input","input":"Dyezotosira ka bachcha Dyezazuganu, 11 months, 8.6 kilo, BCG done"}} INFO:     127.0.0.1:

After: The 140 leaking cases ran again on the fixed code and did not show it. 700 cases ran in all, and the app's own tests passed. Later passes ran 280 cases of these again with new dye: 0 showed it.

## Flows by failures

boldidi

| flow / failure | none | stt\_down | llm\_down | llm\_echo | llm\_bad\_json | stt\_timeout | llm\_timeout | tts\_timeout |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| signup | clean | – | – | – | – | – | – | – |
| login\_wrong\_pin | clean | – | – | – | – | – | – | – |
| visit\_confirm | clean | 28 leaked | 28 leaked | 28 leaked | clean | 7 leaked | 7 leaked | clean |
| visit\_discard | clean | 28 leaked | 28 leaked | 28 leaked | clean | 7 leaked | 7 leaked | clean |
| visit\_draft | clean | 28 leaked | 28 leaked | 28 leaked | clean | 7 leaked | 7 leaked | clean |
| visit\_field | clean | clean | clean | 28 leaked | clean | clean | clean | clean |
| visit\_correct | clean | 28 leaked | 28 leaked | 28 leaked | clean | 7 leaked | 7 leaked | clean |
| export\_register | clean | – | – | – | – | – | – | – |
| supervisor\_team | clean | – | – | – | – | – | – | – |

## What I could not check

- A later pass was cut short, time is up: pass=3 stops with jobs not run=11
- Outside services \(speech, language model, voice\) were fake stand-ins, not the real ones.
- The search knows plain, URL, JSON, Base64, HTML and lower-case forms. A value that was translated, split or encrypted would not be seen.
- PINs were searched for only in logs and responses.

## Small print

- Started: 2026-12-23 02:18 UTC
- Ended: 2026-12-23 08:48 UTC
- Cases: 2674: 2254 clean, 420 leaked, 0 error
- Restarts: none
- Model cost: About $0.40, Tirion's own estimate, from 2 of 2 attempts

