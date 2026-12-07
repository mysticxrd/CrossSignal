// The export (ticket 29a; section 7 decisions 9-11, ADR 0007): a masked, re-chained copy of each run log in a
// batch and a manifest of both copies, refused whole when anything that looks private survives. The original stays
// the record: the copy's header names its head and sha256, and hashes inside events still describe the original.
// Everything here is a pure function of the input bytes and MASK_VERSION, so the manifest carries no date and the
// same logs always give the same bytes; the time a manifest existed is its OpenTimestamps proof (ticket 29b).
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { canonicalJson } from './canonical.mjs';
import { cardinality, sha256, verifyChain, ZERO } from './run-log.mjs';

// Bump on any change to what the mask replaces or how: a masked copy's bytes depend on it.
export const MASK_VERSION = 1;

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
// Indian mobiles, as the world writes them (e1/world.mjs customerFor) or split 5-5, with or without +91. No letter or
// digit may touch either end, so a 10-digit run inside a sha256 or an op key never matches.
const PHONE = /(?<![0-9A-Za-z])(?:\+?91[ -]?)?[6-9]\d{4}[ -]?\d{5}(?![0-9A-Za-z])/g;
const maskEmail = email => `${email[0]}•••••@${email.slice(email.indexOf('@') + 1)}`;
const maskPhone = phone => {
  const digits = phone.replace(/\D/g, '');
  return `${digits.length > 10 ? '+91 ' : ''}${digits.slice(-10, -8)}•••••${digits.slice(-3)}`;
};
export const maskString = text => text.replace(EMAIL, maskEmail).replace(PHONE, maskPhone);

// Every string value at any depth; keys, numbers and booleans are kept (the leak check reads them all).
const maskValue = value => typeof value === 'string' ? maskString(value)
  : Array.isArray(value) ? value.map(maskValue)
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, maskValue(v)]))
      : value;

