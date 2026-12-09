// Ticket 33c: a live batch's run logs against the shared ledger, row by row (decision `reconcile-exit`).
// sendE1 (e1/provider.mjs) reserves each attempt in the ledger at (run, send x 10 + attempt), logs it as a
// `send_attempt` line, and only then settles the answered attempt. So every logged attempt has a row with the same
// reservation, and the row is settled at the send's logged cost exactly when the attempt is its send's last and the
// send's outcome carries a settled cost. A kill can leave a row with no line (reserved, then killed before the log
// write): it is held, still counted, never settled, and is listed, not a mismatch. Anything else is a mismatch.
import { ledgerAttempt } from './provider.mjs';

const rowName = (run, attempt) => `${run} ledger attempt ${attempt} (send ${Math.floor(attempt / 10)}, attempt ${attempt % 10})`;

// `logs`: each run log's whole lines, as `{ id, events }`. `rows`: the ledger's rows for the batch's run ids, as
// `{ run, attempt, reserved, accounted }`. Returns the mismatches and the held rows, each a line naming its row.
export function reconcile(logs, rows) {
  const byKey = new Map(rows.map(r => [`${r.run}\u0000${r.attempt}`, r])), mismatches = [];
  for (const { id, events } of logs) {
    const run = events[0]?.run_id ?? id;
    const sendOf = new Map(events.filter(e => e.type === 'send_intent').map(e => [e.seq, e.send]));
    const settledOf = new Map(events.filter(e => e.type === 'send_outcome').map(e => [e.intent, e.settled_micros]));
    const attempts = events.filter(e => e.type === 'send_attempt');
    const lastOf = new Map();
    for (const a of attempts) lastOf.set(a.intent, Math.max(lastOf.get(a.intent) ?? 0, a.attempt));
    for (const a of attempts) {
      const attempt = ledgerAttempt(sendOf.get(a.intent), a.attempt), key = `${run}\u0000${attempt}`, row = byKey.get(key);
      byKey.delete(key);
      const want = { reserved: a.reserved_micros, accounted: a.attempt === lastOf.get(a.intent) ? settledOf.get(a.intent) ?? null : null };
      if (!row) mismatches.push(`${rowName(run, attempt)}: logged at seq ${a.seq}, no ledger row`);
      else if (row.reserved !== want.reserved || row.accounted !== want.accounted)
        mismatches.push(`${rowName(run, attempt)}: ledger reserved ${row.reserved}, settled ${row.accounted}; log seq ${a.seq} reserved ${want.reserved}, settled ${want.accounted}`);
    }
  }
  const held = [];
  for (const row of byKey.values()) {
    if (row.accounted === null) held.push(`${rowName(row.run, row.attempt)}: ${row.reserved} reserved, held with no log line (killed before the attempt was logged)`);
    else mismatches.push(`${rowName(row.run, row.attempt)}: settled ${row.accounted} in the ledger, no log line`);
  }
  return { mismatches, held };
}
