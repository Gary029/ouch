// The admin page that loads the demo data, and the manifest guards that keep Ouch eligible for Runs on Atlassian.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeJira } from './fakeJira.js';
import { loadDemo, ADMIN_MODULE } from '../forge/src/admin.js';
import { installGuard, guardChange, guardSteps, guardKey, GUARD_RULE, GUARD_NAME } from '../forge/src/seed.js';

const manifest = readFileSync(new URL('../forge/manifest.yml', import.meta.url), 'utf8');

test('manifest has no web trigger, no remotes and no external egress', () => {
  assert.doesNotMatch(manifest, /^\s*webtrigger\s*:/m);
  assert.doesNotMatch(manifest, /^remotes\s*:/m);
  assert.doesNotMatch(manifest, /^\s*external\s*:/m);
  assert.doesNotMatch(manifest, /^\s*fetch\s*:/m);
  assert.doesNotMatch(manifest, /^\s*endpoint\s*:/m);
});

test('manifest wires the admin page to its own resolver function', () => {
  assert.match(manifest, new RegExp(`jira:adminPage:\\s*\\n\\s*- key: ${ADMIN_MODULE}\\s*\\n\\s*resource: admin\\s*\\n\\s*resolver:\\s*\\n\\s*function: admin-resolver`));
  assert.match(manifest, /- key: admin-resolver\s*\n\s*handler: index\.adminResolverHandler/);
});

const ctx = (extra = {}) => ({ moduleKey: ADMIN_MODULE, accountId: 'acc-123', ...extra });
const NOT_OURS = 'A project with key PAY already exists and was not created by Ouch. Ouch will not write into it.';

test('loadDemo refuses any module other than the admin page', async () => {
  const site = fakeJira({ project: 'none' });
  for (const context of [{ ...ctx(), moduleKey: 'ouch-panel' }, { accountId: 'acc-123' }, undefined]) {
    const r = await loadDemo({ payload: {}, context }, site.jira);
    assert.equal(r.ok, false);
    assert.match(r.error, /admin page/);
  }
  assert.equal(site.calls.length, 0);
});

test('loadDemo creates PAY with the caller as lead, marks it as Ouch\'s, and returns only what the page needs', async () => {
  const site = fakeJira({ project: 'none' });
  const r = await loadDemo({ payload: {}, context: ctx() }, site.jira);
  // Without the app context (getAppContext) Ouch cannot name its validator, so the guard comes back as steps.
  assert.deepEqual(r, { ok: true, project: 'PAY', created: 15, first: 'PAY-1', last: 'PAY-15', epicenter: 'PAY-12', typoKey: 'PAY-15', guard: { installed: false, reason: 'Ouch could not read its own app and environment ids.', steps: guardSteps('PAY') } });
  assert.equal(site.created.length, 1);
  assert.equal(site.created[0].key, 'PAY');
  assert.equal(site.created[0].leadAccountId, 'acc-123');
  assert.deepEqual(site.projectProps['ouch-demo'], { createdBy: 'ouch' });
  assert.equal(Object.keys(site.projectProps['ouch-demo-complete'].keys).length, 15);
  assert.equal(site.issues.size, 15);
});

test('loadDemo is idempotent, and reset deletes by the stored keys and recreates', async () => {
  const site = fakeJira({ project: 'none' });
  await loadDemo({ payload: {}, context: ctx() }, site.jira);
  const again = await loadDemo({ payload: {}, context: ctx() }, site.jira);
  assert.deepEqual(again, { ok: true, project: 'PAY', existing: 15, created: 0, first: 'PAY-1', last: 'PAY-15', epicenter: 'PAY-12', typoKey: 'PAY-15', upgrade: { retitled: [], described: [], added: [] }, guard: again.guard });
  assert.equal(again.guard.installed, false);
  site.calls.length = 0;
  const reset = await loadDemo({ payload: { reset: true }, context: ctx() }, site.jira);
  assert.equal(reset.created, 15);
  assert.equal(reset.first, 'PAY-16');
  assert.equal(reset.epicenter, 'PAY-27');
  assert.equal(reset.typoKey, 'PAY-30');
  assert.equal(site.issues.size, 15);
  assert.equal(site.created.length, 1);
  assert.ok(!site.calls.includes('POST /rest/api/3/search/jql'), 'with a marker, recreate does not search');
  assert.ok(site.calls.every((c) => !c.includes('deleteSubtasks')));
  // Only a real true resets: a truthy string from the browser does not.
  const notReset = await loadDemo({ payload: { reset: 'yes' }, context: ctx() }, site.jira);
  assert.equal(notReset.created, 0);
});

