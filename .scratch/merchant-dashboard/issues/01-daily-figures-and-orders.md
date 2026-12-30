# 01: Daily figures and orders

**What to build:** Each recorded incident carries the seven days that end at its alert, every order placed in the last of them, and the orders that got stuck in the 48 hours after. All are read from the recording's own store by code. The pages people see do not change.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] Each day has its store revenue and paid orders, and the same for that day a week earlier.
- [x] The last day equals the alert to the paisa, and the paid orders listed add up to it.
- [x] Every order is counted, stuck or unpaid, worked out from what the store and Razorpay say. A state outside these is refused.
- [x] The stuck orders at the alert are the ones proposed, and each new stuck order is listed, not only counted.
- [x] A file that breaks any of these is refused, with a test for each.
- [x] No customer detail is in the lists.
- [x] The present pages are the same, byte for byte.
