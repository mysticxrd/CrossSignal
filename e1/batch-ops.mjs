// The operational side of one batch: what ran, what the provider did and what it cost, and nothing about how any run
// did. It is safe to read while a batch's results must stay hidden, because the numbers come only from the pin, the
// sends and whether a run closed void or crashed. A run that closed any other way is only `closed`: a run timeout, a
// harness error, a malformed proposal and a proposal are all outcomes, so none of those statuses is named or counted.
// One outcome shows through: a refused request (HTTP 400, 413 or 422) fails its run, and the probe must stop on it.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { VOID_STATUSES, verifyChain } from './run-log.mjs';

const sum = list => list.reduce((total, n) => total + n, 0);
const quantile = (list, p) => list.length ? [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(p * list.length))] : null;
const tally = list => Object.fromEntries([...new Set(list)].sort().map(key => [key, list.filter(k => k === key).length]));
const spread = list => ({ median: quantile(list, 0.5), p95: quantile(list, 0.95), max: list.length ? Math.max(...list) : null });

export function batchOps(folder) {
  const pin = JSON.parse(readFileSync(join(folder, 'batch.json'), 'utf8'));
  const logs = readdirSync(folder).filter(f => f.endsWith('.jsonl') && !f.endsWith('.sim.jsonl')).sort().map(file => {
    const text = readFileSync(join(folder, file), 'utf8'), { ok, events } = verifyChain(text.slice(0, text.lastIndexOf('\n') + 1));
    if (!ok) throw new Error(`batch-ops: ${file} is broken`);
    const last = events.at(-1);
    // A log killed before its header was whole ('torn') is never written again (e1/batch.mjs standing).
    const end = !last ? 'torn' : last.type !== 'closed' ? 'open' : VOID_STATUSES.has(last.status) ? 'void' : last.status === 'crashed' ? 'crashed' : 'closed';
    return { run: file.slice(0, -'.jsonl'.length).replace(/-a2$/, ''), restart: /-a2\.jsonl$/.test(file), end, events };
  });
  const runs = [...Map.groupBy(logs, l => l.run).values()];
  const ends = runs.map(own => own.some(l => l.end === 'closed') ? 'closed'
    : own.some(l => l.restart && l.end !== 'open') ? 'not_scored' : 'unfinished');
  const count = kind => ends.filter(e => e === kind).length, planned = pin.cases.length * pin.repeats;

  const of = type => logs.flatMap(l => l.events.filter(e => e.type === type).map(e => ({ ...e, run: l.events[0].run_id })));
  const intents = of('send_intent'), attempts = of('send_attempt');
  const shortening = new Set(intents.filter(e => e.purpose).map(e => `${e.run} ${e.seq}`));
  const answered = of('send_outcome').filter(e => e.response?.usage);
  const agent = answered.filter(e => !shortening.has(`${e.run} ${e.intent}`));
  // A send with no attempt line was killed mid-request: the ledger holds its reservation and the log cannot price it.
  const logged = new Set(attempts.map(a => `${a.run} ${a.intent}`)), unpriced = intents.filter(e => !logged.has(`${e.run} ${e.seq}`)).length;
  const cut = agent.filter(e => e.response.choices?.[0]?.finish_reason === 'length').length;
  // Agent sends that got no answer inside the loop's own limit (e1/loop.mjs send_ms), each of which voids its run. The
  // limit covers a send's retries and their waits too, so a timeout after a retry may owe nothing to a long reply.
  const timedOut = logs.filter(l => l.events.at(-1)?.type === 'closed' && l.events.at(-1).error === 'request_timeout')
    .map(l => ({ intent: l.events.findLast(e => e.type === 'send_intent'), attempts: l.events.filter(e => e.type === 'send_attempt') }))
    .filter(t => t.intent && !t.intent.purpose).map(t => t.attempts.filter(a => a.intent === t.intent.seq).length);
  const usage = pick => sum(answered.map(e => pick(e.response.usage) ?? 0));
  const settled = sum(attempts.map(a => a.settled_micros ?? 0)), held = sum(attempts.map(a => a.settled_micros == null ? a.reserved_micros : 0));
  return {
    batch: pin.batch, model: pin.card.model, effort: pin.effort ?? 'low', output_limit: pin.output_limit ?? 8192, harness_version: pin.harness_version,
    runs: { planned, closed: count('closed'), not_scored: count('not_scored'), unfinished: count('unfinished'), not_started: planned - runs.length },
    logs: { total: logs.length, void: logs.filter(l => l.end === 'void').length, crashed: logs.filter(l => l.end === 'crashed').length },
    sends: { total: intents.length, answered: answered.length, unanswered: intents.length - answered.length, unpriced,
      timed_out: timedOut.length, timed_out_after_retry: timedOut.filter(n => n > 1).length, attempts: attempts.length,
      // A 200 with nothing settled had a body cut short, unreadable or without usage.
      http_failures: tally(attempts.filter(a => a.http_status !== 200 || a.settled_micros == null)
        .map(a => a.http_status === 200 ? '200 unusable' : String(a.http_status ?? 'no answer'))) },
    // The shortener always runs at low effort, so its replies would dilute the share of the agent's that were cut off.
    cut_off: { agent_replies: agent.length, at_limit: cut, share: agent.length ? cut / agent.length : null },
    tokens: { input: usage(u => u.prompt_tokens), cached: usage(u => u.prompt_tokens_details?.cached_tokens), output: usage(u => u.completion_tokens),
      reasoning: usage(u => u.completion_tokens_details?.reasoning_tokens) },
    output_per_reply: spread(agent.map(e => e.response.usage.completion_tokens)),
    // The agent's answered sends, less the waits between retries.
    latency_ms: spread(agent.map(e => e.latency_ms - (e.backoff_ms ?? 0)).filter(Number.isFinite)),
    spend_micros: { settled, held, per_started_run: runs.length ? Math.round((settled + held) / runs.length) : null },
    fingerprints: tally(answered.map(e => String(e.response.system_fingerprint ?? 'none'))),
  };
}

// The probe's stopping rules (reports/e1/experiment-log.md, "Effort and model comparison"), each true when it stops the
// arm. The projection adds the $2.00 that admission needs free for the last runs to start: (3 in flight + 1) x $0.50.
export function probeStops(ops, { runs = 48, capMicros = 6_500_000, headroomMicros = 2_000_000 } = {}) {
  const { spend_micros: spend, cut_off, sends, runs: r } = ops;
  const projected = spend.per_started_run === null ? null : spend.per_started_run * runs + headroomMicros;
  return {
    refused: ['400', '413', '422'].some(status => sends.http_failures[status] > 0),
    // One reply may be a model stuck in a loop; two mean the limit is shaping the arm (owner, 2026-12-31).
    cut_off: cut_off.at_limit + sends.timed_out > 1,
    not_scored: r.not_scored > 1,
    over_cap: projected !== null && projected > capMicros,
    incomplete: r.unfinished + r.not_started + sends.unpriced > 0 || sends.answered === 0,
    projected_micros: projected,
  };
}
