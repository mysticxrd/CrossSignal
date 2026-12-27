# Recording the demo's second investigation

On 27 December 2026, DeepSeek V4.1 Flash on Nebius (`deepseek-ai/DeepSeek-V4.1-Flash-1017`, prompt v4) investigated a second simulated store three times. The merchant demo shows run 3. All three runs and the one restart are reported here. Nebius charged $0.1194. Another $0.1652 is held at its worst case, because two cut-off requests never returned their cost. The limit was $2.

**What this does not show.** We picked the store by hand from 356 attempts made by code, before any AI saw one. Three runs on one store do not measure how good the investigator is. Passing the checks below means a run can be shown, not that the AI was right. No grade was read.

## The store

Store `merchant-demo-2`, built by code. From 00:00 on 18 November 2026, 42% fewer people visit, and the alert comes at midnight, as the day ends. Revenue is ₹2,58,804.73 against ₹3,93,403.08 a week earlier: down 34.21%, a gap of ₹1,34,598.35. Without the drop in visits it would have been about 2% down. Nothing in the store is broken, and no paid order is stuck.

## The runs

| Run | What it concluded | Fix it proposed | Cost | Shown? |
|---|---|---|---|---|
| 1 | Nothing: Nebius was overloaded and cut it off | None | $0.0269 charged, $0.0973 held | No: it did not finish |
| 1, restarted | Nothing: overloaded again, then the connection failed | None | $0.0126 charged, $0.0679 held | No: it did not finish |
| 2 | Fewer visitors | None | $0.0510 | No: it asked the merchant about two orders whose payments failed |
| 3 | Fewer visitors | None | $0.0288 | Yes: the first to pass all four checks |

The rule was committed before the first run (`4c7063b`): show the first run that finished and recommends changing nothing, replays exactly from its log, has evidence that can be shown, and leaves the merchant no order to decide about. No run proposed a fix. Both runs that finished named the cause the store was built with.

Run 2 also reported three other problems: the two failed payments, customers whose coupon codes were refused, and an older Razorpay plugin.

## What is weak in the run we show

- **It raised a problem that the recommendation does not mention.** Four customers wrote that the checkout refused their coupon code. The demo lists this as Likely and tells the merchant to check the codes. Whether they were meant to work is Unknown. The recommendation still says that no repair was found.
- **It got a date wrong.** It wrote that the last website change came before the day it compared with. The change went live on 12 November, and that day was the 11th. The demo's caption gives the right date.
- **It described the drop too broadly.** It wrote that visits were down “on quiet and peak days alike”. Its own report by day shows only 18 November well below the week before.
- **One figure was not tied to a report.** Code marked the “4” in its “GA4” as unchecked. That is a name and not a figure, so nothing is wrong with the numbers.
- **It does not say why fewer people came.** Nothing in the store could tell it. The demo lists this as Unknown.

## Checking it

`merchant-demo/recordings/no-change.jsonl` is a copy of run 3's log with emails and phone numbers masked. The customers are made up. The original is kept privately, and the copy names its sha256. With the original, `node scripts/merchant-demo-recorded.mjs --second --log <original>` works out the whole incident again. Without it, `--second --check` works out the alert and the lack of a proposal from the copy and the store, and checks that every calculated figure and every record in the evidence is in the copy's results. The evidence hides what customers wrote, so a test checks the coupon caption against the messages in the copy. The short captions are ours, not the AI's.

What happens in the 48 hours after the recommendation is not prepared yet (ticket 14).