test('a run that stopped part way reads as incomplete until Recreate', async () => {
  const site = fakeJira({ project: 'none' });
  await loadDemo({ payload: {}, context: ctx() }, site.jira);
  delete site.projectProps['ouch-demo-complete'];
  site.issues.get('PAY-14').fields.issuelinks.pop(); // one link end missing
  const r = await loadDemo({ payload: {}, context: ctx() }, site.jira);
  assert.deepEqual(r, { ok: false, error: 'Demo data is incomplete. Tick Recreate and load again.' });
  const fixed = await loadDemo({ payload: { reset: true }, context: ctx() }, site.jira);
  assert.equal(fixed.created, 15);
  assert.equal(site.issues.size, 15);
});

test('loadDemo never writes into a PAY project Ouch did not create', async () => {
  for (const kind of ['foreign', 'hidden']) {
    const site = fakeJira({ project: kind });
    for (const reset of [false, true]) {
      const r = await loadDemo({ payload: { reset }, context: ctx() }, site.jira);
      assert.deepEqual(r, { ok: false, error: NOT_OURS }, kind);
    }
    // The hidden case tries the create, which Jira refuses; nothing else is written.
    assert.deepEqual(site.writes().filter((c) => c !== 'POST /rest/api/3/project'), [], kind);
    assert.equal(site.issues.size, 0);
    assert.deepEqual(site.projectProps, {});
  }
});

test('a PAY project made by the old seed is adopted and marked', async () => {
  const site = fakeJira({ project: 'legacy' });
  const r = await loadDemo({ payload: {}, context: ctx() }, site.jira);
  assert.equal(r.created, 15);
  assert.equal(site.created.length, 0);
  assert.deepEqual(site.projectProps['ouch-demo'], { createdBy: 'ouch' });
});

test('loadDemo rethrows the Forge consent error so Forge can ask the user', async () => {
  const consent = async () => {
    const e = new Error('Authentication required');
    e.name = 'NEEDS_AUTHENTICATION_ERR';
    throw e;
  };
  await assert.rejects(loadDemo({ payload: {}, context: ctx() }, consent), { name: 'NEEDS_AUTHENTICATION_ERR' });
});

test('loadDemo returns generic errors and logs the detail', async () => {
  const logged = [];
  const orig = console.error;
  console.error = (...a) => logged.push(a.join(' '));
  try {
    const forbidden = async (path, opts = {}) => {
      if (path === '/rest/api/3/project' && opts.method === 'POST') throw new Error('Jira request failed (403)');
      if (path === '/rest/api/3/project/PAY') throw new Error('Jira request failed (404)');
      throw new Error('unexpected');
    };
    const r = await loadDemo({ payload: {}, context: ctx() }, forbidden);
    assert.equal(r.ok, false);
    assert.match(r.error, /Jira admin permission/);

    const broken = async () => { throw new Error('secret internal detail PAY-99 at host x'); };
    const r2 = await loadDemo({ payload: {}, context: ctx() }, broken);
    assert.equal(r2.ok, false);
    assert.doesNotMatch(r2.error, /secret|PAY-99|host/);
    assert.ok(logged.some((l) => l.includes('secret internal detail')));
  } finally {
    console.error = orig;
  }
});

test('loadDemo needs a signed-in user to be the project lead', async () => {
  const site = fakeJira({ project: 'none' });
  const r = await loadDemo({ payload: {}, context: { moduleKey: ADMIN_MODULE } }, site.jira);
  assert.equal(r.ok, false);
  assert.equal(site.calls.length, 0);
});

