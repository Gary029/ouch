// Per-project clearance settings (forge/src/settings.js): input checks, resolution order, the one-line description
// in every verdict's clearance block, and that every entry point (panel, Rovo, MCP, trigger, validator) applies them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeJira } from './fakeJira.js';
import { seedDemo } from '../forge/src/seed.js';
import { defaultClearance } from '../forge/src/graphSource.js';
import { clearanceFor, checkChangeVia, contextPackVia, summary, runAssessment, resolveActor } from '../forge/src/assessment.js';
import { validateTransition } from '../forge/src/validator.js';
import {
  validateSettings, validProjectKey, validScope, projectOf, settingsReader, describeSettings, builtInFor,
  BUILT_IN, STRICTEST, PROTECTABLE_TYPES, DEFAULT_SCOPE, SCOPE_PRESETS, scopeOf, REACH_RANGE, GUARD_RANGE,
} from '../forge/src/settings.js';

test('Scope presets: Standard is the built-in clearance, Tight is narrower and Wide wider, all in range', () => {
  assert.deepEqual({ ...SCOPE_PRESETS.standard }, { reach: BUILT_IN.reach, guardHops: BUILT_IN.guardHops });
  assert.deepEqual({ ...SCOPE_PRESETS.standard }, { reach: defaultClearance(null).reach, guardHops: defaultClearance(null).guardHops });
  assert.ok(SCOPE_PRESETS.tight.reach < SCOPE_PRESETS.standard.reach && SCOPE_PRESETS.tight.guardHops > SCOPE_PRESETS.standard.guardHops);
  assert.ok(SCOPE_PRESETS.wide.reach > SCOPE_PRESETS.standard.reach && SCOPE_PRESETS.wide.guardHops < SCOPE_PRESETS.standard.guardHops);
  for (const p of Object.values(SCOPE_PRESETS)) {
    assert.ok(p.reach >= REACH_RANGE[0] && p.reach <= REACH_RANGE[1] && p.guardHops >= GUARD_RANGE[0] && p.guardHops <= GUARD_RANGE[1]);
    assert.doesNotThrow(() => validateSettings({ ...p, denyTypes: [] }));
  }
  assert.equal(scopeOf(BUILT_IN), 'standard');
  assert.equal(scopeOf({ reach: 0, guardHops: 3 }), 'tight');
  assert.equal(scopeOf({ reach: 2, guardHops: 1 }), 'wide');
  assert.equal(scopeOf({ reach: 3, guardHops: 4 }), 'custom');
  assert.equal(scopeOf(null), 'custom');
  // The page no longer sends the hub cap: a save without it keeps it off.
  assert.equal(validateSettings({ ...SCOPE_PRESETS.tight, denyTypes: ['decision'] }).hubCap, false);
});

const AGENT = '557058:0d1e2f3a-aaaa-bbbb-cccc-1234567890ab';
const ME = '712020:11111111-2222-3333-4444-555555555555';

async function seeded() {
  const f = fakeJira({ currentUser: ME });
  const { keys } = await seedDemo(f.jira, {});
  assert.equal(keys.pay301, 'PAY-12');
  // The MCP/Rovo task PAY-12 is the caller's: a taskKey counts only if it is assigned to the caller.
  f.setAssignee('PAY-12', { accountId: ME, displayName: 'Me', accountType: 'atlassian' });
  return f;
}

/** An in-memory store that counts reads per scope. */
function memStore(saved = {}) {
  const reads = {};
  return { reads, get: async (scope) => { reads[scope] = (reads[scope] || 0) + 1; return saved[scope] ?? null; } };
}

// ---------- input checks ----------

