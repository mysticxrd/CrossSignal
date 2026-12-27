import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { serveJudgments } from '../e1/judgment-panel.mjs';
import { openJudgments } from '../e1/judgment-store.mjs';
import { countCohort, outcomeDigest, outcomeReport, sharedMisses, shortlist } from '../e1/outcome-report.mjs';
import { comparisonDigest, comparisonQueue } from '../e1/reviewer-comparison.mjs';
import { decide, decision, inventedComparison, inventedGrade } from './fixtures/e1-comparison-host.mjs';

const SECRET = /Action grade|Simulated decision|48-hour watch|<h2>Execution|Merchant agreement|Invented finding/;

test('outcomes stay closed without 12 decisions and a current grant, and the report keeps its denominators', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'outcomes-')), { inputs, cohort } = inventedComparison(folder);
  inputs.owner.finish(cohort, inputs.owner.snapshot(cohort));
  const comparisonGrant = comparisonDigest(inputs), file = join(folder, 'judgments.sqlite'), store = openJudgments(file);
  let mayCompare = comparisonGrant, grant = null, candidates = [], duringGrade = () => {};
  const panel = comparisonQueue(inputs, () => mayCompare), grade = inventedGrade(panel);
  panel.outcomes = outcomeReport(panel, inputs, { permission: () => grant, folder, effort: { ai: 7 }, candidates: () => candidates,
    gradeRun: async (...args) => { duringGrade(); return grade(...args); } });
  const { server, url } = await serveJudgments(panel, store), db = new DatabaseSync(file);
  t.after(async () => {
    db.close();
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    inputs.owner.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const opened = () => db.prepare('SELECT * FROM outcomes_v1').all();
  const open = async status => {
    const r = await fetch(url + '/outcomes'), body = await r.text();
    assert.equal(r.status, status);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    if (status !== 200) assert.doesNotMatch(body, SECRET);
    return body;
  };
  const originals = [inputs.owner.snapshot(cohort), JSON.stringify(inputs.results())];

  // Eleven finished pairs and one that was only revealed are not twelve.
  for (let n = 1; n <= 11; n++) await decide(url, n);
  await decide(url, 12, 1);
  assert.throws(() => outcomeDigest(panel, store));
  for (grant of [null, true, comparisonGrant]) await open(403);
  await decide(url, 12, 1);
  const digest = outcomeDigest(panel, store);
  for (grant of [null, true, comparisonGrant, digest.toUpperCase()]) await open(403);
  assert.match(await (await fetch(url + '/12')).text(), /Review complete[\s\S]*href="\/outcomes"[\s\S]*separate authorization/);
  grant = digest;
  for (const path of ['/outcomes/1', '/outcomes?pair=1', '/outcomes/', '/compare/1', '/report'])
    assert.equal((await fetch(url + path)).status, 404);
  assert.equal((await fetch(url + '/outcomes', { method: 'POST', headers: { origin: url } })).status, 405);

  // Comparison permission, both frozen passes and the logs on disk are rechecked too.
  mayCompare = null;
  await open(403);
  mayCompare = comparisonGrant;
  const ai = inputs.results()[0], { observation } = ai;
  ai.observation = 'replaced';
  await open(403);
  ai.observation = observation;
  const { path } = panel.sources.get(panel.queue.exhausted[0]), log = readFileSync(path);
  writeFileSync(path, log.toString().replace('crashed', 'crushed'));
  await open(403);
  writeFileSync(path, log);
  // Permission withdrawn while the grades load.
  duringGrade = () => { grant = null; };
  await open(403);
  duringGrade = () => {};
  grant = digest;
  // If the opening cannot be recorded, nothing is shown.
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON outcomes_v1 BEGIN SELECT RAISE(ABORT,'full'); END");
  await open(403);
  db.exec('DROP TRIGGER fail');
  assert.equal(opened().length, 0);

  const judged = [...panel.sources.values()].map(s => JSON.stringify([store.history(s), store.reveal(s)]));
  const html = await open(200), says = text => assert.ok(html.includes(text), text);
  says('Same answer on 6 of 8 proposals. Different on 2 (pair 4, pair 5).');
  says('<th scope="row">Owner yes</th><td>3</td><td>0</td>');
  says('<th scope="row">Owner no</th><td>2</td><td>3</td>');
  says('Both originals hold 1 of the 5 supported findings that either one holds.');
  for (const row of ['Independent agreement</th><td>1</td><td>1', 'Owner only</th><td>1</td><td>1', 'AI only</th><td>3</td><td>3',
    'Found after reveal</th><td>2</td><td>2', 'Unsupported</th><td>1</td><td>1', 'Unresolved</th><td>1</td><td>1']) says(row);
  says('“AI only” means missing from the owner’s locked first review. It does not show that the owner would never have found it.');
  assert.doesNotMatch(html, /second reading|rediscover|additional|before reveal/i);
  says('Unresolved pairs: 1 of 12 (pair 9). Contradictory guidance: 1. Pairs with no finding: 3.');
  assert.match(html, /Shared misses[\s\S]*Pair 6 · Invented finding 6[\s\S]*After reveal, before outcomes[\s\S]*Pair 7 · Invented finding 7[\s\S]*After reveal, before outcomes/);
  says('Owner: Not recorded · AI: 7 minutes, logged by hand');
  says('No candidates listed.');
  // Every pair keeps six separate parts, and a missing grade hides nothing else.
  const blocks = html.split('<details class="pair">').slice(1);
  assert.equal(blocks.length, 12);
  for (const block of blocks) assert.match(block, /Merchant judgment[\s\S]*Investigation evidence[\s\S]*Action grade[\s\S]*Simulated decision[\s\S]*Execution[\s\S]*48-hour watch/);
  assert.match(blocks[0], /Invented grade<\/p><p>Pass/);
  for (const n of [2, 3]) assert.match(blocks[n], /<p>Unavailable<\/p>[\s\S]*Not approved[\s\S]*No watch recorded/);
  assert.match(blocks[11], /not asked[\s\S]*No findings recorded[\s\S]*Not scored/);

  // The owner's list: supported findings only, ordered by harm. An unknown or unsupported id refuses the list, not the report.
  const ids = [...html.matchAll(/<td>(\d+\.1-[a-f0-9]{8})<\/td>/g)].map(m => m[1]);
  assert.equal(ids.length, 9);
  const rating = { harm: 'minor', confidence: 'high', cost: 'low' };
  candidates = [{ findings: [ids[0], ids[1]], ...rating }, { findings: [ids[2]], ...rating, harm: 'severe' }];
  assert.match(await open(200), /Invented finding 3<\/th><td>severe<\/td><td>1 of 12 pairs, 1 distinct case<[\s\S]*Invented finding 1 \/ Invented finding 2<\/th><td>minor<\/td><td>2 of 12 pairs/);
  for (const bad of [[ids[7]], ['1.1-00000000'], []]) {
    candidates = [{ findings: bad, ...rating }];
    assert.match(await open(200), /Merchant agreement[\s\S]*role="alert">The list names a finding/);
  }
  candidates = [];
  assert.equal(opened().length, 1);
  for (const change of ['DELETE FROM outcomes_v1', "UPDATE outcomes_v1 SET opened_at='x'",
    "INSERT OR REPLACE INTO outcomes_v1 SELECT id, digest, '[]', opened_at FROM outcomes_v1"]) assert.throws(() => db.exec(change), /only added to/);
  assert.deepEqual([...panel.sources.values()].map(s => JSON.stringify([store.history(s), store.reveal(s)])), judged);

  // A correction closes the report. Once authorized again it stands apart and the counts do not move.
  const source = panel.sources.get(panel.queue.no_proposal[1]), kept = store.history(source);
  const page = await (await fetch(url + '/10')).text(), link = JSON.parse(page.split('data-targets="')[1].split('"')[0].replaceAll('&quot;', '"'))[0][0];
  const late = { ...decision(page, 10), finding_kind: 'finding', finding_note: 'Seen late', finding_support: 'supported', finding_link: link, finding_other: '', finding_mark: '' };
  assert.equal((await fetch(url + '/10', { method: 'POST', headers: { origin: url }, body: new URLSearchParams(late) })).status, 200);
  await open(403);
  grant = outcomeDigest(panel, store);
  const again = await open(200);
  assert.match(again, /Both originals hold 1 of the 5[\s\S]*Pairs with no finding: 3[\s\S]*Pairs corrected since: 1 \(pair 10\)[\s\S]*Pair 10 · Seen late[\s\S]*After outcomes opened/);
  assert.match(again, /Found after reveal<\/th><td>2<\/td>/);
  assert.equal(again.split('Corrected after outcomes opened').length, 2);
  assert.equal(opened().length, 2);
  assert.deepEqual(store.history(source).slice(0, -1), kept);
  assert.deepEqual([inputs.owner.snapshot(cohort), JSON.stringify(inputs.results())], originals);
});

