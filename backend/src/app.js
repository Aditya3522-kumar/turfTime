import express from "express";
import pool from "./config/db.js";
import turfsRouter from "./routes/turfs.js";
import usersRouter from "./routes/users.js";
import bookingsRouter from "./routes/bookings.js";
import { notFound, errorHandler } from "./middleware/errorHandler.js";

const app = express();
app.use(express.json());

app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

app.get("/health/db", async (req, res) => {
  const result = await pool.query("SELECT NOW() AS time");
  res.json({ status: "ok", time: result.rows[0].time });
});

app.use("/turfs", turfsRouter);
app.use("/users", usersRouter);
app.use("/bookings", bookingsRouter);

app.use(notFound);
app.use(errorHandler);

export default app;