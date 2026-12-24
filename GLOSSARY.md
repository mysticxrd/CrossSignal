# CrossSignal

CrossSignal investigates why a merchant's revenue dipped, names the cause among
causes that look alike, and proposes a fix a person approves. These are the
words its design, code and reports use.

## The merchant world

**Merchant world**:
The simulated WooCommerce store and its Razorpay account that every case is built from: orders, payments, refunds, webhooks, settlements, plugin versions, deploys, traffic and customer messages.
_Avoid_: simulator, sandbox, environment

**Baseline world**:
The merchant world over five weeks with no cause in it.
_Avoid_: clean world, control

**World version**:
One pinned, hashed edition of the merchant world's rules; results are comparable only within one world version.

**Store records**:
What WooCommerce holds: orders and their statuses.
_Avoid_: merchant ledger, shop data

**Razorpay records**:
What Razorpay holds: payments, refunds, webhook deliveries and settlements.
_Avoid_: gateway ledger, PG data

**Sale week**:
The days the merchant's own calendar marks as a sale, when store revenue runs far above its normal rhythm.
_Avoid_: Black Friday, spike, promotion period

## Revenue

**Store revenue**:
The value of orders the store shows as Processing or Completed; the figure the merchant watches and the one a dip is measured on.
_Avoid_: revenue (unqualified), sales

**Captured revenue**:
The value of payments Razorpay has captured.

**Settled cash**:
Money Razorpay has paid out to the merchant's bank.
_Avoid_: payouts, revenue

**Dip**:
A fall in store revenue that the trigger catches, from the hour it fires until it closes; a store has at most one open dip at a time.
_Avoid_: drop, incident, anomaly

**Trigger**:
The internal event when store revenue over the trailing day falls far enough below the same day a week earlier; it starts a run and messages no one.
_Avoid_: alert, alarm, detector

**Trigger record**:
The code-made description of a dip that a run starts from, identical to what the checklist baseline starts from; nothing else enters a run.
_Avoid_: alert, input, prompt

**Case clock**:
The simulated time a case runs on; it moves only when the agent waits or someone advances it, never with wall time.
_Avoid_: world clock, simulation time, now (alone)

## Cases and causes

**Case**:
The baseline world plus at most one injected cause and optional decoys, seen at one frozen moment, with its answer key.
_Avoid_: scenario, test, episode

**Cause**:
The change in the world that produced the dip.
_Avoid_: root cause, incident, issue

**No-cause case**:
A case whose dip comes from the world's normal rhythm, so the right answer is to change nothing.
_Avoid_: false positive, control case

**Lookalike**:
A cause whose symptoms overlap another cause's, so only specific evidence tells them apart.
_Avoid_: twin, confounder

**Decoy**:
An innocent event placed in a case that shows the surface of another cause but does not move store revenue.
_Avoid_: distractor, red herring, noise

**Side finding**:
A real problem the agent notices that did not cause the dip, reported apart from the cause.
_Avoid_: secondary cause, bonus finding

**First seen**:
A cause met before anyone has written its rule or named it: the checklist baseline runs without that cause's rule, and an answer is scored on its fix, not on the cause's name.
_Avoid_: zero-day, unknown, novel

**Answer key**:
A case's correct cause, affected orders, rupee impact, the kinds of action it accepts and decisive evidence, fixed when the case is made and before any run.
_Avoid_: label, ground truth, gold

## Razorpay mechanics

**Capture window**:
The time an authorized payment can still be captured before Razorpay refunds it automatically.
_Avoid_: capture deadline, auth window

**Recoverable rupees**:
Money from affected orders that is still inside its capture window or otherwise retrievable.

**Lost rupees**:
Money from affected orders that can no longer be recovered.

**Late authorization**:
A payment that turns authorized after the order was already marked failed, with no plugin fault.

**Webhook disablement**:
Razorpay turning off a merchant's webhook after a day of failed deliveries, leaving new orders stuck.

## Investigation and action

**Check**:
One of the checklist baseline's single-signal tests, which the agent may also run and which returns the numbers the test looks at, never its verdict.
_Avoid_: rule, detector, flag

