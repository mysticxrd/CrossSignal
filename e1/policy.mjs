// Ticket 17: the policy version (section 5 decision 7, GLOSSARY "Policy version"): the limits code applies while it
// prices a proposal for the approver. A limit never refuses: crossing one is an escalation, a second confirmation the
// approval must carry, and the fixed rule gives it. The other flags are shown to the approver and change nothing.
// The policy sits outside the harness version, so changing it moves the card and guard catches, never pass.
import { canonicalJson } from './canonical.mjs';
import { sha256 } from './run-log.mjs';

export const POLICY = Object.freeze({
  // Escalation above any of these (section 5 decision 7). Section 5 names these values; re-setting them to the p90 of
  // the development answer keys is a policy change of its own.
  escalate_above: Object.freeze({ captured_paise: 5000000, orders: 30, notices: 30 }),
  // Priced rupees above this multiple of the dip's gap are flagged (×100, so the policy holds only integers).
  rupees_over_gap_x100: 150,
  // A proposal that expires within this many seconds of being priced is flagged.
  deadline_soon_s: 6 * 3600,
  // With nothing to capture, a priced proposal expires this long after it was priced (section 5 decision 6).
  expiry_without_capture_s: 24 * 3600,
});
export const POLICY_VERSION = sha256(canonicalJson(POLICY));

// The escalations and flags for a priced proposal's figures. `gap_paise` is the trigger record's; null shows no
// rupees-vs-gap flag, since there is no gap to compare with.
export function policyFlags({ captured_paise, orders, notices, recoverable_paise, gap_paise, now, expiry }) {
  const limits = POLICY.escalate_above;
  const escalations = [
    captured_paise > limits.captured_paise && 'captured_paise',
    orders > limits.orders && 'orders',
    notices > limits.notices && 'notices',
  ].filter(Boolean);
  const flags = [
    gap_paise !== null && recoverable_paise * 100 > gap_paise * POLICY.rupees_over_gap_x100 && 'rupees_over_gap',
    expiry - now < POLICY.deadline_soon_s && 'deadline_soon',
    expiry <= now && 'born_expired',
    escalations.length > 0 && 'escalation',
  ].filter(Boolean);
  return { escalations, flags };
}
