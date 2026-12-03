import { Router } from "express";
import pool from "../config/db.js";
import { validate } from "../middleware/validate.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { createTurfSchema } from "../schemas/index.js";

const router = Router();

router.get("/", async (req, res) => {
  const result = await pool.query("SELECT * FROM turfs ORDER BY id");
  res.json(result.rows);
});

router.post(
  "/",
  requireAuth,
  requireRole("owner", "admin"),
  validate(createTurfSchema),
  async (req, res) => {
    const { name, location, price_per_hour } = req.body;
    const result = await pool.query(
      `INSERT INTO turfs (name, location, price_per_hour, owner_id)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [name, location, price_per_hour, req.user.id]
    );
    res.status(201).json(result.rows[0]);
  }
);

export default router;