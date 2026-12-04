# v40 general lane (trial) — 2026-11-07
- Non-personal world-knowledge questions -> OpenAI chat completions (GENERAL_MODEL default gpt-6.1-terra, GENERAL_EFFORT default none, 8s cap, JSON head/lines). gpt-6.1-sol needs GENERAL_EFFORT=low (~1.5-2.1s).
- Order unchanged: more/paging -> nudges -> teammate -> actions -> cache fast path -> GENERAL -> router+webhook.
- Local classifier (isGeneral): needs question cue; bot if first-person/you, personal domains (calendar, inbox, oura, budget...), fresh-sensitive (today/latest/news/price/weather/score...), pronoun follow-ups, bot names, actions/reminders.
- No webhook in parallel for general (no duplicate replies). UNSURE/HTTP error/timeout -> normal bot path once.
- Only the question text is sent; no cache, history, or account data.
- Rendering: genLens -> lens() -> shared paginate (markdown/preamble strip, safe symbols, 36-col wrap, more paging, topic 'general').
- Rollback: `flyctl secrets set GENERAL_OFF=1` (instant disable) or restore shim.js.bak-20261107-v39 and `flyctl deploy`.
- Tests: v40.test.js (51) + full suite.
- General thread: follow-ups within 3 min (non-personal) carry <=3 prior general Q/A only; every general Q/A is mirrored into the bot's webhook history so connected follow-ups keep context; any bot turn closes the thread.
