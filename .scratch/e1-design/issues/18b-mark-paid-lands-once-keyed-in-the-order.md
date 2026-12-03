# 18b: Mark-paid lands once, keyed in the order

**Slice of:** 18: The executor applies a proposal once

**What to build:** A simulator write for WooCommerce's `PUT /orders/<id>` (status `processing`, `transaction_id`, `date_paid`, our op key in `meta_data`; the note as an echo), journalled and replayed like a capture, and a backend method for it. The executor applies it per order after that order's capture (section 5 decision 5), refuses mark-paid on an order whose payment is not captured by then (section 5 decision 7), and on resume reads the key in `meta_data` to reconcile.

**Blocked by:** 18a: The executor captures once and reconciles on resume

Overrulable choices: `meta-replace` (a meta entry replaces the order's entry with the same key, as WooCommerce's REST update does, so a repeat never adds a second; the alternative appends), `status-note` (the echo is WooCommerce's own "Order status changed ... to Processing." note, not a "ref k_" note of ours, since the key lives in `meta_data`), `refuse-uncaptured` (mark-paid on an order whose payment is neither captured nor captured by the proposal refuses the whole proposal `not_captured` before any write; the alternative skips that order), `skip-processing` (an order already Processing gets no mark-paid), `cut-plugin` (the plugin cases' oracles run cut to capture and mark-paid; `update_plugin` is 18c), `no-failed-later` (marking an order paid cancels a failure the world held for it in that second or later, and the world's notes for its later changes, as #670's cron fails only pending orders).

**Status:** done

- [x] Lost ack, PUT: a PUT that landed with its reply lost is found by its key in `meta_data` and logged `reconciled`; the key appears once.
- [x] The capturing development cases' oracle proposals execute with every order captured, then marked paid.
- [x] `npm test`, `npm run lint` and `npm run typecheck` pass.
