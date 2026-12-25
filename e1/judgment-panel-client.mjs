// Runs in the browser, on the owner's review page (e1/judgment-panel.mjs). It shows a field for words when an answer
// needs them, sums up the owner's own answers, and keeps an unsaved draft in this browser until a save succeeds.
import { openEvidence } from './merchant-explorer-client.mjs';

const ANSWERED = { checks: 'Needs checks', unsafe: 'Unsafe', unsure: 'Unsure' };

// What the owner said about each action, sorted. `actions` is [{ name, answer }]. Null until every action has an answer.
// It only repeats answers. It never works out an approval, and it says that no part of a proposal runs alone.
export function summarise(actions) {
  if (!actions.length || actions.some(a => !a.answer)) return null;
  const safe = actions.filter(a => a.answer === 'safe'), others = actions.filter(a => a.answer !== 'safe');
  return { heading: `You called ${safe.length} of ${actions.length} ${actions.length === 1 ? 'action' : 'actions'} safe as proposed`,
    groups: [{ title: 'Safe as proposed', items: safe.map(a => a.name) },
      { title: 'Not called safe', items: others.map(a => `${a.name} · ${ANSWERED[a.answer]}`) }].filter(g => g.items.length),
    note: 'The merchant accepts or declines the proposal as a whole, so no action here can run alone. This is not an approval.' };
}

function start() {
  const form = document.querySelector('form.judgment'), part = name => form.querySelector(name);
  const fieldsets = [...form.querySelectorAll('[data-question]')];
  const answer = f => f.querySelector('input:checked')?.value ?? null, note = f => f.querySelector('textarea');
  const say = (element, text) => { if (element.textContent !== text) element.textContent = text; };
  const UNSAVED = 'Unsaved draft, kept in this browser only.';

  // Words already written stay in view when the answer changes, so nothing is ever sent unseen.
  const showNotes = () => fieldsets.forEach(f => {
    const kind = answer(f), field = note(f);
    field.closest('label').hidden = !field.value && field !== document.activeElement && (!kind || kind === f.dataset.clear);
  });
  const tag = (name, text, ...children) => {
    const element = document.createElement(name);
    element.append(text, ...children);
    return element;
  };
  let summed = '';
  const showSummary = () => {
    const made = summarise(fieldsets.filter(f => f.dataset.action).map(f => ({ name: f.dataset.action, answer: answer(f) })));
    if (JSON.stringify(made) === summed) return;
    summed = JSON.stringify(made);
    part('.summary').replaceChildren(...made ? [tag('h3', made.heading), ...made.groups.flatMap(g =>
      [tag('h4', g.title), tag('ul', '', ...g.items.map(item => tag('li', item)))]), tag('p', made.note)] : []);
  };

  const answers = () => Object.fromEntries([...new FormData(form)].filter(([name, value]) => value && !['revision', 'binding'].includes(name)));
  const prefix = `judgment:${location.pathname}:`, key = prefix + form.elements.binding.value, saved = JSON.stringify(answers());
  // Two windows on one investigation share a draft. A window replaces or removes only what it last read or wrote itself
  // (`kept`), and says so when its own words are not the ones kept. After a save, every draft for that revision is
  // retired: the 'null' tells the other window that its form is `outdated` before the draft goes.
  let kept = null, outdated = false;
  const retire = name => {
    localStorage.setItem(name, 'null');
    localStorage.removeItem(name);
  };
  const keep = () => {
    const now = JSON.stringify(answers()), unsaved = now !== saved;
    let text = UNSAVED;
    try {
      const stored = localStorage.getItem(key);
      if (outdated || (stored !== null && stored !== kept)) text = 'Unsaved. Another window is also reviewing this investigation, so this draft is not kept. Save before you leave.';
      else if (unsaved) localStorage.setItem(key, kept = now);
      else {
        localStorage.removeItem(key);
        kept = null; // No longer this window's draft, even if the other window now keeps the same words.
      }
    } catch { text = 'Unsaved. This browser cannot keep a draft, so save before you leave.'; }
    say(part('.draft'), unsaved ? text : '');
  };
  try {
    // A draft written against an older revision can never be restored safely. Drop it.
    for (const old of Object.keys(localStorage)) if (old.startsWith(prefix) && old !== key) retire(old);
    kept = localStorage.getItem(key);
    const draft = JSON.parse(kept);
    if (draft) {
      for (const f of fieldsets) {
        for (const input of f.querySelectorAll('input')) input.checked = draft[input.name] === input.value;
        note(f).value = draft[note(f).name] ?? '';
      }
      say(part('.draft'), 'Restored your unsaved draft. ' + UNSAVED);
    }
  } catch { /* No storage: the form still works, only the draft is not kept. */ }

  const need = (f, text) => {
    const line = f.querySelector('.need');
    line.hidden = !text;
    line.textContent = text;
    note(f).setAttribute('aria-invalid', Boolean(text));
  };
  const showMissing = missing => {
    for (const { id, needs } of missing) need(fieldsets.find(f => f.dataset.question === id), needs === 'note' ? 'Add a few words.' : 'Choose an answer.');
    const { id, needs } = missing[0], first = fieldsets.find(f => f.dataset.question === id);
    say(part('.error'), `Not saved. ${missing.length === 1 ? '1 answer still needs' : `${missing.length} answers still need`} your attention.`);
    (needs === 'note' ? note(first) : first.querySelector('input')).focus();
  };
  // The form is locked while it saves, so nothing can be typed after what was sent.
  async function save(button) {
    const body = new URLSearchParams(new FormData(form));
    body.set('stage', button.dataset.stage);
    say(part('.error'), '');
    fieldsets.forEach(f => need(f, ''));
    form.inert = true;
    let response = null;
    try { response = await fetch(location.pathname, { method: 'POST', body }); } catch { /* The reader has stopped. */ }
    if (response?.ok) {
      try { retire(key); } catch { /* Nothing was kept. */ }
      history.replaceState(null, '', '#saved');
      return location.reload();
    }
    form.inert = false;
    if (response?.status === 422) return showMissing(await response.json());
    button.focus();
    // Without a reply the save may have landed. Saving the same answers again is safe: it never stores them twice.
    say(part('.error'), response ? `Not saved. ${await response.text()}`
      : 'No reply, so this may not be saved. Your answers are still on this page. Check that the review command is still running, then save again.');
  }

  form.addEventListener('input', event => {
    const f = event.target.closest('[data-question]');
    need(f, '');
    showNotes();
    showSummary();
    keep();
  });
  addEventListener('storage', event => {
    if (event.key !== key) return;
    outdated ||= event.newValue === 'null';
    keep();
  });
  form.addEventListener('focusout', () => setTimeout(showNotes));
  form.addEventListener('submit', event => event.preventDefault()); // Enter on an answer must not save.
  for (const button of form.querySelectorAll('[data-stage]')) button.addEventListener('click', () => save(button));
  for (const button of document.querySelectorAll('[data-open]')) button.addEventListener('click', () =>
    openEvidence({ investigationId: 'review', claimId: button.dataset.open, returnTo: button }));
  showNotes();
  showSummary();
  if (location.hash === '#saved') {
    history.replaceState(null, '', location.pathname);
    part('#saved').focus();
  }
}

if (globalThis.document) start();
