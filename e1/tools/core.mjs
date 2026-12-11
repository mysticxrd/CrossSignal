// The shared tool layer (section 3 items 1, 9 and 12), built in ticket 08 and imported by 09 and 10: the registry,
// the { result | error, note } envelope with its fixed note templates, DeepSeek's strict-schema rules, argument
// validation, cursor paging and the 1.5k-token cap cut at a row boundary. Every response passes the leak scanner.
import { createHash } from 'node:crypto';
import { requireThat } from '../../db/benchmark/contracts.mjs';
import { canonicalJson } from '../canonical.mjs';
import { WORLD_VERSION, fromStoreTime } from '../world.mjs';
import { scanForLeaks, scanForVerdicts } from './leaks.mjs';

export const PAGE_ROWS = 20;
// Spec step 3 caps a result at 1.5k tokens; the cap is kept in bytes of the JSON the model is sent. Ticket 02
// measured 2.85-3.01 bytes a token on whole requests, but random base62 ids pack worse than prose, so this
// budgets 2.5. Development batch 1 checks it against the prompt-token growth each result causes.
export const RESULT_TOKEN_CAP = 1500;
export const BYTES_PER_TOKEN = 2.5;
export const RESULT_BYTE_CAP = RESULT_TOKEN_CAP * BYTES_PER_TOKEN;
export const resultBytes = envelope => Buffer.byteLength(JSON.stringify(envelope));

// Every note is one of these. Slots take only numbers, IST times, tool and field names from the toolset, ids that
// passed the tool's pattern, and patterns; never free text. Ticket 10's toolset hash covers them.
export const NOTES = Object.freeze({
  window_more: 'Window {from} to {to} IST; now is {now} IST. Records on this page: {rows}, oldest first. More: call again with the same arguments and this cursor.',
  window_last: 'Window {from} to {to} IST; now is {now} IST. Records on this page: {rows}, oldest first; no more.',
  window_future: 'Window {from} to {to} IST starts after now ({now} IST), so nothing in it has happened yet. Call again with {start} at or before now.',
  window_order: '{start} ({from} IST) is after {end} ({to} IST). Call {tool} again with {start} at or before {end}.',
  list_more: 'As of now ({now} IST). Records on this page: {rows}, oldest first. More: call again with the same arguments and this cursor.',
  list_last: 'As of now ({now} IST). Records on this page: {rows}, oldest first; no more.',
  one: 'As of now ({now} IST); empty fields are left out.',
  settings: 'Dashboard settings as of now ({now} IST).',
  not_found: 'No {thing} {id} exists as of now ({now} IST). Copy the id from a {source} result.',
  arg_missing: '{field} is missing. Call {tool} again with every argument, null only where the schema allows it.',
  arg_extra: 'An argument is not one of {tool}\'s. Its arguments are: {fields}.',
  arg_type: '{field} must be {expected}. Call {tool} again with {field} as {expected}.',
  arg_range: '{field} must be from {min} to {max}. Call {tool} again with {field} in that range.',
  arg_pattern: '{field} must match {pattern}. Call {tool} again with an id copied from a result.',
  arg_date: '{field} must be a real date in store time (IST) as YYYY-MM-DDTHH:MM:SS, for example 2026-11-24T14:00:00. Call {tool} again with {field} in that form.',
  arg_day: '{field} must be a real date in store time (IST) as YYYY-MM-DD, or today, yesterday or NdaysAgo. Call {tool} again with {field} in that form.',
  arg_count: '{field} must hold {count} items. Call {tool} again with {count} items in {field}.',
  search_query: '{field} must hold up to 256 characters of words, with is:open, is:closed, is:issue or repo:razorpay/razorpay-woocommerce as the only qualifiers and no AND, OR or NOT. Call {tool} again with such a query.',
  cursor_invalid: 'This cursor was not issued for these arguments. Call {tool} again with cursor null, or with the arguments that gave it.',
  unknown_tool: 'There is no such tool. Call one of the listed tools.',
  // The checks (ticket 10a, spec F9): a window cut at now, beside the same hours 7 days earlier.
  check: 'Window {from} to {to} IST, cut at now ({now} IST), beside the same hours 7 days earlier; both counted as of now. Counts and rupees only: the list tools give the records.',
  check_no_history: 'Window {from} to {to} IST, cut at now ({now} IST), counted as of now. The store\'s first order is at {first} IST, so the same hours 7 days earlier are not all on record: week_before is null.',
  check_span: '{start} to {end} must be under 7 days apart. Call {tool} again with a shorter window.',
  // wait (ticket 10b): the case clock moves forward, never past its end.
  wait: 'Waited {hours} h: now is {now} IST, was {from} IST. new_records counts the records created in those hours, by kind; records that already existed may have changed too.',
  wait_past: 'Waiting {hours} h would pass the end of the case clock at {horizon} IST. Now is {now} IST, so {left} h are left: call wait again with hours from 1 to {left}.',
  wait_end: 'Now ({now} IST) is the end of the case clock, so no wait is left.',
  // propose (ticket 11a): rules beyond the schema, then the recorded proposal.
  arg_most: '{field} may hold at most {max} items. Call {tool} again with no more than {max} in {field}.',
  arg_length: '{field} is {length} characters, {over} over its limit of {max}. Call {tool} again with {field} shortened.',
  // Ticket 39: a proposal that breaks more than one rule is refused once, each rule's own note after this one.
  propose_rules: 'This proposal breaks {count} rules, each named below. Mend them all before calling {tool} again.',
  propose_rules_cut: 'This proposal breaks {count} rules; the first {shown} are named below, as many as fit. Mend them all before calling {tool} again.',
  arg_repeat: '{field} holds {value} more than once. Call {tool} again with it once in {field}.',
  ask_targeted: 'Order {id} is in asks[{ask}] and in {field} ({type}). Call {tool} again with it in asks or in effects, not both.',
  recheck_effects: 'recheck_at must be null when effects is not empty. Call {tool} again with recheck_at null, or with no effects.',
  recheck_past: 'recheck_at ({at} IST) must be after now ({now} IST). Call {tool} again with a later recheck_at, or null.',
  proposed: 'Proposal recorded as of now ({now} IST). Code priced it from the targeted orders as they stand now; nothing changes unless a person approves it.',
  // price_orders (ticket 11b): the same pricing, as a preview.
  priced: 'Priced as of now ({now} IST), as propose would price these effects; nothing was changed.',
});

