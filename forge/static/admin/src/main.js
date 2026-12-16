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
    done.textContent = g.already ? `The Ouch rule is already on the ${project} workflow.` : `Added the Ouch rule to the ${project} workflow.`;
    return;
  }
  const steps = Array.isArray(g?.steps) && g.steps.length ? g.steps.slice(0, 6).map((t) => Object.assign(document.createElement('li'), { textContent: String(t) })) : GUARD_STEPS.map((li) => li.cloneNode(true));
  $('guardSteps').replaceChildren(...steps);
  $('guardWhy').textContent = g?.reason ? `Ouch couldn’t add its rule: ${String(g.reason).replace(/\.$/, '')}. Add it yourself, so an AI agent’s held move waits for a person to approve it:` : GUARD_WHY;
}

const ICON = {
  success: '<path fill="currentColor" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20m4.7 7.2-5.4 6a1 1 0 0 1-1.5 0l-2.6-2.8a1 1 0 1 1 1.5-1.4l1.8 2 4.7-5.2a1 1 0 0 1 1.5 1.4"/>',
  error: '<path fill="currentColor" d="M13.4 3.8a1.6 1.6 0 0 0-2.8 0L2.7 17.6A1.6 1.6 0 0 0 4.1 20h15.8a1.6 1.6 0 0 0 1.4-2.4zM12 8a1 1 0 0 1 1 1v4.5a1 1 0 1 1-2 0V9a1 1 0 0 1 1-1m0 8.2a1.2 1.2 0 1 1 0 2.4 1.2 1.2 0 0 1 0-2.4"/>',
};
/** The result line: a success or error section message, or plain muted text while loading. */
function show(text, kind) {
  result.className = kind === 'busy' ? 'busy' : '';
  result.replaceChildren();
  if (!text) return;
  if (kind === 'ok' || kind === 'err') {
    const box = Object.assign(document.createElement('div'), { className: `sm ${kind === 'ok' ? 'success' : 'error'}` });
    box.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICON[kind === 'ok' ? 'success' : 'error']}</svg>`;
    box.append(Object.assign(document.createElement('p'), { textContent: text }));
    result.append(box);
  } else result.textContent = text;
}

function message(r) {
  if (!r?.ok) return [r?.error || 'Ouch couldn’t load the demo data.', 'err'];
  if (!r.created) return [`The demo data is already in ${r.project} (${r.existing} work items).`, 'ok'];
  return [`Created ${r.first} to ${r.last}.`, 'ok'];
}

// One primary at a time: Load demo data until the demo exists, then Open PAY-12. Deleting the demo is a separate
// subtle button with a confirm step, never a checkbox beside the primary.
function loaded(yes) {
  button.classList.toggle('primary', !yes);
  button.hidden = yes;
  $('reset').hidden = !yes;
}

async function load(reset) {
  for (const b of [button, $('reset'), $('resetYes')]) b.disabled = true;
  $('confirm').hidden = true;
  show(reset ? 'Deleting and reloading the demo data. This takes about 30 seconds.' : 'Loading the demo data. This takes about 20 seconds.', 'busy');
  try {
    const r = await invoke('loadDemo', { reset });
    show(...message(r));
    guard(r);
    next(r);
    loaded(r?.ok === true);
  } catch {
    show('Ouch couldn’t load the demo data. Try again.', 'err');
    next(null);
  } finally {
    for (const b of [button, $('reset'), $('resetYes')]) b.disabled = false;
  }
}
button.addEventListener('click', () => load(false));
$('reset').addEventListener('click', () => {
  $('confirm').hidden = false;
  $('resetNo').focus();
});
$('resetNo').addEventListener('click', () => {
  $('confirm').hidden = true;
  $('reset').focus();
});
$('resetYes').addEventListener('click', () => load(true));
