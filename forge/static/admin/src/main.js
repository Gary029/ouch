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
    next(r);
  } catch {
    show('Could not load the demo data.', 'err');
    next(null);
  } finally {
    button.disabled = false;
  }
});
