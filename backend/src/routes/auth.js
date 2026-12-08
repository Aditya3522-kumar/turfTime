import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import pool from "../config/db.js";
import { env } from "../config/env.js";
import { validate } from "../middleware/validate.js";
import { requireAuth } from "../middleware/auth.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { registerSchema, loginSchema } from "../schemas/index.js";
import { createSession, hashToken } from "../utils/tokens.js";
import { auditSafe } from "../services/auditService.js";

const router = Router();

// Used when the email doesn't exist, so a wrong email takes as long as a wrong password
const DUMMY_HASH = bcrypt.hashSync("dummy-password", 12);

const registerLimit = rateLimit({ name: "register", windowSeconds: 3600, max: 20 });
const loginIpLimit = rateLimit({ name: "login-ip", windowSeconds: 900, max: 30 });
// Per account: stops someone guessing ONE password list from many IPs
const loginEmailLimit = rateLimit({
  name: "login-email",
  windowSeconds: 900,
  max: 5,
  keyFn: (req) => String(req.body?.email ?? "").trim().toLowerCase().slice(0, 100),
});

router.post("/register", registerLimit, validate(registerSchema), async (req, res) => {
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
  await auditSafe({
    userId: user.id,
    action: "auth.register",
    entityType: "user",
    entityId: user.id,
    details: { role },
    ip: req.ip,
  });
  res.status(201).json(user);
});

router.post(
  "/login",
  loginIpLimit,
  loginEmailLimit,
  validate(loginSchema),
  async (req, res) => {
    const { email, password } = req.body;

    const result = await pool.query(
      "SELECT id, name, email, role, password_hash FROM users WHERE email = $1",
      [email]
    );
    const user = result.rows[0];

    const ok = await bcrypt.compare(password, user?.password_hash || DUMMY_HASH);
    if (!user || !user.password_hash || !ok) {
      await auditSafe({
        userId: user?.id ?? null,
        action: "auth.login_failed",
        details: { email },
        ip: req.ip,
      });
      return res.status(401).json({ error: "Invalid email or password" });
    }

    await createSession(res, user);
    await auditSafe({
      userId: user.id,
      action: "auth.login",
      entityType: "user",
      entityId: user.id,
      ip: req.ip,
    });
    res.json({ id: user.id, name: user.name, email: user.email, role: user.role });
  }
);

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
    await auditSafe({
      userId: row.user_id,
      action: "auth.refresh_reuse_detected",
      entityType: "user",
      entityId: row.user_id,
      ip: req.ip,
    });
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