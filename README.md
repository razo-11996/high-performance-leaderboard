# High-Performance Leaderboard

A gaming-grade leaderboard service: O(log N) score updates and rank lookups
backed by Redis sorted sets, paginated top-N, "around me" queries, real-time
rank-change pushes over WebSocket, and seasonal leaderboards via key
versioning.

## Problem statement

Naïve leaderboard implementations (sort an array, `SELECT ... ORDER BY score
LIMIT N`) collapse beyond ~100k players because every score update or rank
query becomes O(N log N) or worse. A real leaderboard needs:

- O(log N) score insertion and rank lookup
- Constant-time top-N retrieval
- Stable ranking under ties (deterministic tiebreaker)
- Real-time push when a player's rank changes
- Time-bucketed boards (daily, weekly, all-time, per-season) without
  duplicating writes

## Architecture

```mermaid
flowchart LR
    Client -->|POST /scores| API
    API -->|ZADD GT/CH| RS[(Redis sorted set: leaderboard:current)]
    API -->|publish rank changes| RP[(Redis pub/sub)]
    RP --> WS[WS server]
    WS --> Client
    Client -->|GET /top, /me, /around| API
    API -->|ZREVRANGE / ZRANK| RS
    Cron[Rotation cron] -->|RENAME current -> daily:YYYY-MM-DD| RS
```

The hot data structure is a single Redis sorted set per leaderboard:
- **member** = `playerId`
- **score** = encoded score (see "Ties")

All read APIs map to one Redis command. Top-N is `ZREVRANGE 0 N-1`.
"Around me" is `ZRANK + ZRANGE [rank-k, rank+k]`. Score updates are `ZADD GT`
(only set if greater than current) — one round-trip, atomic.

## Features

- `POST /scores` `{ playerId, score }` — submit a new score
- `GET /top?limit=N` — top N players with rank + score
- `GET /me?playerId=...` — your rank, score, and percentile
- `GET /around?playerId=...&k=10` — N players above and below you
- `GET /page?cursor=...&limit=N` — cursor-paginated leaderboard view
- **Real-time pushes:** `WS /ws` notifies when subscribed player's rank changes
- **Seasons:** key namespacing (`leaderboard:s12`) — multiple seasons coexist
- **Time-bucketed boards:** rotate daily/weekly via `RENAME`
- **Deterministic ties:** encoded score includes timestamp for stable rank
- Metrics: writes/sec, reads/sec, p99 ZADD/ZRANGE latency

## Tradeoffs

| Decision | Chosen | Alternative | Why |
|---|---|---|---|
| Data structure | Redis ZSET (skiplist) | Postgres ORDER BY, ES | O(log N) ops, native rank/range queries |
| Tie-breaking | `score = base * 1e10 + (Date.now() % 1e10)` | secondary sort field | One score per ZADD; no secondary index needed |
| Score update semantics | `ZADD GT` (only-if-greater) | unconditional `ZADD` | Common for "high score" boards; configurable to overwrite |
| Push transport | WebSocket | SSE, polling | Bidirectional + low overhead |
| Seasons | Namespaced keys + cron rotation | Same key + time-based zsets | Simpler; rotation is a single Redis command |

## Ties (the part most implementations get wrong)

If 1000 players all hit score `5000`, naïve ordering is undefined and rank
queries can flicker between requests. We encode the score as:

```
storedScore = (gameScore * 1e10) + (1e10 - 1 - (Date.now() / 1000))
```

This makes the score primary, and earlier achievement a tiebreaker (earlier
wins). Decoding is `Math.floor(storedScore / 1e10)`. JavaScript numbers are
safe for `gameScore <= 9e6` here; for bigger spaces use BigInt scoring
(Redis sorted set supports doubles up to `2^53` precision).

## Scaling considerations

- **Throughput:** a single Redis can sustain ~80k ZADDs/sec at p99 < 1ms.
  Past that, shard by leaderboard id (each season → its own Redis).
- **Memory:** sorted set is ~64 bytes/member + key overhead. 10M players ≈ 640 MB.
- **Reads dominate:** ZREVRANGE for top-100 is a few μs in Redis; almost
  always fronted by an in-process LRU (5s TTL) to absorb dashboard traffic.
- **Hot leaderboard:** a viral game can swamp one Redis. Pre-sharding by
  geography / cohort lets you compose virtual global rankings via merging
  the top-K of each shard.

## Benchmarks

See [`docs/benchmarks.md`](./docs/benchmarks.md).

| Operation | p50 | p99 | Throughput |
|---|---|---|---|
| Score update (`ZADD GT`) | _TBD_ | _TBD_ | _TBD_ |
| Top-100 (`ZREVRANGE`) | _TBD_ | _TBD_ | _TBD_ |
| My rank (`ZREVRANK`) | _TBD_ | _TBD_ | _TBD_ |

## Running locally

```bash
cp .env.example .env
docker compose up --build
```

Boots: `redis`, `api` (HTTP + WS on `:3000`), and a load-generator that
publishes scores so the leaderboard is alive when you open the UI.

```bash
# Submit a score
curl -X POST http://localhost:3000/scores \
  -H 'content-type: application/json' \
  -d '{"playerId":"alice","score":12345}'

# Top 10
curl http://localhost:3000/top?limit=10

# Around alice
curl 'http://localhost:3000/around?playerId=alice&k=5'
```

## Implementation checklist

- [x] Scaffold + docker-compose
- [x] Express + TS server, `/health`
- [ ] Tie-encoded score helpers
- [ ] `POST /scores` with `ZADD GT`
- [ ] `GET /top`, `/me`, `/around`, `/page`
- [ ] Pub/sub of rank changes from the writer
- [ ] WebSocket subscriptions per playerId
- [ ] Rotation cron (daily / weekly / seasonal)
- [ ] In-process LRU for hot read paths
- [ ] Prometheus `/metrics`

## License

MIT — see [`LICENSE`](./LICENSE).
