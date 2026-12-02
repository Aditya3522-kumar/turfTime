import { Router } from "express";
import pool from "../config/db.js";
import { validate } from "../middleware/validate.js";
import { createBookingSchema } from "../schemas/index.js";

const router = Router();

router.get("/", async (req, res) => {
  const { turf_id } = req.query;

  const result = turf_id
    ? await pool.query(
        "SELECT * FROM bookings WHERE turf_id = $1 ORDER BY start_time",
        [turf_id]
      )
    : await pool.query("SELECT * FROM bookings ORDER BY start_time");

  res.json(result.rows);
});

router.post("/", validate(createBookingSchema), async (req, res) => {
  const { turf_id, user_id, start_time, end_time } = req.body;
  const result = await pool.query(
    `INSERT INTO bookings (turf_id, user_id, start_time, end_time)
     VALUES ($1, $2, $3, $4) RETURNING *`,
    [turf_id, user_id, start_time, end_time]
  );
  res.status(201).json(result.rows[0]);
});

export default router;