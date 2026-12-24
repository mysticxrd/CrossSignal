# Interactive evidence explorer

Someone reading a merchant investigation selects a claim, sees the records behind it, the figures, time windows and gaps, and returns to the same place. The view says what was recorded, calculated, inferred, unchecked or unknown. It never implies that every claim was verified. The merchant-facing demo owns the surrounding journey and the decision controls. The reviewer workflow stays separate.

## Owner's decisions

1. Figures, record references and explanations are selectable, not every sentence.
2. Cited records come first. "What else was checked?" expands to the wider coverage.
3. A figure shows its calculation, the grouped report rows, filters and windows. There is no drill-down to the orders behind a total.
4. Evidence opens in a panel with its own Back and Close, beside the page on desktop and full screen on mobile. Closing restores scroll, expanded sections and focus.
5. Only discrepancies code can establish are highlighted, by one narrow rule. The conclusion is never reassessed.
6. The core comes first (tickets 01 to 04). Coverage detail and discrepancies (05 and 06) are deferred.

## Rules

- A citation means the investigation named a record. It does not mean the record proves the claim. There is no universal verified badge.
- Labels: **Recorded** (a system returned it), **Calculated** (code worked it out from a report), **Inferred** (the agent's explanation), **Unchecked** (no code backs it), **Unknown** (the evidence is missing).
- A label says how a claim was made, never what it cites. An explanation is always Inferred. A figure is Calculated only when code works it out again from the reports the run was shown. A figure the investigation typed is Unchecked, even when a report holds the same number.
- Explanations are named, not quoted: their words can hold a person's name, and the page the reader came from already shows them. The named cause is shown in code's own words.
- A calculated figure shows its working: the period, what it is compared with, when the report was run, the unit, the filters, the rows it counted and the sum. The rows are added up again and must equal the figure, or the evidence is withheld. The percentage is taken from the sentence code wrote, so it is rounded once.
- A period the report has no record of reads "No record", never 0. A group with nothing in a period the report does cover is a real 0. A period cut off because the report ran before it ended is called incomplete.
- A figure code could not work out says why, in code's own words. What the investigation asked for can hold anything, so it is not quoted.
- A record the text names by its full ID is selectable, and says when it was not cited. `#41` is not, since it could be an order or an issue. The reasons for asking the merchant about an order belong with the decision controls, so they are not selectable here.
- Citations belong to the whole proposal or to one side finding. Without a more precise relationship they stay labelled as investigation context. A number never belongs to a report because its value matches.
- A cited record is found, missing (no lookup returned it) or unavailable (a lookup that could have held it gave no usable answer). A Razorpay order looked up and found to have no payments says that instead.
- Records linked by conflicting identifiers read "Relationship uncertain". No order is chosen.
- Every observation keeps its own time. A repeated observation is one record, seen again.
- Each record type names the fields it may show. Names, contact details, customer messages, order notes, staff accounts and free-form deploy or issue text are left out, and the view says so. A plugin update in its fixed form is shown. Shown text is masked too.
- If integrity or masking fails, all the evidence is withheld with no detail.
- Preparing or opening evidence makes no provider call, writes nothing and changes no decision. Reasoning, delivery, grades, run identity, decisions and outcomes never enter the prepared data.

The display parts are read-only and separate from navigation, so the merchant explorer and EVAL-03 can each use them. The proposed host interface is `openEvidence({ investigationId, claimId, returnTo })`. The merchant demo has not approved it. Navigation state lives in browser memory. No database is added.

- Every view is prepared with the page, so opening one asks the server for nothing.
- A record a view names is selectable there. One that was neither cited nor named by its full ID says so, and that it is shown because identifiers connect it to one that was. The text may still mean it by "#41", so the view never says the investigation did not name it.
- The panel stands beside the page from 900 px wide and fills the screen below that. When it covers the page, keyboard focus cannot leave it.
- Back undoes one step, with the place inside the panel. From the first view it returns to the page. Close and Escape return from any depth.
- Returning puts back the page's scroll, its open sections and the keyboard focus, even when the reader moved the page meanwhile. The selected words keep their height on the screen when the panel narrows the page and its text wraps again, inside a scrolling box too. If the screen turned and that height is no longer on it, they come to the nearest edge.
- A page that draws itself again while the panel is open passes `returnTo` as an id, and gives its sections ids if they should reopen.
- Selecting another claim beside an open panel starts a new path from there.

Rejected: reusing the whole reviewer trace. It shows reasoning and delivery, and it is organised by turn rather than by claim.

## Proof bars

| Measure | Bar | What could mislead |
|---|---|---|
| Citation accuracy | 100% | Testing only records that exist. Include missing and conflicting identifiers |
| Calculations | Match the selected rows | A figure that is right by coincidence. Change rows and check which figures move |
| Time windows | All correct | Skipping cut-off windows and absent history |
| Coverage counts | Exact | Counting a repeated observation as a second record |
| Discrepancies | Zero false warnings | Testing only true conflicts |
| Privacy | Zero forbidden fields or seeded values | Checking visible text instead of the complete prepared data |
| Navigation | Returns to the exact place | Testing only a mouse on desktop |
| Independence | Zero provider calls, reviewer writes or decision changes | |

Fictional examples only: no frozen run logs, private review data, held-out or one-time cases, grades or outcomes.
