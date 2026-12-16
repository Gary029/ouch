import { invoke, view, router } from '@forge/bridge';

// Let the --ds tokens follow the user's Jira theme (light or dark).
view.theme?.enable?.().catch?.(() => {});

const $ = (id) => document.getElementById(id);
const button = $('load');
const result = $('result');
const KEY_RE = /^[A-Z][A-Z0-9_]{0,9}-\d{1,9}$/;

// After the demo loads: a button to its epicentre work item (PAY-12 on a fresh site) and the validator steps.
function next(r) {
  const key = r?.ok && KEY_RE.test(String(r.epicenter ?? '')) ? r.epicenter : null;
  $('next').hidden = !key;
  if (!key) return;
  const open = $('open');
  open.textContent = `Open ${key}`;
  open.onclick = () => router.navigate?.(`/browse/${encodeURIComponent(key)}`)?.catch?.(() => {});
}

// The Ouch guard on the PAY workflow (loadDemo's guard: { installed, added, already } | { installed: false, reason,
// steps }): a confirmation when Ouch added it, else why not and the steps to add it by hand.
const GUARD_WHY = $('guardWhy').textContent;
const GUARD_STEPS = [...$('guardSteps').children].map((li) => li.cloneNode(true));
function guard(r) {
  const g = r?.ok ? r.guard : null;
  const done = $('guardDone');
  const added = g?.installed === true;
  done.hidden = !added;
  $('guardHow').hidden = added;
  if (added) {
    const project = /^[A-Z][A-Z0-9_]{1,9}$/.test(String(r.project ?? '')) ? r.project : 'PAY';
    done.textContent = g.already ? `The guard is already on the ${project} workflow.` : `Guard added to ${project} workflow.`;
    return;
  }
  const steps = Array.isArray(g?.steps) && g.steps.length ? g.steps.slice(0, 6).map((t) => Object.assign(document.createElement('li'), { textContent: String(t) })) : GUARD_STEPS.map((li) => li.cloneNode(true));
  $('guardSteps').replaceChildren(...steps);
  $('guardWhy').textContent = g?.reason ? `Ouch could not add the guard: ${String(g.reason).replace(/\.$/, '')}. Add it by hand, so a stopped AI agent move waits for a person to approve it:` : GUARD_WHY;
}

function show(text, kind) {
  result.className = kind;
  result.textContent = text;
}

function message(r) {
  if (!r?.ok) return [r?.error || 'Could not load the demo data.', 'err'];
  if (!r.created) return [`The demo data is already in ${r.project} (${r.existing} work items). Tick Recreate to load it again.`, 'ok'];
  return [`Created ${r.first} to ${r.last}.`, 'ok'];
}

button.addEventListener('click', async () => {
  button.disabled = true;
  show('Loading the demo data. This takes about 20 seconds.', '');
  try {
    const r = await invoke('loadDemo', { reset: $('reset').checked });
    show(...message(r));
    guard(r);
    next(r);
  } catch {
    show('Could not load the demo data.', 'err');
    next(null);
  } finally {
    button.disabled = false;
  }
});
