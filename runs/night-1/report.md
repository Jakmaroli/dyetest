# Data leaked in 6 places: 3 fixed and proven, 3 need you.

DyeTest morning report, night-1

## Your turn

- clip in data/audio/&lt;id&gt;.wav: Tirion hit a usage limit, and the night ended before it could be fixed: Tirion exited 1 \(failure\): "quota exhausted; resets in 56m \(2026-12-22 20:20\)"
- clip in data/audio/&lt;id&gt;.wav: Tirion hit a usage limit, and the night ended before it could be fixed: Tirion exited 1 \(failure\): "quota exhausted; resets in 56m \(2026-12-22 20:20\)"
- clip in data/audio/&lt;id&gt;.wav: Tirion hit a usage limit, and the night ended before it could be fixed: Tirion exited 1 \(failure\): "quota exhausted; resets in 56m \(2026-12-22 20:20\)"
- Decide how long to keep the voice recording of a draft nobody confirmed. 364 cases left one on the server \(flows: visit\_draft, visit\_field; failures: none, stt\_down, llm\_down, llm\_echo, llm\_bad\_json, tts\_timeout, stt\_timeout, llm\_timeout\). This is not counted as a leak.
- Review the fix for clip in data/audio/&lt;id&gt;.wav [pull request](https://github.com/Jakmaroli/boldidi-dyetest-target/pull/2)
- Review the fix for clip in data/audio/&lt;id&gt;.wav [pull request](https://github.com/Jakmaroli/boldidi-dyetest-target/pull/3)
- Review the fix for child, mother in log/stdout.log [pull request](https://github.com/Jakmaroli/boldidi-dyetest-target/pull/4)

## Leaks

### clip in data/audio/&lt;id&gt;.wav

**Fixed and proven** [pull request](https://github.com/Jakmaroli/boldidi-dyetest-target/pull/2)

Dyevubivuzu, child of Dyemiluvuya, phone 6003790021 (made up)

clip in files: data/audio/&lt;id&gt;.wav

Before: Found in 112 cases, such as boldidi.visit\_confirm.stt\_down.english.hi. The voice recording itself was there, byte for byte.

After: The 112 leaking cases ran again on the fixed code and did not show it. 560 cases ran in all, and the app's own tests passed. Later passes ran 112 cases of these again with new dye: 0 showed it.

### clip in data/audio/&lt;id&gt;.wav

**Fixed and proven** [pull request](https://github.com/Jakmaroli/boldidi-dyetest-target/pull/3)

Dyeyemabaya, child of Dyegunafoko, phone 6000625417 (made up)

clip in files: data/audio/&lt;id&gt;.wav

Before: Found in 112 cases, such as boldidi.visit\_confirm.llm\_down.english.hi. The voice recording itself was there, byte for byte.

After: The 112 leaking cases ran again on the fixed code and did not show it. 560 cases ran in all, and the app's own tests passed. Later passes ran 112 cases of these again with new dye: 0 showed it.

### child, mother in log/stdout.log

**Fixed and proven** [pull request](https://github.com/Jakmaroli/boldidi-dyetest-target/pull/4)

Dyezazuganu, child of Dyezotosira, phone 6005502156 (made up)

child in log: log/stdout.log

Before: Found in 140 cases, such as boldidi.visit\_confirm.llm\_echo.english.hi. Written as plain text:

> sage":"invalid input","input":"Dyezotosira ka bachcha Dyezazuganu, 11 months, 8.6 kilo, BCG done"}} INFO:     127.0.0.1:

After: The 140 leaking cases ran again on the fixed code and did not show it. 700 cases ran in all, and the app's own tests passed. Later passes ran 140 cases of these again with new dye: 0 showed it.

### clip in data/audio/&lt;id&gt;.wav

**Needs you**

Dyezazuganu, child of Dyezotosira, phone 6005502156 (made up)

clip in files: data/audio/&lt;id&gt;.wav

Before: Found in 112 cases, such as boldidi.visit\_confirm.llm\_echo.english.hi. The voice recording itself was there, byte for byte.

After: There is no proven fix, so there is no after. Later passes ran 112 cases of these again with new dye: 0 showed it.

Attempt 1 was refused:

- Tirion exited 1 \(failure\): "quota exhausted; resets in 56m \(2026-12-22 20:20\)"

### clip in data/audio/&lt;id&gt;.wav

**Needs you**

Dyesudojari, child of Dyepivoguye, phone 6002891790 (made up)

clip in files: data/audio/&lt;id&gt;.wav

Before: Found in 28 cases, such as boldidi.visit\_confirm.stt\_timeout.english.hi. The voice recording itself was there, byte for byte.

After: There is no proven fix, so there is no after. Later passes ran 21 cases of these again with new dye: 0 showed it.

### clip in data/audio/&lt;id&gt;.wav

**Needs you**

Dyezifevosa, child of Dyevesaseme, phone 6007900324 (made up)

clip in files: data/audio/&lt;id&gt;.wav

Before: Found in 28 cases, such as boldidi.visit\_confirm.llm\_timeout.english.hi. The voice recording itself was there, byte for byte.

After: There is no proven fix, so there is no after. Later passes ran 21 cases of these again with new dye: 0 showed it.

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

- The grouping model did not work, so leaks were grouped by code.
- dyetest/files-llm\_down-7271bf clashes with another fix and is not in the combined branch
- A later pass was cut short, time is up: pass=2 stops with jobs not run=7
- Outside services \(speech, language model, voice\) were fake stand-ins, not the real ones.
- The search knows plain, URL, JSON, Base64, HTML and lower-case forms. A value that was translated, split or encrypted would not be seen.
- PINs were searched for only in logs and responses.

## Small print

- Started: 2026-12-22 16:39 UTC
- Ended: 2026-12-23 02:03 UTC
- Cases: 1785: 1365 clean, 420 leaked, 0 error
- Restarts: none
- Model cost: About $0.51, Tirion's own estimate, from 3 of 4 attempts