test('Jira calls retry 429 and 503 up to 3 times, honouring Retry-After with a 10 s cap', async () => {
  const { withRetry } = await import('../forge/src/retry.js');
  const res = (status, after) => ({ status, headers: { get: (h) => (h === 'Retry-After' ? after ?? null : null) } });
  const waits = [];
  const wait = async (ms) => { waits.push(ms); };
  const seq = [res(429, '1'), res(503, '30'), res(429), res(200)];
  const out = await withRetry(async () => seq.shift(), { wait, random: () => 0 });
  assert.equal(out.status, 200);
  // Retry-After 1 s, Retry-After 30 s capped at 10 s, then backoff 250 ms x 2^2 x 0.7 (lowest jitter).
  assert.deepEqual(waits, [1000, 10000, 700]);
  let n = 0;
  const always = await withRetry(async () => { n++; return res(429); }, { wait });
  assert.equal(always.status, 429);
  assert.equal(n, 4);
  n = 0;
  assert.equal((await withRetry(async () => { n++; return res(500); }, { wait })).status, 500);
  assert.equal(n, 1);
});

test('seed keeps at most 5 Jira calls in flight', async () => {
  const f = fakeJira({ project: 'none' });
  let inFlight = 0;
  let peak = 0;
  const slow = async (path, opts) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    await new Promise((r) => setTimeout(r, 1));
    try { return await f.jira(path, opts); } finally { inFlight--; }
  };
  const r = await loadDemo({ payload: {}, context: ctx() }, slow);
  assert.equal(r.created, 15);
  assert.ok(peak > 1 && peak <= 5, `peak ${peak}`);
});

test('a complete demo without the marker (old seed) is adopted with its keys, no writes but the marker', async () => {
  const site = fakeJira({ project: 'none' });
  const first = await loadDemo({ payload: {}, context: ctx() }, site.jira);
  delete site.projectProps['ouch-demo-complete'];
  const before = site.writes().length;
  const r = await loadDemo({ payload: {}, context: ctx() }, site.jira);
  assert.equal(r.ok, true);
  assert.equal(r.epicenter, first.epicenter);
  assert.equal(site.issues.size, 15);
  assert.deepEqual(site.writes().slice(before), ['PUT /rest/api/3/project/PAY/properties/ouch-demo-complete']);
  assert.ok(site.projectProps['ouch-demo-complete'].keys);
});

// ---------- the Ouch guard on the PAY workflow ----------

const APP_ID = '66484f8c-7ce8-42ad-945a-13ac07de1eed';
const ENV_ID = '0e1d2c3b-4a59-6877-8695-a4b3c2d1e0f9';
const appContext = () => ({ appAri: { appId: APP_ID }, environmentAri: { environmentId: ENV_ID } });
const KEY = guardKey(APP_ID, ENV_ID);
const isGuard = (v) => v.ruleKey === GUARD_RULE && v.parameters?.key === KEY;

/**
 * fakeJira plus the workflows API, as a raw client ({ status, body }) the way index.js would pass it.
 * Response shapes as read live on a Jira Cloud site: POST /rest/api/3/workflows (by projectId) has no usages;
 * GET /rest/api/3/workflow/{id}/projectUsages answers { workflowId, projects: { nextPageToken, values: [{ id }] } }.
 * usages: pages of project ids using the workflow (null: the usages read fails); busy: how many update calls answer "Other workflow updates are in progress";
 * dryErrors: what the dry run reports; preset: validators already on the In Progress transition.
 */
