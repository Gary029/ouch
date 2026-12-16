// Fake @forge/bridge for the agent activity page harness: the real resolver handlers from forge/src/activity.js
// over in-memory tables, as a Jira admin. ?case=empty for no activity, ?case=notadmin for a refused user.
import { listActivity, setPause, getSettings, saveSettings, removeSettings, ACTIVITY_MODULE } from '../../forge/src/activity.js';

const CASE = new URLSearchParams(location.search).get('case') || 'demo';
const NOW = Date.UTC(2026, 11, 16, 9, 0);
const CODE = '557058:0c0de000-0000-4000-8000-00000000c0de';
const TRIAGE = '557058:7e1a6e00-0000-4000-8000-0000007e1a6e';
const ADMIN = '557058:ad000000-0000-4000-8000-0000000000ad';
const s = (min) => Math.floor((NOW - min * 60e3) / 1000);
const ms = (min) => NOW - min * 60e3;

const tables = CASE === 'empty' ? { checks: [], decisions: [], pauses: [], lanes: [] } : {
  checks: [
    { id: 1, issue_key: 'PAY-12', actor_kind: 'agent', actor_id: CODE, via: 'mcp', score: 55, verdict: 'stop', reasons: JSON.stringify(['Overlaps PAY-3 Payments API and PAY-4 Checkout with the lane held by Triage agent on PAY-5', 'Outside clearance: reaches decision "PAY-11 Decision: retries max 3" in 1 hop(s)']), ts: s(5) },
    { id: 2, issue_key: 'PAY-13', actor_kind: 'agent', actor_id: CODE, via: 'rovo', score: 20, verdict: 'pass', reasons: '[]', ts: s(30), chain: JSON.stringify([{ itemKey: 'PAY-13', accountId: CODE }, { itemKey: 'PAY-2', accountId: TRIAGE }]) },
    { id: 3, issue_key: 'PAY-12', actor_kind: 'human', actor_id: ADMIN, via: 'rovo', score: 43, verdict: 'warn', reasons: '["Reaches PAY-1 14 open customer tickets in 4 hop(s)"]', ts: s(90) },
  ],
  decisions: [
    { id: 1, issue_key: 'PAY-12', actor_id: CODE, decision: 'blocked', score: 55, verdict: 'stop', message: 'Ouch stopped this: PAY-12 → PAY-11 Decision: retries max 3.', approved_by: null, ts: s(4) },
    { id: 2, issue_key: 'PAY-12', actor_id: CODE, decision: 'overridden', score: 55, verdict: 'stop', message: '', approved_by: ADMIN, ts: s(2) },
  ],
  pauses: [{ id: 1, account_id: TRIAGE, action: 'pause', by_account: ADMIN, at_ms: ms(1) }],
  lanes: [
    { id: 1, issue_key: 'PAY-5', agent_id: TRIAGE, kind: 'opened', via: 'trigger', at_ms: ms(120) },
    { id: 2, issue_key: 'PAY-12', agent_id: CODE, kind: 'collision', other_issue: 'PAY-5', other_agent: TRIAGE, shared: JSON.stringify(['PAY-3', 'PAY-4']), via: 'mcp', at_ms: ms(6) },
    { id: 3, issue_key: 'PAY-9', agent_id: CODE, kind: 'released', via: 'done', at_ms: ms(60) },
  ],
};
const pauseEvents = () => tables.pauses.map((p) => ({ ...p }));
const names = { [CODE]: 'Coding agent', [TRIAGE]: 'Triage agent' };
const jira = async (path) => {
  if (path.startsWith('/rest/api/3/mypermissions')) return { permissions: { ADMINISTER: { havePermission: CASE !== 'notadmin' } } };
  const m = /^\/rest\/api\/3\/issue\/([\w-]+)\?fields=assignee$/.exec(path);
  if (m) {
    const owner = { 'PAY-12': CODE, 'PAY-13': CODE, 'PAY-5': TRIAGE }[m[1]];
    return { fields: { assignee: owner ? { accountId: owner, displayName: names[owner] } : null } };
  }
  throw new Error('Jira request failed (404)');
};
const settings = [];
const deps = {
  jira, now: () => NOW, log: () => {},
  readActivity: async () => structuredClone(tables),
  readPauseEvents: async () => pauseEvents(),
  recordPause: async ({ accountId, action, by, atMs }) => { tables.pauses.unshift({ id: tables.pauses.length + 1, account_id: accountId, action, by_account: by, at_ms: atMs }); },
  readSettings: async () => settings.map((r) => ({ ...r })),
  saveSettings: async (v) => {
    const row = { scope: v.scope, reach: v.reach, guard_hops: v.guardHops, deny_types: v.denyTypes.join(','), hub_cap: v.hubCap ? 1 : 0, max_service_changes: v.maxServiceChanges, max_high_risk: v.maxHighRisk, updated_by: v.by, updated_at_ms: v.atMs };
    const i = settings.findIndex((r) => r.scope === v.scope);
    if (i >= 0) settings[i] = row; else settings.push(row);
    window.__ouchSaved = v;
  },
  deleteSettings: async (scope) => { const i = settings.findIndex((r) => r.scope === scope); if (i >= 0) settings.splice(i, 1); },
};
const context = { moduleKey: ACTIVITY_MODULE, accountId: ADMIN };
const H = { activity: listActivity, setPause, getSettings, saveSettings, removeSettings };

export async function invoke(name, payload = {}) {
  await new Promise((r) => setTimeout(r, 30));
  return H[name]({ payload, context }, deps);
}
export const view = { theme: { enable: async () => {} } };
export const router = { open: async (to) => { window.__ouchOpened = to; } };
