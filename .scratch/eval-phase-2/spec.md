# Phase 2 — Independent human discovery and AI comparison

Tickets 01–03 and the [EVAL-03 judgment panel](../eval-03-review/spec.md) are built. Reuse them. Test the smallest safe manual workflow before investing in automation.

The owner reviews all 48 investigations first. An isolated subscription agent later reviews 12 blind. This measures additional discoveries and disagreements. It cannot establish human inter-rater reliability or qualify an automated judge.

## Before the audit

1. Reuse the development discovery queue. Bind the canonical batch plan and every exact terminal run ID and log head, including verified restart history and disposition. One planned opportunity counts once. Refuse incomplete, unreadable, ambiguous or unexpected cohorts. The read-only discovery modes `--cohort-digest` and `--check-cohort <sha256>` report only the fingerprint. A fingerprint alone grants no permission.
2. After separate owner authorization, freeze the cohort and private assignment before any observations. Expect 16 cases with three repeats each, 33 proposals, nine without proposals and six exhausted. Select 8, 2 and 2 respectively, maximizing distinct cases with reproducible seeded tie-breaking. Keep the seed and membership private on the local machine. Bind them and the algorithm version to the cohort with a cryptographic commitment. Never reroll on retry or silently substitute evidence.
3. Enforce that commitment in the existing reader. After separate audit authorization, the owner saves a merchant impression before any proposal trace. Other investigations start at the trace. Keep one open-ended review per exact run per reviewer, optional first-failure pin, private drafts, deferral, retry and append-only corrections. A deferred run or draft cannot finish a review. Explicitly finish and lock the independent record only when all 48 trace observations are saved.

## Fictional pilot · 04–05

**Owner exception for fictional material only (2026-12-25).** For 04, test
observable compliance with a neutral instruction, disabled tools and a
complete event check per turn. Stop on a tool event, outside evidence,
an incomplete log or a reviewer reporting interference. An ephemeral
continuation may receive only its own prior packet and saved answer along
with the next packet. Unknown background access must be reported. This
exception cannot establish isolation or unlock any real review.

The owner can authorize this pilot alongside the audit. Use three invented investigations unrelated to the cohort. Keep one subscription, one set of neutral instructions and one fresh Codex or Claude Code context per investigation. Start with a manual handoff using existing masked views and private local SQLite history. Defer orchestration, dashboards and a new reviewer app. Automate only a measured bottleneck after a separate decision.

```mermaid
flowchart TD
  A[04 · Fictional handoff] --> B{Complete logs and no observed violations?}
  B -->|No or uncertain| C[Stop and document the gap]
  B -->|Yes| D{Recorded ending}
  D -->|Proposal| E[Save impression before trace access]
  D -->|No proposal or exhausted| F[Start at the trace]
  E --> G[05 · Neutral timeline and masked details on request]
  F --> G
  G --> H{Submission and citations valid?}
  H -->|No| I[Keep incomplete and retry same assignment]
  I --> A
  H -->|Yes| J[Save once and load the fictional pair in the panel]
  J --> K[After all three, decide whether manual review works]
```

A fresh chat or instructions alone cannot prove isolation. Test inherited context, briefing, project instructions, files, shell and tools. Block repository access, raw logs, other assignments, owner history, scoring and outcomes. Stop if these controls fail or cannot be verified. No paid fallback. Keep temporary evidence out of durable storage. Record what was available, delivered, undisclosed and cited. Delivery cannot establish comprehension.

Save one open-ended observation per exact run with the reviewer identity, model, instructions and evidence references. Reject missing, foreign or undelivered references. After a timeout, usage limit or failed write, check for an existing save before retrying the same assignment. Never count a retry twice.

Measure hands-on time, retries, coverage and isolation failures. Demonstrate all 12 assignment slots offline. Proceed only with verified isolation, valid saves and zero unauthorized disclosures. Report any remaining friction to the owner before scaling up.

## Independent review and comparison

```mermaid
flowchart TD
  A[01–03 · Authorized freeze before observations] -->|Owner authorizes audit| B[Review in batches and lock all 48]
  B --> D{Ready for real AI review?}
  C[04–05 · Successful fictional pilot] --> D
  D -->|Missing prerequisite or permission| E[Keep real evidence closed]
  D -->|Both complete and transmission approved| F[Finalize 12 blind reviews]
  F -->|Owner authorizes comparison| G[06 · Save second reading before revealing opinions]
  G --> H[07 · Owner adjudicates each pair]
  H -->|All 12 accounted for and outcomes authorized| I[08 · Compare recorded results and report]
```

Use the frozen 8 proposal, 2 no-proposal and 2 exhausted assignments. Repeat the proven handoff sequentially. Withhold suggestions, diagnoses from other reviewers, categories, grades, truth, execution and watch results throughout independent review. Recheck exact identities and permissions on every disclosure. Preserve the locked reviews, the owner's pre-reveal answers including gaps, and subsequent decisions as separate records.

## How to credit a discovery

Compare findings against the locked originals first. Then check the saved second reading to see what the owner discovered before reveal. The owner decides whether passages describe the same issue and whether the evidence supports it.

| Evidence | Report |
|---|---|
| Both originals identify the same supported issue | Independent agreement |
| Only the owner identifies a supported issue originally | Human-only finding |
| Owner first records it on rereading before reveal | Second-reading discovery, even if AI also found it |
| AI identifies it, neither owner reading does, and the owner verifies it | Additional AI contribution |
| Evidence contradicts the claim or leaves it uncertain | Unsupported or unresolved, shown separately |
| Later authorized evidence establishes a miss by both original reviewers | Shared miss, with the source and timing recorded |

Count a supported AI finding absent from the original owner review as new relative to that baseline. Show how many of those the owner also found on rereading. Credit only the remainder with adequate pre-reveal records as additional AI contributions. A gap is unknown. An adverse outcome alone cannot establish an observable miss.

## Phase 2 finish line

Deliver one descriptive report. Separate merchant agreement over eight proposal pairs from finding overlap over all 12. Include disagreements, misses, unresolved items, evidence coverage, review effort and additional AI contributions even if zero. Keep original merchant judgment, investigation evidence, action grade, simulated approval, execution and 48-hour watch separate. No agreement target or population inference.

Identify the short list of supported, consequential findings worth testing, considering merchant harm, recurrence, confidence and verification cost. Keep severe one-offs visible. An empty list is valid. Assisted grouping or analysis requires separate authorization and an owner-supplied sanitized extract. Confirm a failure on current main before proposing a fix. Regression implementation and later phases are separate decisions.

## Proof and scope

Use fictional offline tests for every slice. Count exact identities rather than submissions, verify reproducibility against fixed inputs, and probe direct access and interrupted saves. Require zero unauthorized disclosures and unchanged original history.

Use one local sequential review session at a time. Synchronous SQLite and trace reconstruction limit concurrency. The owner approves each slice and merges each PR. Building the capability never authorizes real assignment creation, audit, agent execution (even on fictional material) or disclosure.
