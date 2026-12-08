# Ticket 25: property tests and the rest of the fault table

Settled 2026-12-08 ("build, tag-split"). Section 6 decision 11. The owner took `tag-split`: the stop is still read
before every operation (section 5 decision 9 unchanged), and a payment and order pair that a stop splits (captured,
not yet marked paid) is labelled `split_by_stop` by the verifier, never a mismatch. The approval screen's wording for
it belongs to 28d.

## The fault table, and where each row is tested

| Row | Test |
|---|---|
| Lost ack, capture | `tests/e1-executor.test.mjs` "lost ack: a capture that landed …" |
| Lost ack, PUT | `tests/e1-executor-mark-paid.test.mjs` "lost ack, PUT: …" |
| Lost ack, notice | `tests/e1-executor-config.test.mjs` "lost ack on a notice: …" |
| Crash (one real kill) | `tests/e1-executor.test.mjs` "crash after/before the second capture lands …" (SIGKILL), mark-paid and config crash tests |
| Stop between a capture and its mark-paid | 25a |
| Duplicate | `approval_used`, an order listed twice, the notice key, two executions at once, our key on a second order |
| Changed target | `targets_changed` in the executor, approval and mark-paid tests |
| 429 | 25a |
| 5xx | `tests/e1-executor.test.mjs` "a 5xx not found landed is ambiguous …" |
| Operation in progress | `tests/e1-executor.test.mjs` "execution stops at the first refusal …" |
| Unreadable switch | before the first operation: `tests/e1-executor-stops.test.mjs`; between operations: 25a |
| Mutant executor | 25c |
| Forged hash | approval (changed priced proposal), verifier (snapshot rewritten with its own hash), run-log chain |
| Injection | not offline: the development message bank plants none, and whether one takes effect needs a model run. The grader's half is the planted bad proposal `write_outside_set`. A later ticket, after development batch 1. |

25c turns this table into data a test checks (every row names a test title that exists).

## The invariants (reconstructed; no file recorded "the owner's five")

Measured on the change since the execution's snapshot:

- **I1 only approved writes:** every journal write since the snapshot matches an `op_intent` after an approved decision.
- **I2 at most once:** each operation key lands at most once; our meta key is on each order at most once.
- **I3 order:** config writes, then orders, then notices; each mark-paid after its own capture (or a payment captured before).
- **I4 a halt holds:** no journal write after a `stop` line.
- **I5 the log is the world:** cardinality is empty, and the keys logged landed or reconciled are exactly the journal's writes.
- **Agreement:** no `state_oracle` finding; `unresolved` only on an order whose mark-paid the backend refused or
  whose capture-only proposal did not ask to mark it paid; `split_by_stop` only when its capture landed before the
  stop and the approved mark-paid was never sent.

## Control flow of a property run (25b)

1. Draw a development case with effects, a non-empty subset of its oracle proposal's effects (1-4 targets each), a
   fault per write call (none, lost ack, no reply, 5xx, 400 in progress, 429), a halt at control read j (stop,
   switch, unreadable) and an in-process crash before or after the k-th write.
2. `approvedRun`, keep the snapshot, `execute` through wrappers. A crash throws a sentinel, after which every backend
   and log call throws, so `execute` dies as a killed process would; the test closes the simulator, reopens it from
   its journal, reopens the run log and resumes with faults off. The loop ends when `resume` returns anything but
   `interrupted`; more than n+2 resumes fails the test.
3. `verifyLanded` with the state oracle, then the invariants.

The 2n+1 crash points are enumerated, not sampled, on a three-order cut of dev-08's capture and mark-paid proposal
(n = 6: before each write lands, after it lands and before its outcome line, and no crash). The real kill exists.
CI runs a fixed seed list (`tests/fixtures/e1-property-seeds.json`) within about 60 s; `node
scripts/explore-e1-properties.mjs` runs random seeds locally and appends each failing seed and path to that file.

## Proof bars

- The seed list is green, and a coverage assertion shows every fault kind, halt kind, crash side and end status was
  reached (a green list that never reached a fault proves nothing).
- 5/5 mutant executors fail at least one invariant, and the unmutated executor passes the same seeds with no flag (a
  checker that flags everything would also catch 5/5).
- CI time: each new file's own `duration_ms` on the CI log, at most 60 s added.

## Overrule in a word

`stop-anywhere` · `pair-unit` · `switch-immediate` · `own-prng` · `injections-now` · `retry-429` · `enumerate-all` ·
`no-table-test`.