function workflowSite({ usages = [['10000']], busy = 0, dryErrors = [], preset = [], project = 'none' } = {}) {
  const site = fakeJira({ project });
  const STATUSES = [
    { statusReference: '1', statusCategory: 'TODO', name: 'To Do' },
    { statusReference: '3', statusCategory: 'IN_PROGRESS', name: 'In Progress' },
    { statusReference: '10001', statusCategory: 'DONE', name: 'Done' },
    { statusReference: '10009', statusCategory: 'IN_PROGRESS', name: 'Elsewhere' },
  ];
  const AUDIT = { ruleKey: 'system:check-field-value', parameters: { fieldId: 'summary' } };
  const wf = {
    id: 'wf-pay', name: 'Software Simplified Workflow for Project PAY', description: '', isEditable: true, scope: { type: 'GLOBAL' },
    version: { id: 'ver-1', versionNumber: 3 },
    statuses: ['1', '3', '10001'].map((r, i) => ({ statusReference: r, layout: { x: i * 100, y: 0 }, properties: {} })),
    startPointLayout: { x: -100, y: 0 },
    transitions: [
      { id: '1', type: 'INITIAL', name: 'Create', toStatusReference: '1', links: [], actions: [], validators: [], conditions: null, triggers: [], properties: {} },
      { id: '11', type: 'GLOBAL', name: 'To Do', toStatusReference: '1', links: [], actions: [], validators: [], triggers: [], properties: {} },
      { id: '21', type: 'GLOBAL', name: 'In Progress', toStatusReference: '3', links: [], actions: [], validators: [AUDIT, ...preset], triggers: [], properties: {} },
      { id: '31', type: 'DIRECTED', name: 'Done', toStatusReference: '10001', links: [{ fromStatusReference: '3', fromPort: 0, toPort: 1 }], actions: [], validators: [], triggers: [], properties: {} },
    ],
  };
  const calls = [];
  const sent = [];
  let busyLeft = busy;
  const raw = async (path, { method = 'GET', body } = {}) => {
    calls.push(`${method} ${path}`);
    if (method === 'POST' && path === '/rest/api/3/workflows') {
      assert.deepEqual(body, { projectAndIssueTypes: [{ projectId: '10000', issueTypeId: '1' }, { projectId: '10000', issueTypeId: '2' }] });
      // One workflow per work type: the same workflow comes back twice and is deduped by id.
      return { status: 200, body: { statuses: structuredClone(STATUSES), workflows: [structuredClone(wf), structuredClone(wf)] } };
    }
    const u = /^\/rest\/api\/3\/workflow\/wf-pay\/projectUsages(?:\?nextPageToken=(\d+))?$/.exec(path);
    if (method === 'GET' && u) {
      if (!usages) return { status: 403, body: {} };
      const i = Number(u[1] ?? 0);
      const next = i + 1 < usages.length ? String(i + 1) : null;
      return { status: 200, body: { workflowId: wf.id, projects: { nextPageToken: next, values: usages[i].map((id) => ({ id })) } } };
    }
    if (method === 'POST' && path === '/rest/api/3/workflows/update/validation') { sent.push(['dry', structuredClone(body)]); return { status: 200, body: { errors: dryErrors, warnings: [] } }; }
    if (method === 'POST' && path === '/rest/api/3/workflows/update') {
      sent.push(['update', structuredClone(body)]);
      if (busyLeft-- > 0) return { status: 400, body: { errorMessages: ['Other workflow updates are in progress. Check the workflow editor for the latest version.'] } };
      wf.transitions = structuredClone(body.workflows[0].transitions);
      wf.version.versionNumber++;
      return { status: 200, body: { workflows: [{ id: wf.id }] } };
    }
    return { status: 500, body: { errorMessages: [`unhandled ${method} ${path}`] } };
  };
  const waits = [];
  return { site, wf, raw, calls, sent, waits, deps: { appContext, rawJira: raw, wait: async (ms) => { waits.push(ms); } }, AUDIT };
}
const guardsOn = (wf) => Object.fromEntries(wf.transitions.map((t) => [t.name, t.validators.filter(isGuard).length]));

test('Load demo data adds the Ouch guard to the PAY workflow’s transitions into In Progress and Done, dry run first', async () => {
  const w = workflowSite();
  const r = await loadDemo({ payload: {}, context: ctx() }, w.site.jira, w.deps);
  assert.equal(r.ok, true);
  assert.deepEqual(r.guard, { installed: true, added: 2 });
  assert.deepEqual(guardsOn(w.wf), { Create: 0, 'To Do': 0, 'In Progress': 1, Done: 1 });
  const rule = w.wf.transitions.find((t) => t.name === 'Done').validators[0];
  // The shape Jira stores a hand-added Ouch rule in: config '', no disabled/tag.
  assert.deepEqual(Object.keys(rule), ['ruleKey', 'parameters']);
  assert.deepEqual(Object.keys(rule.parameters), ['key', 'config', 'id']);
  assert.equal(rule.parameters.key, `ari:cloud:ecosystem::extension/${APP_ID}/${ENV_ID}/static/ouch-agent-guard`);
  assert.equal(rule.parameters.config, '');
  assert.match(rule.parameters.id, /^[0-9a-f-]{36}$/);
  assert.deepEqual(w.wf.transitions.find((t) => t.name === 'In Progress').validators[0], w.AUDIT, 'existing rules are kept, first');
  // The dry run went first, with the same payload; the payload carries the version and only the statuses it uses.
  assert.deepEqual(w.sent.map(([k]) => k), ['dry', 'update']);
  assert.deepEqual(w.sent[0][1].payload, w.sent[1][1]);
  assert.deepEqual(w.sent[1][1].workflows[0].version, { id: 'ver-1', versionNumber: 3 });
  assert.deepEqual(w.sent[1][1].statuses.map((s) => s.statusReference), ['1', '3', '10001']);
  assert.equal(w.sent[1][1].workflows.length, 1, 'the workflow shared by both work types is sent once');
  assert.ok(!('usages' in w.sent[1][1].workflows[0]) && !('scope' in w.sent[1][1].workflows[0]), 'read-only fields are not sent back');
  // Idempotent: loading again changes nothing.
  w.sent.length = 0;
  const again = await loadDemo({ payload: {}, context: ctx() }, w.site.jira, w.deps);
  assert.deepEqual(again.guard, { installed: true, added: 0, already: true });
  assert.deepEqual(w.sent, []);
  assert.deepEqual(guardsOn(w.wf), { Create: 0, 'To Do': 0, 'In Progress': 1, Done: 1 });
});

