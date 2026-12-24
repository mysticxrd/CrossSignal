// A fictional page that holds the evidence explorer, so the explorer is proven without the merchant demo. The page owns
// its layout, its words and its decision controls. It meets the explorer only through openEvidence.
//   node tests/fixtures/e1-explorer-host.mjs <file.html>   writes the page, to open in a browser and try by hand
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { explorerHtml, EXPLORER_CSS } from '../../e1/merchant-explorer.mjs';
import { merchantEvidence } from '../../e1/merchant-evidence.mjs';
import { CSS, escapeHtml as h } from '../../e1/view-html.mjs';
import { CALLS, claim, investigation, REPORT } from './e1-evidence.mjs';

const client = readFileSync(new URL('../../e1/merchant-explorer-client.mjs', import.meta.url), 'utf8');

// Order 41 is cited and its payment is not, so the payment is reached only through the order.
export const story = t => merchantEvidence(investigation(t, { calls: [...CALLS, REPORT], cite: ['order:41', 'deploy:7'], claims: [claim('c1')],
  side: [{ summary: 'A fictional side finding', evidence_ids: ['order:99'] }], summary: 'Paid orders: {c1}. See order:41.' }));

// The page scrolls smoothly and never holds its own place, the two ways a page can make returning harder.
export function hostPage(evidence) {
  const open = (id, text) => `<button type="button" data-open="${h(id)}">${h(text)}</button>`;
  const filler = Array.from({ length: 14 }, (_, i) => `<p>Fictional paragraph ${i + 1}. The store sells notebooks, and this text is long enough to wrap onto one more line when the panel takes some of the page away.</p>`).join('\n');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Fictional store</title><style>${CSS}html{scroll-behavior:smooth;overflow-anchor:none}.box{max-height:220px;overflow:auto}${EXPLORER_CSS}</style></head><body><main>
<h1>Fictional store: what happened</h1>${filler}
<details id="more"><summary>More about this</summary>${filler}</details>
<section><h2>Explanation</h2><p>${open('summary', 'Orders were paid but stayed pending')} · ${open('c1', evidence.claims?.find(c => c.id === 'c1')?.text ?? 'A figure')}</p>
<p>${open('record:order:41', 'Order 41')} · ${open('not-a-claim', 'Something else')}</p></section>
<section class="box">${filler}<p>${open('side_finding:1', 'A side finding')}</p>${filler}</section>
<form id="decision"><h2>Your decision</h2><label><input type="checkbox" name="confirm"> I checked the orders</label><textarea name="note" aria-label="Note"></textarea></form>
${filler}</main>
${explorerHtml([{ investigationId: 'fictional-1', evidence }])}
<script type="module">${client}
for (const button of document.querySelectorAll('[data-open]')) button.addEventListener('click', () =>
  openEvidence({ investigationId: 'fictional-1', claimId: button.dataset.open, returnTo: button.id || button }));
window.openEvidence = openEvidence;</script></body></html>`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const ends = [];
  writeFileSync(process.argv[2], hostPage(story({ after: end => ends.push(end) })));
  ends.forEach(end => end());
}
