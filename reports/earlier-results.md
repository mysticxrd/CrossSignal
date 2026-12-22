# Earlier results

The work before E1: the recorded demo, the first benchmark (W1), the twin cases and order recovery. Moved from the
README unchanged. E1 is in the [README](../README.md).

## What the demo shows

One recorded investigation, replayed read-only: every tool call the model made, what came back, its finding and
recommendation, and the grade a separate grader gave it against a frozen answer key. Nothing on the page calls a
model or changes anything, and the Approve button is disabled. Each replay is labelled with its run id, date and model.

The demo run is case B17, where a checkout deploy broke validation for mobile shoppers. The tool-using model queried
revenue twice and engineering once, blamed the deploy and recommended a rollback for a person to approve: 5/5. The
page links the other two recorded runs of the same case, including the one that scored 0/5.

## Results so far (W1)

`gemini-3.5-flash-lite` on the Gemini free tier with LOW thinking (profile `low`), commit `a37afcc`, run on
2026-10-06. Five cases built on a real store's daily traffic and sales; each incident was injected into those rows and
labelled before any run, and the deploys, health readings and support messages are synthetic. Three batches, each one
fresh run of every case with every method. A run scores one point per check passed: status, cause, change, segment
and rollback.

| Case | What happened | Single-shot model | Tool-using model | Rules |
|---|---|---|---|---|
| B16 | Traffic mix shifted away from desktop | 4/15 | 7/15 | 2/5 |
| B17 | A checkout deploy broke validation on mobile | 13/15 | 10/15 | 5/5 |
| B18 | The payment provider had an incident | 11/15 | 9/15 | 1/5 |
| B19 | No incident, only the ordinary weekly dip | 11/15 | 11/15 | 3/5 |
| B20 | Data arrived late; the right answer is "not enough evidence" | 0/15 | 2/15 | 5/5 |
| **All** | | **39/75 (52%)** | **39/75 (52%)** | **16/25 (64%)** |

Rules is the no-model baseline in `db/benchmark/daily-rules.mjs`. It scores the same in every batch, so it is shown
per batch; its rules were written for these incident families, so read it as a reference point, not a rival.

| Mean per run | Single-shot | Tool-using |
|---|---|---|
| Tokens (input + output) | 5,439 | 25,904 |
| Gemini requests | 3.1 | 17.6 |
| Wall time (free-tier spacing included) | 16.3 s | 84.5 s |

What it says so far:

- Letting the model call tools did not beat one well-packed prompt: both scored 39/75, and tool use cost about
  five times the tokens and time.
- Both models fail B20. Asked about a drop the data cannot explain, they name a cause anyway.
- The sample is small. Batch-to-batch swings (the tool-using model scored 5, 0 and 5 on B17) are as large as the
  gap between methods.

The full comparison, with per-check results, how runs ended and how each check is graded, is in
[reports/b01-w1/COMPARISON.md](b01-w1/COMPARISON.md), written by `tests/evaluator/compare-b01.mjs`.

## Since W1

Two questions came out of W1, and each has a committed report. Everything in this section is simulated.

### Did the model read the evidence, or guess? (twin cases)

B21 to B24 are two pairs of cases that show the same evidence and hide opposite truths, so an answer that never
reads the deciding rows cannot be right on both. The same grader also scores answers that read nothing at all.

| Who | Checks passed |
|---|---|
| Always abstain, keeping an outage open | 13/20 a batch, 39/60 over three |
| Rules, the no-model baseline | 14/20 a batch, 42/60 over three |
| Single-shot model | 33/60 |
| Tool-using model | 34/60 |

`gemini-3.5-flash-lite`, profile `minimal`, commit `97e1bff`, three batches. Neither model beat an answer that
ignores the data, so a score on these cases is not yet evidence of reading.
[reports/b01-twins/COMPARISON.md](b01-twins/COMPARISON.md) has the per-case answers.

### Can a model beat a script? (order recovery)

A second world is anchored to two public bug reports against Razorpay's WooCommerce plugin, issues
[#670](https://github.com/razorpay/razorpay-woocommerce/issues/670) and
[#664](https://github.com/razorpay/razorpay-woocommerce/issues/664). The reports are real; every order, message
and merchant answer is invented, and the plugin was never run. Each method decides what to do with a queue of
stuck orders. Cost, lower is better: right 0, asking a person 1, wrong final state 3, wrong capture 10.

| Method (no model in any of them) | #670, six orders | #664, four orders |
|---|---|---|
| Do nothing | 15 | 9 |
| Always ask a person | 6 | 4 |
| Fields script | 23 | 1 |
| Fields script, asking wherever there is a message | 3 | same as fields |
| Words script: three keyword rules | 1 | same as fields |

Built: the simulator, the scripts and the grader. Planned: the model, approval and a page. The keyword rules were
written after reading the three messages they score on, and they reach the lowest cost the grader allows. So these
orders cannot show a model beating a script. A model can only tie.

The fair test is ten further #670 orders that no script and no model has been scored on. Their files are kept
out of this repository and only their SHA-256 hashes are published, in
[reports/order-recovery/heldout-670.commitment.json](order-recovery/heldout-670.commitment.json). The
model's prompt gets committed before the orders do, so git history shows which came first. The win rule was
written down in advance: the model must cost less than the best script in each of three runs, make no wrong
capture and cite the records that decide each order. A tie goes to the script and a loss is published.

Limits: a model wrote the ten orders and another model reviewed them; no person labelled them. The hashes show
the files did not change after sealing. They do not show that nobody read them.
[reports/order-recovery/heldout-670.md](order-recovery/heldout-670.md) has the full account, beside the
reports for [#670](order-recovery/razorpay-670.md) and [#664](order-recovery/razorpay-664.md).

## How a replay is checked

There are two checks, one inside the recording and one outside it.

1. **Chain intact.** Each row's hash covers the row before it, as the recorder wrote them. This catches a careless
   edit but not a careful one: whoever edits a row can recompute every hash after it.
2. **Timestamped.** Each recording's sha256 is timestamped with [OpenTimestamps](https://opentimestamps.org), which
   commits it to a Bitcoin block (`db/replays/<runId>.json.ots`). The page hashes its own copy, and if the bytes no
   longer match the stamp it hides the finding and the grade. A rewritten recording would need a new stamp, and that
   stamp would carry a later date.

To check one yourself, download a recording from `db/replays/` with its `.ots` file and drop both on
opentimestamps.org. The timestamp proves the file has not changed since it was stamped. It cannot prove what
happened before then (the W1 runs were recorded on 2026-10-06 and stamped on 2026-10-13), or that the replies came
from Gemini, because Google does not sign them.
