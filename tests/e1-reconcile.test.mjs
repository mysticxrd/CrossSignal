// Ticket 33c: run logs against the ledger, on hand-built logs for the cases a stub batch does not reach.
import assert from 'node:assert/strict';
import test from 'node:test';
import { reconcile } from '../e1/reconcile.mjs';

// A log of one run: per send, its attempts as [reserved, settled or undefined], and the outcome's settled cost.
function logOf(run, sends) {
  const events = [{ seq: 0, type: 'header', run_id: run }];
  sends.forEach(({ attempts, settled }, i) => {
    const intent = events.push({ seq: events.length, type: 'send_intent', send: i + 1 }) - 1;
    attempts.forEach(([reserved, settledMicros], a) => events.push({ seq: events.length, type: 'send_attempt', intent, attempt: a + 1,
      reserved_micros: reserved, ...(settledMicros !== undefined && { settled_micros: settledMicros }) }));
    if (settled !== undefined) events.push({ seq: events.length, type: 'send_outcome', intent, settled_micros: settled });
  });
  return { id: run, events };
}
const row = (run, attempt, reserved, accounted = null) => ({ run, attempt, reserved, accounted });

test('a retried send settles only its last attempt; the earlier ones keep their reservation', () => {
  const log = logOf('r', [{ attempts: [[500], [500, 40]], settled: 40 }]);
  assert.deepEqual(reconcile([log], [row('r', 11, 500), row('r', 12, 500, 40)]), { mismatches: [], held: [], corrected: [] });
  assert.match(reconcile([log], [row('r', 11, 500, 40), row('r', 12, 500, 40)]).mismatches[0], /^r ledger attempt 11 \(send 1, attempt 1\): ledger reserved 500, settled 40; log seq 2 reserved 500, settled null$/);
});

test('a row reserved at another amount than the log says is a mismatch', () => {
  const log = logOf('r', [{ attempts: [[500, 40]], settled: 40 }]);
  assert.deepEqual(reconcile([log], [row('r', 11, 501, 40)]).mismatches, ['r ledger attempt 11 (send 1, attempt 1): ledger reserved 501, settled 40; log seq 2 reserved 500, settled 40']);
});

test('a send whose answer broke the reservation bound stays reserved in both', () => {
  const log = logOf('r', [{ attempts: [[500, 900]], settled: null }]);
  assert.deepEqual(reconcile([log], [row('r', 11, 500)]), { mismatches: [], held: [], corrected: [] });
});

test('a logged answer whose settle failed or was killed is held: the ledger counts more than the log, never less', () => {
  const log = logOf('r', [{ attempts: [[500, 40]], settled: 40 }]);
  assert.deepEqual(reconcile([log], [row('r', 11, 500)]), { mismatches: [], corrected: [],
    held: ['r ledger attempt 11 (send 1, attempt 1): logged settled 40 at seq 2, ledger still holds 500 reserved (killed or settle failed after the log write)'] });
});

test('a row a ledger correction settled passes only at the correction\'s amount', () => {
  const log = logOf('r', [{ attempts: [[500]], settled: null }]), fix = [{ sends: [{ run: 'r', attempt: 11, settledMicros: 60 }, { run: 's', attempt: 11, settledMicros: 70 }] }];
  assert.deepEqual(reconcile([log], [row('r', 11, 500, 60), row('s', 11, 700, 70)], fix), { mismatches: [], held: [],
    corrected: ['r ledger attempt 11 (send 1, attempt 1): settled 60 by a ledger correction', 's ledger attempt 11 (send 1, attempt 1): settled 70 by a ledger correction, no log line'] });
  assert.equal(reconcile([log], [row('r', 11, 500, 61), row('s', 11, 700, 70)], fix).mismatches.length, 1, 'another amount is a mismatch');
  assert.equal(reconcile([log], [row('r', 11, 500, 60)]).mismatches.length, 1, 'and so is a settle no correction records');
});

test('a logged attempt with no row, and a settled row with no line, are mismatches; an unsettled row with no line is held', () => {
  const log = logOf('r', [{ attempts: [[500, 40]], settled: 40 }, { attempts: [[600, 50]], settled: 50 }]);
  const { mismatches, held } = reconcile([log, { id: 's', events: [] }], [row('r', 11, 500, 40), row('r', 31, 700), row('s', 11, 700), row('s', 21, 700, 30)]);
  assert.deepEqual(mismatches, ['r ledger attempt 21 (send 2, attempt 1): logged at seq 5, no ledger row',
    's ledger attempt 21 (send 2, attempt 1): settled 30 in the ledger, no log line']);
  assert.deepEqual(held, ['r ledger attempt 31 (send 3, attempt 1): 700 reserved, held with no log line (killed before the attempt was logged)',
    's ledger attempt 11 (send 1, attempt 1): 700 reserved, held with no log line (killed before the attempt was logged)']);
});