// Shapes that must not survive the mask. Each names a kind; a hit never prints the matched text.
const SHAPES = [
  ['email', EMAIL],
  ['phone', PHONE],
  ['google_key', /AIza[0-9A-Za-z_-]{20,}/g],
  ['sk_key', /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g],
  ['bearer_token', /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/g],
  ['authorization_header', /\bAuthorization\b[\\"']*\s*:/g],
  ['jwt', /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g],
  ['windows_path', /(?<![A-Za-z0-9])[A-Za-z]:(?:\\\\|\\|\/)(?=[A-Za-z0-9._ -])/g],
  ['home_path', /(?<![A-Za-z0-9])\/(?:Users|home|root)\//g],
];
const without = (object, keys) => Object.fromEntries(Object.entries(object).filter(([key]) => !keys.includes(key)));
const escapeRe =text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const lineOf = (text, at) => text.slice(0, at).split('\n').length;

// The email and phone fields of the original logs, including those inside JSON-in-string results and arguments.
export function knownValues(events) {
  const found = new Set();
  const walk = (value, key) => {
    if (typeof value === 'string') {
      if ((key === 'email' || key === 'phone') && value.length >= 5) found.add(value);
      if (/^\s*[[{]/.test(value)) { try { walk(JSON.parse(value)); } catch { /* not JSON: the shapes still read it */ } }
    } else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) walk(v, Array.isArray(value) ? key : k);
    }
  };
  events.forEach(e => walk(e));
  return [...found].sort();
}

// Every leak in `text`, as { kind, line }. `secrets` are exact values (provider keys) and `username` a whole word.
export function leaks(text, { known = [], secrets = [], username = null } = {}) {
  const hits = [];
  for (const [kind, re] of SHAPES) for (const m of text.matchAll(re)) hits.push({ kind, line: lineOf(text, m.index) });
  for (const secret of secrets.filter(s => typeof s === 'string' && s.length >= 8)) {
    const at = text.indexOf(secret);
    if (at !== -1) hits.push({ kind: 'provider_key', line: lineOf(text, at) });
  }
  if (username && username.length >= 3) {
    const m = new RegExp(`(?<![A-Za-z0-9])${escapeRe(username)}(?![A-Za-z0-9])`, 'i').exec(text);
    if (m) hits.push({ kind: 'username', line: lineOf(text, m.index) });
  }
  // Known values in any case, and phones with their separators collapsed (98765-43-210 is the same number).
  const lower = text.toLowerCase(), collapsed = text.replace(/(?<=\d)[ ().-]+(?=\d)/g, '');
  for (const value of known) {
    const digits = value.replace(/\D/g, '');
    const at = value.includes('@') ? lower.indexOf(value.toLowerCase())
      : digits.length >= 10 ? collapsed.indexOf(digits.slice(-10)) : text.indexOf(value);
    if (at !== -1) hits.push({ kind: 'known_value', line: value.includes('@') ? lineOf(text, at) : lineOf(collapsed, at) });
  }
  return hits;
}

function refuse(reason) { throw Object.assign(new Error(`export_refused: ${reason}`), { code: 'export_refused' }); }

// One masked, re-chained copy: the header gains `masked`, every other line keeps its fields with strings masked.
export function maskLog(events, original) {
  let prev = ZERO;
  const lines = events.map((event, seq) => {
    const { type } = event, masked = maskValue(without(event, ['seq', 'prev', 'type']));
    if (type === 'header') masked.masked = { mask_version: MASK_VERSION, original_head: original.head, original_sha256: original.sha256 };
    const line = canonicalJson({ ...masked, type, seq, prev });
    prev = sha256(line);
    return line;
  });
  return { text: `${lines.join('\n')}\n`, head: prev };
}

const developmentCases = () => new Set(JSON.parse(readFileSync(new URL('./development-keys.json', import.meta.url), 'utf8')).cases.map(c => c.id));
const fileEntry = (text, head) => ({ sha256: sha256(text), head, bytes: Buffer.byteLength(text) });

// Reads every run log in `folder` (simulator journals stay private) and returns { batch, files, manifest }, each
// file named `<run_id>.jsonl` and both lists in run-id order, or throws export_refused. Nothing is written: a refusal
// anywhere refuses the batch (decision `whole-batch`).
export function exportBatch(folder, { secrets = [], username = null, cases = developmentCases() } = {}) {
  const names = readdirSync(folder).filter(f => f.endsWith('.jsonl') && !f.endsWith('.sim.jsonl')).sort();
  if (!names.length) refuse(`${folder} holds no run logs`);
  const runs = [], files = [], known = new Set();
  for (const name of names) {
    const bytes = readFileSync(join(folder, name)), chain = verifyChain(bytes.toString('utf8'));
    if (!chain.ok) refuse(`${name}: breaks its hash chain at seq ${chain.error.seq}: ${chain.error.reason}`);
    const broken = cardinality(chain.events);
    if (broken.length) refuse(`${name}: ${broken[0]}`);
    const { events } = chain, header = events[0], closed = events.at(-1);
    if (header.world !== 'simulated') refuse(`${name}: the header does not say world: "simulated"`);
    if (!cases.has(header.case_id)) refuse(`${name}: case ${header.case_id} is not a development case; no held-out run exports before the reveal`);
    if (!/^[A-Za-z0-9._-]+$/.test(header.run_id) || runs.some(r => r.run_id === header.run_id)) refuse(`${name}: run id is not a unique plain name`);
    if (runs.length && header.batch !== runs[0].batch) refuse(`${name}: batch ${header.batch}, not ${runs[0].batch}`);
    knownValues(events).forEach(v => known.add(v));
    const original = { sha256: sha256(bytes), head: chain.head, bytes: bytes.length };
    const masked = maskLog(events, original);
    files.push({ name: `${header.run_id}.jsonl`, text: masked.text });
    runs.push({ run_id: header.run_id, batch: header.batch, case_id: header.case_id, set: 'development', status: closed.status,
      original, masked: fileEntry(masked.text, masked.head) });
  }
  const byId = (a, b) => (a.run_id ?? a.name) < (b.run_id ?? b.name) ? -1 : 1;
  runs.sort(byId); files.sort(byId);
  const batch = runs[0].batch;
  const manifest = `${JSON.stringify({ schema: 1, batch, mask_version: MASK_VERSION,
    runs: runs.map(run => without(run, ['batch'])) }, null, 2)}\n`;
  const checks = { known: [...known], secrets, username };
  const found = [...files.map(f => [f.name, f.text]), ['manifest', manifest], ['file names', [...names, ...files.map(f => f.name)].join('\n')]]
    .flatMap(([where, text]) => leaks(text, checks).map(hit => `${where} line ${hit.line}: ${hit.kind}`));
  if (found.length) refuse(`${found.length} leak(s) survive the mask: ${found.slice(0, 10).join('; ')}${found.length > 10 ? '; …' : ''}`);
  return { batch, files, manifest };
}

const sameFiles = (dir, files) => readdirSync(dir).sort().join('\n') === files.map(f => f.name).join('\n')
  && files.every(f => readFileSync(join(dir, f.name), 'utf8') === f.text);

// Writes the masked copies (a temporary sibling, then one rename) and then the manifest. Both paths are checked
// before either is written: a second export of the same bytes is "unchanged", different bytes are refused, never
// overwritten.
export function writeExport({ files, manifest }, { out, manifestPath }) {
  const filesThere = existsSync(out), manifestThere = existsSync(manifestPath);
  if (filesThere && !sameFiles(out, files)) refuse(`${out} already holds a different export`);
  if (manifestThere && readFileSync(manifestPath, 'utf8') !== manifest) refuse(`${manifestPath} already holds a different manifest`);
  if (!filesThere) {
    mkdirSync(dirname(out), { recursive: true });
    const partial = join(dirname(out), `.${basename(out)}.partial-${process.pid}`);
    rmSync(partial, { recursive: true, force: true });
    mkdirSync(partial);
    for (const f of files) writeFileSync(join(partial, f.name), f.text, { flag: 'wx' });
    renameSync(partial, out);
  }
  if (!manifestThere) {
    mkdirSync(dirname(manifestPath), { recursive: true });
    writeFileSync(manifestPath, manifest, { flag: 'wx' });
  }
  return [`${out}: ${filesThere ? 'unchanged' : `${files.length} masked run log(s)`}`, `${manifestPath}: ${manifestThere ? 'unchanged' : 'written'}`];
}
