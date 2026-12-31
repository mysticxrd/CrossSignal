# Merchant dashboard

The merchant demo tells its story one screen at a time. The owner wants "a very usable dashboard with good UX, which is not the current state of the merchant demo" (2026-12-31). A merchant should see the state of the store at once, look into any part in any order, and decide without losing the figures.

This replaces the step-by-step pages with one dashboard that holds both stores. No model runs, and no finding, decision or prepared result changes.

## Owner's decisions

1. Build a dashboard instead of the guided story (2026-12-31).
2. After 48 hours, lead with the paid orders that are stuck, and show both comparisons: the average of earlier weeks, which the verdict uses, and one week earlier (choice A, 2026-12-31). The verdict's rule is not touched.
3. Four slices, in the order below (2026-12-31).

## What it shows

- **Stores**: a list of both, each with its state. Picking one shows it, and what was decided in the other is kept.
- **Figures**: store revenue in the last 24 hours, the money not counted, and what the investigation left unexplained.
- **Chart**: seven days of store revenue beside the same day a week earlier, and the two follow-up days when 48 hours have passed. A day past the alert line is marked.
- **Where the missing money went**: the gap in its parts, drawn to scale.
- **Decision**: approve or reject, always in reach, and undone by starting again.
- **Time switch**: at the alert, or 48 hours later. The later view opens only after a decision that has a follow-up.
- **Tabs**: findings, checks made, orders, and activity. Evidence opens at the side, and the figures stay in view.

## How it works

1. `merchant-demo/history.mjs` reads the week before the alert, and the last day's orders, from the recording's own store. `scripts/merchant-demo-recorded.mjs` writes them into the incident file.
2. `merchant-demo/incident.mjs` checks them against the alert and the proposal, and works out every total, group and mark. A file that disagrees with itself is refused, so no page is made from it.
3. `merchant-demo/dashboard.mjs` makes one page from both incidents. It asks for nothing from anywhere.
4. A decision and the time switch only choose which prepared result shows. They live in the page's memory, and a reload starts again.

Days run from alert hour to alert hour, not midnight to midnight. The last bar is then the alert's own figure, and the follow-up days carry straight on from it.

## Rules

- These rules of the earlier specs still hold: the notice that the store is simulated is always in view; findings keep Confirmed, Likely or Unknown; limits and the unexplained part are never hidden; no private run details show.
- These two do not hold on the dashboard: at most 60 words on a screen, and one screen at a time.
- The look stays: green for counted, tangerine for paid but not counted, a dashed edge for missing. Colour never stands alone.
- Say "store revenue", never "sales" (`GLOSSARY.md`).

## Slices

1. Daily figures and orders
2. The dashboard page: stores, figures and chart
3. Decide, look 48 hours later, and see the activity
4. Findings, checks and orders in tabs, then replace the old pages

The old pages stay as they are until slice 4.

## Proof bars

| Measure | Bar | What else could move it, and how to tell |
|---|---|---|
| The last day in the chart against the alert | equal to the paisa | Both could be wrong together; the days are also counted apart from this code |
| Paid orders listed against the last day | equal in count and worth | An order placed one day and paid the next; the reader refuses it |
| Drawn sizes against their amounts | within half a percentage point | A bar cut off by its box; the test measures the drawn size, not the style |
| Clicks from opening the page to any store's decision, findings or orders | at most 2 | |
| Sideways scrolling at 320, 768, 1024 and 1920 pixels wide | none | |
| Accessibility faults the checks find, light and dark, laptop and phone | 0 | |
| Requests the page makes | 0 | |
| Findings, standings and verdicts changed | 0 | |

A person finding it easy is a separate question, and only the five viewers can answer it (`.scratch/merchant-demo/`, ticket 12).

## Rejected

- Midnight-to-midnight days: the last one would be cut short at 15:00 and match no figure in the alert.
- Leading the 48-hour view with "revenue is back": it is, against the average, yet 59 paid orders worth ₹6,46,276.87 are stuck.
- A chart library: it would be the page's largest part, to draw nine pairs of bars.
