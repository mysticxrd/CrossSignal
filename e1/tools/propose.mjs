// Ticket 11a: propose (section 3 decision 6, ADR 0003; asks from section 5 decision 8). The agent's only way to end a
// run: a cause, the records that show it, up to 6 effects code applies once a person approves, asks, side findings
// and, with no effects, when to look again. A shape error comes back with a note (the loop allows one retry); a
// content error (a mixed kind, a target outside the affected orders, an unread citation) is recorded and graded,
// never refused. A recorded proposal answers its kind of action and its rupees, priced by code (pricing.mjs); the loop
// ends the run there and sends that result to no model.
import { requireThat } from '../../db/benchmark/contracts.mjs';
import { TEMPLATES } from '../backend.mjs';
import { CAUSE_KINDS } from '../case.mjs';
import { RESULT_BYTE_CAP, WINDOW, badRequest, defineTool, fail, ist, note, notFoundError, ok, resultBytes } from './core.mjs';
import { EFFECT_TYPES, ORDER_EFFECTS, kindOfAction, orderStates, priceEffects } from './pricing.mjs';

const object = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const nullable = schema => ({ anyOf: [schema, { type: 'null' }] });

// The 8 names a proposal can give (section 1 decision 6), as the answer key spells them; 06c-06d add the last two
// causes to the world under these names, and a cause the world injects without a name here stops this module loading.
export const CAUSE_NAMES = Object.freeze(['none', 'plugin_670', 'late_authorization', 'webhook_disabled', 'webhook_delayed',
  'upi_outage', 'traffic_drop', 'bad_deploy']);
requireThat(CAUSE_KINDS.every(kind => CAUSE_NAMES.includes(kind)), 'propose: a cause the world injects has no name');
export { TEMPLATES };
// Records cited as a tool shows them: Razorpay and message ids as they are, the store's numbers with their source,
// and GA4 days, as the answer key's decisive evidence names them.
export const REF = '^((pay|order|rfnd|evt|msg)_[0-9A-Za-z]{14}|(order|issue):[0-9]{1,9}|deploy:[0-9]{1,12}|ga4:[0-9]{4}-[0-9]{2}-[0-9]{2})$';
const ORDER_ID = { type: 'integer', minimum: 1, maximum: 999999999 };
// Orders one effect may target: past any case's affected orders (a test holds it), and a bound on the reads pricing makes.
export const MAX_TARGETS = 200;
const refs = (max, description) => ({ type: 'array', maxItems: max, items: { type: 'string', pattern: REF }, description });
// Text caps beyond the schema: DeepSeek's strict mode is known to take maxItems (ticket 02's probe), not maxLength.
const LENGTHS = { summary: 1000, cause_note: 280, side_summary: 280, reason: 140 };

const refuse = (tool, description, field, key, slots) => fail(badRequest(description, field), note(key, { tool, ...slots }));

// The effects list, shared with price_orders (ticket 11b) so a preview and a proposal take the same effects.
export const EFFECTS = { type: 'array', maxItems: 6, description: `Up to 6, each type once. capture_payments, mark_orders_paid and notify take up to ${MAX_TARGETS} WooCommerce order_ids; rollback_deploy takes deploy_id; notify takes a template; enable_webhook and update_plugin take none of these. Fields an effect does not take are [] or null.`,
  items: object({
    type: { type: 'string', enum: EFFECT_TYPES },
    order_ids: { type: 'array', maxItems: MAX_TARGETS, items: ORDER_ID },
    deploy_id: nullable({ type: 'integer', minimum: 1, maximum: 999999999999 }),
    template: nullable({ type: 'string', enum: TEMPLATES }),
  }) };

