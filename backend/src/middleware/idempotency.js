import crypto from "crypto";
import redis from "../config/redis.js";

const KEY_FORMAT = /^[A-Za-z0-9_-]{8,100}$/;
const PROCESSING_SECONDS = 60; // a crashed request frees its key after this
const RESULT_SECONDS = 24 * 60 * 60; // saved answers are kept for one day

export async function idempotency(req, res, next) {
  const idemKey = req.get("Idempotency-Key");
  if (!idemKey) return next(); // optional for now

  if (!KEY_FORMAT.test(idemKey)) {
    return res.status(400).json({
      error: "Idempotency-Key must be 8-100 characters: letters, numbers, - or _",
    });
  }

  // A fingerprint of the request body, to catch a key reused for something else
  const fingerprint = crypto
    .createHash("sha256")
    .update(JSON.stringify(req.body ?? {}))
    .digest("hex");

  // Private to this user and this route
  const redisKey = `idem:${req.user.id}:${req.method}:${req.originalUrl}:${idemKey}`;

  // Try to claim the key. NX = only if nobody has it yet.
  const claimed = await redis.set(
    redisKey,
    JSON.stringify({ state: "processing", fingerprint }),
    "EX",
    PROCESSING_SECONDS,
    "NX"
  );

  if (claimed !== "OK") {
    // We have seen this key before
    const raw = await redis.get(redisKey);
    if (!raw) {
      return res.status(409).json({ error: "Please retry the request" });
    }

    const saved = JSON.parse(raw);
    if (saved.fingerprint !== fingerprint) {
      return res.status(422).json({
        error: "This Idempotency-Key was already used with a different request",
      });
    }
    if (saved.state === "processing") {
      return res.status(409).json({
        error: "A request with this Idempotency-Key is still being processed",
      });
    }

    // Finished before: send the SAME answer again, without running the code
    res.set("Idempotent-Replay", "true");
    return res.status(saved.status).json(saved.body);
  }

  // We own the key. Let the real handler run, and keep its answer if it succeeded.
  let finished = false;
  const sendJson = res.json.bind(res);

  res.json = (body) => {
    finished = true;
    const ok = res.statusCode >= 200 && res.statusCode < 300;
    const work = ok
      ? redis.set(
          redisKey,
          JSON.stringify({ state: "done", fingerprint, status: res.statusCode, body }),
          "EX",
          RESULT_SECONDS
        )
      : redis.del(redisKey); // a failure frees the key so the client can retry
    work.catch(() => {}).finally(() => sendJson(body));
    return res;
  };

  // If the connection ends without an answer, free the key
  res.on("close", () => {
    if (!finished) redis.del(redisKey).catch(() => {});
  });

  next();
}