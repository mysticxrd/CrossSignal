# Merchant dashboard: less template, more of this store

The dashboard works, but its opening is a row of big figures over small labels and its parts are boxed, tinted cards, so it could be any product's. The same amounts are said again in the figures, a bar, the card and the chart. The owner asked for ways to "de-slop the webpage", saw a working mockup, and said "build indigo" (2026-12-31).

No finding, decision, verdict or prepared result changes, and no model runs.

## Owner's decisions

1. Open with the comparison only this page can make: a week earlier, what Razorpay took, and what the store counted.
2. Indigo is for what can be pressed or is chosen. What was counted turns slate.
3. Two slices, in the order below.

## The opening

Three rows on one scale. Each row is the one above it, less a part that is drawn and named: first what stays unexplained, then the paid orders that the store does not count.

- A store whose evidence has no total from Razorpay in rupees compares orders instead. The page never works out a rupee total that the investigation did not record.
- `merchant-demo/incident.mjs` reads Razorpay's total from the evidence and refuses an incident where it is not the store's own figure plus the stuck orders. The page only draws it.
- Money that may not belong to the alert's day keeps a part of its own.
- 48 hours later, two rows: a week earlier, and what was counted with what is stuck.

## Rules that still hold

The simulation notice stays in view. Limits and the unexplained part are never hidden. Colour never stands alone. Say "store revenue", never "sales".

## Slices

1. Open with the two records side by side
2. Slate bars, flat card and grouped findings

## Proof bars

| Measure | Bar |
|---|---|
| Razorpay's total less the store's, against the stuck orders | equal to the paisa |
| Drawn widths against their amounts | within half a percentage point |
| Sideways scrolling, 320 to 1920 pixels wide | none |
| Accessibility faults the checks find, light and dark | 0 |
| Findings, standings and verdicts changed | 0 |

Whether merchants find it clearer is not measured here: the five viewers (`.scratch/merchant-demo/` ticket 12) answer that.
