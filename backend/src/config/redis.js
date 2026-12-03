import Redis from "ioredis";
import { env } from "./env.js";

const redis = new Redis(env.redisUrl, { maxRetriesPerRequest: 2 });

redis.on("error", (err) => {
  console.error("Redis error:", err.message);
});

export default redis;