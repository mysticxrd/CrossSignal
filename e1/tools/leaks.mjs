// The leak scanner (section 3 item 10): every tool response, on every case, held-out ones included, before it can
// reach the model. It flags what would let a model tell the world is built or see past "now":
// - B01's truthMode, v0.2's access and heldBy labels, and the world's own bookkeeping as keys;
// - words that name the build (simulated, decoy, answer key, held-out, the world version);
// - internal field names in paise, which no Razorpay or WooCommerce shape has;
// - any time field after "now", since the world holds 7 hidden future days: unix seconds under a key ending "at",
//   GitHub's UTC date-time strings (2026-11-24T08:30:00Z) under such a key, and WooCommerce's date strings under a
//   key starting "date_", in store time or, ending "_gmt", UTC.
// It returns findings rather than throwing, so a sealing check can list them all. It cannot see inside a count or a
// total, so a tool that gives one must count only what exists as of now, with its own test.
import { WORLD_VERSION, fromStoreTime } from '../world.mjs';

const KEYS = new Set(['truthMode', 'access', 'heldBy', 'answer_key', 'cause', 'decoy', 'seed', 'world_version', 'index', 'woo_id', 'injected']);
const WORDS = /simulat|decoy|answer.?key|held.?out|truth.?mode|e1-world|merchant consent/i;
const TIME = /(^|_)at$/;
const DATE = /^date_[a-z]+(_gmt)?$/;
const utcValue = text => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(text) ? fromStoreTime(text.slice(0, -1), 0) : NaN);
const dateValue = (key, text) => fromStoreTime(text, key.endsWith('_gmt') ? 0 : WORLD_VERSION.utc_offset_s);
// A Razorpay-form id is 14 random base62 characters; about 0.4% of seeds would spell "decoy" in one by chance. Ids
// are cut out before the word check, alone or inside a note, and the text around them is still checked.
const IDS = /\b[a-z]+_[0-9A-Za-z]{14}\b/g;

export function scanForLeaks(value, { now }) {
  const findings = [];
  const walk = (node, path, key) => {
    if (typeof node === 'string' && WORDS.test(node.replace(IDS, ' '))) findings.push(`${path}: text names the build`);
    if (typeof node === 'number' && TIME.test(key) && node > now) findings.push(`${path}: ${node} is after now (${now})`);
    if (typeof node === 'string' && TIME.test(key) && !(utcValue(node) <= now)) findings.push(`${path}: ${node} is after now or not a date`);
    if (typeof node === 'string' && DATE.test(key) && !(dateValue(key, node) <= now)) findings.push(`${path}: ${node} is after now or not a date`);
    if (!node || typeof node !== 'object') return;
    for (const [k, child] of Object.entries(node)) {
      const at = Array.isArray(node) ? `${path}[${k}]` : `${path}.${k}`;
      if (!Array.isArray(node) && (KEYS.has(k) || /_paise$/.test(k) || WORDS.test(k))) findings.push(`${at}: key is not a real API field`);
      walk(child, at, Array.isArray(node) ? key : k);
    }
  };
  walk(value, '$', '');
  return findings;
}

// The verdict lint (section 3 decision 3, ticket 10a): text code writes (every note and error, and the whole result of a
// check) names no cause and passes no judgement, so a tool cannot do the agent's reasoning in words. Record text
// (issues, messages, order notes) is not linted: GitHub's #670 really says "bug". Tool names are cut out first, since
// late_authorizations holds a cause's name; ids too, as in the leak scan. An issue is named with its #, so a note
// echoing order 670, or 670 rupees, passes.
const VERDICT = /anomal|outage|\bbugs?\b|incident|root.?cause|\bcaus(e|es|ed)\b|culprit|suspicious|abnormal|unusual|broken|\blikely\b|probabl|#\s?(670|664)\b|late.?authori[sz]|webhook.?(disabl|delay)|traffic.?drop|plugin.?(bug|670)|deploy.?break/i;

// `ownWords` are whole words cut the same way: the called tool's argument names and enum values, which a refusal
// echoes back (propose's `cause` field and its cause names) and which tell the model nothing its schema did not.
export function scanForVerdicts(value, { toolNames = [], ownWords = [] } = {}) {
  const findings = [];
  const word = w => new RegExp(`(?<![A-Za-z0-9_])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_])`, 'g');
  const cut = (text, words) => words.reduce((t, w) => t.replace(word(w), ' '), text);
  const clean = text => cut(toolNames.reduce((t, name) => t.split(name).join(' '), text), ownWords).replace(IDS, ' ');
  const walk = (node, path) => {
    if (typeof node === 'string' && VERDICT.test(clean(node))) findings.push(`${path}: "${node}" names a cause or a judgement`);
    if (!node || typeof node !== 'object') return;
    for (const [k, child] of Object.entries(node)) {
      if (!Array.isArray(node) && VERDICT.test(clean(k))) findings.push(`${path}.${k}: key names a cause or a judgement`);
      walk(child, Array.isArray(node) ? `${path}[${k}]` : `${path}.${k}`);
    }
  };
  walk(value, '$');
  return findings;
}
