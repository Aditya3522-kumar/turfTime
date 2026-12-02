import { Router } from "express";
import pool from "../config/db.js";
import { validate } from "../middleware/validate.js";
import { createUserSchema } from "../schemas/index.js";

const router = Router();

router.get("/", async (req, res) => {
  const result = await pool.query(
    "SELECT id, name, email, created_at FROM users ORDER BY id"
  );
  res.json(result.rows);
});

router.post("/", validate(createUserSchema), async (req, res) => {
  const { name, email } = req.body;
  const result = await pool.query(
    "INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id, name, email, created_at",
    [name, email]
  );
  res.status(201).json(result.rows[0]);
});

export default router;