test('the guard is added only where it is missing', async () => {
  // A hand-added rule, exactly as Jira returns it.
  const w = workflowSite({ preset: [{ ruleKey: GUARD_RULE, parameters: { key: KEY, config: '', id: '5b0c1a7e-0000-4000-8000-000000000001' }, id: '5b0c1a7e-0000-4000-8000-000000000002' }] });
  const r = await loadDemo({ payload: {}, context: ctx() }, w.site.jira, w.deps);
  assert.deepEqual(r.guard, { installed: true, added: 1 });
  assert.deepEqual(guardsOn(w.wf), { Create: 0, 'To Do': 0, 'In Progress': 1, Done: 1 });
});

test('a PAY workflow other projects use is never changed; the seed still succeeds and the steps come back', async () => {
  for (const usages of [[['10000', '10077']], [['10000'], ['10077']], [[]]]) {
    const w = workflowSite({ usages });
    const r = await loadDemo({ payload: {}, context: ctx() }, w.site.jira, w.deps);
    assert.equal(r.ok, true);
    assert.equal(r.created, 15);
    assert.equal(r.guard.installed, false);
    assert.match(r.guard.reason, /used by other projects too, so Ouch did not change it/);
    assert.equal(r.guard.steps.length, 3);
    assert.ok(r.guard.steps[1].includes(GUARD_NAME));
    assert.deepEqual(w.sent, [], 'no dry run, no update');
  }
});

test('workflow usages: every page is read; only PAY on every page installs; an unreadable or non-editable workflow is refused', async () => {
  const paged = workflowSite({ usages: [['10000'], ['10000']] });
  const r = await loadDemo({ payload: {}, context: ctx() }, paged.site.jira, paged.deps);
  assert.deepEqual(r.guard, { installed: true, added: 2 });
  assert.ok(paged.calls.includes('GET /rest/api/3/workflow/wf-pay/projectUsages?nextPageToken=1'), 'the second page is read');
  const unknown = workflowSite({ usages: null });
  const r2 = await loadDemo({ payload: {}, context: ctx() }, unknown.site.jira, unknown.deps);
  assert.equal(r2.ok, true);
  assert.deepEqual([r2.guard.installed, r2.guard.reason], [false, 'Ouch could not check which projects use the PAY workflow.']);
  assert.deepEqual(unknown.sent, []);
  const locked = workflowSite();
  locked.wf.isEditable = false;
  const r3 = await loadDemo({ payload: {}, context: ctx() }, locked.site.jira, locked.deps);
  assert.match(r3.guard.reason, /cannot be edited/);
  assert.deepEqual(locked.sent, []);
});

test('guardChange (the dry-run script’s builder) is pure and matches existing rules by parameters.key', () => {
  const w = workflowSite();
  const body = { statuses: [{ statusReference: '3', statusCategory: 'IN_PROGRESS', name: 'In Progress' }], workflows: [structuredClone(w.wf)] };
  let n = 0;
  const out = guardChange(body, { key: KEY, uuid: () => `id-${++n}` });
  assert.deepEqual([out.targets, out.added], [1, 1]);
  assert.deepEqual(out.payload.workflows[0].transitions.find((t) => t.name === 'In Progress').validators.at(-1), { ruleKey: GUARD_RULE, parameters: { key: KEY, config: '', id: 'id-1' } });
  assert.equal(body.workflows[0].transitions[2].validators.length, 1, 'the input is not changed');
  const other = guardChange(body, { key: guardKey(APP_ID, '11111111-2222-4333-8444-555555555555'), uuid: () => 'x' });
  assert.equal(other.added, 1, 'a rule for another environment does not count');
  const done = guardChange({ ...body, workflows: [{ ...body.workflows[0], transitions: out.payload.workflows[0].transitions }] }, { key: KEY });
  assert.deepEqual([done.added, done.payload], [0, null]);
});

