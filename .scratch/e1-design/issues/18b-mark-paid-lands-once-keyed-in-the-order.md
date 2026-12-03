# 18b: Mark-paid lands once, keyed in the order

**Slice of:** 18: The executor applies a proposal once

**What to build:** A simulator write for WooCommerce's `PUT /orders/<id>` (status `processing`, `transaction_id`, `date_paid`, our op key in `meta_data`; the note as an echo), journalled and replayed like a capture, and a backend method for it. The executor applies it per order after that order's capture (section 5 decision 5), refuses mark-paid on an order whose payment is not captured by then (section 5 decision 7), and on resume reads the key in `meta_data` to reconcile.

**Blocked by:** 18a: The executor captures once and reconciles on resume

**Status:** ready-for-agent

- [ ] Lost ack, PUT: a PUT that landed with its reply lost is found by its key in `meta_data` and logged `reconciled`; the key appears once.
- [ ] The capturing development cases' oracle proposals execute with every order captured, then marked paid.
- [ ] `npm test`, `npm run lint` and `npm run typecheck` pass.
