// Whether a real deploy:replay may go ahead from this checkout. The /e1 pages link their manifests and proofs on main
// (e1/site.mjs RAW), so it goes ahead only from a clean checkout whose HEAD is origin/main, and any git command that
// fails refuses it rather than reading as clean.
import { spawnSync } from 'node:child_process';

// The reason a deploy would publish links to files main doesn't have, or null when it may go ahead. Each input is
// { ok, out }: one git command's success and trimmed output.
export function deployRefusal({ fetch, head, main, status }) {
  const failed = Object.entries({ 'git fetch origin main': fetch, 'git rev-parse HEAD': head, 'git rev-parse origin/main': main, 'git status': status })
    .find(([, r]) => !r.ok);
  if (failed) return `${failed[0]} failed`;
  if (status.out !== '') return 'the checkout has uncommitted changes; commit or remove them, then deploy from main';
  if (head.out !== main.out) return 'HEAD is not origin/main; the /e1 pages link files on main, so deploy from main';
  return null;
}

export function checkoutState(root) {
  const git = args => { const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' }); return { ok: r.status === 0, out: (r.stdout ?? '').trim() }; };
  return { fetch: git(['fetch', 'origin', 'main']), head: git(['rev-parse', 'HEAD']), main: git(['rev-parse', 'origin/main']), status: git(['status', '--porcelain']) };
}
