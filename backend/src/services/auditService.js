import pool from "../config/db.js";

// db can be the pool OR a transaction client, so the record can join a transaction
export async function writeAudit(
  db,
  { userId = null, action, entityType = null, entityId = null, details = {}, ip = null }
) {
  await db.query(
    `INSERT INTO audit_log (user_id, action, entity_type, entity_id, details, ip)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      userId,
      action,
      entityType,
      entityId === null ? null : String(entityId),
      JSON.stringify(details),
      ip,
    ]
  );
}

// For events outside a transaction: a logging problem must not break the request
export async function auditSafe(event) {
  try {
    await writeAudit(pool, event);
  } catch (err) {
    console.error("Audit log failed:", err.message);
  }
}