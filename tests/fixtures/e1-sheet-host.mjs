// The comparison panel filled in from an invented sheet, over the invented private files.
import { serveJudgments } from '../../e1/judgment-panel.mjs';
import { openJudgments } from '../../e1/judgment-store.mjs';
import { openPhase2 } from '../../e1/phase-2-check.mjs';
import { comparisonQueue } from '../../e1/reviewer-comparison.mjs';

export async function sheetPanel({ files, discover }, change = sheet => sheet) {
  const { inputs, digest, sheet, close } = openPhase2(discover, files);
  const { server, url } = await serveJudgments({ ...comparisonQueue(inputs, () => digest), sheet: change(sheet) }, openJudgments(files.judgments));
  return { url, sheet, stop: async () => {
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    close();
  } };
}
