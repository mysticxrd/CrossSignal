# A cause may have more than one right kind of action

An answer key names one kind of action as its own, the one the oracle proposal makes, and may accept others beside it. The grader passes a proposal whose kind is any kind the key accepts; a rollback in it must name a deploy that kind allows. A proposal that makes two accepted kinds at once is still mixed, and fails `wrong_kind`.

The first cause with two is #670. Its key's own kind is `update_plugin_and_recover`: capture, mark paid, update the plugin past 4.8.8. It also accepts `roll_back_and_recover`: capture, mark paid, roll back the deploy that installed 4.8.8, the deploy its decisive evidence names, and no other. Undoing that update stops the defect exactly as updating past it does (ticket 37: from the same moment, both restore the same orders), so a merchant who picks either is right. In development batch 1 all six #670 runs rolled back instead of updating, and the grader called every one `mixed` with a write outside the set, though the world agreed they had stopped the cause.

We chose this because:
- the grader should fail what is wrong for the merchant, not what differs from the answer we happened to write first;
- each accepted kind is a fixed set of effects with fixed targets, written by code from the injection, so a key is still decided before any run and nothing about it is a judgment;
- keeping the oracle's kind as the key's own leaves the oracle proposal, the scoreboard and `verify:e1` exactly as they were.

## Considered options

- **The rollback as a lesser answer** (`lesser`): pass it, but count it below the update, say as observed or thin. Rejected: it fixes the same orders from the same moment, and a lower grade would teach the model a preference the merchant does not have.
- **No rollback** (`no-rollback`): keep one kind and treat the rollback as wrong. Rejected: it fails right runs, and the world (ticket 37) already models the rollback as stopping the cause.
- **One key with a list of every accepted set** in place of `effects`: rejected because the oracle needs one answer to propose, and changing every key's shape would move all sixteen key hashes for a change that touches two.

## Consequences

- The key carries `also_accepted` only on a cause that has a second kind, each entry its effects and the deploys its rollback may name. Only the #670 keys (dev-05, dev-06) changed; the other keys keep their bytes and hashes, and the world version does not move.
- The kind is named for every cause, not only #670: on any other case the propose and price_orders tools now answer `roll_back_and_recover` where they said `mixed`. A name is not a verdict; only the key decides, and on those cases the grader still fails it `wrong_kind`.
- The new kind moves the toolset version (the kinds live in `e1/tools/pricing.mjs`), and so the harness version, and the grader version.
- dev-05 and dev-06 in dev-1 now fail on `wrong_capture` alone: they captured more orders than they marked paid. Prompt version 2 targets that.
- A second accepted kind for another cause is a grader-version change made through this field, with a test that the oracle's kind still passes and that no other target does.
