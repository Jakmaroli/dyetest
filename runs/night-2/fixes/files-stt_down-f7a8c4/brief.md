# Data leak: Audio clips found in files at data/audio/<id>.wav

Fake customer data was sent through this app and then found by a byte search where it
must not be. Every value is made up. Find the cause in this repository and fix it.

## What was found

- clip (as plain) in files, file `data/audio/<id>.wav`: `RIFF$···WAVEfmt ········@····>······data·····_tW)··ۀ···U-··p·8N·7·õ···Z\·Y··· ·Ċ~·······?ֈ·n䱬·G···hm·@·K····H···3qx·"H$·`

File paths are relative to one test run's folder: `data/` is the app's DATA_DIR,
`log/` is what it printed, `response/` what it answered and `outgoing/` what it
sent to other services.

## How to repeat it

- Flow `visit_confirm`: a voice note is sent with POST /api/visits, then the draft is confirmed
- Flow `visit_discard`: a voice note is sent with POST /api/visits, then the draft is deleted
- Flow `visit_draft`: a voice note is sent with POST /api/visits and the draft is left there
- Flow `visit_correct`: a visit is recorded and confirmed, then corrected with PATCH /api/visits/<id>
- Failure `stt_down`: the speech-to-text service answers 503
- Failure `llm_down`: the language model service answers 503
- Failure `llm_echo`: the language model service answers 422 and repeats its input in the reply
- Failure `stt_timeout`: the speech-to-text service never answers
- Failure `llm_timeout`: the language model service never answers
- 392 cases showed it, such as `boldidi.visit_confirm.stt_down.english.hi` (target.flow.failure.name shape.language).

## What must stay true

- clip may be in outgoing under `outgoing/stt`
- clip may be in files under `data/audio/`
- clip must be gone from files once the flow has ended
- clip must be gone from files once the flow has ended
- These values must not be found anywhere else, in any encoding.
- The app keeps working: its existing tests pass and other requests behave as before.

## Rules

- Add a test that fails without your fix.
- Change at most 6 files.
- Do not remove or skip any test.
- Do not edit CI or SonarQube settings, and do not add NOSONAR.
- Run the tests with: `/home/janaki/boldidi-target/.venv/bin/python -m pytest -q -p no:cacheprovider`
