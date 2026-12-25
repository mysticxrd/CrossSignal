import { relative } from 'node:path';
export default async function* (source) {
  const files = [];
  for await (const { type, data } of source) {
    if (type === 'test:fail') yield `FAIL ${data.file} ${data.name} ${data.details?.error?.cause?.message ?? data.details?.error?.message}\n`;
    if (type === 'test:summary') {
      if (data.file) files.push([data.duration_ms, relative(process.cwd(), data.file).replaceAll('\\', '/')]);
      else yield `SUMMARY ${JSON.stringify(data.counts)} ${Math.round(data.duration_ms)}\n${files.sort((a, b) => b[0] - a[0]).map(([d, f]) => `FILE ${(d / 1000).toFixed(1)} ${f}`).join('\n')}\n`;
    }
  }
}