test('settings: reach, guard distance and types are checked on the server', () => {
  const ok = { reach: 1, guardHops: 2, denyTypes: ['customer', 'decision'] };
  const later = { hubCap: false, maxServiceChanges: 5, maxHighRisk: 20, enforce: true }; // fields added later: built-in when missing
  assert.deepEqual(validateSettings(ok), { reach: 1, guardHops: 2, denyTypes: ['decision', 'customer'], ...later }, 'fixed order');
  assert.deepEqual(validateSettings({ reach: '3', guardHops: '4', denyTypes: [] }), { reach: 3, guardHops: 4, denyTypes: [], ...later });
  for (const reach of [9, -1, 4, 1.5, '2abc', '', null, true, '1e0', NaN]) {
    assert.throws(() => validateSettings({ ...ok, reach }), /Reach must be a whole number from 0 to 3/, String(reach));
  }
  for (const guardHops of [0, 5, 2.5, 'x', undefined]) {
    assert.throws(() => validateSettings({ ...ok, guardHops }), /Guard distance must be a whole number from 1 to 4/, String(guardHops));
  }
  assert.throws(() => validateSettings({ ...ok, denyTypes: ['decision', 'service'] }), /Unknown item type: service/);
  assert.throws(() => validateSettings({ ...ok, denyTypes: ['__proto__'] }), /Unknown item type/);
  assert.throws(() => validateSettings({ ...ok, denyTypes: 'decision' }), /must be a list/);
  assert.throws(() => validateSettings({ ...ok, denyTypes: Array(20).fill('goal') }), /Too many/);
  assert.throws(() => validateSettings(null), /missing/);
  assert.deepEqual(validateSettings({ ...ok, denyTypes: ['goal', 'goal'] }).denyTypes, ['goal'], 'duplicates collapse');
});

test('settings: project keys and scopes are checked', () => {
  assert.equal(validProjectKey('pay'), 'PAY');
  assert.equal(validProjectKey(' OPS_2 '), 'OPS_2');
  for (const bad of ['PAY-1', '1AB', 'A', "PAY'", 'PAY;DROP', 'ABCDEFGHIJK', '', null, '*', 'P Y']) {
    assert.throws(() => validProjectKey(bad), /Not a valid Jira project key/, String(bad));
  }
  assert.equal(validScope('*'), DEFAULT_SCOPE);
  assert.equal(validScope('pay'), 'PAY');
  assert.throws(() => validScope(''), /project key/, 'an empty scope is not the default');
  assert.equal(projectOf('PAY-12'), 'PAY');
  assert.equal(projectOf('nonsense'), null);
});

// ---------- resolution ----------

test('settings: the project wins, then the saved default, then the built-in; each scope read once per invocation', async () => {
  const store = memStore({
    PAY: { reach: 2, guardHops: 1, denyTypes: ['decision', 'customer'] },
    [DEFAULT_SCOPE]: { reach: 0, guardHops: 3, denyTypes: ['incident'] },
  });
  const settingsFor = settingsReader(store);
  const pay = await settingsFor('PAY');
  assert.equal(pay.scope, 'project');
  assert.equal(pay.text, 'project PAY settings: reach 2, guard 1 hop, protects decision, customer');
  const ops = await settingsFor('OPS');
  assert.equal(ops.scope, 'default');
  assert.equal(ops.text, 'default settings for all projects (OPS has none of its own): reach 0, guard 3 hops, protects incident');
  await settingsFor('PAY');
  await settingsFor('OPS');
  assert.deepEqual(store.reads, { PAY: 1, [DEFAULT_SCOPE]: 1, OPS: 1 }, 'cached per reader');

  const none = settingsReader(memStore());
  const b = await none('PAY');
  assert.equal(b.scope, 'built-in');
  assert.deepEqual([b.reach, b.guardHops, b.denyTypes], [BUILT_IN.reach, BUILT_IN.guardHops, [...BUILT_IN.denyTypes]]);
  assert.equal(b.text, 'built-in settings: reach 1, guard 2 hops, protects decision, customer, incident, goal');
  assert.equal(describeSettings({ scope: 'project', projectKey: 'PAY', reach: 1, guardHops: 2, denyTypes: [] }), 'project PAY settings: reach 1, guard 2 hops, protects no item types');
});

