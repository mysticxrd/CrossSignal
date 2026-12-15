// Display only. These paths and formats are shared by the registered E1 harnesses.
// Never infer a unit from the size of a number or scan unrelated fields for dates.
import { fromStoreTime, storeTime } from './world.mjs';
import { escapeHtml as h } from './view-html.mjs';

const checks = new Set(['store_revenue', 'payment_outcomes', 'compare_records', 'late_authorizations', 'webhook_delivery_stats']);
const collections = new Set(['fetch_all_payments', 'fetch_all_refunds', 'webhook_deliveries', 'list_messages']);
const unix = v => Number.isSafeInteger(v) && v >= 946684800 && v <= 4765046400 ? v : NaN;
const local = v => typeof v === 'string' ? fromStoreTime(v) : NaN;
const ist = v => typeof v === 'string' && v[10] === ' ' ? local(v.replace(' ', 'T')) : NaN;
const utc = v => typeof v === 'string' ? fromStoreTime(v, 0) : NaN;
const github = v => typeof v === 'string' && v.endsWith('Z') ? utc(v.slice(0, -1)) : NaN;

// Reject ambiguous JSON (duplicate names, rounded numbers or alternate escapes). Allow
// formatting whitespace in model arguments without changing the recorded display copy.
function read(text) {
  if (typeof text !== 'string') return;
  try {
    const value = JSON.parse(text);
    const compact = text.replace(/"(?:[^"\\]|\\.)*"|\s+/g, part => part.startsWith('"') ? part : '');
    if (JSON.stringify(value) === compact) return value;
  } catch { /* The original payload remains available. */ }
}

function elapsed(start, end) {
  const seconds = end - start;
  if (!Number.isFinite(seconds) || seconds < 0) return 'unavailable';
  const units = [[86400, 'd'], [3600, 'h'], [60, 'min'], [1, 's']];
  let left = seconds;
  return units.flatMap(([scale, label]) => {
    const n = Math.floor(left / scale);
    left %= scale;
    return n ? [n + ' ' + label] : [];
  }).join(' ') || '0 s';
}

// GA4 ranges include both calendar dates. Resolve relative dates only from the
// recorded store clock, never from the day the reviewer opens the investigation.
function reportDay(value, asOf) {
  if (typeof value !== 'string') return NaN;
  if (/^\d{4}-\d\d-\d\d$/.test(value)) return local(value + 'T00:00:00');
  if (!Number.isFinite(ist(asOf)) || !/^(today|yesterday|\d{1,4}daysAgo)$/.test(value)) return NaN;
  const back = value === 'today' ? 0 : value === 'yesterday' ? 1 : Number.parseInt(value, 10);
  return local(asOf.slice(0, 10) + 'T00:00:00') - back * 86400;
}

export function callTimes(call) {
  const { tool } = call;
  const args = read(call.arguments), envelope = read(call.result), result = envelope?.result;
  const rows = [], spans = [];
  function add(field, value, parse) {
    const time = parse(value);
    if (Number.isFinite(time)) rows.push([field, value, storeTime(time), storeTime(time, 0)]);
    return time;
  }
  function window(label, data, start, end, parse) {
    if (!data || typeof data !== 'object' || !(start in data || end in data)) return;
    const from = add(label + ' · ' + start, data[start], parse);
    const to = add(label + ' · ' + end, data[end], parse);
    spans.push(label + ' elapsed · ' + elapsed(from, to));
  }
  if (checks.has(tool) || collections.has(tool)) window('Requested', args, 'from', 'to', unix);
  if (checks.has(tool)) {
    window('Result window', result?.window, 'from', 'to', ist);
    window('Week before', result?.week_before, 'from', 'to', ist);
  }
  if (tool === 'wc_list_orders') window('Requested', args, 'after', 'before', local);
  if (tool === 'ga4_run_report' && Array.isArray(args?.dateRanges)) {
    args.dateRanges.forEach((range, index) => {
      const first = reportDay(range?.startDate, envelope?.as_of);
      const last = reportDay(range?.endDate, envelope?.as_of);
      const days = (last - first) / 86400 + 1;
      spans.push('Requested range ' + (index + 1) + ' · ' + (days > 0
        ? days + ' IST calendar day' + (days === 1 ? '' : 's') + ' (inclusive)' : 'duration unavailable'));
    });
  }
  if (tool === 'propose') add('recheck_at', args?.recheck_at, unix);
  if (tool === 'wait') add('result.now', result?.now, unix);
  if (tool === 'fetch_payment') add('result.created_at', result?.created_at, unix);

  function records(list, path, fields, parse) {
    if (Array.isArray(list)) list.forEach((row, i) => {
      for (const key of fields) add(path + '[' + i + '].' + key, row?.[key], parse);
    });
  }
  if (collections.has(tool) || tool === 'fetch_order_payments') {
    const fields = tool === 'webhook_deliveries' ? ['created_at', 'last_attempt_at'] : ['created_at'];
    records(result?.items, 'items', fields, unix);
  }
  if (tool === 'list_deploys') records(result, 'result', ['created_at'], github);
  if (tool === 'search_plugin_issues') records(result?.items, 'items', ['created_at', 'updated_at', 'closed_at'], github);
  if (tool === 'wc_list_orders') records(result, 'result', ['date_created', 'date_paid'], local);
  if (tool === 'wc_get_order') {
    for (const key of ['date_created', 'date_modified', 'date_paid']) {
      add('order.' + key, result?.order?.[key], local);
      add('order.' + key + '_gmt', result?.order?.[key + '_gmt'], utc);
    }
    records(result?.notes, 'notes', ['date_created'], local);
    records(result?.notes, 'notes', ['date_created_gmt'], utc);
  }

  if (!rows.length && !spans.length) return '';
  const lines = rows.map(([field, original, india, universal]) =>
    '<tr><th scope="row">' + h(field) + '</th><td>' + h(original) + '</td><td>' + h(india.replace('T', ' '))
      + '</td><td>' + h(universal.replace('T', ' ')) + '</td></tr>').join('');
  return spans.map(span => '<p>' + h(span) + '</p>').join('')
    + (lines ? '<div class="trace-table" tabindex="0" role="region" aria-label="Call times"><table>'
      + '<caption>Call times · field indexes start at 0</caption><thead><tr><th scope="col">Field</th>'
      + '<th scope="col">Recorded</th><th scope="col">IST</th><th scope="col">UTC</th></tr></thead>'
      + '<tbody>' + lines + '</tbody></table></div>' : '');
}