test('the guard is never added to a project Ouch did not create', async () => {
  const w = workflowSite({ project: 'foreign' });
  const r = await installGuard(w.site.jira, { projectKey: 'PAY', appId: APP_ID, envId: ENV_ID, raw: w.raw });
  assert.equal(r.installed, false);
  assert.match(r.reason, /Ouch did not create PAY/);
  assert.deepEqual(w.calls, [], 'the workflow is not even read');
  const load = await loadDemo({ payload: {}, context: ctx() }, w.site.jira, w.deps);
  assert.equal(load.ok, false, 'and the seed refuses the project too');
});

test('"Other workflow updates are in progress" is retried once; a second refusal or a failed dry run gives the steps', async () => {
  const once = workflowSite({ busy: 1 });
  const r1 = await loadDemo({ payload: {}, context: ctx() }, once.site.jira, once.deps);
  assert.deepEqual(r1.guard, { installed: true, added: 2 });
  assert.deepEqual(once.waits, [2000]);
  assert.deepEqual(once.sent.map(([k]) => k), ['dry', 'update', 'update']);
  const twice = workflowSite({ busy: 2 });
  const r2 = await loadDemo({ payload: {}, context: ctx() }, twice.site.jira, twice.deps);
  assert.equal(r2.ok, true);
  assert.equal(r2.guard.installed, false);
  assert.match(r2.guard.reason, /other workflow updates are in progress/);
  assert.deepEqual(twice.sent.map(([k]) => k), ['dry', 'update', 'update'], 'one retry only');
  assert.deepEqual(guardsOn(twice.wf), { Create: 0, 'To Do': 0, 'In Progress': 0, Done: 0 });
  const dry = workflowSite({ dryErrors: [{ code: 'INVALID_RULE', message: 'The rule configuration is invalid.' }] });
  const r3 = await loadDemo({ payload: {}, context: ctx() }, dry.site.jira, dry.deps);
  assert.equal(r3.guard.installed, false);
  assert.match(r3.guard.reason, /Jira would not accept the workflow change: The rule configuration is invalid/);
  assert.deepEqual(dry.sent.map(([k]) => k), ['dry'], 'no write after a failed dry run');
});

test('the guard: a throwing client (no raw client) still works, and any failure never fails the seed', async () => {
  // Through the throwing jira client: the workflows API answered by wrapping it.
  const w = workflowSite();
  const jira = async (path, opts = {}) => {
    if (path.startsWith('/rest/api/3/workflow')) {
      const res = await w.raw(path, opts);
      if (res.status >= 300) throw new Error(`Jira request failed (${res.status})`);
      return res.body;
    }
    return w.site.jira(path, opts);
  };
  const r = await loadDemo({ payload: {}, context: ctx() }, jira, { appContext });
  assert.deepEqual(r.guard, { installed: true, added: 2 });
  // A workflow read refused (no admin rights on workflows): reported, seed fine.
  const denied = workflowSite();
  const r2 = await loadDemo({ payload: {}, context: ctx() }, denied.site.jira, { appContext, rawJira: async () => ({ status: 403, body: {} }) });
  assert.equal(r2.ok, true);
  assert.deepEqual([r2.guard.installed, r2.guard.reason], [false, 'Ouch could not read the PAY workflow (403).']);
  // A broken app context.
  const r3 = await loadDemo({ payload: {}, context: ctx() }, workflowSite().site.jira, { appContext: () => { throw new Error('no runtime'); } });
  assert.equal(r3.ok, true);
  assert.equal(r3.guard.installed, false);
  assert.equal(r3.guard.steps.length, 3);
});

// ---------- upgrading an existing demo to the current story ("The 2 a.m. fix") ----------

const OLD_DESCRIPTION = 'Demo data for Ouch (fictional). Safe to delete.';
const NEW_EPICENTRE = 'Raise payment retries to 10';
const adfOf = (text) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const textOf = (doc) => doc.content.flatMap((p) => p.content.map((t) => t.text)).join('');

