import pool from "../config/db.js";
import { AppError } from "../utils/AppError.js";

// VERSION 2: transaction + row lock on the turf
export async function createBooking({ turfId, userId, startTime, endTime }) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // Lock this turf's row. Other bookings for the SAME turf wait here
    // until we COMMIT or ROLLBACK. Other turfs are not affected.
    const turf = await client.query(
            "SELECT id FROM turfs WHERE id = $1",
      [turfId]
    );
    if (turf.rowCount === 0) {
      throw new AppError(404, "Turf not found");
    }

    const overlap = await client.query(
      `SELECT 1 FROM bookings
       WHERE turf_id = $1
         AND status <> 'CANCELLED'
         AND start_time < $3
         AND end_time > $2
       LIMIT 1`,
      [turfId, startTime, endTime]
    );
    if (overlap.rowCount > 0) {
      throw new AppError(409, "This time slot is already booked");
    }

    const result = await client.query(
      `INSERT INTO bookings (turf_id, user_id, start_time, end_time)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [turfId, userId, startTime, endTime]
    );

    await client.query("COMMIT");
    return result.rows[0];
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}