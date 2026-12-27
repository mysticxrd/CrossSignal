# 13: Record the no-change incident's AI investigation

**What to build:** The no-change incident becomes a genuine recorded AI investigation, made and checked the way the first one was. **Needs the owner's separate word before any model call.**

**Blocked by:** 09, and the owner's word

**Status:** done

## Rules, written before the first run (2026-12-27)

The owner asked for this ticket on 2026-12-27. Everything below was committed and pushed before any AI saw the store.

**The store.** Seed `merchant-demo-2-29`: from 00:00 on 18 November 2026, 42% fewer people visit, and the alert comes at midnight, as the day ends. Revenue is ₹2,58,804.73 against ₹3,93,403.08 a week earlier: down 34.21%, a gap of ₹1,34,598.35. Without the drop in visits it would have been about 2% down. Visits are 2,393 against 3,809. Nothing in the store is broken, and no paid order is stuck. It was picked by hand from 356 attempts made by code, before any AI saw one, and it is no evaluation case. `merchant-demo/recording.mjs` pins it by hash.

**The runs.** As for the first incident: DeepSeek V4.1 Flash on Nebius, prompt v4, three runs, one after another, and never a fourth. A run that the provider cut off, or that crashed, restarts once. Hard limit **$2** over all of them, restarts included, tested before each request. The first incident's three cost $0.12.

**Which run is shown.** The first that passes all four checks, even if a later one reads better:

1. It finished, and recommends changing nothing.
2. Its log replays exactly.
3. Its evidence can be shown.
4. It leaves the merchant no order to decide about, since the page says that there is nothing to decide.

If none passes, stop and ask the owner. A run that proposes a fix fails the first check, and is reported with the fix it proposed. The cause a run names is not a check: whatever it says is shown, and the report compares it with how the store was built. No grade is read.

**What is reported.** Every run and restart: what it concluded, what it cost, and why it was or was not shown. Fit with the demo's format is reported beside the checks. So is any other problem a run mentions, because the page has no place for one.

**The follow-up.** The page says that the 48 hours are not prepared yet, until ticket 14 runs the simulator. A follow-up written by hand must not follow a real recording.

## What happened (2026-12-27)

Three runs, one of them restarted once. The provider cut off run 1 and its restart. Runs 2 and 3 both blamed fewer visitors and proposed no fix. Run 2 asked about two orders, so it failed check 4. Run 3 passed all four and is shown. Charged $0.1194, with $0.1652 more held at its worst case. The full account is `reports/merchant-demo/second-recording.md`.

The handwritten `no-change.json` is no longer on the page. Tests still use it for the follow-up screens. The new captions await the owner's reading.

## Done when

- [x] The fictional store, the runs, their limits and how a recording is chosen are written down before the first run, and every run made is reported.
- [x] The recording's evidence, alert and lack of a proposal are worked out again from its log and must match.
- [x] If the investigator proposes a fix instead, that is reported, not hidden or rerun until it goes away.
- [x] No evaluation, held-out or one-time case is used, and no grade is read.
