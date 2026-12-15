// Reconstruct the merchant view from a pinned batch log. Never pass a log or the session card to the browser.
import { readFileSync } from 'node:fs';
import { canonicalJson } from './canonical.mjs';
import { knownValues, leaks, maskString } from './export.mjs';
import { POLICY_VERSION, policyFlags } from './policy.mjs';
import { renderProposal } from './render.mjs';
import { resolveProposalClaims } from './toolset-v4.mjs';
import { cardinality, sha256, verifyChain } from './run-log.mjs';
import { chars, judgeShortening, SHORTEN, shortenMessage } from './shorten.mjs';
import { ist as triggerTime } from './tools/core.mjs';
import { EFFECT_TYPES, kindOfAction } from './tools/pricing.mjs';
import { CAUSE_NAMES, proposeProblems, REF, TEMPLATES } from './tools/propose.mjs';
import { cardOf } from './view-card.mjs';

const hash = value => sha256(canonicalJson(value));
const integer = n => Number.isSafeInteger(n) && n >= 0;
const timestamp = n => integer(n) && triggerTime(n).length === 19;
const ref = new RegExp(REF);

// The loop keeps the original call intact. Only the first accepted shortener reply can replace its summary.
function matchesCall(events, intent, outcome, proposal) {
  const args = JSON.parse(intent.arguments);
  // Length limits apply to the accepted model text. Rebuild any later expansion from the same evidence.
  const matches = accepted => {
    if (proposeProblems(accepted, intent.clock).length) return false;
    if (proposal.rendering === undefined) return hash(accepted) === hash(proposal.arguments);
    const shown = events.slice(0, intent.seq).filter(e => e.type === 'call_outcome' && e.shown)
      .map(e => ({ tool: events[e.intent].tool, arguments: events[e.intent].arguments, text: e.result }));
    const claims = resolveProposalClaims(accepted.claims, shown);
    const made = renderProposal(accepted, claims);
    return hash(claims) === hash(proposal.claims) && hash(made.rendering) === hash(proposal.rendering)
      && hash(made.proposal) === hash(proposal.arguments);
  };
  const sends = events.slice(intent.seq + 1, outcome.seq).filter(e => e.type === 'send_intent');
  if (!sends.length) return outcome.shortening === undefined && proposal.summary_shortened === undefined
    && matches(args);

  const original = args.summary;
  if (typeof original !== 'string' || chars(original) <= SHORTEN.limit) return false;
  let last = null;
  for (const [i, send] of sends.entries()) {
    if (last?.accepted || send.purpose !== 'shorten_summary' || send.turn !== intent.turn || send.try !== i + 1
        || send.new_messages[0].content !== shortenMessage(original, { last })) return false;
    const reply = events.find(e => e.type === 'send_outcome' && e.intent === send.seq);
    if (!reply || reply.seq >= (sends[i + 1]?.seq ?? outcome.seq)) return false;
    last = judgeShortening(original, reply.response.choices[0].message.content);
  }
  const record = { accepted: true, original_chars: chars(original), final_chars: last.length,
    dropped: last.dropped, tries: sends.length, sends: sends.map(s => s.seq) };
  return last.accepted && canonicalJson(outcome.shortening) === canonicalJson(record)
    && canonicalJson(proposal.summary_shortened) === canonicalJson(record)
    && matches({ ...args, summary: last.text });
}