test('settings: built-in defaults are exactly the demo clearance', () => {
  const d = defaultClearance('PAY-12');
  assert.deepEqual({ reach: BUILT_IN.reach, guardHops: BUILT_IN.guardHops, denyTypes: [...BUILT_IN.denyTypes] }, { reach: d.reach, guardHops: d.guardHops, denyTypes: d.denyTypes });
  assert.deepEqual([...BUILT_IN.denyTypes], PROTECTABLE_TYPES);
});

test('settings: a store that fails, or a saved value that no longer validates, gives the strictest settings', async () => {
  const logs = [];
  const broken = settingsReader({ get: async () => { throw new Error('sql down'); } }, { log: (m) => logs.push(m) });
  const s = await broken('PAY');
  assert.equal(s.scope, 'unreadable');
  assert.deepEqual([s.reach, s.guardHops, s.denyTypes], [STRICTEST.reach, STRICTEST.guardHops, [...STRICTEST.denyTypes]]);
  assert.match(s.text, /could not be read, so the strictest apply/);
  assert.ok(logs.some((l) => /sql down/.test(l)));
  const odd = settingsReader(memStore({ PAY: { reach: 9, guardHops: 2, denyTypes: [] } }));
  const inv = await odd('PAY');
  assert.equal(inv.scope, 'invalid', 'never the default or built-in values');
  assert.deepEqual([inv.reach, inv.guardHops, inv.denyTypes, inv.maxServiceChanges, inv.maxHighRisk], [STRICTEST.reach, STRICTEST.guardHops, [...STRICTEST.denyTypes], 1, 1]);
  assert.match(inv.text, /^saved settings are not valid, so the strictest apply: reach 0, guard 4 hops/);
  // An invalid default row too, even when the project has none of its own.
  const badDefault = settingsReader(memStore({ [DEFAULT_SCOPE]: { reach: 1, guardHops: 99, denyTypes: [] } }));
  assert.equal((await badDefault('PAY')).scope, 'invalid');
  // A valid project row still wins over an invalid default.
  const projectOk = settingsReader(memStore({ PAY: { reach: 2, guardHops: 2, denyTypes: [] }, [DEFAULT_SCOPE]: { reach: 9 } }));
  assert.equal((await projectOk('PAY')).scope, 'project');
});

// ---------- applied by every entry point ----------

test('defaults unchanged: PAY-12 stays 55 stop for an agent and 43 warn for a person, and says which settings applied', async () => {
  const f = await seeded();
  for (const settingsFor of [undefined, settingsReader(memStore())]) {
    const agent = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-12', taskKey: 'PAY-12' }, 'mcp', { settingsFor }));
    assert.equal(agent.score, 55);
    assert.equal(agent.verdict, 'stop');
    assert.deepEqual(agent.breach.path, ['PAY-12', 'PAY-11']);
    assert.equal(agent.clearance.settings, 'built-in settings: reach 1, guard 2 hops, protects decision, customer, incident, goal');
    const human = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-12', actorKind: 'human' }, 'rovo', { settingsFor }));
    assert.equal(human.score, 43);
    assert.equal(human.verdict, 'warn');
    assert.equal(human.clearance, null, 'a person has no clearance, so no settings');
  }
});