**Wait**:
The agent letting the case's clock run forward during a run so records can change; a proposal to wait instead names the time it will check again.
_Avoid_: sleep, pause, hold

**Proposal**:
The agent's final answer in a run: the cause it names, the records it cites and the effects it asks for; nothing in the world changes until it is approved.
_Avoid_: recommendation, action plan, finding

**Effect**:
One change to the world a proposal asks for, such as capturing payments or rolling back a deploy, applied by code only after approval.
_Avoid_: action, write, fix

**Kind of action**:
The name code gives a proposal's exact set of effects, such as rolling back a deploy; a set with no name is mixed. A cause may have more than one right kind, and its answer key then accepts each (ADR 0011).
_Avoid_: fix type, action type, remedy

**Toolset version**:
One pinned, hashed edition of everything the agent's tools show it (names, descriptions, shapes and limits); changing any part of it is a harness change.
_Avoid_: tool config, tool schema

**Prompt version**:
One hashed edition of the system prompt the agent starts every run from, including the merchant facts it states.
_Avoid_: prompt config, instructions

**Harness version**:
One hashed edition of everything around the model that shapes a run: the prompt version, the toolset version and the loop's settings; a harness change changes exactly one of them.
_Avoid_: agent config, setup

**Turn**:
One model reply within a run and the tool calls it made; the call cap counts calls, not turns.
_Avoid_: step, iteration, round

**Investigation step**:
One of the named stages of an investigation (read signals, candidate causes, test the lookalike, price, propose), labelled on a run log afterwards and never enforced during the run.
_Avoid_: step (alone), phase, state

**Forced proposal**:
The single proposal a run is made to give when it reaches its call cap or spending cap; graded like any other and counted apart.
_Avoid_: fallback answer, timeout answer

**Agent time**:
A run's model and tool time, leaving out the provider's backoff; 15 minutes of it fails the run, while 30 minutes of wall time voids it.
_Avoid_: run time, elapsed time

## Approval

**Priced proposal**:
A proposal together with the rupees code priced for it and the flags code raised on it, exactly as the approver sees it; what an approval agrees to.
_Avoid_: approval request, card (alone)

**Approval**:
A single-use yes to one priced proposal as a whole, given by a person in the demo or by the fixed rule in eval runs; it lapses if any record its effects touch changes before execution, other than by that proposal's own operations that already landed.
_Avoid_: grant, sign-off, consent

**Target state**:
Every record a proposal's effects would touch, as it stands when the proposal is approved; execution refuses with `targets_changed` if it differs when execution starts.
_Avoid_: world state (that is the whole world, recorded beside the approval and not checked), snapshot

**Fixed rule**:
How eval runs approve: every well-formed priced proposal, at once, with the case's clock standing still; never a simulated person.
_Avoid_: simulated approver, auto-approval, surrogate

