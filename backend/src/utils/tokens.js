import crypto from "crypto";
import jwt from "jsonwebtoken";
import pool from "../config/db.js";
import { env } from "../config/env.js";

export function signAccessToken(user) {
  return jwt.sign({ sub: user.id, role: user.role }, env.jwtAccessSecret, {
    expiresIn: `${env.accessTokenMinutes}m`,
  });
}

export function signRefreshToken(user) {
  return jwt.sign(
    { sub: user.id, jti: crypto.randomUUID() },
    env.jwtRefreshSecret,
    { expiresIn: `${env.refreshTokenDays}d` }
  );
}

export function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function setAuthCookies(res, accessToken, refreshToken) {
  const base = {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  };
  res.cookie("access_token", accessToken, {
    ...base,
    maxAge: env.accessTokenMinutes * 60 * 1000,
  });
  res.cookie("refresh_token", refreshToken, {
    ...base,
    path: "/auth",
    maxAge: env.refreshTokenDays * 24 * 60 * 60 * 1000,
  });
}

export async function createSession(res, user) {
  const accessToken = signAccessToken(user);
  const refreshToken = signRefreshToken(user);
  const expiresAt = new Date(
    Date.now() + env.refreshTokenDays * 24 * 60 * 60 * 1000
  );

  await pool.query(
    "INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)",
    [user.id, hashToken(refreshToken), expiresAt]
  );

  setAuthCookies(res, accessToken, refreshToken);
}