// The panel's empty state links to Ouch's demo item ("See Ouch on the demo item") only when the demo was loaded on
// this site. The demo loader (seed.js seedDemo) marks a complete demo with the project property
// ouch-demo-complete on the demo project: { keys: { <demo id>: <work item key> } }; the epicentre is pay301 (the key
// admin.js range() reports as epicenter). No Forge imports: the Jira client is injected, so tests run it in memory.
import { DEMO_PROJECT } from './admin.js';

export const DEMO_DONE_PROP = 'ouch-demo-complete';
export const DEMO_EPICENTRE_ID = 'pay301';
/** How long one function instance reuses an account's answer (a demo loaded meanwhile shows up within this). */
export const DEMO_KEY_TTL_MS = 5 * 60 * 1000;
const KEY_RE = /^[A-Z][A-Z0-9_]{0,9}-\d{1,9}$/;

/**
 * demoKey(accountId) -> the demo epicentre's work item key, or null (no demo, an incomplete one, a project the user
 * cannot see, any error). Never throws. jira(path) runs as the signed-in user, so a person who cannot open the demo
 * project gets null; answers are cached per account (never shared between people), one Jira read per TTL, and
 * concurrent calls for the same account share it.
 */
export const DEMO_KEY_CACHE_MAX = 200;
export function demoKeyReader(jira, { ttlMs = DEMO_KEY_TTL_MS, now = Date.now, log = () => {}, max = DEMO_KEY_CACHE_MAX } = {}) {
  const cache = new Map();
  const read = async () => {
    try {
      const prop = await jira(`/rest/api/3/project/${encodeURIComponent(DEMO_PROJECT)}/properties/${DEMO_DONE_PROP}`);
      const key = prop?.value?.keys?.[DEMO_EPICENTRE_ID];
      return typeof key === 'string' && KEY_RE.test(key) ? key : null;
    } catch (e) {
      if (!/\(404\)/.test(String(e?.message))) log(`demo key not read: ${e?.message}`);
      return null;
    }
  };
  return async function demoKey(accountId) {
    try {
      const id = String(accountId ?? '');
      const t = now();
      let hit = cache.get(id);
      if (!hit || t - hit.at >= ttlMs) {
        hit = { at: t, value: read() };
        cache.delete(id);
        if (cache.size >= max) cache.delete(cache.keys().next().value);
        cache.set(id, hit);
      }
      return await hit.value;
    } catch {
      return null;
    }
  };
}