export function note(key, vars = {}) {
  requireThat(Object.hasOwn(NOTES, key), `note: no template ${key}`);
  const slots = [...NOTES[key].matchAll(/\{(\w+)\}/g)].map(m => m[1]);
  requireThat(canonicalJson([...new Set(slots)].sort()) === canonicalJson(Object.keys(vars).sort()), `note ${key}: slots ${slots} given ${Object.keys(vars)}`);
  return NOTES[key].replace(/\{(\w+)\}/g, (_, slot) => {
    requireThat(['string', 'number'].includes(typeof vars[slot]), `note ${key}: bad ${slot}`);
    return String(vars[slot]);
  });
}

export const ok = (result, noteText, extra = {}) => ({ result, ...extra, note: noteText });
export const fail = (error, noteText) => ({ error, note: noteText });
export const badRequest = (description, field) => ({ code: 'BAD_REQUEST_ERROR', description, ...(field && { field }) });
// The merchant's clock, to the second, since the window checks compare seconds: "2026-11-24 14:00:00".
export const ist = unix => new Date((unix + WORLD_VERSION.utc_offset_s) * 1000).toISOString().slice(0, 19).replace('T', ' ');
export const pick = (record, fields) => Object.fromEntries(fields.map(field => [field, record[field]]));
const empty = value => value === null || value === '' || (typeof value === 'object' && Object.keys(value).length === 0);
export const dropEmpty = record => Object.fromEntries(Object.entries(record).filter(([, value]) => !empty(value)));

// DeepSeek's strict mode: every object closed with every property required; a value is optional only as
// anyOf [..., null]; no uniqueItems.
export function checkStrict(schema, at = 'schema') {
  requireThat(schema && typeof schema === 'object' && !('uniqueItems' in schema), `${at}: not a strict schema`);
  if (schema.anyOf) return schema.anyOf.forEach((branch, i) => checkStrict(branch, `${at}.anyOf[${i}]`));
  if (schema.type === 'object') {
    requireThat(schema.additionalProperties === false, `${at}: additionalProperties must be false`);
    const keys = Object.keys(schema.properties ?? {});
    requireThat(canonicalJson([...(schema.required ?? [])].sort()) === canonicalJson(keys.sort()), `${at}: every property must be required`);
    keys.forEach(key => checkStrict(schema.properties[key], `${at}.${key}`));
  }
  if (schema.type === 'array') checkStrict(schema.items, `${at}[]`);
}

