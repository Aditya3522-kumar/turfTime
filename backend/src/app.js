import express from "express";
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";
import pool from "./config/db.js";
import { env } from "./config/env.js";
import { rateLimit } from "./middleware/rateLimit.js";
import authRouter from "./routes/auth.js";
import turfsRouter from "./routes/turfs.js";
import usersRouter from "./routes/users.js";
import bookingsRouter from "./routes/bookings.js";
import holdsRouter from "./routes/holds.js";
import { notFound, errorHandler } from "./middleware/errorHandler.js";

const app = express();

// Safe browser headers (nosniff, no X-Powered-By, and more)
app.use(helmet());

// Only our own frontend may call the API from a browser, with cookies
app.use(
  cors({
    origin: (origin, callback) =>
      callback(null, !origin || origin === env.frontendOrigin),
    credentials: true,
  })
);

// Refuse huge bodies
app.use(express.json({ limit: "100kb" }));
app.use(cookieParser());

// Health checks are not rate limited (monitors call them often)
app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

app.get("/health/db", async (req, res) => {
  const result = await pool.query("SELECT NOW() AS time");
  res.json({ status: "ok", time: result.rows[0].time });
});

// General limit: 300 requests per minute per IP
app.use(rateLimit({ name: "global", windowSeconds: 60, max: 300 }));

app.use("/auth", authRouter);
app.use("/turfs", turfsRouter);
app.use("/users", usersRouter);
app.use("/bookings", bookingsRouter);
app.use("/holds", holdsRouter);

app.use(notFound);
app.use(errorHandler);

export default app;