# 10: Record the first incident's AI investigation

**What to build:** The first incident becomes a genuine recorded AI investigation of a purpose-built fictional store, checked against its log, and the investigation and findings screens show it. **Needs the owner's separate word before any model call.**

**Blocked by:** 04, and the owner's word

**Status:** done

Built in two parts. **10a, free:** the two-part fix in the data format, the recorder (`scripts/merchant-demo-record.mjs`), these rules, and a rehearsal with no AI. **10b, paid, on the owner's separate word:** the three runs, the published report, and the chosen recording on the screens.

## Agreed with the owner before the first run (2026-12-25)

**The store.** Seed `merchant-demo-1`: Razorpay's messages to the store start failing at 09:00 on 18 November 2026, and the alert comes at 15:00. Revenue is 25.72% below the same hours a week earlier, a gap of ₹1,15,241. Seven orders worth ₹27,247 are paid in Razorpay and still pending in the store. The other ₹87,994 is ordinary variation, which nothing explains. It was picked by hand from 24 candidates made by code, before any AI saw one, and it is no evaluation case. `merchant-demo/recording.mjs` pins it by hash.

**The runs.** DeepSeek V4.1 Flash on Nebius, prompt v4: three runs, one after another, and never a fourth. A run that the provider cut off, or that crashed, restarts once, as the batch runner always does. Expected cost $0.15 to $0.30. Hard limit **$2** over all of them, restarts and stopped commands included, tested before each request. The limit can stop the later runs. The recorder refuses to go on if a log is missing, or if the prompt, the tools or the loop's settings have changed.

**Which run is shown.** The first that passes all five checks, even if a later one reads better:

1. It finished with a fix to propose.
2. Its log replays exactly. A request that had to be sent again fails this, since a replay cannot rebuild it.
3. Its evidence can be shown.
4. It marks paid only unpaid orders whose money Razorpay holds, as code read them when it priced the proposal.
5. It proposes only what the demo can show: `mark_orders_paid`, with or without `enable_webhook`.

If none passes, stop and ask the owner. No grade is read.

**What is reported.** Every run and restart: what it concluded, what it cost, and why it was or was not shown. The report says that the store was picked by hand, and that passing the checks does not prove the AI right.

**The words.** We write the short captions from the calls in the log, the owner checks them, and the screen says they are ours.

**Fit is reported beside the checks, and is not one of them.** The demo's format needs each order's record and payment cited, so a run can pass all five and still not fit. If the chosen run does not fit, the owner settles it in 10b; a later run is not taken instead.

**Before the 10b worktree goes:** the logs in `outputs/merchant-demo/` are paid for and gitignored, so copy them to the home checkout.

## What happened (2026-12-25)

Run 1 is shown: it was the first to pass all five checks. The published report is `reports/merchant-demo/first-recording.md`.

**What is committed.** The incident, and a copy of run 1's log with emails and phone numbers masked. The evidence code reads only an original log, by design, so the full rebuild runs where the original is kept (the home checkout, gitignored). Everywhere else, the tests check the alert, the proposal, every calculated figure and every record against the masked copy.

**The misfit, and the owner's decision.** The AI read all seven orders and never opened their payments, so the format had no payment record for them. The owner chose to accept the report that compares the store with Razorpay as proof, and only when its count and rupees match the proposed orders exactly. The screen says so. A payment record that says otherwise still refuses the incident. Rejected: adding payment records the AI never opened, and showing no recording.

**The words.** The owner read the captions and approved them (2026-12-26).

**Not proposed.** The AI did not propose repairing the connection. The findings screen says that new orders could still get stuck.

## Done when

- [x] The fictional store is designed and agreed with the owner first.
- [x] The runs, their model, the most they can spend and how a recording is chosen are written down before the first run, and every run made is reported.
- [x] The recording's evidence, alert and proposal are worked out again from its log and must match.
- [x] Every step stands for calls the log holds, and a person has checked the words beside each finding.
- [x] Where the recording does not fit the data format or the screens, that is reported and settled before the decision card is built.
- [x] No evaluation, held-out or one-time case is used, and no grade is read.
