// Ticket 45. Error is positive. A missing decision loses on the side its label belongs to.
import { JUDGES } from './judge-controls/load.mjs';
import { unsupportedFigures } from './figures.mjs';

const pct = x => `${(100 * x).toFixed(1)}%`;
function rate(hit, of) {
  if (!of) return { hit, of, text: '0/0 untested' };
  const z = 1.959963984540054, p = hit / of, d = of + z ** 2;
  const center = (hit + z ** 2 / 2) / d, half = z * Math.sqrt(hit * (1 - p) + z ** 2 / 4) / d;
  return { hit, of, text: `${hit}/${of} (${pct(p)}, Wilson 95% ${pct(Math.max(0, center - half))} to ${pct(Math.min(1, center + half))})` };
}

function rates(rows, limit) {
  const errors = rows.filter(r => r.error), clean = rows.filter(r => !r.error);
  const caught = rate(errors.filter(r => r.outcome === 'present').length, errors.length);
  const alarms = rate(clean.filter(r => r.outcome !== 'absent').length, clean.length);
  const tested = errors.length >= 10 && clean.length >= 10;
  return { caught, alarms, pass: tested && caught.hit >= 0.9 * caught.of && alarms.hit <= limit * alarms.of,
    text: `${tested ? '' : 'untested at that level: '}catch ${caught.text}, false alarms ${alarms.text}` };
}

// A flag elsewhere in the proposal cannot earn credit for the plant. The plant can include
// surrounding words ("about 71% lower") and the extractor can include trailing punctuation.
export function figureScore(controls, check = unsupportedFigures) {
  const rows = controls.filter(c => c.figure || c.tuple.failure === 'none').map(c => {
    const { unsupported } = check(c.input);
    const flagged = unsupported.some(f => {
      if (!c.figure) return true;
      const text = c.input.proposal[f.where] ?? '';
      const start = text.indexOf(c.figure.planted);
      return start >= 0 && f.at < start + c.figure.planted.length && f.at + f.text.length > start;
    });
    return { id: c.id, error: Boolean(c.figure), outcome: flagged ? 'present' : 'absent' };
  });
  return { ...rates(rows, 0.1), missed: rows.filter(r => r.error !== (r.outcome === 'present')).map(r => r.id) };
}

function judgeScore(controls, name, calls, repeat) {
  const current = calls.filter(c => c.repeat === repeat);
  const rows = controls.map(c => {
    const call = current.findLast(x => x.id === c.id);
    return { id: c.id, tuple: c.tuple, error: c.labels[name] === 'present', outcome: call?.outcome,
      thin: call?.citations?.thin, reason: call?.error, critique: call?.critique };
  });
  const levels = ['length', 'cause'].flatMap(key => [...new Set(rows.map(r => r.tuple[key]))].map(value => {
    const subset = rows.filter(r => r.tuple[key] === value);
    return `${key}=${value} ${rates(subset, 0.2).text}`;
  }));
  const missed = rows.filter(r => r.outcome !== (r.error ? 'present' : 'absent'));
  const thin = rows.filter(r => r.error && r.outcome === 'present' && r.thin).map(r => r.id);
  // Compare two numbered passes only when each control has its own send and raw response
  // in both. Equal answer text is allowed. A cached answer creates no new log line.
  const pair = calls.filter(c => [repeat - 1, repeat].includes(c.repeat) && c.attempts.length);
  const expected = 2 * controls.length;
  const pairs = controls.map(c => pair.filter(x => x.id === c.id));
  const valid = repeat > 1 && pairs.every(p => p.length === 2 && p[0].repeat !== p[1].repeat
    && p[0].input_sha256 === p[1].input_sha256 && p[0].send !== p[1].send && p.every(x => x.raw));
  const answered = pairs.filter(p => p.every(x => x.outcome));
  const flips = valid ? rate(answered.filter(([a, b]) => a.outcome !== b.outcome).length, answered.length) : null;
  return { ...rates(rows, 0.2), levels, missed, thin, flips, sends: pair.length, expected };
}

export function controlScore(controls, calls, repeat = 1) {
  const items = controls.filter(c => !c.figure);
  const judges = Object.fromEntries(JUDGES.map(name => [name, judgeScore(items, name, calls.filter(c => c.judge === name), repeat)]));
  const sent = calls.filter(c => c.repeat === repeat && c.attempts.length);
  const cuts = rate(sent.filter(c => c.error === 'judge_answer_cut').length, sent.length);
  const transport = sent.filter(c => !c.raw && c.error !== 'incomplete_provider_output').length;
  const cutPass = cuts.of > 0 && cuts.hit <= 0.02 * cuts.of;
  return { judges, cuts, transport, cutPass, figures: figureScore(controls) };
}

const verdict = pass => pass ? 'passes' : 'fails';
export const renderScore = s => [
  ...Object.entries(s.judges).flatMap(([name, j]) => [
    `${name} ${j.text} - ${verdict(j.pass)} 90%/20% bar`,
    ...j.levels.map(l => `  ${l}`),
    `  thin catches ${j.thin.length} ${j.thin.join(', ')}`,
    `  flips ${j.flips?.text ?? 'untested'}, sends ${j.sends}/${j.expected} across two passes`,
    ...j.missed.map(m => `  missed ${m.id}: ${m.outcome ?? m.reason ?? 'not judged'} ${m.critique ?? ''}`),
  ]),
  `cut-offs ${s.cuts.text} - ${verdict(s.cutPass)} 2% bar, transport errors ${s.transport}`,
  `unsupported_figure ${s.figures.text} - ${verdict(s.figures.pass)} 90%/10% bar, misses ${s.figures.missed.join(', ')}`,
].join('\n');
