// Fake @forge/bridge for the get-started admin page harness: loadDemo answers as the real resolver does on a fresh
// site (forge/src/admin.js). ?case=exists for a site that already has the demo, ?case=error for a refusal.
const CASE = new URLSearchParams(location.search).get('case') || 'fresh';

export async function invoke(name) {
  await new Promise((r) => setTimeout(r, 30));
  if (name !== 'loadDemo') throw new Error(`no handler ${name}`);
  if (CASE === 'error') return { ok: false, error: 'Jira refused the request. You need Jira admin permission to create the demo project.' };
  if (CASE === 'exists') return { ok: true, project: 'PAY', existing: 14, created: 0, first: 'PAY-1', last: 'PAY-14', epicenter: 'PAY-12' };
  return { ok: true, project: 'PAY', created: 14, first: 'PAY-1', last: 'PAY-14', epicenter: 'PAY-12' };
}
export const view = { theme: { enable: async () => {} } };
export const router = { open: async (to) => { window.__ouchOpened = to; }, navigate: async (to) => { window.__ouchNavigated = to; } };
