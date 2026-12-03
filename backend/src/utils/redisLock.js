import crypto from "crypto";
import redis from "../config/redis.js";
import { AppError } from "./AppError.js";

// Delete the lock only if it still holds MY token (atomic, done inside Redis)
const RELEASE_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function withLock(name, fn, { ttlMs = 5000, waitMs = 3000 } = {}) {
  const key = `lock:${name}`;
  const token = crypto.randomUUID();
  const deadline = Date.now() + waitMs;

  // Try to take the lock. NX = only if nobody has it. PX = auto-expire.
  while (true) {
    const got = await redis.set(key, token, "PX", ttlMs, "NX");
    if (got === "OK") break;
    if (Date.now() > deadline) {
      throw new AppError(503, "Server is busy, please try again");
    }
    await sleep(25 + Math.random() * 25);
  }

  try {
    return await fn();
  } finally {
    await redis.eval(RELEASE_SCRIPT, 1, key, token);
  }
}