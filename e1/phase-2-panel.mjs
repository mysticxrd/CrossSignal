// Opens the comparison panel on what openPhase2 checked. Passing its fingerprint back is the owner's permission to compare.
// It connects no outcomes, and it reveals or saves only when the owner's own page asks.
import { serveJudgments } from './judgment-panel.mjs';
import { openJudgments } from './judgment-store.mjs';
import { comparisonQueue } from './reviewer-comparison.mjs';

// Always the same address, so the browser finds unsaved edits after a restart and a second start fails.
export const PORT = 47320;

export async function servePhase2({ inputs, digest, sheet, close }, files, port = PORT) {
  let store;
  try {
    const panel = { ...comparisonQueue(inputs, () => digest), sheet };
    store = openJudgments(files.judgments);
    const served = await serveJudgments(panel, store, port);
    served.server.once('close', close);
    return served;
  } catch (error) {
    store?.close();
    close();
    // The original error could hold private text or a path.
    throw Error(error.code === 'EADDRINUSE' ? `The panel is already open at http://127.0.0.1:${port}, or another program uses that address. Nothing was opened.`
      : 'The panel could not start. Nothing was opened.');
  }
}