/** A site holding a demo as the previous seed wrote it: old epicentre title, generic descriptions, no typo item. */
async function oldDemo({ marker = true } = {}) {
  const site = fakeJira({ project: 'none' });
  await loadDemo({ payload: {}, context: ctx() }, site.jira);
  const done = site.projectProps['ouch-demo-complete'];
  site.issues.delete(done.keys.typo);
  delete done.keys.typo;
  site.issues.get('PAY-12').fields.summary = 'PAY-301 retry backoff';
  for (const k of ['PAY-11', 'PAY-12']) site.issues.get(k).fields.description = adfOf(OLD_DESCRIPTION);
  if (!marker) delete site.projectProps['ouch-demo-complete'];
  site.calls.length = 0;
  return site;
}

test('Load demo data (no Recreate) upgrades an older demo in place, keys unchanged, and a second load writes nothing', async () => {
  const site = await oldDemo();
  const linkTypes = site.projectProps['ouch-demo-complete'].linkTypes;
  const r = await loadDemo({ payload: {}, context: ctx() }, site.jira);
  assert.deepEqual(r, { ok: true, project: 'PAY', existing: 15, created: 0, first: 'PAY-1', last: 'PAY-16', epicenter: 'PAY-12', typoKey: 'PAY-16',
    upgrade: { retitled: ['PAY-12'], described: ['PAY-11', 'PAY-12'], added: ['PAY-16'] }, guard: r.guard });
  const epi = site.issues.get('PAY-12').fields;
  assert.equal(epi.summary, NEW_EPICENTRE);
  assert.equal(textOf(epi.description), 'Demo data for Ouch (fictional). An AI coding agent picked this up to raise payment retries from 3 to 10.');
  const dec = site.issues.get('PAY-11').fields;
  assert.equal(dec.summary, 'Decision: retries max 3', 'the decision keeps its title');
  assert.match(textOf(dec.description), /^Team decision written after INC-212, the March outage\. Payment retries stay at 3, with randomized exponential backoff\. Owner: Budi\./);
  const typo = site.issues.get('PAY-16');
  assert.equal(typo.fields.summary, 'Fix typo in receipt email');
  assert.deepEqual(typo.fields.labels, ['ouch-demo']);
  assert.deepEqual(typo.fields.issuelinks, []);
  assert.deepEqual(typo.properties.ouch, { people: [{ id: 'budi', label: 'Budi', type: 'person' }] });
  assert.deepEqual(site.projectProps['ouch-demo-complete'].keys.typo, 'PAY-16');
  assert.deepEqual(site.projectProps['ouch-demo-complete'].linkTypes, linkTypes, 'the rest of the marker is kept');
  assert.equal(site.issues.size, 15);
  // Nothing else in the demo was touched.
  assert.deepEqual(site.writes().filter((c) => c.startsWith('PUT /rest/api/3/issue/')).sort(),
    ['PUT /rest/api/3/issue/PAY-11', 'PUT /rest/api/3/issue/PAY-12', 'PUT /rest/api/3/issue/PAY-16/properties/ouch'].sort());

  site.calls.length = 0;
  const again = await loadDemo({ payload: {}, context: ctx() }, site.jira);
  assert.deepEqual(again.upgrade, { retitled: [], described: [], added: [] });
  assert.equal(again.typoKey, 'PAY-16');
  assert.deepEqual(site.writes(), [], 'idempotent: the second load writes nothing');
  assert.equal(site.issues.size, 15);
});

test('the upgrade keeps the demo numbers: PAY-12 is still 43 warn for a person and 55 stop for an agent', async () => {
  const { buildGraph, defaultClearance, conduitsFor } = await import('../forge/src/graphSource.js');
  const { assess } = await import('../engine/index.js');
  const site = await oldDemo();
  await loadDemo({ payload: {}, context: ctx() }, site.jira);
  const { graph, incidents } = await buildGraph(site.jira, 'PAY-12');
  const conduits = conduitsFor(graph);
  const h = assess(graph, { epicenters: ['PAY-12'], actor: { kind: 'human' }, maxHops: 4, conduits }, { incidents });
  const a = assess(graph, { epicenters: ['PAY-12'], actor: { kind: 'agent', clearance: defaultClearance('PAY-12') }, maxHops: 4, conduits }, { incidents });
  assert.deepEqual([h.score, h.verdict, a.score, a.verdict, a.breach?.node], [43, 'warn', 55, 'stop', 'PAY-11']);
  const tg = await buildGraph(site.jira, 'PAY-16');
  const t = assess(tg.graph, { epicenters: ['PAY-16'], actor: { kind: 'agent', clearance: defaultClearance('PAY-16') }, maxHops: 4, conduits: conduitsFor(tg.graph) }, { incidents: tg.incidents });
  assert.deepEqual([t.score, t.verdict], [0, 'pass'], 'the added typo item is Go for an agent');
});

