// The comparison panel filled in from an invented sheet, over the invented private files.
import { openPhase2 } from '../../e1/phase-2-check.mjs';
import { servePhase2 } from '../../e1/phase-2-panel.mjs';
import { hiddenFields } from './e1-comparison-host.mjs';

export const stopped = server => new Promise(done => {
  server.closeAllConnections();
  server.close(done);
});

export async function sheetPanel({ files, discover }, change = sheet => sheet) {
  const phase = openPhase2(discover, files), { sheet } = phase;
  const { server, url } = await servePhase2({ ...phase, sheet: change(sheet) }, files, 0);
  return { url, sheet, stop: () => stopped(server) };
}

const unescape = text => text.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
export const data = (html, name) => JSON.parse(unescape(html.split(`data-${name}="`)[1].split('"')[0]));

// What the browser would send for the page as it stands: the checked answers, the notes and the findings.
export function filled(html, { stage = 'final', answers = {}, findings = rows => rows } = {}) {
  const form = new URLSearchParams({ ...hiddenFields(html), stage });
  for (const [, name, value] of html.matchAll(/type="radio" name="(\w+)" value="(\w+)" checked/g)) form.set(name, value);
  for (const [, name, value] of html.matchAll(/<textarea name="(\w+_note)"[^>]*>\n([^<]*)</g)) form.set(name, unescape(value));
  for (const [name, value] of Object.entries(answers)) form.set(name, value);
  for (const f of findings(data(html, 'saved')))
    for (const key of ['draft', 'kind', 'note', 'owner', 'passage', 'support', 'link', 'other', 'mark']) form.append('finding_' + key, f[key] ?? '');
  return form;
}
export const post = (url, n, body) => fetch(`${url}/${n}`, { method: 'POST', headers: { origin: url }, body });
