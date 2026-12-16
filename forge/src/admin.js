// The Jira admin page "Ouch: get started": loads the demo project PAY on the signed-in admin's own site.
// No Forge imports here, so the tests can run it against test/fakeJira.js.
import { seedDemo, installGuard, guardSteps } from './seed.js';

export const ADMIN_MODULE = 'ouch-admin';
export const DEMO_PROJECT = 'PAY';
// Thrown by @forge/api when the user has not yet granted the app access; Forge turns it into a consent prompt.
const NEEDS_AUTH = 'NEEDS_AUTHENTICATION_ERR';

const num = (k) => Number(String(k).split('-')[1]);

function range(keys, created) {
  const sorted = Object.values(keys || {}).sort((a, b) => num(a) - num(b));
  return { created, first: sorted[0] ?? null, last: sorted[sorted.length - 1] ?? null, epicenter: keys?.pay301 ?? null, typoKey: keys?.typo ?? null };
}

/**
 * Adds the Ouch guard to the demo project's workflow (seed.js installGuard), as the admin. Never fails the load:
 * -> { installed: true, added, already? } | { installed: false, reason, steps }.
 * appContext: @forge/api getAppContext (appAri.appId, environmentAri.environmentId).
 */
async function addGuard(jira, { appContext, rawJira, wait } = {}) {
  try {
    const ctx = appContext ? appContext() : null;
    return await installGuard(jira, { projectKey: DEMO_PROJECT, appId: ctx?.appAri?.appId, envId: ctx?.environmentAri?.environmentId, raw: rawJira ?? null, ...(wait ? { wait } : {}) });
  } catch (e) {
    if (e?.name === NEEDS_AUTH) throw e;
    console.error('guard not added', e?.message);
    return { installed: false, reason: 'Ouch could not add the guard.', steps: guardSteps(DEMO_PROJECT) };
  }
}

// jira is a request function that runs as the signed-in user, so Jira's own permission checks apply.
// deps (optional): appContext (getAppContext), rawJira(path, opts) -> { status, body } as the user, wait(ms).
// A loaded demo answers with guard: the result of adding the Ouch guard to the PAY workflow (addGuard).
// epicenter is the demo item (PAY-12 on a first load), typoKey the ordinary item an agent may move freely.
// An existing demo (no Recreate) is upgraded in place to the current demo story; upgrade reports what changed:
// { retitled: [key], described: [key], added: [key] } (all empty when it was already current).
export async function loadDemo({ payload, context } = {}, jira, deps = {}) {
  if (context?.moduleKey !== ADMIN_MODULE) return { ok: false, error: 'Demo data can only be loaded from the Ouch admin page.' };
  const lead = context.accountId;
  if (!lead) return { ok: false, error: 'Sign in to Jira to load the demo data.' };
  try {
    const out = await seedDemo(jira, { projectKey: DEMO_PROJECT, reset: payload?.reset === true, lead });
    if (out.incomplete) return { ok: false, error: 'Demo data is incomplete. Tick Recreate and load again.' };
    const guard = await addGuard(jira, deps);
    if (!out.created) return { ok: true, project: out.project, existing: out.existing, ...range(out.keys, 0), upgrade: out.upgrade ?? null, guard };
    return { ok: true, project: out.project, ...range(out.keys, out.created), guard };
  } catch (e) {
    if (e?.name === NEEDS_AUTH) throw e;
    if (e?.code === 'NOT_OUR_PROJECT') return { ok: false, error: e.message };
    console.error('loadDemo failed', e?.message);
    const denied = /\((401|403)\)/.test(String(e?.message));
    return {
      ok: false,
      error: denied
        ? 'Jira refused the request. You need Jira admin permission to create the demo project.'
        : 'Could not load the demo data. Check the app logs for details.',
    };
  }
}
