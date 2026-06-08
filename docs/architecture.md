# Architecture — High-Performance Leaderboard

## Why Redis sorted sets

A Redis sorted set is a skiplist + hash combo. Key properties for leaderboards:

| Operation | Big-O | Redis command |
|---|---|---|
| Insert / update score | O(log N) | `ZADD` |
| Get rank by member | O(log N) | `ZREVRANK` |
| Get top K | O(log N + K) | `ZREVRANGE 0 K-1` |
| Members in score range | O(log N + K) | `ZRANGEBYSCORE` |
| Cardinality | O(1) | `ZCARD` |

For 10M members, `ZADD` p99 < 1 ms on commodity hardware.

## Score encoding for ties

A leaderboard with one number score has two problems:

1. Multiple players with the same score have undefined order.
2. UX suffers if rank flickers because Redis returned them in different orders
   on consecutive reads.

We fix both by encoding **(gameScore, timestamp)** into a single Redis score:

```
storedScore = gameScore * 1e10 + (1e10 - 1 - epochSeconds)
```

This means:

- Higher gameScore always sorts first.
- At equal gameScore, the one achieved *earlier* sorts higher.
- Total ordering is deterministic.

`gameScore` is bounded above by `2^53 / 1e10 ≈ 9e6`. For larger spaces use
two ZSETs (primary score + secondary timestamp) and merge in code, or use
the integer compaction tricks Riot describes for their League leaderboards.

## "Around me" query

```ts
const myRank = await redis.zrevrank(KEY, playerId);
const start  = Math.max(0, myRank - k);
const end    = myRank + k;
const slice  = await redis.zrevrange(KEY, start, end, "WITHSCORES");
```

Two round-trips. Could collapse to one with Lua if needed.

## Real-time rank-change pushes

The score writer publishes on `RANK_CHANGE_CHANNEL` after each `ZADD`:

```json
{ "playerId": "p123", "oldRank": 42, "newRank": 10, "score": 12345 }
```

The WS server subscribes; for each pushed message it looks up local
subscribers (by `playerId`) and forwards. Same fan-out pattern as the
realtime-betting-odds project — the two systems share an architectural shape.

Computing `oldRank` requires reading the rank *before* `ZADD`. We do this
in a Lua script atomically so concurrent updates don't race:

```lua
-- KEYS[1] = leaderboard key
-- ARGV[1] = playerId, ARGV[2] = newScore
local old = redis.call('ZREVRANK', KEYS[1], ARGV[1])
redis.call('ZADD', KEYS[1], 'GT', ARGV[2], ARGV[1])
local new = redis.call('ZREVRANK', KEYS[1], ARGV[1])
return {old, new}
```

## Seasons / rotations

A "season" is just a different ZSET key: `leaderboard:s12`.

A rotation cron (or external scheduler) flips the active key at the right
time. For *daily* rotation we use `RENAME leaderboard:current leaderboard:2026-06-09`
which is O(1) and atomic.

For *aggregated* leaderboards (all-time = sum of all daily boards), Redis
`ZUNIONSTORE` builds a derived ZSET from N source ZSETs in one command.

## Why not Postgres ORDER BY?

For 10k players, Postgres is fine. Past ~100k:
- Index scans get expensive.
- Concurrent updaters block each other on the same index page.
- Top-N + my-rank needs two queries minimum.

Redis ZSET wins on raw operation latency and offers exactly the primitives
this domain needs.
