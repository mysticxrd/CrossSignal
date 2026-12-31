// What the parts of the merchant dashboard share: the states a store can be in, its dates, and the words for a fix, its limits
// and its result.
import { escapeHtml as h } from '../e1/view-html.mjs';
import { inr } from '../e1/notices.mjs';
import { WATCH } from '../e1/watch.mjs';

// Each store is in one state: at the alert it is open, asking, approved or rejected, and `later` is 48 hours after it. What
// belongs to some states only names them, and the browser shows what names the state it is in.
export const NOW = 'open asking approve reject', FIXED = 'approve later', UNFIXED = 'open asking reject';
export const on = states => ` data-in="${states}"${states.split(' ').includes('open') ? '' : ' hidden'}`;
const time = (unix, options) => new Date(unix * 1000).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', ...options });
export const date = unix => time(unix, { day: 'numeric', month: 'short' });
export const hour = unix => time(unix, { hour: '2-digit', minute: '2-digit' });
export const moment = unix => `${date(unix)}, ${hour(unix)}`;

// The figure a part leads with, to the rupee. The exact ones are in the tables.
export const rupees = paise => inr(Math.round(paise / 100) * 100 || paise);

export const count = n => `${n} order${n === 1 ? '' : 's'}`;
const ACTION = { mark_orders_paid: ({ orders }) => `mark ${count(orders.length)} as paid`, repair_connection: () => 'repair the connection to Razorpay' };
export const asked = proposal => proposal.actions.map(action => ACTION[action](proposal)).join(' and ').replace(/^./, first => first.toUpperCase());

// What the fix leaves out, whenever that is less than a reader would assume. Each one could change the decision, so none is
// ever folded away.
export const limitList = (limits, label = '') => limits.some(Boolean) ? `<ul class="limits" role="list"${label && ` aria-label="${label}"`}>${limits.filter(Boolean).map(([limit, detail]) => `<li><b>${h(limit)}</b>${detail ? `<span class="muted">${h(detail)}</span>` : ''}</li>`).join('\n')}</ul>` : '';
export const limits = ({ matched_by, leaves_connection, recoverable_paise }, { explained_paise, untimed_paise, unexplained_paise }) => [
  leaves_connection && ['More orders could get stuck', 'The connection to Razorpay is not repaired.'],
  untimed_paise + unexplained_paise > 0 && ['It does not prove the drop is solved', [unexplained_paise > 0 && `${!(explained_paise + untimed_paise) ? 'All of it' : unexplained_paise > explained_paise + untimed_paise ? 'Most of it' : rupees(unexplained_paise)} stays unexplained.`,
    untimed_paise > 0 && `${rupees(untimed_paise)} cannot be placed: nothing shows whether it was paid during the drop.`].filter(Boolean).join(' ')],
  recoverable_paise > explained_paise && [`${explained_paise ? `Only ${rupees(explained_paise)}` : 'None'} of the ${rupees(recoverable_paise)} is known to explain the drop`],
  matched_by === 'report' && ['The proof is a report', 'The payment records were not opened.'],
];

const worth = orders => orders.reduce((sum, o) => sum + o.paise, 0);
export const them = orders => orders.length === 1 ? 'it' : 'them';

// What a fix left undone. Whatever failed is said at once, and what worked is only in the headline or a fold.
export const stillUnpaid = (orders, detail) => orders.length > 0 && [`${count(orders.length)} worth ${rupees(worth(orders))} ${orders.length === 1 ? 'is' : 'are'} still marked as unpaid in your store`, detail];
export const unrepaired = ({ actions, leaves_connection }, { connection_repaired }) => leaves_connection ? ['The connection to Razorpay is still not repaired', 'This fix left it out.']
  : actions.includes('repair_connection') && !connection_repaired && ['The connection to Razorpay was not repaired', 'That part of the fix failed.'];
// What an approval did, from the orders the branch says really changed.
export const changedTitle = ({ orders }, { applied: { length: n }, changed }) => ({ all: `${count(n)} ${n === 1 ? 'is' : 'are'} now marked as paid`,
  some: `Only ${n} of ${count(orders.length)} ${n === 1 ? 'was' : 'were'} marked as paid`, none: 'The fix did not change any order' })[changed];
export const REPAIRED = 'The connection to Razorpay was repaired.';

const UNCLEAR = 'it is unclear if revenue is back';
export const RECOVERED = {
  resolved: ['revenue is back', `Revenue counts as back when neither day is more than ${WATCH.resolved_below_pct}% below usual.`],
  reopened: ['revenue is still down', `Revenue counts as still down when the second day is at least ${WATCH.reopened_below_pct}% below usual.`],
  between_thresholds: [UNCLEAR, `Revenue counts as back when neither day is more than ${WATCH.resolved_below_pct}% below usual, and as still down when the second day is at least ${WATCH.reopened_below_pct}% below. Neither is true here.`],
  sale_week: [UNCLEAR, 'A sale was running, so these days cannot be compared with ordinary ones. A sale can hide a problem that is still there.'],
  no_clean_baseline: [UNCLEAR, `There are fewer than ${WATCH.min_weeks} ordinary earlier weeks to compare with, so nobody can say what is usual.`],
};
