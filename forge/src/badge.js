// The issue context badge (jira:issueContext "ouch-badge"): "Ouch  [Stop 55]" on every work item, read from the
// item's "ouch" property that the walker writes (verdictProperty.js). No assessment runs here and nothing leaves
// Atlassian: one property read per collapsed badge.
import api, { route } from '@forge/api';
import { badgeOf, PROPERTY_KEY } from './verdictProperty.js';
import { validKey } from './graphSource.js';

const NONE = { status: { type: 'lozenge', value: { label: 'Not checked', type: 'default' } } };

/**
 * dynamicProperties handler. The work item is the one the platform's context names (extension.issue.key), never a
 * key from elsewhere in the payload. Read as the person viewing the item (asUser), so the badge never shows
 * anything of an item they cannot open.
 */
export async function status(payload, context) {
  try {
    const raw = context?.extension?.issue?.key ?? payload?.extension?.issue?.key ?? payload?.context?.extension?.issue?.key;
    const key = validKey(raw);
    const res = await api.asUser().requestJira(route`/rest/api/3/issue/${key}/properties/${PROPERTY_KEY}`, { headers: { Accept: 'application/json' } });
    if (!res.ok) return NONE;
    const badge = badgeOf((await res.json())?.value);
    return badge ? { status: { type: 'lozenge', value: { label: badge.label, type: badge.lozenge } } } : NONE;
  } catch (e) {
    console.warn('ouch badge status', e?.message);
    return NONE;
  }
}
