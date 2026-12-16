// Fake @forge/bridge for the get-started admin page harness: loadDemo answers as the real resolver does on a fresh
// site (forge/src/admin.js), the Ouch guard added to the PAY workflow. ?case=exists for a site that already has the
// demo (and the guard), ?case=error for a refusal, ?case=guardfail for a demo loaded without the guard (the steps).
const CASE = new URLSearchParams(location.search).get('case') || 'fresh';

export async function invoke(name) {
  await new Promise((r) => setTimeout(r, 30));
  if (name !== 'loadDemo') throw new Error(`no handler ${name}`);
  if (CASE === 'error') return { ok: false, error: 'Jira refused the request. You need Jira admin permission to create the demo project.' };
  if (CASE === 'exists') return { ok: true, project: 'PAY', existing: 14, created: 0, first: 'PAY-1', last: 'PAY-14', epicenter: 'PAY-12', guard: { installed: true, added: 0, already: true } };
  if (CASE === 'guardfail') {
    return {
      ok: true, project: 'PAY', created: 14, first: 'PAY-1', last: 'PAY-14', epicenter: 'PAY-12',
      guard: {
        installed: false,
        reason: 'Jira says other workflow updates are in progress. Add the guard by hand, or load the demo again later.',
        steps: [
          'In the PAY project, open Project settings, then Workflows, and edit the workflow.',
          'Select the transition into In Progress (and the one into Done), choose Add rule, then the validator Ouch: stop unsafe agent changes.',
          'Save the workflow. A person approves a stopped move in the Ouch panel on that work item.',
        ],
      },
    };
  }
  return { ok: true, project: 'PAY', created: 14, first: 'PAY-1', last: 'PAY-14', epicenter: 'PAY-12', guard: { installed: true, added: 2 } };
}
export const view = { theme: { enable: async () => {} } };
export const router = { open: async (to) => { window.__ouchOpened = to; }, navigate: async (to) => { window.__ouchNavigated = to; } };
