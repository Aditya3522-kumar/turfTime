import { AppError } from "../utils/AppError.js";

export function notFound(req, res) {
  res.status(404).json({ error: "Route not found" });
}

export function errorHandler(err, req, res, next) {
  // Errors we throw on purpose, like "slot already booked"
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: err.message });
  }

  // Broken JSON sent by the client
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ error: "Invalid JSON body" });
  }

  // Body bigger than our limit
  if (err.type === "entity.too.large") {
    return res.status(413).json({ error: "Request body too large" });
  }

  // PostgreSQL errors, recognised by their error code
  if (err.code === "23P01") {
    return res.status(409).json({ error: "This time slot is already booked" });
  }
  if (err.code === "23503") {
    return res
      .status(400)
      .json({ error: "turf_id or user_id does not exist" });
  }
  if (err.code === "23505") {
    return res.status(409).json({ error: "This record already exists" });
  }
  if (err.code === "22P02") {
    return res.status(400).json({ error: "Invalid value in request" });
  }

  // Anything else is our bug: log the details, hide them from the user
  console.error(err);
  res.status(500).json({ error: "Something went wrong" });
}