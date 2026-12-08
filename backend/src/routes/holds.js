import { Router } from "express";
import { validate } from "../middleware/validate.js";
import { requireAuth } from "../middleware/auth.js";
import { idempotency } from "../middleware/idempotency.js";
import { createBookingSchema } from "../schemas/index.js";
import {
  createHold,
  confirmHold,
  releaseHold,
} from "../services/holdService.js";

const router = Router();

// A hold has the same fields as a booking: turf_id, start_time, end_time
router.post("/", requireAuth, validate(createBookingSchema), async (req, res) => {
  const { turf_id, start_time, end_time } = req.body;
  const hold = await createHold({
    turfId: turf_id,
    userId: req.user.id,
    startTime: start_time,
    endTime: end_time,
  });
  res.status(201).json(hold);
});

router.post("/:id/confirm", requireAuth, idempotency,async (req, res) => {
    const booking = await confirmHold({
    holdId: req.params.id,
    userId: req.user.id,
    ip: req.ip,
  });
  res.status(201).json(booking);
});

router.delete("/:id", requireAuth, async (req, res) => {
  await releaseHold({ holdId: req.params.id, userId: req.user.id });
  res.status(204).end();
});

export default router;