const IS = {
  string: v => typeof v === 'string', integer: Number.isInteger, boolean: v => typeof v === 'boolean', null: v => v === null,
  array: Array.isArray, object: v => Boolean(v) && typeof v === 'object' && !Array.isArray(v),
};
const A = { string: 'a string', integer: 'a whole number', boolean: 'true or false', null: 'null', array: 'a list', object: 'an object' };
const expected = schema => (schema.anyOf ? schema.anyOf.map(expected).join(' or ') : A[schema.type]);

const realDay = value => !/^\d{4}-/.test(value) || !Number.isNaN(fromStoreTime(`${value}T00:00:00`));

// The first problem with `value`, as a note key and its slots, or null.
function problem(schema, value, field) {
  if (schema.anyOf) {
    const fits = schema.anyOf.find(branch => IS[branch.type](value));
    return fits ? problem(fits, value, field) : { key: 'arg_type', field, expected: expected(schema) };
  }
  if (!IS[schema.type](value)) return { key: 'arg_type', field, expected: expected(schema) };
  if (schema.enum && !schema.enum.includes(value)) return { key: 'arg_type', field, expected: `one of ${schema.enum.join(', ')}` };
  if ((schema.minimum !== undefined && value < schema.minimum) || (schema.maximum !== undefined && value > schema.maximum)) {
    return { key: 'arg_range', field, min: schema.minimum ?? 'any', max: schema.maximum ?? 'any' };
  }
  if (schema.pattern === STORE_TIME.pattern && Number.isNaN(fromStoreTime(value))) return { key: 'arg_date', field };
  if (schema.pattern === REPORT_DAY.pattern && !(new RegExp(schema.pattern).test(value) && realDay(value))) return { key: 'arg_day', field };
  if (schema.pattern && !new RegExp(schema.pattern).test(value)) return { key: 'arg_pattern', field, pattern: schema.pattern };
  if (schema.type === 'object') {
    const keys = Object.keys(schema.properties);
    if (Object.keys(value).some(key => !keys.includes(key))) return { key: 'arg_extra', fields: keys.join(', ') || 'none' };
    for (const key of keys) {
      const at = field ? `${field}.${key}` : key;
      if (!Object.hasOwn(value, key)) return { key: 'arg_missing', field: at };
      const found = problem(schema.properties[key], value[key], at);
      if (found) return found;
    }
  }
  if (schema.type === 'array') {
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return { key: 'arg_most', field, max: schema.maxItems };
    for (const [i, item] of value.entries()) { const found = problem(schema.items, item, `${field}[${i}]`); if (found) return found; }
  }
  return null;
}
const ARG_ERRORS = { arg_missing: 'The field is required', arg_extra: 'The request has an extra field', arg_type: 'The field has the wrong type',
  arg_range: 'The field is out of range', arg_pattern: 'The field has the wrong format', arg_date: 'The field has the wrong format',
  arg_day: 'The field has the wrong format', arg_most: 'The field has too many items' };
function argumentError(tool, args) {
  const found = problem(tool.schema, args, '');
  if (!found) return null;
  const { key, ...slots } = found;
  const error = badRequest(ARG_ERRORS[key], slots.field || undefined);
  if (slots.field === '') slots.field = 'arguments';
  return fail(error, note(key, { ...slots, tool: tool.name }));
}

// A cursor is a seal over the query and the next row's skip, then that skip: it only continues the query that
// gave it, from the row it gave, so an edited skip cannot jump past rows.
const seal = (tool, args, skip) =>
  createHash('sha256').update(canonicalJson({ tool, args: { ...args, cursor: null }, skip })).digest('hex').slice(0, 12);
