import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import pool from "../config/db.js";
import { env } from "../config/env.js";
import { validate } from "../middleware/validate.js";
import { registerSchema, loginSchema } from "../schemas/index.js";
import { createSession, hashToken } from "../utils/tokens.js";
import { requireAuth } from "../middleware/auth.js";

const router = Router();

// Used when the email doesn't exist, so a wrong email takes as long as a wrong password
const DUMMY_HASH = bcrypt.hashSync("dummy-password", 12);

router.post("/register", validate(registerSchema), async (req, res) => {
  const { name, email, password, role } = req.body;
  const passwordHash = await bcrypt.hash(password, 12);

  const result = await pool.query(
    `INSERT INTO users (name, email, password_hash, role)
     VALUES ($1, $2, $3, $4)
     RETURNING id, name, email, role, created_at`,
    [name, email, passwordHash, role]
  );

  const user = result.rows[0];
  await createSession(res, user);
  res.status(201).json(user);
});

router.post("/login", validate(loginSchema), async (req, res) => {
  const { email, password } = req.body;

  const result = await pool.query(
    "SELECT id, name, email, role, password_hash FROM users WHERE email = $1",
    [email]
  );
  const user = result.rows[0];

  const ok = await bcrypt.compare(password, user?.password_hash || DUMMY_HASH);
  if (!user || !user.password_hash || !ok) {
    return res.status(401).json({ error: "Invalid email or password" });
  }

  await createSession(res, user);
  res.json({ id: user.id, name: user.name, email: user.email, role: user.role });
});

router.post("/refresh", async (req, res) => {
  const token = req.cookies.refresh_token;
  if (!token) {
    return res.status(401).json({ error: "No refresh token" });
  }

  try {
    jwt.verify(token, env.jwtRefreshSecret);
  } catch {
    return res.status(401).json({ error: "Invalid refresh token" });
  }

  const found = await pool.query(
    "SELECT id, user_id, revoked_at FROM refresh_tokens WHERE token_hash = $1",
    [hashToken(token)]
  );
  const row = found.rows[0];
  if (!row) {
    return res.status(401).json({ error: "Invalid refresh token" });
  }

  // An already-used token came back: treat it as stolen and cancel everything
  if (row.revoked_at) {
    await pool.query(
      "UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL",
      [row.user_id]
    );
    return res
      .status(401)
      .json({ error: "Refresh token was already used. Please log in again" });
  }

  // Cancel the old token. This only succeeds for ONE request, even if two arrive together
  const revoked = await pool.query(
    "UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1 AND revoked_at IS NULL",
    [row.id]
  );
  if (revoked.rowCount === 0) {
    return res.status(401).json({ error: "Invalid refresh token" });
  }

  const userResult = await pool.query(
    "SELECT id, name, email, role FROM users WHERE id = $1",
    [row.user_id]
  );
  const user = userResult.rows[0];
  if (!user) {
    return res.status(401).json({ error: "Invalid refresh token" });
  }

  await createSession(res, user);
  res.json(user);
});

router.post("/logout", async (req, res) => {
  const token = req.cookies.refresh_token;
  if (token) {
    await pool.query(
      "UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL",
      [hashToken(token)]
    );
  }

  res.clearCookie("access_token");
  res.clearCookie("refresh_token", { path: "/auth" });
  res.status(204).end();
});

router.get("/me", requireAuth, async (req, res) => {
  const result = await pool.query(
    "SELECT id, name, email, role FROM users WHERE id = $1",
    [req.user.id]
  );
  if (!result.rows[0]) {
    return res.status(401).json({ error: "Login required" });
  }
  res.json(result.rows[0]);
});

export default router;