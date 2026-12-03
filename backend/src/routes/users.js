import { Router } from "express";
import pool from "../config/db.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

const router = Router();

router.get("/", requireAuth, requireRole("admin"), async (req, res) => {
  const result = await pool.query(
    "SELECT id, name, email, role, created_at FROM users ORDER BY id"
  );
  res.json(result.rows);
});

export default router;