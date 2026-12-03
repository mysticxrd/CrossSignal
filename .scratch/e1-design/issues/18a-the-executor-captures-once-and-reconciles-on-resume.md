# 18a: The executor captures once and reconciles on resume

**Slice of:** 18: The executor applies a proposal once

**What to build:** `e1/executor.mjs`. `execute` checks the approval (`checkApproval`), then every effect, before its first write; an effect this slice cannot apply refuses the whole proposal (`effect_not_built`), and a capture target whose payment is neither authorized nor captured refuses it (`not_capturable`). It then captures in order id order, each operation under a key derived from the approval's nonce and the payment, with an `op_intent` (holding the payment as it stood) on disk before the call and an `op_outcome` after it: `landed` on a 200; on a refusal or no reply it re-reads, `reconciled` if the capture is there; else a refusal is `refused` and no reply leaves the intent open (the write may still land), and either way it stops, undoing nothing. A refusal before any write is a `guard_catch`. `resume` writes `resume`, first logs every open intent whose capture landed as `reconciled` against that intent, then checks the approval through a view of the backend with this proposal's own announced captures shown as their intents saved them, plans again under the same keys, sends an open intent that never landed under that intent, and runs the rest. A capture no intent announced refuses as `targets_changed`, and a refused resume closes each unsent open intent `refused` (`not_sent`), so no intent dangles.

Overrulable choices: `refusal-event` (a refusal before any write is logged as `guard_catch` with its stage; the alternative adds an event type, a run-log format change), `reuse-intent` (a dangling intent that never landed is sent under that same intent on resume, so nothing dangles; the alternative closes it and writes a new intent, which the cardinality rule's per-attempt keys also allow), `saved-before` (each intent saves its target's record, so a resume can rebuild the approved target state exactly; the alternative undoes a capture by rule, which missed the cleared auto-refund list), `no-wire` (no runner calls the executor yet; the verifier, ticket 19, wires it with the stamp), `id-order` (captures run in order id order, not the agent's listing order).

**Blocked by:** 07: A simulator that remembers landed writes; 17: Approval record and fixed rule

**Status:** done

- [x] Lost ack, capture: a capture whose reply is lost is re-read and logged `reconciled`, never resent.
- [x] Crash (a real kill after the journal write, and after the intent): resume logs the second capture `reconciled` or `landed` under its own intent, sends nothing that landed, and leaves no intent dangling.
- [x] A second execution is `approval_used`, a stale copy of the log is refused; an unbuilt effect refuses before any write; the first refusal stops the rest.
- [x] `npm test`, `npm run lint` and `npm run typecheck` pass.
