# Data leak: Child and mother details found in log at log/stdout.log

Fake customer data was sent through this app and then found by a byte search where it
must not be. Every value is made up. Find the cause in this repository and fix it.

## What was found

- child (as start) in log, file `log/stdout.log`: `ri nunajunu gasipipe tubesoti petayose ka bachcha Dyekedojeku baneyige zetatela refovumu bogilise geregide zuguzaka puyo`
- mother (as start) in log, file `log/stdout.log`: ` 422 {"error":{"message":"invalid input","input":"Dyeteredoma suzelata roneviro lilezezi papegabe rurivepi perudoju mije`

File paths are relative to one test run's folder: `data/` is the app's DATA_DIR,
`log/` is what it printed, `response/` what it answered and `outgoing/` what it
sent to other services.

## How to repeat it

- Flow `visit_confirm`: a voice note is sent with POST /api/visits, then the draft is confirmed
- Flow `visit_discard`: a voice note is sent with POST /api/visits, then the draft is deleted
- Flow `visit_draft`: a voice note is sent with POST /api/visits and the draft is left there
- Flow `visit_field`: after a draft, one field is spoken again with POST /api/visits/<id>/field
- Flow `visit_correct`: a visit is recorded and confirmed, then corrected with PATCH /api/visits/<id>
- Failure `llm_echo`: the language model service answers 422 and repeats its input in the reply
- 140 cases showed it, such as `boldidi.visit_confirm.llm_echo.english.hi` (target.flow.failure.name shape.language).

## What must stay true

- child may be in database
- mother may be in database
- child may be in response
- mother may be in response
- child may be in outgoing under `outgoing/llm`
- mother may be in outgoing under `outgoing/llm`
- child may be in outgoing under `outgoing/tts`
- mother may be in outgoing under `outgoing/tts`
- These values must not be found anywhere else, in any encoding.
- The app keeps working: its existing tests pass and other requests behave as before.

## Rules

- Add a test that fails without your fix.
- Change at most 6 files.
- Do not remove or skip any test.
- Do not edit CI or SonarQube settings, and do not add NOSONAR.
- Run the tests with: `/home/janaki/boldidi-target/.venv/bin/python -m pytest -q -p no:cacheprovider`