const readCursor = (tool, args) => {
  if (args.cursor === null) return 0;
  const match = /^([0-9a-f]{12})\.(\d{1,7})$/.exec(args.cursor);
  return match && match[1] === seal(tool, args, Number(match[2])) ? Number(match[2]) : null;
};
export const CURSOR = { anyOf: [{ type: 'string' }, { type: 'null' }], description: 'null for the first page; then the cursor of the previous result.' };
// WooCommerce's after/before: ISO 8601 in the site's time; the pattern is checked, then the date itself.
export const STORE_TIME = Object.freeze({ type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}$' });
// GA4's DateRange startDate/endDate: YYYY-MM-DD, today, yesterday or NdaysAgo, in the property's time zone (IST).
export const REPORT_DAY = Object.freeze({ type: 'string', pattern: '^(\\d{4}-\\d{2}-\\d{2}|today|yesterday|\\d{1,4}daysAgo)$' });
export const WINDOW = {
  from: { type: 'integer', minimum: 946684800, maximum: 4765046400, description: 'Window start, unix seconds, inclusive.' },
  to: { type: 'integer', minimum: 946684800, maximum: 4765046400, description: 'Window end, unix seconds, inclusive.' },
};

// One page of a list tool. `fetch({ count, skip })` answers a backend list in `body.items`; rows are projected,
// then the page is cut at a row boundary until the envelope fits the cap, and the cursor resumes at the first row
// cut. A window (`args.from`/`args.to`, or `window`: { from, to } in unix seconds with the argument names `start`
// and `end`) is echoed in IST in the note (ticket 02 saw a model send a window a year early).
// `notFound` ({ field, thing, id, source }) turns a backend refusal into a not-found envelope naming the tool's field;
// `refused(error)` turns it into any other envelope (a search's invalid query).
// `wrap(rows)` gives the result's shape, Razorpay's collection by default; `total` names a total header the backend
// answers (WooCommerce's X-WP-Total), which the envelope carries in `headers`.
export async function listPage({ tool, args, now, fetch, project, header = {}, notFound, refused, window, wrap, total }) {
  const skip = readCursor(tool, args);
  if (skip === null) return fail(badRequest('The cursor is not valid for this request', 'cursor'), note('cursor_invalid', { tool }));
  const win = window ?? ('from' in args ? { from: args.from, to: args.to, start: 'from', end: 'to' } : null);
  const span = win ? { from: ist(win.from), to: ist(win.to), now: ist(now) } : { now: ist(now) };
  const shape = wrap ?? (rows => ({ ...header, entity: 'collection', count: rows.length, items: rows }));
  const headers = n => (total ? { headers: { [total]: n } } : {});
  if (win && win.from > win.to) {
    return fail(badRequest(`${win.start} must be at or before ${win.end}`, win.start), note('window_order', { tool, from: span.from, to: span.to, start: win.start, end: win.end }));
  }
  if (win && win.from > now) return ok(shape([]), note('window_future', { ...span, start: win.start }), { ...headers(0), cursor: null });
  const reply = await fetch({ count: PAGE_ROWS + 1, skip });
  if (!reply.ok && notFound) return notFoundError(reply.error, { ...notFound, now });
  if (!reply.ok && refused) return refused(reply.error);
  requireThat(reply.ok, `${tool}: the backend refused a validated query: ${reply.error?.description ?? reply.error?.message}`);
  const rows = reply.body.items.slice(0, PAGE_ROWS).map(project);
  for (let n = rows.length; ; n -= 1) {
    const more = n < rows.length || reply.body.items.length > PAGE_ROWS;
    const kind = `${win ? 'window' : 'list'}_${more ? 'more' : 'last'}`;
    const envelope = ok(shape(rows.slice(0, n)), note(kind, { ...span, rows: n }),
      { ...headers(total && reply.headers[total]), cursor: more ? `${seal(tool, args, skip + n)}.${skip + n}` : null });
    if (resultBytes(envelope) <= RESULT_BYTE_CAP) return envelope;
    // A cursor past an empty page would point at the same row forever, so a row that cannot fit alone is a harness error.
    requireThat(n > 1, `${tool}: the row at skip ${skip} is over the cap on its own`);
  }
}

const deepFreeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(deepFreeze); Object.freeze(value); }
  return value;
};
// `authored`: the whole result is written by code, not copied from a record (the checks), so the verdict lint reads
// all of it; for every other tool it reads the note and the error, which code writes or passes on from a refusal.
export function defineTool({ name, description, schema, handler, authored = false }) {
  requireThat(/^[a-z][a-z0-9_]{0,63}$/.test(name) && typeof description === 'string' && typeof handler === 'function'
    && typeof authored === 'boolean', `tool ${name}: bad definition`);
  checkStrict(schema, name);
  requireThat(schema.type === 'object', `tool ${name}: arguments must be an object`);
  return Object.freeze({ name, description, schema: deepFreeze(structuredClone(schema)), handler, authored });
}

