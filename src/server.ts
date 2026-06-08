import pino from "pino";
import Redis from "ioredis";
import express from "express";
import { WebSocketServer } from "ws";
import { createServer } from "node:http";
import { decodeScore, encodeScore } from "./score.js";

const logger = pino({ level: process.env.LOG_LEVEL ?? "info" });
const port = Number(process.env.PORT ?? 3000);
const KEY = process.env.LEADERBOARD_KEY ?? "leaderboard:current";
const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";
const SCORE_MODE = (process.env.SCORE_MODE ?? "greater_only") as "greater_only" | "overwrite";

const redis = new Redis(REDIS_URL);

const app = express();
app.use(express.json());

app.get("/health", (_req, res) => res.json({ status: "ok", service: "leaderboard" }));

app.post("/scores", async (req, res) => {
  const { playerId, score } = req.body as { playerId: string; score: number };
  if (typeof playerId !== "string" || typeof score !== "number") {
    res.status(400).json({ error: "playerId:string + score:number required" });
    return;
  }
  const encoded = encodeScore(score);
  if (SCORE_MODE === "greater_only") {
    await redis.zadd(KEY, "GT", encoded, playerId);
  } else {
    await redis.zadd(KEY, encoded, playerId);
  }
  res.json({ playerId, score });
});

app.get("/top", async (req, res) => {
  const limit = Math.min(Number(req.query.limit ?? 10), 100);
  const raw = await redis.zrevrange(KEY, 0, limit - 1, "WITHSCORES");
  const out: Array<{ rank: number; playerId: string; score: number }> = [];
  for (let i = 0; i < raw.length; i += 2) {
    const playerId = raw[i] as string;
    const stored = Number(raw[i + 1]);
    out.push({ rank: i / 2 + 1, playerId, score: decodeScore(stored).gameScore });
  }
  res.json({ leaderboard: KEY, entries: out });
});

app.get("/me", async (req, res) => {
  const playerId = String(req.query.playerId ?? "");
  if (!playerId) {
    res.status(400).json({ error: "playerId required" });
    return;
  }
  const [rank, stored, total] = await Promise.all([
    redis.zrevrank(KEY, playerId),
    redis.zscore(KEY, playerId),
    redis.zcard(KEY),
  ]);
  if (rank === null || stored === null) {
    res.status(404).json({ error: "not_ranked" });
    return;
  }
  res.json({
    playerId,
    rank: rank + 1,
    score: decodeScore(Number(stored)).gameScore,
    percentile: total > 0 ? Math.round(((total - rank) / total) * 100) : null,
  });
});

const http = createServer(app);
// Attach a WS server to the HTTP listener; real-time rank-change pushes
// (subscribe to RANK_CHANGE_CHANNEL) wire up in the next pass.
const wss = new WebSocketServer({ server: http, path: "/ws" });
wss.on("connection", () => logger.debug("ws connected"));

http.listen(port, () => logger.info({ port, key: KEY }, "leaderboard listening"));
