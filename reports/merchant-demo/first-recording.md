# Recording the demo's first investigation

On 25 December 2026, DeepSeek V4.1 Flash on Nebius (`deepseek-ai/DeepSeek-V4.1-Flash-1017`, prompt v4) investigated one simulated store three times. The merchant demo shows run 1. All three runs are reported here. No run was restarted. Together they cost $0.1180, under a limit of $2.

**What this does not show.** We picked the store by hand from 24 made by code, before any AI saw one. Three runs on one store do not measure how good the investigator is. Passing the checks below means a run can be shown, not that the AI was right. No grade was read.

## The store

Store `merchant-demo-1`, built by code. Razorpay's messages to it stop arriving at 09:00 on 18 November 2026, and the alert comes at 15:00. Revenue is 25.72% below the same hours a week earlier, a gap of ₹1,15,241. Seven orders worth ₹27,247 are paid in Razorpay and still pending in the store. The other ₹87,994 is ordinary variation.

## The runs

| Run | What it concluded | Fix it proposed | Cost | Shown? |
|---|---|---|---|---|
| 1 | Razorpay's messages stopped reaching the store at about 09:00, leaving seven paid orders pending | Mark the seven orders paid. It also asked the owner whether to contact three customers whose payments failed | $0.0417 | Yes: the first to pass all five checks |
| 2 | Mostly fewer visitors, plus the same seven stuck orders | Capture payments, mark the seven orders paid, message the customers | $0.0372 | No: the demo cannot show capturing payments or messaging customers |
| 3 | Nothing: its last reply reached the length limit before it proposed anything | None | $0.0391 | No: it did not finish with a fix |

The rule was written before the first run: show the first run that finished with a fix, replays exactly from its log, has evidence that can be shown, marks paid only unpaid orders whose money Razorpay holds, and proposes only what the demo can show. The same store got three different outcomes, so one recording says little about the next.

## What is weak in the run we show

- **It fixes the damage and not the cause.** It did not propose repairing the connection, so new orders could still get stuck. The demo says so.
- **It described a stop and called it a delay.** It wrote that the messages stopped at about 09:00, which is how the store was built, but named the cause "delayed". The demo shows this cause as Likely, and why the messages stopped as Unknown.
- **It never opened the seven payment records.** It relied on a report that compares the store with Razorpay. That report counts exactly seven pending orders with captured payments, worth exactly the same ₹27,247.47, and no other pending order. The project's owner accepted this as proof, and the demo says so. The report uses the store's order totals, so it does not show what each payment was worth. In total, Razorpay's captured payments exceed the store's paid orders by exactly ₹27,247.47.
- **Its three questions are not in the demo.** They concern failed payments outside the proposed fix, and the demo has no place for them.
- **It compared a finished day with an unfinished one.** It suggested weaker demand from visits on 18 November, which had nine hours left. The demo's caption says that the two days cannot be compared fairly.

## Checking it

`merchant-demo/recordings/paid-but-pending.jsonl` is a copy of run 1's log with emails and phone numbers masked. The customers are made up. The project replays a run and reads its evidence only from an original log, so both were done on the original, which is kept privately and whose sha256 the copy names. With the original, `node scripts/merchant-demo-recorded.mjs --log <original>` works out the whole incident again. Without it, `node scripts/merchant-demo-recorded.mjs --check` works out the alert and the proposal from the copy and the store, and checks that every calculated figure and every record in the evidence is in the copy's results. The short captions are ours, not the AI's.