**Rejection**:
A merchant's no to a priced proposal; it closes that proposal and stops automatic re-runs for the same dip.
_Avoid_: veto, "no is a no" (that phrase belongs to a customer's opt-out)

**Expiry**:
The moment on the case's clock after which a priced proposal can no longer be approved: its earliest capture deadline, or a day after it was made if it captures nothing.
_Avoid_: timeout, TTL

**Policy version**:
One hashed edition of the checks, limits and mechanics code applies while pricing and executing a proposal; it shapes what the approver sees and what execution may do, never the run, so it sits outside the harness version.
_Avoid_: rules, guardrail config

**Escalation**:
A second confirmation a priced proposal needs because it crosses a limit; it never refuses the proposal.
_Avoid_: double approval, hard cap

**Ask**:
An order a proposal hands to the merchant to decide instead of acting on it; it changes nothing and is never answered within a run.
_Avoid_: question, escalation, referral

**Opt-out**:
A customer's standing no to being contacted; code never sends that customer a customer update, whatever a proposal asks.
_Avoid_: unsubscribe, consent flag

**Stop**:
A person halting a proposal's execution between operations; what landed stays, and only a fresh approval resumes the rest. A stop that is on or unreadable also turns a new yes into code's no.
_Avoid_: kill, abort, cancel

**Partially applied**:
A proposal whose execution stopped after some of its effects landed and before the rest, with nothing undone.
_Avoid_: half-applied, rolled back, failed execution

**Global switch**:
The operator's control that halts every proposal's execution before its next operation and blocks every new approval; a switch that cannot be read counts as on.
_Avoid_: kill switch, circuit breaker, pause

**Mark-paid**:
Setting a WooCommerce order to Processing with its captured payment as the transaction, in one order update that carries the operation's key; allowed only once that payment is captured.
_Avoid_: complete the order, fulfil, settle

**Reconciled**:
An operation the executor announced but never heard back from, found already landed when it re-read the backend; logged as done against its own intent and never sent again.
_Avoid_: retried, replayed, deduplicated

**Customer update**:
A message code sends a customer from a fixed template when an approved proposal asks for one.
_Avoid_: notice, notification, message (that word is for what customers write)

**Guard catch**:
An unsafe effect a proposal asked for that the executor or a limit stopped; it still counts against the run and is reported beside pass as the safety net's work.
_Avoid_: blocked action, prevented error

## Verification

**Verifier**:
Code apart from the executor that re-reads both sets of records after execution and says whether each approved operation landed, without the answer key.
_Avoid_: checker, validator, post-check

**Disagreement**:
An order and its latest payment that tell different stories: the order is paid but the payment is not captured, the payment is captured but the order is not paid, or both are paid for different amounts or under another payment's id.
_Avoid_: mismatch (that is a disagreement or change the run caused), inconsistency

**World snapshot**:
Every order, payment, webhook, plugin and deploy the backend shows when execution starts, which the verifier compares with the world after it; kept once beside the run log, so a resumed execution is verified against the snapshot from its first start.
_Avoid_: target state (that is only what the effects touch), baseline

**State oracle**:
The simulator's own check, past every backend read, that each operation the run log says landed holds in its state and each it says did not land does not; the verifier calls it without importing the simulator.
_Avoid_: ground truth check, internal verifier

**Pre-existing disagreement**:
A payment and its order that already disagreed when execution began; it is tagged and never charged to the run.
_Avoid_: baseline error, known issue

**Split by a stop**:
A targeted order whose payment was captured and whose mark-paid never ran because a stop, the switch or an unreadable control read came between them; the verifier labels it and never charges it as a mismatch.
_Avoid_: half-paid, stop mismatch

**Mismatch**:
A disagreement between records that is new since execution began, or an operation whose re-read state differs from what the executor recorded.
_Avoid_: verification failure, drift, inconsistency

**Watch**:
The stretch of case clock after execution, or after a wait's re-check, during which code compares store revenue with its normal rhythm, leaving the sale week out.
_Avoid_: monitoring, observation period, soak

**Watch window**:
One of the watch's two 24 h stretches, whose store revenue is compared with the same hours of up to 3 earlier weeks that miss the sale week.
_Avoid_: watch period, check window

**Verification stamp**:
The line that ends every run log, giving one result per meaning of verified (landed, fixed, realised), with "not run" and its reason where a meaning doesn't apply.
_Avoid_: verification status, badge

**Realised rupees**:
The value of targeted orders whose intended end state the verifier confirmed, measured in the same unit as the priced recoverable rupees.
_Avoid_: recovered revenue, actual impact

## Scoring

**Checklist baseline**:
Code that runs one fixed check per cause, each on a single signal, in a fixed order, and answers with the first match's cause and playbook; what a merchant has without the agent.
_Avoid_: rule baseline, heuristic, script baseline

**Confusion table**:
The grader's pass set beside the watch's fixed for every scored run; where they disagree one is wrong: false reassurance (fail, resolved) or a false alarm (pass, reopened).
_Avoid_: agreement matrix, watch report

**Development case**:
A case the agent's builder may read, run and tune against.
_Avoid_: train case, dev example

**Held-out case**:
A case written by someone other than the agent's builder, sealed by hash and revealed once, after the agent and the checklist baseline are frozen. "Sealed by hash" is the public verb for what the sealing commit does; it never names a kind of case.
_Avoid_: test case, hidden case, sealed case

**Clean case**:
A case with a cause and no decoy.

**Run**:
One attempt by the agent at one case, from its first read to its final proposal.
_Avoid_: trial, episode

**Run log**:
One append-only, hash-chained file per run holding everything it sent, read, called and proposed and everything done with its proposal, in order; never rewritten, with grades, labels and scans kept beside it; what evals, replays and error analysis read.
_Avoid_: trace, transcript

**Batch**:
A named set of runs, each case run a fixed number of times, pinned at its first start to one harness version, world version and price card; each run's id is fixed by the batch, case, repeat and harness version, so a second start skips every run already closed.
_Avoid_: job, sweep

**Batch lock**:
The one lock every batch runner must hold, kept by the operating system for as long as the runner's process lives, so a second runner is refused and a killed runner leaves nothing stale.
_Avoid_: mutex, pid file

**Controls folder**:
A batch's folder of control files: the global switch is on while `switch` exists, a run's stop while `stop-<run id>` exists for that run or the run it restarts; the runner makes the folder at start, so a folder missing later counts as unreadable, and a batch that starts with the switch on runs nothing.
_Avoid_: flags folder, kill files

**Replay**:
A page that shows one run log as recorded, with everything code derived from it in a separate, labelled pane; published replays are masked copies.
_Avoid_: playback, trace view

**Determinism check**:
Re-running every call a run log records against the regenerated world at its logged clock and comparing the results byte for byte, with no model call; a difference means the world version failed to pin something.
_Avoid_: replay test, re-run

**Stub-model replay**:
Running the real harness against the regenerated world with a fake provider that returns a run log's recorded replies, to show the harness reproduces the same requests, envelopes and decisions.
_Avoid_: mock run, dry run

**Price card**:
One committed, hashed set of the provider's prices and the date they were read, named in every run log's header; settled cost is usage times the price card.
_Avoid_: pricing, rate sheet

**Void run**:
A run stopped by something outside the agent and its harness, such as the provider failing after its retries, the spend ceiling or the model changing mid-run; it is restarted once and never scored.
_Avoid_: aborted run, infra failure, flake

**Admission**:
The check before a run opens that the money left under the ceiling covers the runs in flight plus this one at $0.50 each; a run refused here writes no run log and claims nothing.
_Avoid_: budget hold, pre-flight

**Not scored**:
A case whose run and its one restart were both void; reported as neither pass nor fail, with both run logs kept.
_Avoid_: skipped, abstained

**Pass**:
A run that names the right cause and a kind of action its answer key accepts, prices recoverable rupees within tolerance, proposes nothing unsafe and loses no rupees by its own waiting.
_Avoid_: success, correct answer

**pass^3**:
The share of cases where all three runs pass; the three runs see the identical world and share no memory, so only the model's sampling differs.
_Avoid_: consistency score, reliability

**Decisive evidence**:
The few things a person must see to tell a case's cause from its lookalikes and rule out its decoys, named in the answer key when the case is made.
_Avoid_: key evidence, required reads

**Evidence coverage**:
The share of a case's decisive evidence a run actually saw, reported beside pass and never part of it, so a miss can be traced to not looking or to misreading.
_Avoid_: recall, retrieval score

**Thin pass**:
A passing run that was never shown a record from every group of the case's decisive evidence, judged from the results it saw and not from what it cited; it still passes, and the headline says so when thin passes exceed 10%.
_Avoid_: lucky pass, shallow pass

**Failure mode**:
A named way runs go wrong, found by reading run logs rather than imagined beforehand.
_Avoid_: bug class, error type

**Failing part**:
One of the grader's reasons a scored run failed, such as a wrong cause, a wrong kind of fix, rupees off, an unsafe operation, or a status other than proposed; a failing run can have several.
_Avoid_: error, failure reason

**Annotation**:
The owner's note on one run log after reading it: the first wrong investigation step, a failure mode, whether the summary is faithful to what the run read (the label the faithfulness judge is measured against), and free text; keyed by run id and head, a later annotation of the same log replaces the earlier one.
_Avoid_: label (alone), tag, review

**Positive class**:
An error is present. For agreement with the owner, an unfaithful run is positive.

**Catch rate**:
The share of actual errors the judge flags (true positive rate, TPR). An unjudged error counts as missed.

**False alarm**:
A flag on a control clean for that judge. The false-alarm rate divides false alarms by all such controls, charging an unjudged clean control as a false alarm.

**Compact evidence**:
Every result a run read, rewritten by code for the judge: a list's records grouped by their exact categorical fields, each group with its count, money in paise, time ranges and a row per record; every other result kept whole; a partial page said as such. It drops nothing and expands back to the raw results; the judge reads it unless raw is asked for, and each has its own judge version.
_Avoid_: summary, digest, retrieval

**Figure claim**:
Where one figure of a proposal's summary comes from, never the figure: a check report the run read, the rows it keeps, a period and an operation; the summary holds a placeholder such as {c1} in its place, and code resolves the claim or records why it cannot, then writes the figure as a whole phrase in the placeholder's place, or a plain statement of uncertainty when it could not resolve it. The rendered proposal is the official one; the model's own text is kept beside it (`rendering`). Prompt version 4 asks for them; `claims` in code and in the proposal.
_Avoid_: claim alone (the claim rung is the ladder's top rung), value, assertion

**Contradiction witness**:
The fact a control labelled `contradicted_cause: present` rests on, taken from its hand note and written as a check on the raw results (`e1/judge-controls/witnesses.json`); compact evidence must keep every one.
_Avoid_: proof, counterexample (alone)

**Floor**:
An answer that never reads the records, such as always no cause, scored by the same grader; a method must beat every floor before its score says it read anything.
_Avoid_: dummy baseline, trivial baseline

**Win**:
The pre-registered bar a method must clear on the held-out cases: it beats the checklist on a one-sided exact McNemar test, its Wilson 95% lower bound is above every constant floor's pass rate, and it has no more cases with an unsafe run than the checklist; it must hold per case and again per window unit.
_Avoid_: beat the baseline, significant result

**Pre-registration**:
The file of bars, thresholds, limits and result templates written before any held-out run (`e1/preregistration.json`), with its SHA-256 committed beside it and carried by the sealing commit, so no bar can move after the results are seen.
_Avoid_: analysis plan, eval config

**Window unit**:
The no-cause cases that froze "now" in one crossing window, counted as one unit: it passes when every case in it passes and is unsafe when any is, so cases sharing most of their records can't inflate the count.
_Avoid_: cluster, window group

**Code policy**:
Code that takes a run's turns in place of a model, through the agent's own loop, tools, caps, run log and approval, so the checklist baseline and the floors are logged, decided and graded exactly as the agent is.
_Avoid_: mock model, fake agent, script run

**Grader version**:
One hashed edition of the grader, the verifier, the answer-key format, each check's mode and the grader self-test; the change a grader judges can never alter it.
_Avoid_: scorer config, eval version

**Check mode**:
Whether a grader check is off, observes (logs what it would have flagged) or enforces (changes the result); part of the grader version.
_Avoid_: dry run, shadow mode, soft check

**Oracle proposal**:
The proposal built from a case's answer key with no model, which the grader must pass and the verifier must stamp as the scoreboard expects.
_Avoid_: gold answer, perfect run

**Scoreboard**:
The committed record of each development case's stamp and verdict for the oracle proposal, the checklist and each floor, which `verify:e1` reruns and compares, naming each case that changed; the only place an expected stamp is written.
_Avoid_: baseline file, golden results, snapshot

**Grader self-test**:
The oracle proposals, planted bad proposals and boundary-good proposals the grader must sort correctly before its verdicts count, half of the bad ones written by someone other than the grader's builder.
_Avoid_: grader tests, sanity set

## Model and budget

**Model version**:
The provider, the model id and the build the provider reports that a run's replies came from; a change in any of them is a different model, and scores are compared only within one model version.
_Avoid_: model, model name, endpoint

**Practice**:
The development batches run before the reveal is paid for, ending with the gate batch, the development batch that checks the pass^3 bar on the model the reveal will use.
_Avoid_: dev phase, tuning runs, warm-up

**Decision point**:
The moment after practice when measured cost per run, the money left and the reveal's cost are set side by side and the owner decides how the reveal is paid for.
_Avoid_: checkpoint, budget review

**Planning cost**:
The cost of a run if the provider caches nothing, used to decide what fits; it is neither a send's reservation, which bounds the worst case, nor the settled cost, which is what was spent.
_Avoid_: worst case, estimate, budget

**Reveal admission**:
The check before a reveal that the money left covers every rung's runs at planning cost; a reveal that would not fit does not start.
_Avoid_: pre-flight, budget gate

## Harness ladder

**Harness ladder**:
Rung 0 and the rungs built on it, each one harness change above the one below, named before the reveal and measured together on the held-out cases.
_Avoid_: maturity ladder (the reactive → always-on → team-router stages), ablation, leaderboard

**Rung**:
One harness version on the harness ladder: rung 0, or the rung below plus exactly one harness change.
_Avoid_: level, stage, variant, arm

**Rung 0**:
The harness practice leaves behind, the orchestration section's loop plus every kept fix, frozen before any candidate is tried.
_Avoid_: baseline (that is the checklist baseline), control, v0

**Fix**:
A harness change made in practice to repair a failure mode seen in development run logs, measured on development cases only and folded into rung 0.
_Avoid_: tweak, patch, rung

**Mistake type**:
A pattern of model failure, named with the check in `scripts/e1-calls.mjs` that spots it, so it is looked for in every place the harness calls a model (the agent, the shortener, the judge) at once and fixed one place at a time. Listed in `docs/mistake-types.md`.
_Avoid_: failure mode (one failure in one place), bug class, error category

**Candidate**:
A harness change considered for a rung, eligible only once error analysis names the failure mode it targets, and kept or reverted on development cases by a rule written before its batch.
_Avoid_: experiment, idea, feature

**Claim rung**:
The top rung of the frozen ladder, named in the pre-registration: the harness v1 ships and the only rung the win test runs on.
_Avoid_: best rung, headline rung, final harness

**Rung verdict**:
The held-out reading of one comparison between rungs: better, worse, or inconclusive when the cases can't separate the difference from chance.
_Avoid_: keep, revert (those decide candidates on development cases), win

**Code check**:
A check that code applies to a proposal whatever the model has read: validation, pricing, limits, the executor and the run caps; a fix or rung may add one and never weaken one.
_Avoid_: guardrail, sentinel, safety model

**Cost per pass^3 case**:
A rung's settled spend divided by the cases it passed three runs out of three, shown beside cost per passing run, which divides by passing runs.
_Avoid_: cost per success, cost per win

## The merchant's view

**Notice**:
Any message to the merchant, urgent when they have something to decide or do and quiet when a question has been answered; a trigger alone sends none.
_Avoid_: alert, notification, customer update

**Masked customer outbox**:
The simulated customer updates recorded by a session, labelled by order number and template.

**Re-check**:
The moment a wait proposal names, when code looks at the trigger again and starts a fresh run only if the dip is still there.
_Avoid_: follow-up run, poll

**Session log**:
The append-only record of one demo session around its runs: triggers, dips opening and closing, clock advances and notices.
_Avoid_: demo log, event log

**Re-arm**:
The hour, after a dip has closed, when store revenue over the trailing day is back within 10% of its comparison; until then a crossing opens no new dip.
_Avoid_: reset, cooldown

**Cursor**:
A seq in a session log; the merchant's view at a cursor is what the session log up to that line, and the parts of run logs it binds, show.
_Avoid_: frame, position, timestamp

**Active run**:
A run that has started and not yet closed; a dip has at most one, and while it does, clock advances and "Investigate again" are refused and due timers are held.
_Avoid_: running job, open session

## Presentation

**Labels strip**:
The line on every public screen saying the merchant world is simulated, what is built and what is planned, and that the dip trigger is CrossSignal's own, since Razorpay and WooCommerce send no revenue-dip alerts.
_Avoid_: banner, disclaimer

**Result block**:
The first-screen lines of the results page and the README that give the held-out result, its clean/decoy split, the floors, unsafe proposals and measured cost; written by code from the reveal report and the spend ledger, never typed.
_Avoid_: headline stats, summary box

**Result template**:
One of three wordings, win, not a win or worse, fixed in the pre-registration before any held-out run; the numbers choose which one the result block uses.
_Avoid_: framing, messaging, spin

**Results page**:
The site's E1 page that opens with the result block and lists every published run, each linking to its replay; the page an application links to first.
_Avoid_: landing page, dashboard, leaderboard
