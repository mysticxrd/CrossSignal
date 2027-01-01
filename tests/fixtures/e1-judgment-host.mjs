// Fictional investigations for the owner's review page, built from the checked-in fictional runs. To try the page by hand:
//   node tests/fixtures/e1-judgment-host.mjs   prints an address, and forgets every judgment when it stops
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { canonicalJson } from '../../e1/canonical.mjs';
import { openJudgments } from '../../e1/judgment-store.mjs';
import { opinionPermission, serveJudgments } from '../../e1/judgment-panel.mjs';
import { sha256, verifyChain, ZERO } from '../../e1/run-log.mjs';
import { restartId } from '../../e1/run.mjs';
import { kindOfAction } from '../../e1/tools/pricing.mjs';

const template = verifyChain(readFileSync(new URL('./e1-runlogs/v1/proposed.jsonl', import.meta.url), 'utf8')).events;
const hash = value => sha256(canonicalJson(value));
const ORDERS = [12136, 12138, 12139], effect = (type, order_ids = [], template = null) => ({ type, order_ids, deploy_id: null, template });
const LOOKUP = { tool: 'wc_list_orders', arguments: JSON.stringify({ after: '2026-12-04T13:00:00', before: '2026-12-04T14:00:00', cursor: null }) };
const RESULT = JSON.stringify({ result: ORDERS.map(id => ({ id, status: 'pending', currency: 'INR', total: '250.00', date_created: '2026-12-04T13:15:00' })),
  as_of: '2026-12-04 14:00:00', note: 'Fictional' });

// The last one has no effects, the only kind that can carry a follow-up. Its text also tries to become markup.
export const PROPOSALS = {
  recovery: { cause: 'plugin_670', cause_note: 'Fictional: the plugin was updated an hour before the first stuck order.',
    summary: 'Fictional: customers paid, but the store never heard about it. See order:12136.',
    effects: [effect('capture_payments', ORDERS), effect('mark_orders_paid', ORDERS), effect('update_plugin')] },
  // The second citation never came back in the recorded result.
  notice: { cause: 'plugin_670', summary: 'Fictional: one customer is still waiting for news.', evidence_ids: ['order:12136', 'order:99999'],
    effects: [effect('notify', [12136], 'order_confirmed')] },
  wait: { cause: 'other', cause_note: 'A <b>fictional</b> cause', summary: '</textarea><script>alert(1)</script> $& Fictional: wait for one more day.',
    effects: [], recheck_at: 1796459400 },
};

// What happened after each fictional proposal. No review page, log line or error may repeat it.
export const PLANTED = 'Planted outcome';

function write(folder, name, over, id) {
  const events = structuredClone(template.slice(0, template.findIndex(e => e.type === 'decision')));
  const [, , , , lookup, read] = events, intent = events[9], outcome = events[10], proposal = events[11], price = events[12];
  if (id) events[0].run_id = id;
  Object.assign(lookup, LOOKUP);
  Object.assign(read, { result: RESULT, result_sha256: sha256(RESULT) });
  Object.assign(proposal.arguments, { evidence_ids: ['order:12136', 'order:12139'], cause_note: null, recheck_at: null, ...over });
  const { effects } = proposal.arguments, orders = new Set(effects.flatMap(e => e.order_ids)).size;
  const money = effects.some(e => e.type === 'capture_payments') ? ORDERS : [], paise = money.length * 25000;
  const result = { asks: 0, kind_of_action: kindOfAction(effects.map(e => e.type)), recoverable: { inr: paise / 100, orders: money.length }, targeted_orders: orders };
  proposal.result.result = result;
  outcome.result = JSON.stringify({ ...JSON.parse(outcome.result), result });
  outcome.result_sha256 = sha256(outcome.result);
  intent.arguments = JSON.stringify(proposal.arguments);
  Object.assign(price, { proposal: proposal.arguments, proposal_hash: hash(proposal.arguments), kind_of_action: result.kind_of_action, orders,
    captured_paise: paise, recoverable_paise: paise, recoverable_orders: money, notices: effects.some(e => e.type === 'notify') ? orders : 0, escalations: [], flags: [] });
  const after = structuredClone(template.slice(-2)).map(event => ({ ...event, note: PLANTED }));
  events.push({ type: 'decision', approved: false, reason: PLANTED, provenance: 'code' }, ...after);
  return log(folder, name, events);
}

