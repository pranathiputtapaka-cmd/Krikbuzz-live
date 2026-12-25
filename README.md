# Krikbuzz Live

A real-time, mobile-first cricket match centre with instant WebSocket fan-out, reconnect replay, AI ball commentary, over predictions, moderated fan chat, grounded "Ask the Match" Q&A, offline PWA scorecard support, and wicket push notifications.

## Architecture

- **Frontend**: React 19, Vite, Tailwind CSS v4, mobile-first responsive shell with a 5-tab thumb navigation bar on mobile and a 2-column broadcast match centre on desktop.
- **Backend**: Node.js + Express + `ws` WebSocket hub sharing port `3000`.
- **Persistence**: SQLite (`better-sqlite3` in WAL mode at `./data/krikbuzz.db`) storing users, matches, monotonically sequenced balls, unique over predictions, chat messages, and innings summaries.
- **Simulator**: Built-in ball-by-ball engine driving the always-live `demo` match (one delivery every 2.8 seconds, looping forever with strictly increasing `seq`).
- **AI**: Server-side `@google/genai` (`gemini-helium` via Interactions API) for non-blocking single-line ball commentary, chat abuse moderation, grounded Q&A, and 3-highlight innings summaries (G2).
- **Pub/Sub Bus (G1)**: In-memory event bus by default; set `REDIS_URL` (and install `redis`) to fan out events across multiple server instances via Redis pub/sub.

## Running & Testing

```bash
npm install
npm run dev          # Starts Express + WebSocket hub + Vite middleware on http://localhost:3000
npm test             # Unit tests for scoring, overs math, predictions, auth, rate limit, grounding
npm run test:contract # Live contract + 50-client WS fan-out + reconnect replay test (with server running)
npm run build        # Production frontend build
```

## API Contract

- `GET /api/health` → `{ "status": "ok" }`
- `POST /api/auth/signup` `{ email, password, name }` → `{ token, user }` (assigns `fan` role server-side)
- `POST /api/auth/login` `{ email, password }` → `{ token, user }`
- `POST /api/auth/claim-admin` — One-time admin account setup when `ADMIN_EMAIL`/`ADMIN_PASSWORD` env vars are unset
- `GET /api/matches` — List matches with live scoreboards
- `GET /api/matches/:id/balls?since=<seq>` → `{ balls: [...] }` strictly after `seq`
- `WS /ws?matchId=<id>&since=<seq>` — Streams missed balls in ascending `seq` order, then live `{ type: "ball", seq, ... }`
- `POST /api/matches/:id/predictions` `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`, locked when over begins, unique per fan/over)
- `GET /api/matches/:id/leaderboard` — Live ranking (10 pts exact, 3 pts adjacent)
- `POST /api/matches/:id/chat` `{ text }` — Rate limited (5 msgs / 10s -> HTTP 429) and AI moderated (abuse -> HTTP 422)
- `POST /api/matches/:id/ask` `{ question }` → `{ answer, refused, grounded, sources }`
- `POST /api/matches/:id/simulate` — Admin only (401 unauthenticated, 403 fan)

## Walkthrough Notes

### 1. How a reconnecting fan gets every missed ball in order
Each delivery persisted in SQLite receives a strictly increasing integer `seq` unique per match (`UNIQUE (match_id, seq)`). The client tracks `lastSeq` in a ref and connects to `/ws?matchId=<id>&since=<lastSeq>`. On upgrade, `MatchWebSocketHub` marks the socket as `replaying = true`, buffers any live broadcasts arriving during replay in a per-socket queue, reads every row with `seq > since ORDER BY seq ASC` from SQLite, flushes them, drains buffered events strictly where `event.seq > lastSentSeq`, and then switches the socket to direct live broadcast. The client also merges incoming balls idempotently by `seq`.

### 2. How the AI is prevented from inventing stats
`POST /api/matches/:id/ask` computes a compact factual JSON snapshot directly from stored delivery rows in SQLite (exact totals, batters, bowlers, extras, over breakdowns, leaders, and recent deliveries). Gemini is instructed to answer strictly from that JSON and set `refused: true` whenever the question cannot be answered from match data (e.g., career stats, weather, predictions). After generation, a deterministic numeric grounding checker (`verifyNumbersGrounded`) extracts every number from the answer and verifies it appears in the authoritative JSON snapshot before returning the answer.

### 3. What breaks first at 100,000 concurrent fans
1. **Single-process WebSocket fan-out & memory/file descriptors**: One Node.js event loop serializing JSON and pushing to 100k sockets saturates CPU and memory. Mitigate by horizontally scaling stateless WS gateway nodes behind a load balancer connected via Redis pub/sub (`server/pubsub.ts`, G1) and pre-serializing each ball JSON once per node (already done!).
2. **SQLite single-writer lock & replay storm**: A thundering herd reconnecting simultaneously after a brief outage sends thousands of `SELECT ... WHERE seq > ?` queries. Move primary storage to Postgres (with read replicas), cache the latest 200 balls per match in a Redis sorted set (`ZRANGEBYSCORE`), and add jittered exponential backoff on client reconnects.
3. **LLM rate limits & latency**: Generating commentary or moderation per request can saturate model quotas. Keep commentary completely off the live ball path (already async!), cache identical Q&A questions briefly, and front moderation with a fast deterministic filter.
