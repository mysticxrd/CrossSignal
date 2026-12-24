// Runs in the browser. Opens prepared evidence (e1/merchant-explorer.mjs) and brings the reader back to their place.
// It reads templates already in the page and keeps the reader's path in memory: no request, no storage, no change to
// anything the page owns.
const WIDE = '(min-width: 900px)';
const settled = { behavior: 'instant' }; // Never animated, even on a page that scrolls smoothly.

let panel = null; // The dialog the listeners are on.
let place = null; // Where the reader was in the page, while the panel is open.
let path = [];    // The views opened since, each { node, scroll, from }.

const part = name => panel.querySelector(name);
const top = element => element.getBoundingClientRect().top;

// The scrolling boxes around an element, from the inside out, each with what it holds: the element or the box before.
function boxes(element) {
  const found = [];
  let inner = element;
  for (let box = element.parentElement; box; box = box.parentElement) {
    if (box !== document.scrollingElement && !/auto|scroll/.test(getComputedStyle(box).overflowY)) continue;
    found.push({ box, down: top(inner) - (box === document.scrollingElement ? 0 : top(box)) });
    inner = box;
  }
  return found;
}

// What Close puts back: the sections open in the page, how far down each box the selected element sat, and the element.
// `returnTo` can be an id, for a page that draws itself again meanwhile. Its sections are then known by their own ids.
function remember(returnTo) {
  const find = () => (typeof returnTo === 'string' ? document.getElementById(returnTo) : returnTo) ?? document.body;
  return { find, height: innerHeight, page: scrollY, boxes: boxes(find()).map(({ box, down }) => ({ down, left: box.scrollLeft })),
    sections: [...document.querySelectorAll('details')].map(section => ({ section, open: section.open })) };
}

// The page's text wraps again when the panel takes or gives back its width, so the same scroll offset is other words.
// Each box moves only by what changed inside it, which keeps the selected element at the same height on the screen.
function hold() {
  const element = place.find(), count = boxes(element).length;
  if (element === document.body || !element.isConnected) return scrollTo({ top: place.page, ...settled });
  for (let i = 0; i < count && i < place.boxes.length; i++) {
    const { box, down } = boxes(element)[i];
    box.scrollBy({ top: down - place.boxes[i].down, ...settled });
    box.scrollTo({ left: place.boxes[i].left, ...settled });
  }
  // The screen turned, so that height may now be off it.
  if (innerHeight !== place.height) element.scrollIntoView({ block: 'nearest', ...settled });
}

// A panel that covers the page is modal: focus cannot leave it for the page behind. One beside the page is not.
function show() {
  const wide = matchMedia(WIDE).matches;
  if (panel.open && panel.matches(':modal') !== wide) return;
  const focused = document.activeElement, { scrollTop } = part('.evidence-body');
  if (panel.open) panel.close();
  if (wide) panel.show(); else panel.showModal();
  part('.evidence-body').scrollTop = scrollTop;
  if (panel.contains(focused)) focused.focus({ preventScroll: true });
}

function close() {
  if (!place) return;
  panel.close();
  part('.evidence-body').replaceChildren();
  // A section around the element was open when it was selected, even if the page has since drawn a new, closed one.
  for (let around = place.find().closest('details'); around; around = around.parentElement.closest('details')) around.open = true;
  for (const { section, open } of place.sections) {
    const now = section.isConnected ? section : document.getElementById(section.id);
    if (now) now.open = open;
  }
  hold();
  place.find().focus({ preventScroll: true });
  place = null;
  path = [];
}

function label() {
  part('[data-evidence=back]').textContent = path.length > 1 ? 'Back' : 'Back to the page';
}

function step(template, from) {
  const body = part('.evidence-body'), last = path.at(-1), node = document.createElement('div');
  if (last) {
    Object.assign(last, { scroll: body.scrollTop, from });
    last.node.hidden = true;
  }
  node.append(template.content.cloneNode(true));
  node.dataset.investigation = template.dataset.investigation;
  body.append(node);
  body.scrollTop = 0;
  path.push({ node });
  label();
  const heading = node.querySelector('h2') ?? node.firstElementChild;
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
}

function back() {
  if (path.length < 2) return close();
  path.pop().node.remove();
  const { node, scroll, from } = path.at(-1);
  node.hidden = false;
  part('.evidence-body').scrollTop = scroll;
  label();
  from.focus({ preventScroll: true });
}

function find(investigationId, claimId) {
  const views = [...document.querySelectorAll('template[data-investigation]')].filter(t => t.dataset.investigation === investigationId);
  const view = views.find(t => t.dataset.claim === claimId) ?? views.find(t => t.dataset.claim === undefined);
  if (!view) throw Error('No evidence was prepared for this investigation');
  return view;
}

function listen(dialog) {
  panel = dialog;
  panel.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (button?.dataset.evidence === 'back') back();
    else if (button?.dataset.evidence === 'close') close();
    else if (button?.dataset.claim) step(find(button.closest('[data-investigation]').dataset.investigation, button.dataset.claim), button);
  });
  panel.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
  // A phone's own Back can close the panel itself. Switching between beside and full screen closes it for an instant.
  panel.addEventListener('close', () => { if (!panel.open) close(); });
}

// Opens one claim's evidence. `returnTo` is the element the reader selected, or its id: Close, or Back from the first
// view, returns there. Opening another claim while the panel is open starts a new path from that claim.
export function openEvidence({ investigationId, claimId, returnTo }) {
  const view = find(investigationId, claimId), dialog = document.querySelector('dialog.evidence-panel');
  if (dialog !== panel) {
    if (!panel) matchMedia(WIDE).addEventListener('change', () => { if (panel.open) show(); });
    listen(dialog);
  }
  place = remember(returnTo);
  path = [];
  part('.evidence-body').replaceChildren();
  show();
  hold();
  step(view);
}
