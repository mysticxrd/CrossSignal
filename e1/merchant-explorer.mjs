// The evidence explorer as markup a page can hold (evidence explorer, ticket 04): one closed panel, and a view of every
// claim and record as an inert <template>. All of it is prepared here, so opening evidence never asks the server for
// anything. The page keeps its own layout and selectable text, and calls openEvidence (e1/merchant-explorer-client.mjs).
import { claimHtml } from './merchant-evidence-html.mjs';
import { escapeHtml as h } from './view-html.mjs';

const link = (id, text) => `<button type="button" data-claim="${h(id)}">${h(text)}</button>`;

// Beside the page when there is room: the page gives up the panel's width. Below that it fills the screen. The width
// here and in the client must agree.
export const EXPLORER_CSS = `
.evidence-panel{position:fixed;inset:0;box-sizing:border-box;width:100%;height:100dvh;max-width:none;max-height:none;margin:0;padding:0;border:0;
background:var(--card,#fff);color:var(--ink,#1d2330);font:15px/1.5 system-ui,sans-serif;overflow-wrap:anywhere}
.evidence-panel[open]{display:flex;flex-direction:column}
.evidence-bar{display:flex;justify-content:space-between;gap:8px;padding:8px 12px;border-bottom:1px solid var(--line,#d9dde5)}
.evidence-bar button{margin:0;font:inherit;min-height:44px;padding:0 14px;border:1px solid currentColor;border-radius:6px;background:none;color:inherit;cursor:pointer}
.evidence-note{margin:0;padding:6px 16px;background:var(--note,#fff7e0);font-size:13px}
.evidence-body{flex:1;overflow:auto;overscroll-behavior:contain;padding:4px 16px 32px}
.evidence-body [data-claim]{margin:0;padding:0;font:inherit;min-height:32px;border:0;background:none;color:inherit;text-align:left;text-decoration:underline;cursor:pointer;overflow-wrap:anywhere}
.evidence-body section{margin:0;padding:0;border:0;background:none}
.evidence-body h2{font-size:19px;margin:12px 0 6px}.evidence-body h3{font-size:16px;margin:18px 0 4px}
.evidence-body dl{display:grid;grid-template-columns:auto 1fr;gap:2px 14px;margin:8px 0}.evidence-body dd{margin:0}
.evidence-body table{display:block;overflow-x:auto}
.evidence-body :is(th,td){text-align:left;padding:4px 10px 4px 0}
.evidence-panel :focus-visible{outline:3px solid #bd5d12;outline-offset:2px}.evidence-panel h2:focus-visible{outline:none}
@media(min-width:900px){.evidence-panel{left:auto;width:420px;border-left:1px solid var(--line,#d9dde5)}
:root:has(.evidence-panel[open]){padding-right:420px}}
`;

function views({ investigationId, evidence }) {
  const template = (html, id) => `<template data-investigation="${h(investigationId)}"${id === undefined ? '' : ` data-claim="${h(id)}"`}>${html}</template>`;
  const { claims = [], records = [] } = evidence;
  const ids = new Set([...claims.map(c => c.id), ...records.map(r => `record:${r.id}`)]);
  // The last one, without a claim, answers for any claim this investigation does not have.
  return [...[...ids].map(id => template(claimHtml(evidence, id, link), id)), template(claimHtml(evidence))].join('\n');
}

// Placed once in a page, straight inside <body>, with `investigations` as [{ investigationId, evidence }]. The id is the
// page's own name for the investigation. Evidence never carries a run's identity. `note` stays in view above the evidence,
// for what a page must keep saying while the panel covers it.
export const explorerHtml = (investigations, note = '') => `<dialog class="evidence-panel" aria-label="Evidence">
<div class="evidence-bar"><button type="button" data-evidence="back">Back</button><button type="button" data-evidence="close">Close</button></div>${note && `
<p class="evidence-note">${h(note)}</p>`}
<div class="evidence-body" tabindex="0"></div></dialog>
${investigations.map(views).join('\n')}`;
