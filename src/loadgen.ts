import pino from "pino";
import Redis from "ioredis";
import { encodeScore } from "./score.js";

const logger = pino({ level: process.env.LOG_LEVEL ?? "info" });
const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379");
const KEY = process.env.LEADERBOARD_KEY ?? "leaderboard:current";

async function main(): Promise<void> {
  logger.info({ key: KEY }, "loadgen started; submitting random scores");
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const playerId = `p${Math.floor(Math.random() * 10000)}`;
    const score = Math.floor(Math.random() * 100000);
    await redis.zadd(KEY, "GT", encodeScore(score), playerId);
    await new Promise((r) => setTimeout(r, 50));
  }
}

void main();