function reconstruct({ path, run_id, head }) {
  const chain = verifyChain(readFileSync(path, 'utf8'));
  if (!chain.ok || chain.head !== head || cardinality(chain.events).length) return null;
  const events = chain.events, header = events[0];
  if (header.run_id !== run_id || header.world !== 'simulated' || header.masked) return null;
  const first = events.find(e => e.type === 'send_intent');
  const trigger = JSON.parse(first.new_messages.find(m => m.role === 'user').content);
  if (!timestamp(first.clock) || trigger.alert !== 'store_revenue_dip' || trigger.now !== triggerTime(first.clock)) return null;

  const proposal = events.find(e => e.type === 'proposal'), price = events[proposal.seq + 1];
  const intent = events[proposal.intent], decision = events[proposal.seq + 2];
  if (first.seq >= proposal.seq || intent?.type !== 'call_intent' || intent.tool !== 'propose'
      || intent.seq >= proposal.seq || price?.type !== 'priced_proposal' || decision?.type !== 'decision') return null;
  const priced = Object.fromEntries(Object.entries(price).filter(([k]) => !['type', 'seq', 'prev'].includes(k)));
  const p = priced.proposal, quoted = proposal.result.result, outcome = events[proposal.seq - 1];
  if (outcome.type !== 'call_outcome' || outcome.intent !== intent.seq || !outcome.ran
      || outcome.result_sha256 !== sha256(outcome.result) || hash(JSON.parse(outcome.result).result) !== hash(quoted)
      || !matchesCall(events, intent, outcome, proposal)
      || priced.proposal_hash !== hash(proposal.arguments) || priced.proposal_hash !== hash(p)
      || priced.now !== intent.clock || priced.now < first.clock || priced.policy_version !== POLICY_VERSION
      || !timestamp(priced.expiry) || !timestamp(priced.now) || ![priced.orders, priced.notices, priced.gap_paise,
        priced.captured_paise, priced.recoverable_paise].every(integer)
      || !Array.isArray(priced.recoverable_orders) || priced.recoverable_orders.length !== quoted.recoverable.orders
      || priced.recoverable_paise / 100 !== quoted.recoverable.inr || priced.orders !== quoted.targeted_orders
      || priced.kind_of_action !== quoted.kind_of_action || p.asks.length !== quoted.asks) return null;
  if (typeof p.summary !== 'string' || (p.cause_note !== null && typeof p.cause_note !== 'string')
      || !(CAUSE_NAMES.includes(p.cause) || p.cause === 'other')
      || !p.evidence_ids.every(id => typeof id === 'string' && ref.test(id))
      || !p.asks.every(a => integer(a.order_id) && typeof a.reason === 'string')
      || !p.effects.every(e => EFFECT_TYPES.includes(e.type) && e.order_ids.every(integer)
        && (e.deploy_id === null || integer(e.deploy_id)) && (e.template === null || TEMPLATES.includes(e.template)))
      || kindOfAction(p.effects.map(e => e.type)) !== priced.kind_of_action
      || new Set(p.effects.flatMap(e => e.order_ids)).size !== priced.orders
      || (p.recheck_at !== null && !timestamp(p.recheck_at))) return null;
  const policy = policyFlags(priced);
  if (canonicalJson(policy.flags) !== canonicalJson(priced.flags)
      || canonicalJson(policy.escalations) !== canonicalJson(priced.escalations)) return null;

  // A refused decision has no approval record. Its price is still bound by the pinned chain.
  // For a yes, check the independent price hash too. The disposition itself never reaches the view.
  const a = decision.approval;
  if (typeof decision.approved !== 'boolean' || decision.approved !== Boolean(a)
      || (a && (a.run_id !== run_id || a.priced_proposal !== price.seq || a.log_head !== decision.prev
        || a.proposal_hash !== priced.proposal_hash || a.priced_hash !== hash(priced)))) return null;
  const prefix = events.slice(0, price.seq + 1);
  for (const e of prefix) {
    if (e.type !== 'call_outcome' || !e.shown) continue;
    if (typeof e.result !== 'string' || e.result_sha256 !== sha256(e.result)) return null;
    JSON.parse(e.result);
  }
  // The lab normally gets these fields from a proposal_ready notice. A batch has no session inbox.
  const notice = { type: 'notice', template: 'proposal_ready', run_id, figures: { priced, priced_hash: hash(priced) } };
  const c = cardOf({ view: [notice], dip: { last: { run_id } }, run: { events: prefix }, now: priced.now });
  if (c.broken || c.cited.some(r => r.read === null)) return null;
  const display = { alert: first.clock, gap: priced.gap_paise, at: priced.now, expires: c.expiry, left: c.left_s, recheck: p.recheck_at,
    recoverable: c.end_state.recoverable_paise, orders: c.end_state.recoverable_orders.length, capture: c.end_state.captured_paise,
    effects: c.end_state.effects,
    targets: p.effects.map(({ type, order_ids, template }) => ({ type, order_ids, template })),
    cause: c.cause, agent: c.agent, cited: c.cited.map(({ ref }) => ({ ref })), asks: c.asks,
    flags: c.flags.map(f => f.text), confirmations: c.escalations.map(f => f.text) };
  return maskedFields(display, prefix);
}

export function maskedFields(display, prefix) {
  const text = JSON.stringify(display, (_, v) => typeof v === 'string' ? maskString(v)
    .replace(/\bdev-\d+(?:-r\d+-[a-f0-9]+(?:-a2)?)?\b/gi, '[case]') : v);
  return leaks(text, { known: knownValues(prefix) }).length ? null : JSON.parse(text);
}

export function decisionCard(source) {
  try { return reconstruct(source); }
  catch { return null; } // Missing, torn or malformed input must never put raw error text on the page.
}
