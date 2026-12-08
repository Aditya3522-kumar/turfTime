import crypto from "crypto";
import pool from "../config/db.js";
import redis from "../config/redis.js";
import { env } from "../config/env.js";
import { AppError } from "../utils/AppError.js";
import { withLock } from "../utils/redisLock.js";
import { createBooking } from "./bookingService.js";

const lockFn = withLock;

const setKey = (turfId) => `holds:turf:${turfId}`;
const holdKey = (holdId) => `hold:${holdId}`;

// The short description stored in the per-turf sorted set
const member = (h) =>
  JSON.stringify({
    holdId: h.holdId,
    userId: h.userId,
    startMs: h.startMs,
    endMs: h.endMs,
  });

const overlaps = (aStart, aEnd, bStart, bEnd) => aStart < bEnd && bStart < aEnd;

async function activeHolds(turfId) {
  // Forget holds whose expiry time has passed, then read the rest
  await redis.zremrangebyscore(setKey(turfId), "-inf", Date.now());
  const items = await redis.zrange(setKey(turfId), 0, -1);
  return items.map((item) => JSON.parse(item));
}

async function removeHold(hold) {
  await redis.del(holdKey(hold.holdId));
  await redis.zrem(setKey(hold.turfId), member(hold));
}

export async function createHold({ turfId, userId, startTime, endTime }) {
  const startMs = new Date(startTime).getTime();
  const endMs = new Date(endTime).getTime();

  // One at a time per turf: "check overlaps, then save" must not interleave
  return lockFn(`turf:${turfId}`, async () => {
    const turf = await pool.query("SELECT 1 FROM turfs WHERE id = $1", [turfId]);
    if (turf.rowCount === 0) {
      throw new AppError(404, "Turf not found");
    }

    const booked = await pool.query(
      `SELECT 1 FROM bookings
       WHERE turf_id = $1 AND status <> 'CANCELLED'
         AND start_time < $3 AND end_time > $2
       LIMIT 1`,
      [turfId, startTime, endTime]
    );
    if (booked.rowCount > 0) {
      throw new AppError(409, "This time slot is already booked");
    }

    const holds = await activeHolds(turfId);
    if (holds.some((h) => overlaps(startMs, endMs, h.startMs, h.endMs))) {
      throw new AppError(409, "This time slot is currently held by someone else");
    }

    const holdId = crypto.randomUUID();
    const ttlMs = env.holdSeconds * 1000;
    const expiresAtMs = Date.now() + ttlMs;
    const hold = { holdId, turfId, userId, startTime, endTime, startMs, endMs };

    await redis.set(holdKey(holdId), JSON.stringify(hold), "PX", ttlMs);
    await redis.zadd(setKey(turfId), expiresAtMs, member(hold));

    return { hold_id: holdId, expires_at: new Date(expiresAtMs).toISOString() };
  });
}

export async function confirmHold({ holdId, userId, ip }) {
  const raw = await redis.get(holdKey(holdId));
  if (!raw) {
    throw new AppError(410, "Hold expired or not found");
  }
  const hold = JSON.parse(raw);
  if (hold.userId !== userId) {
    throw new AppError(403, "This hold belongs to someone else");
  }

  // Phase 3 code: transaction + row lock + exclusion constraint
  const booking = await createBooking({
    turfId: hold.turfId,
    userId,
    startTime: hold.startTime,
    endTime: hold.endTime,
    ip,
    via: "hold",
  });

  await removeHold(hold);
  return booking;
}

export async function releaseHold({ holdId, userId }) {
  const raw = await redis.get(holdKey(holdId));
  if (!raw) return; // already gone: releasing twice is fine
  const hold = JSON.parse(raw);
  if (hold.userId !== userId) {
    throw new AppError(403, "This hold belongs to someone else");
  }
  await removeHold(hold);
}

// Used by direct bookings: someone else's hold must block them
export async function assertNoHeldByOthers({ turfId, userId, startTime, endTime }) {
  const startMs = new Date(startTime).getTime();
  const endMs = new Date(endTime).getTime();
  const holds = await activeHolds(turfId);
  const blocked = holds.some(
    (h) => h.userId !== userId && overlaps(startMs, endMs, h.startMs, h.endMs)
  );
  if (blocked) {
    throw new AppError(409, "This time slot is currently held by someone else");
  }
}