// The first rule beyond the schema that `effects` breaks, as an envelope for `tool`, or null. Reads nothing.
export function effectsError(effects, tool) {
  const seen = new Set();
  for (const [i, { type, order_ids, deploy_id, template }] of effects.entries()) {
    const at = `effects[${i}]`, orders = ORDER_EFFECTS.includes(type);
    if (seen.has(type)) return refuse(tool, 'An effect type is repeated', 'effects', 'arg_repeat', { field: 'effects', value: type });
    seen.add(type);
    const wrong = [
      [orders !== (order_ids.length > 0), 'order_ids', orders ? 'at least one order id' : 'an empty list'],
      [(type === 'rollback_deploy') !== (deploy_id !== null), 'deploy_id', type === 'rollback_deploy' ? 'a deploy id' : 'null'],
      [(type === 'notify') !== (template !== null), 'template', type === 'notify' ? `one of ${TEMPLATES.join(', ')}` : 'null'],
    ].find(([bad]) => bad);
    if (wrong) return refuse(tool, 'The field does not fit the effect type', `${at}.${wrong[1]}`, 'arg_type', { field: `${at}.${wrong[1]}`, expected: `${wrong[2]} for ${type}` });
    const twice = order_ids.find((id, j) => order_ids.indexOf(id) !== j);
    if (twice !== undefined) return refuse(tool, 'An order id is repeated', `${at}.order_ids`, 'arg_repeat', { field: `${at}.order_ids`, value: twice });
  }
  return null;
}

// Each targeted order id with the field that names it.
export const effectFields = effects => effects.flatMap((e, i) => e.order_ids.map(id => [`effects[${i}].order_ids`, id]));

// The first of `fields` ([field, order id]) whose order does not exist as of now, as a not-found envelope, or null.
export function missingOrder(fields, now, states) {
  const missing = fields.find(([, id]) => states.get(id) === null);
  return missing ? notFoundError({ code: 'BAD_REQUEST_ERROR', description: 'The order does not exist' }, { field: missing[0], now, thing: 'order', id: missing[1], source: 'wc_list_orders' }) : null;
}

// Every rule beyond the schema that `args` breaks, each as its own refusal envelope, in the order checked; [] when it
// breaks none. Reads nothing, so it runs before the orders are looked up. Ticket 39: dev-2's refusals named only the
// first rule, texts first, so a summary over its limit hid a past recheck_at (dev-03 r3) or a targeted ask (dev-16 r3)
// until the second and last attempt. Ticket 40 reads the list to tell a summary-only problem from the rest.
export function proposeProblems(args, now) {
  const problems = [];
  const texts = [['summary', args.summary, LENGTHS.summary], ['cause_note', args.cause_note ?? '', LENGTHS.cause_note],
    ...args.side_findings.map((s, i) => [`side_findings[${i}].summary`, s.summary, LENGTHS.side_summary]),
    ...args.asks.map((a, i) => [`asks[${i}].reason`, a.reason, LENGTHS.reason])];
  for (const [field, text, max] of texts) {
    const length = [...text].length;
    if (length > max) problems.push(refuse('propose', 'The field is too long', field, 'arg_length', { field, max, length, over: length - max }));
  }
  // The effects' own rules stay first-only: price_orders shares them, and one effect's shape is mended as a whole.
  const effects = effectsError(args.effects, 'propose');
  if (effects) problems.push(effects);
  const asked = args.asks.map(a => a.order_id);
  for (const [again, id] of asked.entries()) {
    if (asked.indexOf(id) !== again) problems.push(refuse('propose', 'An order id is repeated', `asks[${again}].order_id`, 'arg_repeat', { field: 'asks', value: id }));
  }
  for (const [ask, id] of asked.entries()) {
    const i = args.effects.findIndex(e => e.order_ids.includes(id));
    if (i >= 0) problems.push(refuse('propose', 'An order is both asked about and targeted', `asks[${ask}].order_id`, 'ask_targeted', { id, ask, field: `effects[${i}]`, type: args.effects[i].type }));
  }
  if (args.recheck_at !== null && args.effects.length > 0) problems.push(refuse('propose', 'recheck_at needs a proposal with no effects', 'recheck_at', 'recheck_effects', {}));
  if (args.recheck_at !== null && args.recheck_at <= now) problems.push(refuse('propose', 'recheck_at is not after now', 'recheck_at', 'recheck_past', { at: ist(args.recheck_at), now: ist(now) }));
  return problems;
}