test('counts allow zero, a shared miss needs evidence, and recurrence counts distinct cases', () => {
  const finding = over => ({ id: 'a', n: 1, note: 'x', support: 'supported', origin: 'neither', credit: 'later', sources: ['Turn 1'], after: false, ...over });
  const pair = (n, findings, run_id) => ({ n, status: 'exhausted', findings, source: { run_id }, blind: { findings, answers: { pair: { answer: 'resolved' } } } });
  const none = countCohort([pair(1, []), pair(2, [])]);
  assert.equal(none.either, 0);
  assert.equal(none.proposals, 0);
  assert.ok(Object.values(none.credits).every(c => c.findings === 0 && c.pairs === 0));
  // Two findings in one pair are one pair.
  assert.deepEqual(countCohort([pair(1, [finding(), finding()])]).credits.later, { findings: 2, pairs: 1 });
  for (const over of [{ sources: [] }, { support: 'unresolved' }, { origin: 'ai' }]) assert.deepEqual(sharedMisses([pair(1, [finding(over)])]), []);
  assert.equal(sharedMisses([pair(1, [finding()])]).length, 1);

  const pairs = [1, 2, 3].map(n => pair(n, [finding({ id: 'f' + n, n })], 'run' + n)), cases = new Map([['run1', 'A'], ['run2', 'A'], ['run3', 'B']]);
  const rate = (findings, harm, confidence = 'high', cost = 'low') => ({ findings, harm, confidence, cost });
  const ranked = shortlist([rate(['f1'], 'minor', 'low'), rate(['f1'], 'minor', 'high', 'high'), rate(['f1'], 'minor'), rate(['f1', 'f2', 'f2'], 'minor'),
    rate(['f1', 'f3'], 'minor'), rate(['f2'], 'severe', 'low', 'high')], pairs, cases);
  assert.deepEqual(ranked.map(r => [r.harm, r.pairs, r.cases, r.confidence, r.cost]), [['severe', 1, 1, 'low', 'high'], ['minor', 2, 2, 'high', 'low'],
    ['minor', 2, 1, 'high', 'low'], ['minor', 1, 1, 'high', 'low'], ['minor', 1, 1, 'high', 'high'], ['minor', 1, 1, 'low', 'low']]);
  assert.deepEqual(shortlist([], pairs, cases), []);
  assert.throws(() => shortlist([rate(['f1'], 'terrible')], pairs, cases));
});
