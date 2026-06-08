# Benchmarks — High-Performance Leaderboard

## Methodology

- Single Redis, single API instance
- Pre-populate with 1M players (random scores)
- `autocannon`, 100 connections, 60s

## Results

| Endpoint | RPS | p50 | p99 |
|---|---|---|---|
| `POST /scores` | _TBD_ | _TBD_ | _TBD_ |
| `GET /top?limit=100` | _TBD_ | _TBD_ | _TBD_ |
| `GET /me` | _TBD_ | _TBD_ | _TBD_ |
| `GET /around?k=10` | _TBD_ | _TBD_ | _TBD_ |
