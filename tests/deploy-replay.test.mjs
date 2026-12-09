// The /e1 pages link their manifests and proofs on main, so a real deploy goes ahead only from a clean checkout at
// origin/main; anything else, a failed git command included, is refused with the reason.
import assert from 'node:assert/strict';
import test from 'node:test';
import { deployRefusal } from '../scripts/deploy-check.mjs';

const ok = out => ({ ok: true, out });
const at = (head, main, status = '') => ({ fetch: ok(''), head: ok(head), main: ok(main), status: ok(status) });

test('a real deploy goes ahead only from a clean checkout at origin/main', () => {
  assert.equal(deployRefusal(at('abc', 'abc')), null);
  assert.match(deployRefusal(at('abc', 'def')), /HEAD is not origin\/main/);
  assert.match(deployRefusal(at('abc', 'abc', ' M e1/site.mjs')), /uncommitted changes/);
});

test('a git command that fails refuses the deploy, never reads as clean or equal', () => {
  for (const key of ['fetch', 'head', 'main', 'status']) {
    assert.match(deployRefusal({ ...at('', ''), [key]: { ok: false, out: '' } }), /failed$/, key);
  }
});
