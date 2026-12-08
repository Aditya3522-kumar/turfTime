import { Router } from "express";
import pool from "../config/db.js";
import { validate } from "../middleware/validate.js";
import { requireAuth } from "../middleware/auth.js";
import { createBookingSchema } from "../schemas/index.js";
import { createBooking } from "../services/bookingService.js";
import { assertNoHeldByOthers } from "../services/holdService.js";
import { idempotency } from "../middleware/idempotency.js";

const router = Router();

router.get("/", requireAuth, async (req, res) => {
  const { turf_id } = req.query;
  const { id, role } = req.user;

  const params = [];
  const where = [];

  if (role === "player") {
    params.push(id);
    where.push(`b.user_id = $${params.length}`);
  }
  if (role === "owner") {
    params.push(id);
    where.push(`(t.owner_id = $${params.length} OR b.user_id = $${params.length})`);
  }
  if (turf_id) {
    params.push(turf_id);
    where.push(`b.turf_id = $${params.length}`);
  }

  const sql = `
    SELECT b.*
    FROM bookings b
    JOIN turfs t ON t.id = b.turf_id
    ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ORDER BY b.start_time`;

  const result = await pool.query(sql, params);
  res.json(result.rows);
});

router.post("/", requireAuth, idempotency,validate(createBookingSchema), async (req, res) => {
  const { turf_id, start_time, end_time } = req.body;

  await assertNoHeldByOthers({
    turfId: turf_id,
    userId: req.user.id,
    startTime: start_time,
    endTime: end_time,
  });

  const booking = await createBooking({
    turfId: turf_id,
    userId: req.user.id,
    startTime: start_time,
    endTime: end_time,
  });
  res.status(201).json(booking);
});

export default router;