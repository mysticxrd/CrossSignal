// Ticket 33c: a live batch's run logs against the shared ledger, row by row (decision `reconcile-exit`).
// sendE1 (e1/provider.mjs) reserves each attempt in the ledger at (run, send x 10 + attempt), logs it as a
// `send_attempt` line, and only then settles the answered attempt. So every logged attempt has a row with the same
// reservation, and the row is settled at the send's logged cost exactly when the attempt is its send's last and the
// send's outcome carries a settled cost. A kill, or a settle that fails, can leave the ledger counting more than the
// log: a row with no line (reserved, killed before the log write) or a logged answer whose row was never settled.
// Both are held, still counted in full, and listed, not mismatches. So is a row a ledger correction settled
// (e1/ledger-corrections.jsonl, scripts/e1-settle-correction.mjs) where the log has no settled cost. Anything else,
// above all a ledger that counts less than the log or another reservation, is a mismatch.
import { ledgerAttempt } from './provider.mjs';

const rowName = (run, attempt) => `${run} ledger attempt ${attempt} (send ${Math.floor(attempt / 10)}, attempt ${attempt % 10})`;
const keyOf = (run, attempt) => `${run}\u0000${attempt}`;

// `logs`: each run log's whole lines, as `{ id, events }`. `rows`: the ledger's rows for the batch's run ids, as
// `{ run, attempt, reserved, accounted }`. `corrections`: the lines of e1/ledger-corrections.jsonl. Returns the
// mismatches, the held rows and the corrected rows, each a line naming its row.
export function reconcile(logs, rows, corrections = []) {
  const byKey = new Map(rows.map(r => [keyOf(r.run, r.attempt), r])), mismatches = [], held = [], corrected = [];
  const fixedBy = new Map(corrections.flatMap(c => c.sends ?? []).map(s => [keyOf(s.run, s.attempt), s.settledMicros]));
  const correctedRow = (row, key) => row.accounted !== null && fixedBy.get(key) === row.accounted;
  for (const { id, events } of logs) {
    const run = events[0]?.run_id ?? id;
    const sendOf = new Map(events.filter(e => e.type === 'send_intent').map(e => [e.seq, e.send]));
    const settledOf = new Map(events.filter(e => e.type === 'send_outcome').map(e => [e.intent, e.settled_micros]));
    const attempts = events.filter(e => e.type === 'send_attempt');
    const lastOf = new Map();
    for (const a of attempts) lastOf.set(a.intent, Math.max(lastOf.get(a.intent) ?? 0, a.attempt));
    for (const a of attempts) {
      const attempt = ledgerAttempt(sendOf.get(a.intent), a.attempt), key = keyOf(run, attempt), row = byKey.get(key);
      byKey.delete(key);
      const want = a.attempt === lastOf.get(a.intent) ? settledOf.get(a.intent) ?? null : null;
      if (!row) { mismatches.push(`${rowName(run, attempt)}: logged at seq ${a.seq}, no ledger row`); continue; }
      const same = row.reserved === a.reserved_micros;
      if (same && row.accounted === want) continue;
      if (same && row.accounted === null)
        held.push(`${rowName(run, attempt)}: logged settled ${want} at seq ${a.seq}, ledger still holds ${row.reserved} reserved (killed or settle failed after the log write)`);
      else if (same && want === null && correctedRow(row, key)) corrected.push(`${rowName(run, attempt)}: settled ${row.accounted} by a ledger correction`);
      else mismatches.push(`${rowName(run, attempt)}: ledger reserved ${row.reserved}, settled ${row.accounted}; log seq ${a.seq} reserved ${a.reserved_micros}, settled ${want}`);
    }
  }
  for (const [key, row] of byKey) {
    if (row.accounted === null) held.push(`${rowName(row.run, row.attempt)}: ${row.reserved} reserved, held with no log line (killed before the attempt was logged)`);
    else if (correctedRow(row, key)) corrected.push(`${rowName(row.run, row.attempt)}: settled ${row.accounted} by a ledger correction, no log line`);
    else mismatches.push(`${rowName(row.run, row.attempt)}: settled ${row.accounted} in the ledger, no log line`);
  }
  return { mismatches, held, corrected };
}
