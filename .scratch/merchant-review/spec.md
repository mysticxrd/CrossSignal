# Merchant review for E1

The owner wants to read a proposal as a merchant before seeing the evaluator's questions. The first decision is whether the evidence is enough to decide safely. A well-supported rejection counts. The simulator's automatic approval cannot answer this question.

## Sequence

1. Open one verified proposal. Show the store alert, proposed changes and exposure, priced amounts, expiry, the agent's own explanation, asks, risks and confirmations in a single reading column. Keep order IDs and cited records available by keyboard with counts visible. Put navigation in the header and progress below the proposal. Open the first impression inline on demand. Leave the existing direct path to observation for runs without a proposal.
2. After a successful save, inspect the chronological trace beside the notes. Build this in five successive PRs.
   - **02a Historical request reconstruction.** Use the pinned batch, verified attempt chain and frozen harness data to restore the original system prompt, trigger, ordered schemas, settings, tool restrictions and cumulative messages. Match both SHA-256 and UTF-8 byte length before masking. Keep recorded facts separate from verified reconstruction and label redactions. Withhold unavailable or failed inputs. Never execute historical code at runtime, substitute the latest prompt or save raw copies.
   - **02b Turn history and evidence delivery.** Follow restarts, sends, retries, missing replies, calls, refusals, errors, nudges, forced proposals and separate shortening requests. Match result text and call ID. Show whether evidence returned, entered history, appeared in a verified request and had a recorded reply, including when no request followed. Understanding cannot be inferred.
   - **02c Privacy-safe chronological trace explorer.** The server withholds all trace data until the first impression is saved for a proposal. Keep the no-proposal path. Arrange attempts, invocations and nested calls on the left, selected detail in the center and notes on the right. Use keyboard-accessible tabs on narrow screens.
   - **02d Complete invocation inspector.** Expand Inputs, Outputs and Metadata. Highlight new context and collapse repeated context with full masked expansion. Include tool changes, proposals before and after shortening, actual truncation, limits, usage, timing, settings, attempts, reservations, settlements and provenance. Show reasoning token counts when recorded and exclude reasoning text. Leave missing values unknown.
   - **02e Persistent annotations and first-failure pin.** Keep one open-ended review per run. The owner chose an optional pointer to an exact attempt head and turn or tool event. Separate per-call reviews would fragment the account. Preserve SQLite history, first impression, corrections, revisions and idempotency. Keep drafts and pins through navigation and failed saves. Suggest no diagnoses.
3. Only after complete independent batch review, compare the original judgment with action correctness, simulated approval, execution and the 48-hour result separately. Withhold grades, ground truth and outcomes until that stage.

## Boundaries and proof

The revised Phase 1 keeps the merged work and tracks remaining gaps separately. The owner reviews dev-2 first. A second reviewer works blind on committed overlap. Neither sees automated hints, diagnoses, groups, grades, truth, execution or watch results during independent review. Phase 1 consumes any frozen cohort and overlap commitments at disclosure time. Assignment creation and reconciliation belong to Phase 2.

EVAL-01 freezes the default v3 and v4 request formats in Git. Each new attempt binds its batch plan and model card to the log chain. Register a new harness with frozen data and fictional byte comparisons before relying on it for review. An unregistered format or missing historical pin cannot support an exact display.

Keep the existing local reader, run identity checks, redaction, server-side visibility rules and append-only notes. A bad log must fail closed. Never infer a missing effect or rewrite the agent's prose. No new model calls, scoring, judge tuning or test reveal.

Use offline fixtures to check keyboard access, narrow screens, save failure and retry, corrections and comparison access. Check saved development runs using isolated notes and report only counts. A human still needs to judge whether this layout helps.

The alternatives are an always-visible form and a single page with every stage expanded. Both put evaluation cues in the merchant's reading path. The design borrows one-at-a-time review from [LangSmith](https://docs.langchain.com/langsmith/annotation-queues) and role-specific evidence from [Arize](https://arize.com/blog/alignment-is-a-human-ai-workflow-custom-views/).