test('project settings change the clearance through MCP, Rovo, the context pack and the panel', async () => {
  const f = await seeded();
  // PAY protects only customers: the decision PAY-11 next to PAY-12 no longer breaches.
  const settingsFor = settingsReader(memStore({ PAY: { reach: 1, guardHops: 2, denyTypes: ['customer'] } }));
  const text = 'project PAY settings: reach 1, guard 2 hops, protects customer';
  for (const via of ['mcp', 'rovo']) {
    const s = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-12', taskKey: 'PAY-12', actorKind: 'agent' }, via, { settingsFor }));
    assert.equal(s.breach, null, via);
    assert.notEqual(s.verdict, 'stop', via);
    assert.equal(s.clearance.settings, text);
  }
  const pack = await contextPackVia(f.jira, { issueKey: 'PAY-12', taskKey: 'PAY-12' }, 'mcp', { settingsFor });
  assert.equal(pack.insideClearance, true);
  assert.equal(pack.clearance.settings, text);
  const panel = await clearanceFor(f.jira, 'panel', { issueKey: 'PAY-12', settingsFor });
  assert.deepEqual([panel.reach, panel.guardHops, panel.denyTypes], [1, 2, ['customer']]);
  assert.equal(panel.settings.text, text);
  // Another project's settings do not touch PAY.
  const other = settingsReader(memStore({ OPS: { reach: 0, guardHops: 1, denyTypes: [] } }));
  const s = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-12', taskKey: 'PAY-12' }, 'mcp', { settingsFor: other }));
  assert.equal(s.score, 55);
  assert.match(s.clearance.settings, /^built-in settings/);
});

test('a tighter guard distance and reach make the same change stop for a different reason', async () => {
  const f = await seeded();
  // Reach 0: only the anchor itself may change. Guard 4 hops over every protected type.
  const settingsFor = settingsReader(memStore({ [DEFAULT_SCOPE]: { reach: 0, guardHops: 4, denyTypes: PROTECTABLE_TYPES } }));
  const c = await clearanceFor(f.jira, 'mcp', { issueKey: 'PAY-12', taskKey: 'PAY-12', settingsFor });
  assert.equal(c.reach, 0);
  assert.equal(c.guardHops, 4);
  assert.match(c.settings.text, /^default settings for all projects \(PAY has none of its own\): reach 0, guard 4 hops/);
  const out = await runAssessment(f.jira, 'PAY-12', { actor: resolveActor({ via: 'mcp' }), clearance: c });
  assert.equal(out.result.verdict, 'stop');
});

test('the trigger and the workflow validator use the same settings path', async () => {
  const f = await seeded();
  const BOT = { accountId: AGENT, displayName: 'Coding agent', accountType: 'app' };
  f.setAssignee('PAY-12', BOT);
  for (const i of f.issues.values()) i.fields.updated = '2026-12-16T09:00:00.000+0700';
  const trig = await clearanceFor(f.jira, 'trigger', { issueKey: 'PAY-12', agentAccountId: AGENT, settingsFor: settingsReader(memStore({ PAY: { reach: 2, guardHops: 1, denyTypes: ['goal'] } })) });
  assert.deepEqual([trig.reach, trig.guardHops, trig.denyTypes], [2, 1, ['goal']]);
  assert.ok(trig.anchors.includes('PAY-12'));
  const noAgent = await clearanceFor(f.jira, 'trigger', { issueKey: 'PAY-12', settingsFor: settingsReader(memStore({ PAY: { reach: 2, guardHops: 1, denyTypes: ['goal'] } })) });
  assert.deepEqual(noAgent.anchors, []);
  assert.equal(noAgent.reach, 2, 'fail-closed clearance still carries the settings');

  const deps = { now: () => Date.parse('2026-12-16T03:00:00.000Z'), log: () => {} };
  // The validator reads the item's history (link tampering): an empty changelog.
  const jira = (path, opts) => (/\/changelog\?/.test(path) ? { startAt: 0, total: 0, values: [] } : f.jira(path, opts));
  const blocked = await validateTransition({ issue: { key: 'PAY-12' }, transition: { to: { id: '31' } } }, jira, deps);
  assert.equal(blocked.result, false, 'built-in settings: the decision next to PAY-12 stops the agent');
  const relaxed = await validateTransition({ issue: { key: 'PAY-12' }, transition: { to: { id: '31' } } }, jira, { ...deps, settingsFor: settingsReader(memStore({ PAY: { reach: 1, guardHops: 2, denyTypes: ['customer'] } })) });
  assert.equal(relaxed.result, true, 'PAY protects only customers: let through');
});
