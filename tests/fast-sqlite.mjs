// Preloaded by scripts/test-offline.mjs. The ledgers and stores commit with synchronous=FULL, which waits for the disk
// on every write so that a power cut loses nothing. No test cuts the power (the kill tests end a process, whose writes
// the operating system still holds), so in tests that wait only costs time: it was most of the slowest judge tests.
import { DatabaseSync } from 'node:sqlite';

const { exec } = DatabaseSync.prototype;
DatabaseSync.prototype.exec = function (sql) {
  return exec.call(this, sql.replace(/\bsynchronous\s*=\s*FULL\b/gi, 'synchronous=OFF'));
};
