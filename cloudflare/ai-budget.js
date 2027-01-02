/**
 * Atomic, fail-closed monthly AI budget ledger for Cloudflare D1.
 * All money values are integer micro-USD (1 USD = 1,000,000 units).
 * This module makes no network requests and never invokes an AI provider.
 */
const MAX_SAFE_MICROUSD = Number.MAX_SAFE_INTEGER;

function validPositiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0 && value <= MAX_SAFE_MICROUSD;
}
function validMonthKey(value) {
  return typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}
function validId(value) {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{8,100}$/.test(value);
}

/** Creates/updates the configured monthly ceiling without resetting usage. */
export async function configureMonthlyBudget(DB, monthKey, budgetMicroUsd, now) {
  if (!validMonthKey(monthKey) || !Number.isSafeInteger(budgetMicroUsd) || budgetMicroUsd < 0 ||
      budgetMicroUsd > MAX_SAFE_MICROUSD || typeof now !== "string") {
    throw new TypeError("Invalid monthly budget configuration.");
  }
  const result = await DB.prepare(`
    INSERT INTO ai_budget_months (month_key, budget_microusd, reserved_microusd, spent_microusd, updated_at)
    VALUES (?, ?, 0, 0, ?)
    ON CONFLICT(month_key) DO UPDATE SET
      budget_microusd = excluded.budget_microusd,
      updated_at = excluded.updated_at
    WHERE excluded.budget_microusd >= ai_budget_months.reserved_microusd + ai_budget_months.spent_microusd
  `).bind(monthKey, budgetMicroUsd, now).run();
  if (!(result.meta?.changes > 0)) {
    throw new Error("Budget cannot be lowered below already reserved plus spent usage.");
  }
  return { monthKey, budgetMicroUsd };
}

/** Atomically reserves a maximum cost before a provider request. */
export async function reserveAiBudget(DB, { reservationId, monthKey, amountMicroUsd, now }) {
  if (!validId(reservationId) || !validMonthKey(monthKey) || !validPositiveInteger(amountMicroUsd) ||
      typeof now !== "string") throw new TypeError("Invalid AI budget reservation.");
  const results = await DB.batch([
    DB.prepare(`
      UPDATE ai_budget_months
      SET reserved_microusd = reserved_microusd + ?, updated_at = ?
      WHERE month_key = ?
        AND reserved_microusd + spent_microusd + ? <= budget_microusd
    `).bind(amountMicroUsd, now, monthKey, amountMicroUsd),
    DB.prepare(`
      INSERT INTO ai_budget_reservations
        (reservation_id, month_key, amount_microusd, status, created_at)
      SELECT ?, ?, ?, 'reserved', ?
      WHERE EXISTS (
        SELECT 1 FROM ai_budget_months
        WHERE month_key = ? AND reserved_microusd >= ?
      ) AND changes() = 1
    `).bind(reservationId, monthKey, amountMicroUsd, now, monthKey, amountMicroUsd)
  ]);
  if (!(results?.[0]?.meta?.changes > 0) || !(results?.[1]?.meta?.changes > 0)) {
    throw new Error("AI monthly budget exhausted or reservation unavailable; request blocked.");
  }
  return { reservationId, monthKey, reservedMicroUsd: amountMicroUsd };
}

/** Releases a reservation after a failed/aborted provider request. */
export async function releaseAiBudget(DB, { reservationId, now }) {
  if (!validId(reservationId) || typeof now !== "string") throw new TypeError("Invalid AI budget release.");
  const results = await DB.batch([
    DB.prepare(`
      UPDATE ai_budget_months
      SET reserved_microusd = reserved_microusd - (
        SELECT amount_microusd FROM ai_budget_reservations
        WHERE reservation_id = ? AND status = 'reserved' AND month_key = ai_budget_months.month_key
      ), updated_at = ?
      WHERE EXISTS (
        SELECT 1 FROM ai_budget_reservations
        WHERE reservation_id = ? AND status = 'reserved' AND month_key = ai_budget_months.month_key
      )
    `).bind(reservationId, now, reservationId),
    DB.prepare(`
      UPDATE ai_budget_reservations SET status = 'released', settled_at = ?
      WHERE reservation_id = ? AND status = 'reserved' AND changes() = 1
    `).bind(now, reservationId)
  ]);
  if (!(results?.[0]?.meta?.changes > 0)) return { released: false };
  if (!(results?.[1]?.meta?.changes > 0)) throw new Error("Reservation release state mismatch.");
  return { released: true };
}

/** Settles actual provider usage; refuses costs above the reserved ceiling. */
export async function settleAiBudget(DB, {
  reservationId, model, inputTokens, outputTokens, actualCostMicroUsd, now
}) {
  if (!validId(reservationId) || typeof model !== "string" || !model.trim() || model.length > 120 ||
      !Number.isSafeInteger(inputTokens) || inputTokens < 0 ||
      !Number.isSafeInteger(outputTokens) || outputTokens < 0 ||
      !Number.isSafeInteger(actualCostMicroUsd) || actualCostMicroUsd < 0 ||
      typeof now !== "string") throw new TypeError("Invalid AI usage settlement.");
  const reservation = await DB.prepare(`
    SELECT month_key, amount_microusd FROM ai_budget_reservations
    WHERE reservation_id = ? AND status = 'reserved'
  `).bind(reservationId).first();
  if (!reservation || actualCostMicroUsd > reservation.amount_microusd) {
    throw new Error("Actual AI cost exceeds reservation or reservation is not active; settlement blocked.");
  }
  const unused = reservation.amount_microusd - actualCostMicroUsd;
  const results = await DB.batch([
    DB.prepare(`
      UPDATE ai_budget_months
      SET reserved_microusd = reserved_microusd - ?,
          spent_microusd = spent_microusd + ?, updated_at = ?
      WHERE month_key = ? AND reserved_microusd >= ?
        AND spent_microusd + ? <= budget_microusd
        AND EXISTS (
          SELECT 1 FROM ai_budget_reservations
          WHERE reservation_id = ? AND month_key = ? AND status = 'reserved'
        )
    `).bind(reservation.amount_microusd, actualCostMicroUsd, now,
      reservation.month_key, reservation.amount_microusd, actualCostMicroUsd,
      reservationId, reservation.month_key),
    DB.prepare(`
      UPDATE ai_budget_reservations
      SET status = 'settled', settled_at = ?
      WHERE reservation_id = ? AND status = 'reserved' AND changes() = 1
    `).bind(now, reservationId),
    DB.prepare(`
      INSERT INTO ai_usage_events
        (reservation_id, month_key, model, input_tokens, output_tokens, cost_microusd, created_at)
      SELECT ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1
    `).bind(reservationId, reservation.month_key, model.trim(), inputTokens, outputTokens, actualCostMicroUsd, now)
  ]);
  if (results?.some(result => !(result.meta?.changes > 0))) {
    throw new Error("AI usage settlement failed; reservation remains protected by D1 batch atomicity.");
  }
  return { settled: true, actualCostMicroUsd, releasedMicroUsd: unused };
}
