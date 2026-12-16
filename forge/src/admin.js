// The Jira admin page "Ouch: get started": loads the demo project PAY on the signed-in admin's own site.
// No Forge imports here, so the tests can run it against test/fakeJira.js.
import { seedDemo } from './seed.js';

export const ADMIN_MODULE = 'ouch-admin';
export const DEMO_PROJECT = 'PAY';
// Thrown by @forge/api when the user has not yet granted the app access; Forge turns it into a consent prompt.
const NEEDS_AUTH = 'NEEDS_AUTHENTICATION_ERR';

const num = (k) => Number(String(k).split('-')[1]);

function range(keys, created) {
  const sorted = Object.values(keys || {}).sort((a, b) => num(a) - num(b));
  return { created, first: sorted[0] ?? null, last: sorted[sorted.length - 1] ?? null, epicenter: keys?.pay301 ?? null };
}

// jira is a request function that runs as the signed-in user, so Jira's own permission checks apply.
export async function loadDemo({ payload, context } = {}, jira) {
  if (context?.moduleKey !== ADMIN_MODULE) return { ok: false, error: 'Demo data can only be loaded from the Ouch admin page.' };
  const lead = context.accountId;
  if (!lead) return { ok: false, error: 'Sign in to Jira to load the demo data.' };
  try {
    const out = await seedDemo(jira, { projectKey: DEMO_PROJECT, reset: payload?.reset === true, lead });
    if (out.incomplete) return { ok: false, error: 'Demo data is incomplete. Tick Recreate and load again.' };
    if (!out.created) return { ok: true, project: out.project, existing: out.existing, ...range(out.keys, 0) };
    return { ok: true, project: out.project, ...range(out.keys, out.created) };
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
