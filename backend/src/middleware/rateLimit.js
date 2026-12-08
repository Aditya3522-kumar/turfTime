import redis from "../config/redis.js";

// Count and set the expiry in ONE step inside Redis, so a crash can't leave a counter that never expires
const SCRIPT = `
local count = redis.call("INCR", KEYS[1])
if count == 1 then
  redis.call("EXPIRE", KEYS[1], ARGV[1])
end
local ttl = redis.call("TTL", KEYS[1])
return { count, ttl }`;

export function rateLimit({ name, windowSeconds, max, keyFn }) {
  return async (req, res, next) => {
    try {
      const who = keyFn ? keyFn(req) : req.ip;
      const key = `rl:${name}:${who}`;
      const [count, ttl] = await redis.eval(SCRIPT, 1, key, windowSeconds);

      res.set("RateLimit-Limit", String(max));
      res.set("RateLimit-Remaining", String(Math.max(0, max - count)));

      if (count > max) {
        res.set("Retry-After", String(ttl > 0 ? ttl : windowSeconds));
        return res
          .status(429)
          .json({ error: "Too many requests, please try again later" });
      }
    } catch (err) {
      // If Redis is down we let the request through ("fail open") instead of blocking everyone
      console.error("Rate limiter error:", err.message);
    }
    next();
  };
}