test('text someone changed by hand is not overwritten by the upgrade', async () => {
  const site = await oldDemo();
  site.issues.get('PAY-11').fields.description = adfOf('Our own notes on the retry decision.');
  site.issues.get('PAY-12').fields.summary = 'Retry work, renamed by the team';
  const r = await loadDemo({ payload: {}, context: ctx() }, site.jira);
  assert.deepEqual(r.upgrade, { retitled: [], described: ['PAY-12'], added: ['PAY-16'] });
  assert.equal(textOf(site.issues.get('PAY-11').fields.description), 'Our own notes on the retry decision.');
  assert.equal(site.issues.get('PAY-12').fields.summary, 'Retry work, renamed by the team');
});

test('an upgrade that stopped after creating the typo item adopts it next time instead of making a second one', async () => {
  const site = await oldDemo();
  const flaky = async (path, opts = {}) => {
    if (opts.method === 'PUT' && path.endsWith('/properties/ouch-demo-complete')) throw new Error('Jira request failed (500)');
    return site.jira(path, opts);
  };
  const failed = await loadDemo({ payload: {}, context: ctx() }, flaky);
  assert.equal(failed.ok, false);
  assert.equal(site.issues.size, 15, 'the typo item was created');
  const r = await loadDemo({ payload: {}, context: ctx() }, site.jira);
  assert.equal(r.ok, true);
  assert.equal(r.typoKey, 'PAY-16');
  assert.deepEqual(r.upgrade, { retitled: [], described: [], added: [] }, 'already retitled; the typo item adopted, not added');
  assert.equal(site.issues.size, 15);
  assert.equal(site.projectProps['ouch-demo-complete'].keys.typo, 'PAY-16');
});

test('a marker-less demo is recognised by its old or new titles, with or without the typo item, and upgraded', async () => {
  // Old titles, no typo item, no marker (the old seed): adopted and upgraded.
  const old = await oldDemo({ marker: false });
  const r = await loadDemo({ payload: {}, context: ctx() }, old.jira);
  assert.equal(r.ok, true);
  assert.equal(r.epicenter, 'PAY-12');
  assert.equal(r.typoKey, 'PAY-16');
  assert.deepEqual(r.upgrade, { retitled: ['PAY-12'], described: ['PAY-11', 'PAY-12'], added: ['PAY-16'] });
  assert.equal(old.issues.get('PAY-12').fields.summary, NEW_EPICENTRE);
  // New titles, typo item present, no marker: adopted as it is.
  const fresh = fakeJira({ project: 'none' });
  await loadDemo({ payload: {}, context: ctx() }, fresh.jira);
  delete fresh.projectProps['ouch-demo-complete'];
  const r2 = await loadDemo({ payload: {}, context: ctx() }, fresh.jira);
  assert.deepEqual([r2.ok, r2.epicenter, r2.typoKey, r2.upgrade], [true, 'PAY-12', 'PAY-15', { retitled: [], described: [], added: [] }]);
  // A stray extra demo item is still not a complete demo.
  const extra = await oldDemo({ marker: false });
  extra.issues.set('PAY-99', { key: 'PAY-99', fields: { summary: 'Something else', labels: ['ouch-demo'], issuelinks: [] }, properties: {} });
  assert.deepEqual(await loadDemo({ payload: {}, context: ctx() }, extra.jira), { ok: false, error: 'Demo data is incomplete. Tick Recreate and load again.' });
});

test('the upgrade never runs in a PAY project Ouch did not create', async () => {
  const site = fakeJira({ project: 'foreign' });
  const r = await loadDemo({ payload: {}, context: ctx() }, site.jira);
  assert.deepEqual(r, { ok: false, error: NOT_OURS });
  assert.deepEqual(site.writes(), []);
});
