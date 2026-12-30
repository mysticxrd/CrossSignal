# Merchant demo redesign

The merchant demo says the right things (`.scratch/simpler-merchant-demo/`), but the owner dislikes its colours, layouts, buttons and overall look. This task gives it a look of its own, and draws the money instead of only writing it.

It changes no figure, finding, decision or prepared result, and every rule in the two earlier specs still holds. That includes at most 60 words on a screen before anything is opened.

## Owner's decisions

1. Redesign the colours, layouts, buttons and overall UI (2026-12-29).
2. The "shutter paint" look, picked from the looks offered (2026-12-29).
3. Build it in two slices (2026-12-29).

## The look

A painted shop shutter: mint, deep green and tangerine on white, with a dark version. The type is Anek Latin, from an Indian type foundry, under an open licence.

**A colour means one thing wherever money is drawn.**

| Drawn as | Means |
|---|---|
| Solid green | The store counted it |
| Tangerine | Customers paid it, and the store does not count it |
| Empty, with a dashed edge | Nothing explains it, or it is missing |
| Tangerine stripes | The payment could not be placed in time |

The amount behind each part of a drawing is in words beside it, or in the fold on the same screen, so nothing rests on colour alone.

## Layout

Each screen has three parts: what it says, the money it is about, and what a person can do. They sit side by side when there is room and stack on a phone, with the main button above whatever unfolds.

## Rules

- A drawing is to scale, and a test measures it. A drawing that is only roughly right is worse than none.
- The page asks for nothing from anywhere, so the font travels inside it. The page grows from about 80 KB to about 200 KB.
- One filled button a screen: the next step. Going back is a link.
- The evidence panel keeps its own code and takes the new colours and type.

## Slices

1. **The new look**: colours, type, layout and buttons, with the alert and the answer drawn.
2. **Draw the orders and the days**: a slip for each order on the decision and its results. At the end, both days' revenue, and what customers paid in them that the store does not count.

The first slice alone leaves an empty mint half on wide screens, which the second fills, so there is no deploy between them.

## Proof bars

| Measure | Bar |
|---|---|
| Drawn sizes against their amounts | within half a percentage point |
| Words on a screen before anything is opened | at most 60 |
| Accessibility faults the checks find, light and dark, laptop and phone | 0 |
| Requests the page makes | 0 |
| Figures, findings and standings changed | 0 |

Rejected: a font loaded from a font service, which would tell another company about every visit; and new colours on the present layout, since the layout was part of the complaint.