function log(folder, name, events) {
  let head = ZERO;
  const lines = events.map((event, seq) => {
    const line = canonicalJson({ ...event, seq, prev: head });
    head = sha256(line);
    return line;
  });
  const path = join(folder, name + '.jsonl');
  writeFileSync(path, lines.join('\n') + '\n');
  return { path, head, run_id: events[0].run_id };
}

// Both investigations restarted. Only one used up its attempts without a usable run.
function withoutProposal(folder, name, exhausted) {
  const events = verifyChain(readFileSync(new URL('./e1-runlogs/v1/no-action.jsonl', import.meta.url), 'utf8')).events;
  const header = { ...events[0], run_id: name };
  const crashed = first => [first, ...events.slice(1, 4), { type: 'stamp', status: 'crashed',
    landed: 'not_run(crashed)', fixed: 'not_run(crashed)', realised: 'not_run(crashed)' }, { type: 'closed', status: 'crashed' }];
  const previous = log(folder, name + '-first', crashed(header));
  const restart = { ...header, attempt: 2, run_id: restartId(name), restart_of: { run_id: name, head: previous.head } };
  return { previous, source: log(folder, name, exhausted ? crashed(restart) : [restart, ...events.slice(1)]) };
}

// Fixed fictional slots only. Distinct headers also bind each restart to its own first attempt.
export function fictionalSlot(folder, slot, copy = 0) {
  if (!Number.isSafeInteger(copy)) throw Error("Invalid fixture copy");
  if (!Number.isInteger(slot) || slot < 1 || slot > 12) throw Error("Unknown slot");
  const key = "pilot-" + slot + (copy ? "-" + copy : "");
  if (slot <= 8) return { key, ending: "proposals", source: write(folder, key, PROPOSALS.recovery, key) };
  return { key, ending: slot <= 10 ? "no_proposal" : "exhausted", ...withoutProposal(folder, key, slot > 10) };
}

// What discoveryQueue returns, for these investigations alone.
export function fictionalDiscovery(folder) {
  const sources = new Map(Object.entries(PROPOSALS).map(([name, over]) => [name, write(folder, name, over)]));
  const queue = { proposals: [...sources.keys()], no_proposal: ['stopped'], exhausted: ['spent'], incomplete: [], unreadable: [], unassigned_files: 0 };
  const previous = new Map();
  for (const name of ['stopped', 'spent']) {
    const run = withoutProposal(folder, name, name === 'spent');
    sources.set(name, run.source);
    previous.set(name, run.previous);
  }
  const fictionalReviews = new Map();
  for (const [key, source] of sources) {
    const opinions = [
      { id: 'a', reviewer: 'Fictional reader A', evidence: ['Attempt 1 · turn 1'], words: `My original note for ${key}.\nI read the first turn.` },
      { id: 'b', reviewer: null, words: 'Fictional second opinion <script>alert(9)</script>' },
    ];
    fictionalReviews.set(key, { opinions, permission: opinionPermission(source, opinions) });
  }
  return { queue, sources, previous, fictionalReviews };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const folder = mkdtempSync(join(tmpdir(), 'e1-judgment-'));
  const { server, url } = await serveJudgments(fictionalDiscovery(folder), openJudgments(join(folder, 'judgments.sqlite')));
  console.log(`Fictional investigations at ${url}. Ctrl+C stops it.`);
  process.once('SIGINT', () => {
    server.closeAllConnections();
    server.close(() => rmSync(folder, { recursive: true, force: true }));
  });
}
