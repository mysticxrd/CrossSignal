# Simpler merchant demo

The merchant demo (`.scratch/merchant-demo/`) works but asks too much of a reader. Approving the first incident's fix means reading about 1,100 words over 10 screens, because every screen shows the answer, the reasoning and the proof together. This task shows the answer first and puts the rest one tap away.

It changes what is on the first look. It changes no figure, evidence, finding, decision or prepared result, and every rule in the merchant demo's spec still holds.

## Owner's decisions

1. Progressive disclosure, in three layers (2026-12-29).
2. The five checks fold into a list on the answer screen, instead of a step-by-step replay (2026-12-29). This replaces decision 2 of the merchant demo's spec once ticket 02 is merged.
3. No viewers and no deploy before this task is finished.

## Three layers

| Layer | Holds | Seen |
|---|---|---|
| Answer | One headline, one or two numbers, whatever changes the decision, one main button | Always |
| Why | What was checked, what is only likely, exact figures and times | One tap |
| Proof | The evidence panel, unchanged | One tap more |

**Hide what explains, never what changes the decision.** These are always on the first layer:

- that the store is simulated, whether an AI was recorded, and that no real money moves;
- the part of the drop that stays unexplained;
- every limit of the fix, on the decision screen;
- how certain each finding is.

## Journey

1. **Alert.** How far revenue is down, and by how much. "Find out why".
2. **Answer.** How much of the drop is explained, as one bar and two amounts. The likely cause and the five checks are folded.
3. **Decision.** The fix as a question, what it leaves undone, Approve or Reject.
4. **Result.** What changed.
5. **48 hours later.** One headline that carries both answers: whether revenue recovered, and whether more orders got stuck.

The second incident takes the same journey, with nothing to decide.

## Rules

- Headline money is rounded to the rupee, and headline percentages to a whole number. The exact figures are one tap away, on the same screen or with the findings.
- Labels explain themselves, such as "Confirmed by records", so no screen needs a key.
- Words follow `GLOSSARY.md`: store revenue, never "sales".
- Moving between screens closes the disclosure, so every screen starts at its answer.

## Slices

1. **Say less** on the alert, the decision and the disclosure.
2. **One answer screen** in place of the check screens and the findings.
3. **Clear endings**, the second incident's own screens, and who built this.

They also carry the merchant demo's ticket 16 (clean up the screens), which closes with the third.

## Proof bars

| Measure | Bar | What else could move it, and how to tell |
|---|---|---|
| Words on the public incidents' screens before anything is opened, without the one-line disclosure they share | at most 60 on each | A dropped warning also scores well, so each limit and the unexplained part are checked by name |
| Viewers who can say what was fixed and what stays unexplained | at least 4 of 5, in under two minutes | Speed alone can mean they skipped things, so their answers decide it |
| Figures, evidence and standings changed | 0 | |

Rejected: restyling the present screens. It is quicker and leaves the same 1,100 words.
