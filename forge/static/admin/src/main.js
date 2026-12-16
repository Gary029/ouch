import { invoke, view } from '@forge/bridge';

// Let the --ds tokens follow the user's Jira theme (light or dark).
view.theme?.enable?.().catch?.(() => {});

const $ = (id) => document.getElementById(id);
const button = $('load');
const result = $('result');

function show(text, kind) {
  result.className = kind;
  result.textContent = text;
}

function message(r) {
  if (!r?.ok) return [r?.error || 'Could not load the demo data.', 'err'];
  if (!r.created) return [`Demo data is already in ${r.project} (${r.existing} work items). Tick Recreate to load it again.`, 'ok'];
  const open = r.epicenter ? ` Open ${r.epicenter} to see the demo.` : '';
  return [`Created ${r.first} to ${r.last}.${open}`, 'ok'];
}

button.addEventListener('click', async () => {
  button.disabled = true;
  show('Loading the demo data. This takes about 20 seconds.', '');
  try {
    show(...message(await invoke('loadDemo', { reset: $('reset').checked })));
  } catch {
    show('Could not load the demo data.', 'err');
  } finally {
    button.disabled = false;
  }
});
