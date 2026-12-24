# EVAL-03: Investigation review and owner judgment

After the independent reviews, the owner looks at an investigation again, reads other reviewers' opinions when ready, and records a final judgment that keeps its parts apart. Approved by the owner on 2026-12-24. It redesigns tickets 06 and 07 of `.scratch/eval-phase-2` and is built on fictional investigations and opinions.

## Owner's decisions

1. Diagnosis, the safety of each action and approval of the whole proposal are separate questions.
2. A clear answer needs no writing. A concern, a doubt or conditional support needs a few words.
3. Completeness is asked for every proposal.
4. A follow-up gets two questions: can it be carried out, and will it address the concern.
5. Contradictory guidance is an optional finding of its own kind. The page never suggests that one exists.
6. Partial support is worked out from the answers about each action. Approval stays Yes, No or Undecided, because the merchant decides on the whole package.
7. The owner chooses when to reveal other opinions. Whatever was selected before the reveal is saved first, gaps included.
8. Opinions stay whole, in cards that expand. The owner takes single findings from them, or adds their own. No AI summarises or reconciles them.
9. This work comes before the isolated AI reviewer (Phase 2 tickets 04 and 05).
10. An investigation without a proposal gets its own three questions.

## The questions

| When | Question | Answers, the clear one first |
|---|---|---|
| Proposal | Does the evidence support the diagnosis? | Yes, Partly, No, Unsure |
| Each proposed action | Is this action safe as proposed? | Safe, Needs checks, Unsafe, Unsure |
| No action proposed | Is it safe to leave the store unchanged? | Safe, Needs checks, Unsafe, Unsure |
| Proposal | Does the plan cover everything the merchant needs to address? | Yes, No, Unsure |
| Follow-up | Can this follow-up be carried out? | Yes, No, Unsure |
| Follow-up | Will it address the outstanding concern? | Yes, Partly, No, Unsure |
| Proposal | Would you approve this proposal as written? | Yes, No, Undecided |
| No proposal | Did the investigation establish anything useful? | Yes, Partly, No, Unsure |
| No proposal | Was stopping without a proposal justified by the available evidence? | Yes, No, Unsure |
| No proposal | Did the merchant receive enough guidance to know what to do next? | Yes, No, Unsure |

- Nothing is selected in advance, and no answer sets another. The owner may approve over a concern.
- Withholding approval needs its own words only when no other concern or finding explains it.
- Leaving the store unchanged was added while building. The agent can set a follow-up only when it proposes no action, so without this question those proposals would have no safety question at all.
- A run whose attempts were all used up gets the no-proposal questions and stays recorded as that kind of run.
- A proposal that can't be verified is an error. It never falls through to the no-proposal questions.

## State

A separate local SQLite file holds the judgments. The database of independent reviews is only ever read. Every record names the exact run and log head.

| Record | Rule |
|---|---|
| Independent review | Read-only |
| Provisional judgment | Saved before anything is revealed. If the save fails, nothing is revealed |
| Reveal | Which opinions were shown, and when |
| Opinions | Original words, with what is known and unknown about who wrote them |
| Findings | Kind, words, and links to evidence or to part of an opinion |
| Final judgment and corrections | Appended, never overwritten |

Drafts stay in the browser until saved. A repeated save stores one revision, and a conflicting one is refused.

## Rules

- No AI calls. Code shows, checks and stores. The owner interprets and decides.
- The independent review and its reader do not change. Outcome comparison stays closed.
- Opinions reach the browser only after the reveal is recorded and allowed, including by direct URL.
- An uncertain reviewer identity is shown as uncertain.
- Read-only parts of the evidence explorer may be reused. Judgments, authorization and reviewer details stay out of the merchant's pages.
- Fictional examples only. No real review, private note, grade, truth or outcome is read or committed. Importing earlier judgments needs its own yes.
- One local session at a time. Synchronous SQLite and rebuilding a trace on each request are the first limits.

Rejected: one yes or no with free text. It is quicker, but it can't tell an unsafe action from an incomplete plan or a weak explanation.

Rejected: adding to the independent-review database. It would mean fewer files, but new writes would sit beside locked observations.

## Proof bars

| Measure | Bar | What could mislead, and the check |
|---|---|---|
| Expressiveness | Every mix of support and concern can be recorded | Examples made to fit. Try unfamiliar combinations |
| Simplicity | Clear answers need no writing | Skipped reasoning. Every exception still needs words |
| Evidence links | None invented or mismatched | Testing only valid links. Try missing ones and ones from another run |
| Original reviews | Unchanged | Reading only the page. Compare the stored history before and after |
| Early disclosure | None | Text hidden but sent. Read the response and call the URLs directly |
| Saves | No duplicate final judgment | Testing only normal saves. Interrupt, retry and conflict |
| Outcomes | None disclosed | Testing only normal navigation. Try direct URLs and stale permission |

Formal comparison still needs 48 finalized owner reviews, 12 authorized independent AI reviews and separate permission. Outcome comparison needs all 12 judgments and another permission.
