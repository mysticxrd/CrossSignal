# 16: Clean up the demo's screens

**What to build:** One clean-up pass over every screen of the finished demo, so that each says what the visitor needs and nothing twice. The checklist is [deslop-ui](https://github.com/gwevans/skills/blob/main/skills/deslop-ui/SKILL.md): read it at the link; don't install it or copy its text into this repository. Where it disagrees with this ticket, this ticket wins.

**Blocked by:** 15

**Status:** done

Carried by `.scratch/simpler-merchant-demo/`, tickets 01 to 03, and closed by its ticket 03. There, each finding carries the meaning of its own label, and the findings are folded on the answer screen.

- [x] No screen states the same fact twice.
- [x] No `|` or `·` joins words or facts, including separators added by CSS and in the page title; the layout separates them instead.
- [x] Grey text that adds nothing is gone.
- [x] No box has a coloured left border. Confirmed, Likely and Unknown can still be told apart without relying on colour.
- [x] These stay visible, though they can be shorter, and none moves into a tooltip: the disclosure on every screen, the meanings of Confirmed, Likely and Unknown, and the limits listed under "Before you decide".
- [x] No behaviour, figure or evidence changes. Tests change only where they check wording or layout this ticket changes.
- [x] The browser tests and accessibility checks still pass, on a phone and a desktop size.
- [x] The owner has seen before and after screenshots of every screen, at laptop and phone sizes.
