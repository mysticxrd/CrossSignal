// Who decided each part of a judgment that was filled in from the registration sheet. The server saves these labels and
// the page shows them with this same function, so what the owner reads is what is kept.
const UNSTATED = 'from the sheet, author not stated', CHANGED = 'changed by you in the panel', ADDED = 'added by you in the panel';

// pointers holds the sheet number the page sent for each finding, or ''. It is only a hint: the sheet's own wording wins,
// so a wrong or missing number cannot pass off a drafted finding as the owner's.
export function sheetLabels(draft, { answers, findings }, pointers) {
  const sent = pointers.filter(Boolean), known = new Set(draft.findings.map(d => d.sheet));
  if (pointers.length !== findings.length || new Set(sent).size !== sent.length || sent.some(id => !known.has(id))) throw Error('Malformed finding');
  const left = new Set(draft.findings), from = [];
  const worded = (d, f) => d.note === f.note, pointed = (d, f, i) => d.sheet === pointers[i];
  for (const match of [(...a) => worded(...a) && pointed(...a), worded, pointed]) findings.forEach((f, i) => {
    from[i] ??= [...left].find(d => match(d, f, i));
    left.delete(from[i]);
  });
  const same = (mine, sheet, ...keys) => keys.every(key => (mine[key] ?? '') === (sheet[key] ?? ''));
  const label = (mine, sheet, basis, ...keys) => same(mine, sheet, ...keys) ? basis : CHANGED;
  return {
    answers: Object.fromEntries(Object.entries(answers).map(([id, a]) => {
      const d = draft.answers[id];
      return [id, { answer: label(a, d, d.basis, 'answer'), ...(a.note || d.note) && { note: label(a, d, UNSTATED, 'note') } }];
    })),
    findings: findings.map((f, i) => {
      const d = from[i];
      if (!d) return { sheet: null, finding: ADDED };
      // The sheet has no line for these three, so they carry a label only once the owner sets them.
      const extra = ['kind', 'other', 'mark'].filter(key => !same(f, d, key)).map(key => [key, CHANGED]);
      return { sheet: d.sheet, note: label(f, d, UNSTATED, 'note'), match: label(f, d, d.basis.credit, 'owner', 'passage'),
        support: label(f, d, d.basis.support, 'support'), link: label(f, d, UNSTATED, 'link'), ...Object.fromEntries(extra) };
    }),
    removed: [...left].map(d => d.sheet),
  };
}
