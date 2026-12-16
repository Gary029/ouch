// Expanded issue context badge: a compact summary read from the item's "ouch" property (as the signed-in user),
// and a pointer to the Ouch panel for the reasons and the blast radius. No resolver, no assessment.
import { requestJira, view } from '@forge/bridge';
import { badgeOf } from '../../../src/verdictProperty.js';

view.theme?.enable?.().catch?.(() => {});
const out = document.getElementById('out');
const WORD = { go: 'Go', check: 'Check', stop: 'Stop' };
const PANEL = 'Open the Ouch panel on this work item (Apps, Ouch) to see why, what it’s linked to and who to ask.';

function line(text, cls) {
  const p = document.createElement('p');
  p.textContent = text;
  if (cls) p.className = cls;
  return p;
}

async function main() {
  const ctx = await view.getContext();
  const key = ctx?.extension?.issue?.key;
  const res = await requestJira(`/rest/api/3/issue/${encodeURIComponent(key)}/properties/ouchVerdict`, { headers: { Accept: 'application/json' } });
  const value = res.ok ? (await res.json())?.value || {} : {};
  const badge = badgeOf(value);
  out.replaceChildren();
  if (!badge) {
    out.append(line('Ouch hasn’t checked this work item yet.'), line(PANEL, 'muted'));
    return;
  }
  const head = line(`Ouch: ${badge.label}`, `v ${badge.verdict}`);
  out.append(head);
  if (value.verdict) out.append(line(`For a person: ${WORD[value.verdict]}`));
  if (value.agentVerdict) out.append(line(`For the assigned AI agent: ${WORD[value.agentVerdict]}${value.breach ? ', outside its work' : ''}`));
  if (value.decision === 'approved') out.append(line('A person approved the agent’s change.'));
  if (value.decision === 'paused') out.append(line('An admin paused the assigned AI agent.'));
  if (value.updatedAt) out.append(line(`Checked ${new Date(value.updatedAt).toLocaleString()}`, 'muted'));
  out.append(line(PANEL, 'muted'));
}

main().catch(() => { out.replaceChildren(line('Ouch couldn’t read its check for this work item.'), line(PANEL, 'muted')); });