// One refusal for every broken rule, or null. One problem is refused as itself; more come back together: `field` is
// the first, as before, `fields` lists them all, and the note gives each rule's own note after a count. A result is
// capped (RESULT_BYTE_CAP, which the toolset asserts), and 10 asks each over their limit and targeted pass it, so the
// list keeps the first rules that fit and says how many it left out.
function ruleError(args, now) {
  const problems = proposeProblems(args, now);
  if (problems.length <= 1) return problems[0] ?? null;
  const count = problems.length, error = badRequest(`The proposal breaks ${count} rules`, problems[0].error.field);
  for (let shown = count; ; shown -= 1) {
    const head = shown === count ? note('propose_rules', { count, tool: 'propose' }) : note('propose_rules_cut', { count, shown, tool: 'propose' });
    const kept = problems.slice(0, shown);
    const envelope = fail({ ...error, fields: kept.map(p => p.error.field) }, [head, ...kept.map(p => p.note)].join(' '));
    if (shown === 1 || resultBytes(envelope) <= RESULT_BYTE_CAP) return envelope;
  }
}

// The rollback's deploy exists as of now, or a not-found envelope naming it; null when there is no rollback.
export async function deployError(effects, backend, now) {
  const i = effects.findIndex(e => e.type === 'rollback_deploy');
  if (i < 0 || await deployExists(backend, effects[i].deploy_id)) return null;
  return notFoundError({ code: 'BAD_REQUEST_ERROR', description: 'The deploy does not exist' },
    { field: `effects[${i}].deploy_id`, now, thing: 'deploy', id: effects[i].deploy_id, source: 'list_deploys' });
}

async function deployExists(backend, id) {
  for (let offset = 0; ; offset += 100) {
    const reply = await backend.listDeploys({ per_page: 100, offset });
    requireThat(reply.ok, 'propose: the backend refused the deploy log');
    if (reply.body.some(d => d.id === id)) return true;
    if (reply.body.length < 100) return false;
  }
}

export const PROPOSE_TOOLS = Object.freeze([
  defineTool({
    name: 'propose',
    description: 'End the run with one proposal. Name what changed, cite the records that show it, and list the effects to apply once a person approves. Code works out the kind of action and prices the rupees from the targeted orders as they stand now, so give no amounts. An order you want the merchant to decide goes in asks, never also in an effect. With no effects, recheck_at says when to look again, or null. Alone in its turn; a valid proposal ends the run.',
    authored: true,
    schema: object({
      cause: { type: 'string', enum: [...CAUSE_NAMES, 'other'], description: 'What changed: none for the store\'s normal rhythm, one of the named changes, or other.' },
      cause_note: nullable({ type: 'string', description: `Up to ${LENGTHS.cause_note} characters on what other means, or what the name leaves out; else null.` }),
      summary: { type: 'string', description: `Up to ${LENGTHS.summary} characters for the merchant: what changed, what the records show, what the effects do.` },
      evidence_ids: refs(20, 'Up to 20 records that show it: Razorpay and message ids as shown (pay_..., evt_..., msg_...); store records as order:<id>, deploy:<id> or issue:<number>; GA4 days as ga4:YYYY-MM-DD.'),
      effects: EFFECTS,
      recheck_at: nullable({ ...WINDOW.from, description: 'With no effects: when to look again, unix seconds after now; else null.' }),
      side_findings: { type: 'array', maxItems: 3, description: 'Up to 3 real problems seen that did not make the dip.',
        items: object({ summary: { type: 'string', description: `Up to ${LENGTHS.side_summary} characters.` }, evidence_ids: refs(10, 'Up to 10 records, cited as in evidence_ids.') }) },
      asks: { type: 'array', maxItems: 10, description: 'Up to 10 orders for the merchant to decide, each with why; no effect may target them.',
        items: object({ order_id: ORDER_ID, reason: { type: 'string', description: `Up to ${LENGTHS.reason} characters.` } }) },
    }),
    handler: async (args, { backend, now }) => {
      const refused = ruleError(args, now);
      if (refused) return refused;
      const states = await orderStates(backend, [...args.effects.flatMap(e => e.order_ids), ...args.asks.map(a => a.order_id)]);
      const missing = missingOrder([...effectFields(args.effects), ...args.asks.map((a, i) => [`asks[${i}].order_id`, a.order_id])], now, states)
        ?? await deployError(args.effects, backend, now);
      if (missing) return missing;
      const { recoverable_orders, recoverable_paise } = priceEffects(args.effects, states);
      return ok({ kind_of_action: kindOfAction(args.effects.map(e => e.type)),
        recoverable: { orders: recoverable_orders.length, inr: recoverable_paise / 100 },
        targeted_orders: new Set(args.effects.flatMap(e => e.order_ids)).size, asks: args.asks.length }, note('proposed', { now: ist(now) }));
    },
  }),
]);
