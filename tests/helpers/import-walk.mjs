// The repository files a module loads, following its relative static imports, re-exports and dynamic import(), in
// either quote, as paths from the repository root with forward slashes. Tests use it to bar one module from another
// (section 5 decision 2: the loop cannot reach approval; section 6 decision 2: the verifier cannot reach the executor).
import { readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export function reachedFrom(...entries) {
  const seen = new Set();
  const walk = file => {
    if (seen.has(file)) return;
    seen.add(file);
    const specs = /(?:\bfrom\s*|\bimport\s*\(?\s*)(['"])(\.[^'"]+)\1/g;
    for (const [, , spec] of readFileSync(file, 'utf8').matchAll(specs)) walk(resolve(dirname(file), spec));
  };
  for (const entry of entries) walk(join(root, entry));
  return [...seen].map(f => relative(root, f).replaceAll('\\', '/'));
}
