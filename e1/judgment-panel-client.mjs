// Runs in the browser, on the owner's review page (e1/judgment-panel.mjs). It shows a field for words when an answer
// needs them, sums up the owner's own answers, and keeps an unsaved draft in this browser until a save succeeds.
import { adjudicate, labels } from './adjudication.mjs';
import { openEvidence } from './merchant-explorer-client.mjs';
import { sheetLabels } from './sheet-labels.mjs';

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

  const list = part('#findings'), add = part('#add-finding'), targets = new Map(JSON.parse(list.dataset.targets));
  const passages = new Map(JSON.parse(list.dataset.passages)), earlier = JSON.parse(list.dataset.earlierNotes);
  const draft = list.dataset.draft && JSON.parse(list.dataset.draft);
  const rows = () => [...list.children];
  const renumber = () => rows().forEach((row, i) => {
    row.dataset.question = 'finding_' + i;
    row.querySelector('legend').textContent = 'Finding ' + (i + 1);
  });
  function openTarget(target, button) {
    if (target.id) {
      const line = document.getElementById(target.id);
      line.closest('details').open = true;
      line.focus();
      return;
    }
    if (target.claim) return openEvidence({ investigationId: 'review', claimId: target.claim, returnTo: button });
    const recording = document.querySelector('.recording');
    if (recording) recording.open = true;
    // Use the timeline's own tab switch even when the fragment hasn't changed.
    document.querySelector(`.timeline a[href="#${target.step}"]`).click();
    document.getElementById(target.step).focus();
  }
  function appendFinding(saved = {}) {
    const row = tag('fieldset', '', tag('legend', ''));
    row.className = 'finding';
    // Where this part came from, filled in by showLabels. The sheet number travels with the row, also into a kept draft.
    const from = key => {
      if (!draft) return;
      const line = tag('p', '');
      line.className = 'note from';
      line.dataset.part = key;
      row.append(line);
    };
    if (draft) {
      const pointer = tag('input', '');
      pointer.type = 'hidden';
      pointer.name = 'finding_draft';
      pointer.value = saved.draft ?? '';
      row.append(pointer);
    }
    const pick = (key, title, options) => {
      const select = tag('select', ''), label = tag('label', title), box = tag('div', '', select);
      select.name = 'finding_' + key;
      select.id = label.htmlFor = crypto.randomUUID();
      box.className = 'pick';
      row.append(label, box);
      for (const [value, text] of options) select.add(new Option(text, value));
      if (saved[key]) {
        select.value = saved[key];
        if (select.selectedIndex < 0) select.add(new Option('Unavailable', saved[key], false, true));
      }
      if (['link', 'other', 'mark', 'passage', 'owner'].includes(key)) {
        const choices = ['passage', 'owner'].includes(key) ? passages : targets;
        const open = tag('button', 'Open');
        open.type = 'button';
        open.onclick = () => openTarget(choices.get(select.value), open);
        const sync = () => {
          const target = choices.get(select.value);
          open.hidden = !target;
          if (target) open.setAttribute('aria-label', 'Open ' + target.label);
        };
        select.addEventListener('input', sync);
        box.append(open);
        sync();
      }
      return { select, label, box };
    };
    const kind = pick('kind', 'Kind', [['finding', 'Finding'], ['conflict', 'Contradictory guidance']]);
    const words = tag('textarea', ''), error = tag('p', '');
    words.name = 'finding_note';
    words.value = saved.note ?? '';
    error.className = 'need';
    error.hidden = true;
    error.id = crypto.randomUUID();
    words.setAttribute('aria-describedby', error.id);
    from('kind');
    row.append(tag('label', 'What did you find?', words), error);
    from('note');
    let refreshCredit;
    if (list.dataset.paired === 'true') {
      const original = (key, title, side) => pick(key, title, [['', 'No matching passage'],
        ...[...passages].filter(([, p]) => p.side === side).map(([id, p]) => [id, p.label])]).select;
      const owner = original('owner', 'Your locked original', 'owner');
      const ai = original('passage', 'AI original', 'ai');
      const result = tag('p', '');
      result.className = 'origin';
      result.setAttribute('aria-live', 'polite');
      row.append(result);
      from('match');
      const update = () => {
        const { origin, credit } = adjudicate({ owner: owner.value, passage: ai.value,
          support: row.querySelector('[name=finding_support]').value });
        result.textContent = origin === credit ? labels[origin] : labels[origin] + ' / ' + labels[credit];
      };
      row.addEventListener('input', update);
      refreshCredit = update;
    } else if (passages.size || saved.passage || saved.prior) {
      const passage = pick('passage', 'Reviewer passage', [['', 'None'], ...[...passages].map(([id, p]) => [id, p.label])]);
      const prior = pick('prior', 'Matching finding you wrote before reveal', [['', 'None'], ...earlier]);
      const origin = tag('p', '');
      origin.className = 'origin';
      origin.setAttribute('aria-live', 'polite');
      row.append(origin);
      const who = () => {
        origin.textContent = !passage.select.value ? 'Owner alone' : prior.select.value ? 'Both independently' : 'Reviewer first';
      };
      passage.select.oninput = prior.select.oninput = who;
      who();
    } else {
      // A revoked link can still be cleared on another row. Keep both columns aligned.
      for (const key of ['passage', 'prior']) {
        const blank = tag('input', '');
        blank.type = 'hidden';
        blank.name = 'finding_' + key;
        row.append(blank);
      }
    }
    pick('support', 'Does the evidence support this finding?', [['', 'Choose an answer'],
      ['supported', 'Supported'], ['unsupported', 'Unsupported'], ['unresolved', 'Unresolved']]);
    from('support');
    refreshCredit?.();
    const choices = [['', 'No link'], ...options];
    const first = pick('link', 'Evidence', choices);
    from('link');
    const other = pick('other', 'Second side', choices);
    from('other');
    pick('mark', 'Where something went wrong (optional)', marks);
    from('mark');
    const sync = () => {
      const both = kind.select.value === 'conflict';
      first.label.textContent = both ? 'First side' : 'Evidence';
      other.box.hidden = other.label.hidden = !both;
      if (!both) {
        other.select.value = '';
        other.box.querySelector('button').hidden = true;
      }
    };
    kind.select.addEventListener('input', sync);
    sync();
    const remove = tag('button', 'Remove finding');
    remove.type = 'button';
    remove.className = 'buttons';
    remove.onclick = () => {
      const next = row.nextElementSibling;
      row.remove();
      renumber();
      keep();
      (next?.querySelector('select') ?? add).focus();
    };
    row.append(remove);
    list.append(row);
    return kind.select;
  }
  function restore(findings) {
    list.replaceChildren();
    findings.forEach(appendFinding);
    renumber();
  }
  const options = [...targets].map(([id, target]) => [id, target.label]);
  const marks = [['', 'No mark'], ...options.filter(([id]) => targets.get(id).step)];
  restore(JSON.parse(list.dataset.saved));
  const answers = () => ({
    ...Object.fromEntries([...new FormData(form)].filter(([name, value]) => value && !name.startsWith('finding_') && !['revision', 'binding'].includes(name))),
    findings: rows().map(row => Object.fromEntries([...row.querySelectorAll('textarea,select,[name=finding_draft]')].map(f => [f.name.slice('finding_'.length), f.value]))),
  });
  // The server works the labels out again on save. This only shows them while the owner edits.
  const showLabels = () => {
    if (!draft) return;
    const findings = answers().findings.map(f => ({ ...f, note: f.note.trim() }));
    const labels = sheetLabels(draft, { findings, answers: Object.fromEntries(fieldsets.map(f =>
      [f.dataset.question, { answer: answer(f), note: note(f).value.trim() }])) }, findings.map(f => f.draft));
    for (const f of fieldsets) {
      const { answer: who, note: words } = labels.answers[f.dataset.question];
      say(f.querySelector('.from'), `Answer: ${who}${words ? ` · Words: ${words}` : ''}`);
    }
    rows().forEach((row, i) => {
      const parts = labels.findings[i];
      for (const line of row.querySelectorAll('.from')) {
        const key = line.dataset.part, text = parts[key] ?? (key === 'note' ? parts.finding : '');
        say(line, text && key === 'match' ? `Credit: ${text}` : text);
      }
    });
    say(part('.removed'), labels.removed.length ? `Removed by you: ${labels.removed.join(', ')}` : '');
  };
  const prefix = `judgment:${location.pathname}:`, current = `${prefix}${form.elements.revision.value}:`;
  const key = current + form.elements.binding.value, saved = JSON.stringify(answers());
  // Two windows on one investigation share a draft. A window replaces or removes only what it last read or wrote itself
  // (`kept`), and says so when its own words are not the ones kept. After a save, every draft for that revision is
  // retired: the 'null' tells the other window that its form is `outdated` before the draft goes.
  let kept = null, outdated = false;
  const retire = name => {
    localStorage.setItem(name, 'null');
    localStorage.removeItem(name);
  };
  const keep = () => {
    showLabels();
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
    for (const old of Object.keys(localStorage)) if (old.startsWith(prefix) && !old.startsWith(current)) retire(old);
    // One for this revision but filled in from another version of the sheet is kept, for when that sheet is back.
    if (Object.keys(localStorage).some(old => old.startsWith(current) && old !== key))
      say(part('.draft'), 'Unsaved edits made with another version of your sheet are not shown. Saving here removes them.');
    kept = localStorage.getItem(key);
    const draft = JSON.parse(kept);
    if (draft) {
      for (const f of fieldsets) {
        for (const input of f.querySelectorAll('input')) input.checked = draft[input.name] === input.value;
        note(f).value = draft[note(f).name] ?? '';
      }
      if (Array.isArray(draft.findings)) restore(draft.findings);
      say(part('.draft'), 'Restored your unsaved draft. ' + UNSAVED);
    }
  } catch { /* No storage: the form still works, only the draft is not kept. */ }

  const need = (f, text) => {
    const line = f.querySelector('.need');
    line.hidden = !text;
    line.textContent = text;
    const support = f.querySelector('[name=finding_support]');
    const missingSupport = text === 'Choose support for this finding.';
    support?.setAttribute('aria-invalid', missingSupport);
    note(f).setAttribute('aria-invalid', Boolean(text) && !missingSupport);
  };
  const showMissing = missing => {
    const fields = new Map([...fieldsets, ...rows()].map(f => [f.dataset.question, f]));
    const messages = { link: 'Link the evidence.', other: 'Choose a different second source.',
      unresolved: 'Mark this pair unresolved or resolve the outstanding finding.' };
    for (const { id, needs } of missing) need(fields.get(id), messages[needs] ?? (needs === 'support' ? 'Choose support for this finding.' : needs === 'note' ? 'Add a few words.' : 'Choose an answer.'));
    const { id, needs } = missing[0], first = fields.get(id);
    say(part('.error'), `Not saved. ${missing.length === 1 ? '1 answer still needs' : `${missing.length} answers still need`} your attention.`);
    (['support', 'link', 'other'].includes(needs) ? first.querySelector('[name=finding_' + needs + ']') : needs === 'note' ? note(first) : first.querySelector('input')).focus();
  };
  // The form is locked while it saves, so nothing can be typed after what was sent.
  async function save(button) {
    const body = new URLSearchParams(new FormData(form));
    body.set('stage', button.dataset.stage);
    say(part('.error'), '');
    [...fieldsets, ...rows()].forEach(f => need(f, ''));
    form.inert = true;
    let response = null;
    try { response = await fetch(location.pathname, { method: 'POST', body }); } catch { /* The reader has stopped. */ }
    if (response?.ok) {
      try { retire(key); } catch { /* Nothing was kept. */ }
      const next = response.headers.get('X-Next');
      if (next && next !== location.pathname) return location.assign(next);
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

  // There is nothing to add before a comparison is revealed.
  if (add) add.onclick = () => {
    const kind = appendFinding();
    renumber();
    keep();
    kind.focus();
  };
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
  showLabels();
  if (location.hash === '#saved') {
    history.replaceState(null, '', location.pathname);
    part('#saved').focus();
  }
}

if (globalThis.document) start();
