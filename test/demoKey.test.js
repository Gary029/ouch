// The panel's "See Ouch on the demo item": assess answers demoKey, the demo epicentre's key, read from the marker the
// demo loader writes. Never fails assess, and is cached per account.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeJira } from './fakeJira.js';
import { loadDemo, ADMIN_MODULE } from '../forge/src/admin.js';
import { demoKeyReader, DEMO_DONE_PROP } from '../forge/src/demoKey.js';

test('demoKey: null before the demo is loaded, the epicentre (the key admin reports) after', async () => {
  const site = fakeJira({ project: 'none' });
  assert.equal(await demoKeyReader(site.jira)('acc-1'), null);
  const r = await loadDemo({ payload: {}, context: { moduleKey: ADMIN_MODULE, accountId: 'acc-123' } }, site.jira);
  assert.equal(r.ok, true);
  assert.ok(r.epicenter, 'loadDemo reports the epicentre');
  const reads = [];
  const jira = (p, o) => { reads.push(p); return site.jira(p, o); };
  const demoKey = demoKeyReader(jira);
  assert.equal(await demoKey('acc-1'), r.epicenter);
  assert.deepEqual(reads, [`/rest/api/3/project/PAY/properties/${DEMO_DONE_PROP}`]);
});

test('demoKey: never throws; errors, bad values and a project the user cannot see give null', async () => {
  const logs = [];
  for (const [jira, logged] of [
    [async () => { throw new Error('Jira request failed (404)'); }, false],
    [async () => { throw new Error('Jira request failed (500)'); }, true],
    [() => { throw new Error('sync boom'); }, true],
    [async () => ({ value: { keys: { pay301: '<img src=x>' } } }), false],
    [async () => ({ value: { keys: { pay301: 12 } } }), false],
    [async () => ({ value: null }), false],
    [async () => null, false],
  ]) {
    logs.length = 0;
    assert.equal(await demoKeyReader(jira, { log: (m) => logs.push(m) })('acc'), null);
    assert.equal(logs.length > 0, logged);
  }
});

test('demoKey: cached per account for the TTL, never shared between people, and concurrent calls share one read', async () => {
  let t = 0;
  const seen = [];
  const jira = async () => { seen.push(1); return { value: { keys: { pay301: 'PAY-12' } } }; };
  const demoKey = demoKeyReader(jira, { now: () => t, ttlMs: 1000, max: 2 });
  assert.deepEqual(await Promise.all([demoKey('a'), demoKey('a'), demoKey('a')]), ['PAY-12', 'PAY-12', 'PAY-12']);
  assert.equal(seen.length, 1);
  await demoKey('b');
  assert.equal(seen.length, 2, 'another person reads for themselves');
  t = 999; await demoKey('a');
  assert.equal(seen.length, 2);
  t = 1000; await demoKey('a');
  assert.equal(seen.length, 3, 'read again after the TTL');
  await demoKey('c'); // over max: the oldest entry goes
  assert.equal(seen.length, 4);
});

test('assess answers demoKey without letting it fail or hold up the check', () => {
  const index = readFileSync(new URL('../forge/src/index.js', import.meta.url), 'utf8');
  const assess = index.slice(index.indexOf("resolver.define('assess'"), index.indexOf("resolver.define('askReview'"));
  assert.match(assess, /const demoKeyP = demoKeyOrNull\(context\.accountId\);/);
  assert.match(assess, /demoKey: await demoKeyP,/);
  assert.match(index, /const demoKeyFor = demoKeyReader\(asUser,/);
  assert.match(index, /demoKeyFor\(accountId\)\.catch\(\(\) => null\)/);
  assert.match(index, /setTimeout\(\(\) => resolve\(null\), DEMO_KEY_WAIT_MS\)/);
});
