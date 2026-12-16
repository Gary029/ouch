// The admin page that loads the demo data, and the manifest guards that keep Ouch eligible for Runs on Atlassian.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeJira } from './fakeJira.js';
import { loadDemo, ADMIN_MODULE } from '../forge/src/admin.js';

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
  assert.deepEqual(r, { ok: true, project: 'PAY', created: 14, first: 'PAY-1', last: 'PAY-14', epicenter: 'PAY-12' });
  assert.equal(site.created.length, 1);
  assert.equal(site.created[0].key, 'PAY');
  assert.equal(site.created[0].leadAccountId, 'acc-123');
  assert.deepEqual(site.projectProps['ouch-demo'], { createdBy: 'ouch' });
  assert.equal(Object.keys(site.projectProps['ouch-demo-complete'].keys).length, 14);
  assert.equal(site.issues.size, 14);
});

test('loadDemo is idempotent, and reset deletes by the stored keys and recreates', async () => {
  const site = fakeJira({ project: 'none' });
  await loadDemo({ payload: {}, context: ctx() }, site.jira);
  const again = await loadDemo({ payload: {}, context: ctx() }, site.jira);
  assert.deepEqual(again, { ok: true, project: 'PAY', existing: 14, created: 0, first: 'PAY-1', last: 'PAY-14', epicenter: 'PAY-12' });
  site.calls.length = 0;
  const reset = await loadDemo({ payload: { reset: true }, context: ctx() }, site.jira);
  assert.equal(reset.created, 14);
  assert.equal(reset.first, 'PAY-15');
  assert.equal(reset.epicenter, 'PAY-26');
  assert.equal(site.issues.size, 14);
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
  assert.equal(fixed.created, 14);
  assert.equal(site.issues.size, 14);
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
  assert.equal(r.created, 14);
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

test('Jira calls retry 429 and 503 up to 3 times, honouring Retry-After with a 2 s cap', async () => {
  const { withRetry } = await import('../forge/src/retry.js');
  const res = (status, after) => ({ status, headers: { get: (h) => (h === 'Retry-After' ? after ?? null : null) } });
  const waits = [];
  const wait = async (ms) => { waits.push(ms); };
  const seq = [res(429, '1'), res(503, '30'), res(429), res(200)];
  const out = await withRetry(async () => seq.shift(), { wait });
  assert.equal(out.status, 200);
  assert.deepEqual(waits, [1000, 2000, 1000]);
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
  assert.equal(r.created, 14);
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
  assert.equal(site.issues.size, 14);
  assert.deepEqual(site.writes().slice(before), ['PUT /rest/api/3/project/PAY/properties/ouch-demo-complete']);
  assert.ok(site.projectProps['ouch-demo-complete'].keys);
});
