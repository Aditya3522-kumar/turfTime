import { Router } from "express";
import pool from "../config/db.js";

const router = Router();

router.get("/", async (req, res) => {
  const result = await pool.query("SELECT * FROM turfs ORDER BY id");
  res.json(result.rows);
});

router.post("/", async (req, res) => {
  const { name, location, price_per_hour } = req.body;
  const result = await pool.query(
    "INSERT INTO turfs (name, location, price_per_hour) VALUES ($1, $2, $3) RETURNING *",
    [name, location, price_per_hour]
  );
  res.status(201).json(result.rows[0]);
});

export default router;