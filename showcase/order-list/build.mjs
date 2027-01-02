// Writes the page as one file, dist/index.html. With --serve it also shows it at http://127.0.0.1:4399/, where a reload picks up
// a change to page.html or view.mjs.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { pageData } from './data.mjs';

const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const page = () => read('page.html')
  .replace('/*VIEW*/', () => read('view.mjs').replaceAll('export ', ''))
  .replace('/*DATA*/null', () => JSON.stringify(pageData()).replaceAll('<', '\\u003c'));

mkdirSync(new URL('dist/', import.meta.url), { recursive: true });
writeFileSync(new URL('dist/index.html', import.meta.url), page());
if (process.argv.includes('--serve')) createServer((_, answer) => answer.setHeader('content-type', 'text/html; charset=utf-8').end(page()))
  .listen(4399, '127.0.0.1', () => console.log('http://127.0.0.1:4399/'));
