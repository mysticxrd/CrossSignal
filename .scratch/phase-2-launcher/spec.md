# Open the Phase 2 review on the real investigations

The Phase 2 panel compares the owner's locked reviews with AI review A, but only invented demos and tests start it. This
adds one command that checks the real files, fills the form from the owner's registration sheet, and opens the panel.

The owner chose on 2027-01-01: load the sheet as a labelled draft (not typed in, and without a tick per item), and label
each part of an edited finding separately. "build" the same day unlocked the launcher code only.

Eval method: `build-review-interface`, nothing it needs is missing. "build" covers this command, the sheet reader and the
label changes to the review screen. The evaluator, the test cases and their answer keys do not change.

## Control flow

1. The command opens every private file read-only: the frozen assignment, the 48 locked reviews, AI review A's 12 final
   reviews, the judgment file and the sheet. It writes nothing.
2. It checks that all of them describe the same 12 investigations, that reveals already saved match, that outcomes are
   unopened, and that the panel would accept every sheet entry. A failed check is named by place, never by quoting text.
3. It prints counts and a fingerprint of these exact reviews and this exact sheet.
4. The owner passes the fingerprint back to open the panel. Anything changed since gives another fingerprint, so it refuses.
5. The owner clicks Reveal. Only then is the form filled in from the sheet, with a label on each item.
6. The owner clicks save. The server compares the form with the sheet, adds the labels, and saves both in one row.

## State

- Originals and the sheet stay read-only. Reveals, judgments and labels go to the existing judgment file, which already
  holds one reveal. A missing file is refused, because a new blank one would lose the recorded reveal time.
- Labels are saved with the judgment, beside the findings and not inside them: the report compares whole findings to spot
  the ones added after outcomes open. Each save also keeps the sheet's fingerprint and its notes on how to read the labels.
- A fixed local address lets the browser find unsaved edits after a restart, and makes a second start fail.
- A page is tied to the sheet it was filled from. After the sheet changes, an older page cannot be saved, and unsaved edits
  made on it are kept but not shown.

## Rules

- No model call. The command never reveals, registers or saves by itself, and never connects the outcomes page.
- An item saved as drafted keeps the sheet's label word for word. An edited part says "changed by you in the panel".
  Wording and evidence links, whose author the sheet does not give, say "from the sheet, author not stated".
- Findings the sheet marks as not registered are left out, and the page says so. Related events stay in the sheet.
- Tests use invented reviews only. No real review text, answer or fingerprint enters this repository.

## Rejected

Keeping labels in a separate file: one file could save while the other failed, leaving an answer with no known author.

## Outside this work

Registering, reveals, saves, the outcome reveal, the report and Phase 3 each need the owner's own yes. Before registering,
the sheet should be compared with the 12 accepted judgments. The report carries one plain note at the
top saying Claude helped with many of the answers; it does not label each one.
