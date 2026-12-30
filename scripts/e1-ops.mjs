// Prints a batch's operational figures as JSON: runs, sends, cut-offs, tokens, latency, spend and served builds, and
// nothing about how any run did (e1/batch-ops.mjs). `--probe` adds the probe's stopping rules.
// Usage: npm run e1:ops -- <batch folder> [--probe]
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { batchOps, probeStops } from '../e1/batch-ops.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { probe: { type: 'boolean' } } });
if (positionals.length !== 1) throw new Error('usage: e1:ops -- <batch folder> [--probe]');
const ops = batchOps(resolve(positionals[0]));
console.log(JSON.stringify(values.probe ? { ...ops, stops: probeStops(ops) } : ops, null, 2));
