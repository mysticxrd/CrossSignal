# 06: Present the decision card

**What to build:** The proposed action, the orders it touches and their value, what stays unexplained, and what will not happen (nobody is charged again), followed by approve and reject.

**Blocked by:** 04, 10

**Status:** done

- [x] Every figure is worked out from the incident, and the affected orders can be listed.
- [x] The buttons say they act on a simulated store.
- [x] It shows the kinds of fix the first recording proposed, both parts when there are two. The connection is "repaired", never "turned back on": Razorpay still lists it as active on the first day it fails.
- [x] An incident with no proposal shows no approval button, and a decision with no prepared branch is shown as unavailable.

## What was built (2026-12-26)

The card is the screen after the findings. The notes about the proposed fix moved there from the findings screen, where the first recording had put them.

The recorded incident has no prepared branch until ticket 11, so on the public page both choices are shown as unavailable. A choice whose branch is prepared can be pressed, and ticket 07 makes it lead somewhere. Built before the owner had checked ticket 10's captions, which this card does not depend on.
