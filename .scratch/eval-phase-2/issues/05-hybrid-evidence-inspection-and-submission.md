# 05: EVAL-02e — Hybrid evidence inspection and submission

**What to build:** Pilot manual delivery and collection with one invented proposal, one no-proposal stop and one exhausted investigation.

**Blocked by:** 04

**Status:** done

- [x] Provide a neutral timeline and masked invocation and tool details on request. Collect one open-ended observation per exact assignment with optional pin and evidence references.
- [x] Reject malformed submissions and missing, foreign or undelivered targets. Save original wording, reviewer identity, model, instructions and available, delivered, undisclosed and cited references in separate private local SQLite history. Discard temporary evidence.
- [x] Test restarts, interruptions, timeouts, failed writes and usage limits. Keep failed work incomplete. Retry the same assignment without duplicates. Simulate 12 slots offline and load fictional pairs into the existing panel.
- [x] Report rehearsal minutes, coverage, retries and isolation gaps. Recommend whether to keep manual review. Defer automation.

## Conditions for real use (still closed)

- [ ] Require verified isolation and zero leaks before proceeding beyond fixtures.
- [ ] Real use requires a successful pilot, 48 locked owner reviews and separate transmission permission. Complete the frozen 8 + 2 + 2 sequentially and privately. No real runs as implementation tests.

## Rehearse locally

Run `node scripts/e1-hybrid.mjs 1 fictional-reader offline` from this
checkout. Use only invented answers. Slots 1-8 propose, 9-10 stop and
11-12 exhaust both attempts. Each group repeats one fixture with distinct
run identities. Keep one session open at a time. No model is connected.

1. Read the JSON packet. Enter `sent` only after simulating delivery.
   For a proposal submit one JSON line with the packet's `assignment`,
   `decision` ("yes" or "no") and `impression`. Acknowledge the next packet
   separately. Other endings start at the timeline.
2. Enter `detail <ref>` using a timeline address. Confirm each simulated
   transfer with `sent`. A timeline entry alone cannot support a citation.
3. Submit one JSON line with `assignment`, `observation`, a nonempty array
   `cited` of delivered detail addresses and optionally `pin` (one of them).
   Restart with identical arguments after an interruption. A completed
   slot says "Already saved". The separate gitignored SQLite history in
   `work/hybrid/` holds wording, identity, packet hashes and references.
   The operator attests delivery. No check establishes comprehension.

## Offline result

Three console rehearsals (slots 1, 9, 11) took 0.94 minutes elapsed
including process startup, with zero retries. Three details requested,
acknowledged and cited out of nine available. Six stayed undisclosed.
These are operator timings with scripted words. Human review time is
unknown. Tests separately covered all 12 slots, interrupted delivery,
failed save and lost receipt, and revealed three fictional pairs in
the existing panel after saving the panel's provisional answers.

Keep the manual handoff. No measured bottleneck justifies automation.
No reviewer ran for this slice. No prohibited disclosure was observed
in the offline checks. Both isolation probes in 04 remain unresolved.
This cannot support real transmission or a claim of reviewer independence.
