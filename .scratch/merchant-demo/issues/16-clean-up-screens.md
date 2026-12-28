# 16: Clean up the demo's screens

**What to build:** One clean-up pass over every screen of the finished demo, so that each says what the visitor needs and nothing twice. The checklist is [deslop-ui](https://github.com/gwevans/skills/blob/main/skills/deslop-ui/SKILL.md): read it at the link; don't install it or copy its text into this repository. Where it disagrees with this ticket, this ticket wins.

**Blocked by:** 15

**Status:** ready-for-agent

Carried by `.scratch/simpler-merchant-demo/`, tickets 01 to 03, and closed by its ticket 03. Don't build it on its own.

- [ ] No screen states the same fact twice.
- [ ] No `|` or `·` joins words or facts, including separators added by CSS and in the page title; the layout separates them instead.
- [ ] Grey text that adds nothing is gone.
- [ ] No box has a coloured left border. Confirmed, Likely and Unknown can still be told apart without relying on colour.
- [ ] These stay visible, though they can be shorter, and none moves into a tooltip: the disclosure on every screen, the meanings of Confirmed, Likely and Unknown, and the limits listed under "Before you decide".
- [ ] No behaviour, figure or evidence changes. Tests change only where they check wording or layout this ticket changes.
- [ ] The browser tests and accessibility checks still pass, on a phone and a desktop size.
- [ ] The owner has seen before and after screenshots of every screen, at laptop and phone sizes.