// The toolset version (section 3 item 11): one hash over what decides what the model is shown. The data parts are
// each tool's name, description, schema and authored flag, in the order the model sees them, the note templates and
// the caps. Projections are code (orderRow, paymentEntity...), so `sources` adds a hash of each tool module's text:
// any edit to a module, a comment included, is a new version, which errs towards a needless re-measure. Code outside
// e1/tools that shapes a result (world.mjs's store-time and IST conversions, the simulator) is not covered here: it
// belongs to the world, which the run log's header versions apart by world version and world hash. Measured schema
// tokens join this hash when development batch 1 measures them.
export const CAPS = Object.freeze({ page_rows: PAGE_ROWS, result_token_cap: RESULT_TOKEN_CAP, bytes_per_token: BYTES_PER_TOKEN });
const sha256 = text => createHash('sha256').update(text).digest('hex');
export function toolsetHash({ tools, notes = NOTES, caps = CAPS, sources }) {
  requireThat(tools.length > 0 && sources && Object.keys(sources).length > 0, 'toolsetHash: tools and sources are required');
  return sha256(canonicalJson({
    tools: tools.map(({ name, description, schema, authored }) => ({ name, description, schema, authored })),
    notes, caps,
    // Line endings are cut to \n so a Windows checkout and CI hash the same text.
    sources: Object.fromEntries(Object.entries(sources).map(([path, text]) => [path, sha256(text.replace(/\r\n/g, '\n'))])),
  }));
}

// Every property name and string enum value in `schema`, at any depth.
export function argumentWords(schema) {
  const words = new Set();
  const walk = node => {
    if (!node || typeof node !== 'object') return;
    if (node.properties) Object.keys(node.properties).forEach(k => words.add(k));
    (node.enum ?? []).filter(v => typeof v === 'string').forEach(v => words.add(v));
    Object.values(node).forEach(walk);
  };
  walk(schema);
  return [...words].sort((a, b) => b.length - a.length);
}

// A backend's not-found refusal, its field renamed to the tool's own argument.
export const notFoundError = (error, { field, now, ...slots }) => fail({ ...error, field }, note('not_found', { ...slots, now: ist(now) }));

// The in-process registry (section 3 item 12). `call` reads "now" from the backend, which reads the run's case clock
// (e1/clock.mjs); when the run passes that clock too, the two must agree. It validates, runs the handler with
// { backend, now, clock }, and refuses to hand back a result over the cap, one the leak scanner flags as of the clock
// after the handler (a wait moves it), or code-written text the verdict lint flags (ticket 10a): each throws, which
// the loop (ticket 15) records as harness_error, a fail, so nothing past any of them ever reaches the model.
export function createToolset(tools) {
  const byName = new Map(tools.map(tool => [tool.name, tool]));
  requireThat(byName.size === tools.length, 'toolset: two tools share a name');
  return Object.freeze({
    definitions: tools.map(({ name, description, schema }) => ({ name, description, schema })),
    async call(name, args, { backend, clock = null }) {
      const now = await backend.now();
      requireThat(Number.isInteger(now), 'toolset: now must be whole case-clock seconds');
      requireThat(clock === null || clock.now() === now, 'toolset: the backend does not read the run\'s case clock');
      const tool = byName.get(name);
      const envelope = !tool ? fail(badRequest('The tool does not exist'), note('unknown_tool'))
        : argumentError(tool, args) ?? await tool.handler(args, { backend, now, clock });
      const seen = await backend.now();
      requireThat(clock === null || clock.now() === seen, 'toolset: the backend does not read the run\'s case clock');
      requireThat(resultBytes(envelope) <= RESULT_BYTE_CAP, `${name}: a ${resultBytes(envelope)}-byte result is over the cap`);
      const leaks = scanForLeaks(envelope, { now: seen });
      requireThat(leaks.length === 0, `${name}: leak: ${leaks.join('; ')}`);
      // A refusal may echo the tool's own argument words; a result, and the note beside it, may not.
      const toolNames = [...byName.keys()], ownWords = tool && envelope.error ? argumentWords(tool.schema) : [];
      const verdicts = [...scanForVerdicts({ error: envelope.error, note: envelope.note }, { toolNames, ownWords }),
        ...(tool?.authored ? scanForVerdicts({ result: envelope.result }, { toolNames }) : [])];
      requireThat(verdicts.length === 0, `${name}: verdict: ${verdicts.join('; ')}`);
      return envelope;
    },
  });
}
