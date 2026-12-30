// The operational side of one batch: what ran, what the provider did and what it cost, and nothing about how any run
// did. It is safe to read while a batch's results must stay hidden, because the numbers come only from the pin, the
// sends and whether a run closed void or crashed. A run that closed any other way is only `closed`: a run timeout, a
// harness error, a malformed proposal and a proposal are all outcomes, so none of those statuses is named or counted.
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
    const end = last?.type !== 'closed' ? 'open' : VOID_STATUSES.has(last.status) ? 'void' : last.status === 'crashed' ? 'crashed' : 'closed';
    // A log killed before its first line was whole names its run only in its file.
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
  const cut = agent.filter(e => e.response.choices?.[0]?.finish_reason === 'length').length;
  const usage = pick => sum(answered.map(e => pick(e.response.usage) ?? 0));
  const settled = sum(attempts.map(a => a.settled_micros ?? 0)), held = sum(attempts.map(a => a.settled_micros == null ? a.reserved_micros : 0));
  return {
    batch: pin.batch, model: pin.card.model, effort: pin.effort ?? 'low', harness_version: pin.harness_version,
    runs: { planned, closed: count('closed'), not_scored: count('not_scored'), unfinished: count('unfinished'), not_started: planned - runs.length },
    logs: { total: logs.length, void: logs.filter(l => l.end === 'void').length, crashed: logs.filter(l => l.end === 'crashed').length },
    sends: { total: intents.length, answered: answered.length, unanswered: intents.length - answered.length, attempts: attempts.length,
      http_failures: tally(attempts.filter(a => a.http_status !== 200).map(a => String(a.http_status ?? 'no answer'))) },
    // The shortener always runs at low effort, so its replies would dilute the share of the agent's that were cut off.
    cut_off: { agent_replies: agent.length, at_limit: cut, share: agent.length ? cut / agent.length : null },
    tokens: { input: usage(u => u.prompt_tokens), cached: usage(u => u.prompt_tokens_details?.cached_tokens), output: usage(u => u.completion_tokens),
      reasoning: usage(u => u.completion_tokens_details?.reasoning_tokens) },
    output_per_reply: spread(agent.map(e => e.response.usage.completion_tokens)),
    latency_ms: spread(answered.map(e => e.latency_ms).filter(Number.isFinite)),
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
    cut_off: cut_off.share !== null && cut_off.share > 0.1,
    not_scored: r.not_scored > 1,
    over_cap: projected !== null && projected > capMicros,
    incomplete: r.unfinished + r.not_started > 0 || sends.answered === 0,
    projected_micros: projected,
  };
}
