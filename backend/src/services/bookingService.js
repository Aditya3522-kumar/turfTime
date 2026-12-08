import pool from "../config/db.js";
import { AppError } from "../utils/AppError.js";
import { writeAudit } from "./auditService.js";

export async function createBooking({
  turfId,
  userId,
  startTime,
  endTime,
  ip = null,
  via = "direct",
}) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // Lock this turf's row. Other bookings for the SAME turf wait here
    // until we COMMIT or ROLLBACK. Other turfs are not affected.
    const turf = await client.query(
      "SELECT id FROM turfs WHERE id = $1 FOR UPDATE",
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
    const booking = result.rows[0];

    // Same transaction: no booking without its audit record
    await writeAudit(client, {
      userId,
      action: "booking.created",
      entityType: "booking",
      entityId: booking.id,
      details: { turfId, startTime, endTime, via },
      ip,
    });

    await client.query("COMMIT");
    return booking;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// Soft delete: the row stays (history!), and the slot becomes free again
export async function cancelBooking({ bookingId, user, ip = null }) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const found = await client.query(
      `SELECT b.*, t.owner_id
       FROM bookings b
       JOIN turfs t ON t.id = b.turf_id
       WHERE b.id = $1
       FOR UPDATE OF b`,
      [bookingId]
    );
    const row = found.rows[0];

    // Who may cancel: admin, the person who booked, or the turf's owner.
    // Anyone else gets 404, so they can't even tell whether the id exists.
    const allowed =
      row &&
      (user.role === "admin" || row.user_id === user.id || row.owner_id === user.id);
    if (!allowed) {
      throw new AppError(404, "Booking not found");
    }

    if (row.status === "CANCELLED") {
      await client.query("COMMIT");
      const { owner_id, ...booking } = row;
      return booking;
    }

    const updated = await client.query(
      "UPDATE bookings SET status = 'CANCELLED' WHERE id = $1 RETURNING *",
      [bookingId]
    );

    await writeAudit(client, {
      userId: user.id,
      action: "booking.cancelled",
      entityType: "booking",
      entityId: bookingId,
      details: { turfId: row.turf_id, cancelledByRole: user.role },
      ip,
    });

    await client.query("COMMIT");
    return updated.rows[0];
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}