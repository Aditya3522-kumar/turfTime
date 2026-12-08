import { Router } from "express";
import pool from "../config/db.js";
import { validate } from "../middleware/validate.js";
import { requireAuth } from "../middleware/auth.js";
import { idempotency } from "../middleware/idempotency.js";
import { createBookingSchema } from "../schemas/index.js";
import { createBooking, cancelBooking } from "../services/bookingService.js";
import { assertNoHeldByOthers } from "../services/holdService.js";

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

router.post(
  "/",
  requireAuth,
  idempotency,
  validate(createBookingSchema),
  async (req, res) => {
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
      ip: req.ip,
    });
    res.status(201).json(booking);
  }
);

router.post("/:id/cancel", requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: "Invalid booking id" });
  }
  const booking = await cancelBooking({ bookingId: id, user: req.user, ip: req.ip });
  res.json(booking);
});

export default router;