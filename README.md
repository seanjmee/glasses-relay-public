# glasses-relay

Sanitized standalone import of the Even Realities G2 glasses relay, v40. This tree is the source and the offline tests. It is not a deployment, and it does not change the live Fly app.

The process is a dependency-free Node 24 relay. It exposes an OpenAI-compatible `/v1/chat/completions` endpoint for Even AI custom agents. Answer order is unchanged: paging and "more", nudges, teammate-bot routing, instant actions, the local quick-answer cache (`POST /cache`), the direct OpenAI general-knowledge lane, then the bot webhook whose reply is posted back to `/reply/<id>`.

Preserved behavior:

- Cached answers, instant actions, and header-token auth (chat, reply, feed, admin).
- General questions go to OpenAI. Personal, fresh, action, and bot-named turns go to the webhook.
- A general follow-up within three minutes sends only prior general questions and answers (at most three). Every general turn is also mirrored into that bot's webhook history. A bot turn closes the general thread. Cache, account data, and other history are not sent on the general lane.
- One lens renderer: 36-column wrap, 8-line pages, safe symbols, and `say "more"` paging.

`RELEASE-v40.md` describes the general lane. Rollback inside this tree is `GENERAL_OFF=1`. That note also mentions `shim.js.bak-20261107-v39`, which was left out of this import on purpose. There is no backup shim here to restore.

## Run locally

Node 24 or newer:

```sh
npm start
```

`node shim.js` binds `127.0.0.1:18900` unless `SHIM_HOST` / `SHIM_PORT` are set. Loopback starts without tokens. `GET /health` returns `ok`.

```sh
curl -sS http://127.0.0.1:18900/health
```

## Configuration

Names only. Set secrets in the environment or a Fly secret store. Do not commit values. `.env.example` lists the names with the generic defaults commented out. `.gitignore` ignores `.env`.

Required when the bind address is not loopback (`start.sh` sets `SHIM_HOST=0.0.0.0`):

| Name | Use |
| --- | --- |
| `CHAT_TOKEN` | `/v1` |
| `REPLY_TOKEN` | `/reply` |
| `FEED_TOKEN` | `/cache` |
| `ADMIN_TOKEN` | `/log`, `/transcripts`, `/status` |
| `WEBHOOKS_JSON` | bot name to `{url, key, ...}` |

Missing any of the four tokens on a non-loopback bind refuses startup. `/health` stays open. Other unknown paths are 404.

Optional relay settings: `OPENAI_API_KEY` (router and general lane), `ROUTER_MODEL` (default `gpt-4o-mini`), `ROUTER_OFF`, `ROUTER_MS`, `ROUTER_URL`, `GENERAL_MODEL` (default `gpt-6.1-terra`), `GENERAL_EFFORT` (default `none`), `GENERAL_MS`, `GENERAL_OFF`, `GENERAL_URL`, `GENERAL_THREAD_MS`, `DEFAULT_BOT`, `WAIT_MS`, `PUB_WAIT_MS`, `FAIL_MS`, `ALLOW_CLIENTS`, `ALLOW_IPS`, `RETAIN_DAYS`, `REPLY_DIR`, `CACHE_FILE`, `STATE_FILE`, `LOG_FILE`, plus the cache staleness overrides at the top of `shim.js`.

Bot wake words in code are `fascinus`, `brosephus`, and `cicero`. Point those names at your own webhooks with `WEBHOOKS_JSON`.

### Personal settings that must be restored before a future deploy

Three values that used to be hardcoded were replaced with generic placeholders in this import. They are optional environment variables. Unset or blank keeps the safe default. This repository does not contain the originals, and nothing here can recover them. Put the real values back from your own notes before any future deploy. Until then, calendar filtering, the weather title, and work-reminder classification use the placeholders below.

| Variable | Default | Effect |
| --- | --- | --- |
| `CALENDAR_HIDE` | `action signals in examplesuite / examplecorp` | Case-insensitive event-title filter. Spaces around `/` are flexible. Matching events are omitted from cached calendar answers. |
| `WEATHER_HEADER` | `Springfield weather` | Title passed to the shared lens renderer (it uppercases the header). |
| `WORK_KEYWORD` | `acmeco` | Extra literal word that marks a parsed reminder as work (`Work:` title prefix). Reminder text is normalized to letters, digits, apostrophes, and spaces before the match, same as before. The rest of the work-word list is unchanged. |

## Fly and Docker

`fly.toml` is the sanitized Fly config. It still deploys **without** this Dockerfile: stock `node:24-slim`, `sh /app/start.sh`, and `[[files]]` copies of `shim.js` and `start.sh`. The app name in the file is the placeholder `your-glasses-relay`. Set your own app name before a deploy you choose to make. A volume named `glasses_data` mounts at `/data`. The public service is 18900, with TLS on 443 and HTTP on 80 redirecting to HTTPS. The Fly check is `GET /health` every 30s.

`start.sh` creates `/data/glasses`, then runs the shim on `0.0.0.0:18900`. That bind requires the four tokens above. This import does not set them, does not call `flyctl`, and does not change the live app.

`Dockerfile` is a normal image of that same runtime for a machine that is not using Fly's `[[files]]` injector. `fly.toml` does not reference it, so `flyctl deploy` keeps the stock-image path. The image contains only `shim.js` and `start.sh`. It does not contain tests, `oura_cache.py`, or secrets. Build and run it yourself only when you intend to; a container still exits until the four tokens are provided at runtime.

```sh
docker build -t glasses-relay .
docker run --rm -p 18900:18900 \
  -e CHAT_TOKEN -e REPLY_TOKEN -e FEED_TOKEN -e ADMIN_TOKEN \
  -e WEBHOOKS_JSON glasses-relay
```

## Oura helper (not deployed)

`oura_cache.py` is an optional cache feeder. It shells out to `~/.oura/oura.py` and prints steps and sleep JSON. The relay never starts it. The CLI is not in this repository. If the file is missing, the script still exits 0 and prints null fields. The offline suite includes that smoke check. Do not treat the helper as part of the Fly or Docker runtime, and do not add Oura credentials to this repo. The script's local day boundary is `America/New_York`, matching the relay clock.

## Tests

Nineteen offline files ship with the source. They use localhost fixtures and in-process fakes. `npm test` runs them one at a time and strips provider keys, webhook JSON, proxies, and the three personal overrides from the child environment so a shell cannot turn the suite into a live call.

```sh
npm test
```

GitHub Actions (`.github/workflows/offline.yml`) installs Node 24 and runs that same command. It does not call OpenAI or any webhook.

## What is intentionally absent

No `.env`, API keys, Fly token, Oura CLI, cache, state, logs, transcripts, or pre-v40 release notes. No Dockerfile was in the sanitized archive; the one added here only reproduces `start.sh` on `node:24-slim`.
