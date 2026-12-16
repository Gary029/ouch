// The "ouchVerdict" issue property the walker writes for JQL and the issue badge (forge/src/verdictProperty.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { verdictWord, nextValue, writeVerdictProperty, readProperty, badgeOf } from '../forge/src/verdictProperty.js';

const NOW = () => new Date('2026-12-17T10:00:00Z');
const LATER = () => new Date('2026-12-17T11:00:00Z');
const quiet = () => {};

/** A mocked requestJira over one item's properties: { status, ok, text(), json() } like a Forge Response. */
function mockJira({ props = {}, failGet = null, failPut = null, throwOn = null } = {}) {
  const calls = [];
  const reply = (status, body) => ({ status, ok: status >= 200 && status < 300, text: async () => (body == null ? '' : JSON.stringify(body)), json: async () => body });
  return {
    calls,
    props,
    async requestJira(path, init = {}) {
      const method = init.method || 'GET';
      calls.push(`${method} ${path}`);
      if (throwOn === method) throw new Error('network down');
      const m = /^\/rest\/api\/3\/issue\/([\w-]+)\/properties\/ouchVerdict$/.exec(path);
      assert.ok(m, `unexpected path ${path}`);
      if (method === 'GET') {
        if (failGet) return reply(failGet, { errorMessages: ['nope'] });
        return m[1] in props ? reply(200, { key: 'ouch', value: props[m[1]] }) : reply(404, { errorMessages: ['not found'] });
      }
      if (method === 'PUT') {
        if (failPut) return reply(failPut, { errorMessages: ['nope'] });
        assert.equal(init.headers['Content-Type'], 'application/json');
        props[m[1]] = JSON.parse(init.body);
        return reply(200, null);
      }
      throw new Error(`unexpected ${method}`);
    },
  };
}

test('engine verdicts map to the words people see', () => {
  assert.equal(verdictWord('pass'), 'go');
  assert.equal(verdictWord('warn'), 'check');
  assert.equal(verdictWord('stop'), 'stop');
  assert.equal(verdictWord('maybe'), null);
  assert.equal(verdictWord(undefined), null);
});

test('a person\'s walk writes verdict and score, with defaults for the agent fields', async () => {
  const site = mockJira();
  const r = await writeVerdictProperty(site, 'PAY-1', { actorKind: 'human', result: { verdict: 'stop', score: 55.4 } }, { now: NOW, log: quiet });
  assert.equal(r.written, true);
  assert.deepEqual(site.props['PAY-1'], { verdict: 'stop', score: 55, agentVerdict: null, agentScore: null, breach: false, decision: null, updatedAt: '2026-12-17T10:00:00.000Z' });
  assert.deepEqual(site.calls, ['GET /rest/api/3/issue/PAY-1/properties/ouchVerdict', 'GET /rest/api/3/issue/PAY-1/properties/ouchVerdict', 'PUT /rest/api/3/issue/PAY-1/properties/ouchVerdict'], 'read, read again just before the write, write');
});

test('merge on write: a walk that lands between the read and the write keeps its fields', async () => {
  const site = mockJira();
  const orig = site.requestJira.bind(site);
  let gets = 0;
  // The agent's walk writes between the person's walk's first read and its write.
  site.requestJira = async (path, init = {}) => {
    if ((init.method || 'GET') === 'GET' && ++gets === 2) {
      site.props['PAY-1'] = { agentVerdict: 'stop', agentScore: 70, breach: true, verdict: 'stop', score: 70, decision: null, updatedAt: '2026-12-17T09:59:00.000Z' };
    }
    return orig(path, init);
  };
  const r = await writeVerdictProperty(site, 'PAY-1', { actorKind: 'human', result: { verdict: 'warn', score: 40 } }, { now: NOW, log: quiet });
  assert.equal(r.written, true);
  assert.deepEqual(site.props['PAY-1'], { verdict: 'check', score: 40, agentVerdict: 'stop', agentScore: 70, breach: true, decision: null, updatedAt: '2026-12-17T10:00:00.000Z' }, 'the agent fields survive the person\'s write');
});

test('the property is advisory: no Ouch check reads it, the badge reads it as the viewer from the context key only', () => {
  const src = (p) => readFileSync(new URL(`../forge/src/${p}`, import.meta.url), 'utf8');
  for (const f of ['validator.js', 'assessment.js', 'panelActions.js', 'graphSource.js', 'lanes.js', 'budget.js', 'delegation.js', 'index.js']) {
    const text = src(f);
    assert.doesNotMatch(text, /readProperty|PROPERTY_KEY|properties\/ouchVerdict/, `${f} must not read the verdict property`);
  }
  assert.match(src('verdictProperty.js'), /ADVISORY ONLY/);
  const badge = src('badge.js');
  assert.match(badge, /api\.asUser\(\)\.requestJira/);
  assert.doesNotMatch(badge, /asApp/);
  assert.doesNotMatch(badge, /payload\?\.issueKey/);
});

test('the same verdict again writes nothing (no trigger churn)', async () => {
  const site = mockJira();
  const walk = { actorKind: 'human', result: { verdict: 'warn', score: 43 } };
  await writeVerdictProperty(site, 'PAY-1', walk, { now: NOW, log: quiet });
  site.calls.length = 0;
  const r = await writeVerdictProperty(site, 'PAY-1', walk, { now: LATER, log: quiet });
  assert.equal(r.written, false);
  assert.deepEqual(site.calls, ['GET /rest/api/3/issue/PAY-1/properties/ouchVerdict']);
  assert.equal(site.props['PAY-1'].updatedAt, '2026-12-17T10:00:00.000Z');
  // A changed score is a change.
  const moved = await writeVerdictProperty(site, 'PAY-1', { actorKind: 'human', result: { verdict: 'warn', score: 44 } }, { now: LATER, log: quiet });
  assert.equal(moved.written, true);
  assert.equal(site.props['PAY-1'].updatedAt, '2026-12-17T11:00:00.000Z');
});

test('the graph conventions in the same property are kept', async () => {
  const site = mockJira({ props: { 'PAY-2': { builtOn: { key: 'PAY-9', version: 2 }, delegatedFrom: 'PAY-1' } } });
  await writeVerdictProperty(site, 'PAY-2', { actorKind: 'human', result: { verdict: 'pass', score: 3 } }, { now: NOW, log: quiet });
  assert.deepEqual(site.props['PAY-2'].builtOn, { key: 'PAY-9', version: 2 });
  assert.equal(site.props['PAY-2'].delegatedFrom, 'PAY-1');
  assert.equal(site.props['PAY-2'].verdict, 'go');
});

test('an agent\'s walk fills the agent fields and leaves the person\'s verdict', () => {
  const prev = { verdict: 'check', score: 40, agentVerdict: null, agentScore: null, breach: false, decision: null, updatedAt: 'x' };
  const { changed, value } = nextValue(prev, { actorKind: 'agent', result: { verdict: 'stop', score: 70, breach: true } }, NOW);
  assert.equal(changed, true);
  assert.deepEqual({ ...value, updatedAt: undefined }, { verdict: 'check', score: 40, agentVerdict: 'stop', agentScore: 70, breach: true, decision: null, updatedAt: undefined });
  // First walk is an agent's: the headline verdict is the agent's until a person's walk.
  const first = nextValue({}, { actorKind: 'agent', result: { verdict: 'warn', score: 30 } }, NOW).value;
  assert.equal(first.verdict, 'check');
  assert.equal(first.agentVerdict, 'check');
});

test('decision: approved while an approval is in force, paused for a paused agent, cleared when the agent leaves', () => {
  const base = { verdict: 'check', score: 40, agentVerdict: 'stop', agentScore: 70, breach: false, decision: null, updatedAt: 'x' };
  assert.equal(nextValue(base, { actorKind: 'human', result: { verdict: 'warn', score: 40 }, approved: true }, NOW).value.decision, 'approved');
  const approved = { ...base, decision: 'approved' };
  assert.equal(nextValue(approved, { actorKind: 'human', result: { verdict: 'warn', score: 40 } }, NOW).value.decision, 'approved', 'unreadable approvals keep it');
  assert.equal(nextValue(approved, { actorKind: 'human', result: { verdict: 'warn', score: 40 }, approved: false }, NOW).value.decision, null);
  assert.equal(nextValue(base, { actorKind: 'agent', result: { verdict: 'stop', score: 70, paused: true }, approved: false }, NOW).value.decision, 'paused');
  const gone = nextValue({ ...base, decision: 'paused' }, { actorKind: 'human', result: { verdict: 'warn', score: 40 }, agentAssigned: false }, NOW).value;
  assert.deepEqual([gone.agentVerdict, gone.agentScore, gone.breach, gone.decision], [null, null, false, null]);
  const kept = nextValue(base, { actorKind: 'human', result: { verdict: 'warn', score: 40 } }, NOW).value;
  assert.equal(kept.agentVerdict, 'stop', 'an unknown assignee keeps the agent fields');
});

test('failures never throw: a refused read, a refused write, a thrown request, no verdict', async () => {
  const logs = [];
  const log = (...a) => logs.push(a.join(' '));
  for (const site of [mockJira({ failGet: 403 }), mockJira({ failPut: 409 }), mockJira({ throwOn: 'GET' }), mockJira({ throwOn: 'PUT' })]) {
    const r = await writeVerdictProperty(site, 'PAY-1', { actorKind: 'human', result: { verdict: 'stop', score: 60 } }, { now: NOW, log });
    assert.equal(r.written, false);
    assert.ok(r.error);
  }
  assert.equal(logs.length, 4);
  const none = mockJira();
  assert.deepEqual(await writeVerdictProperty(none, 'PAY-1', { actorKind: 'human', result: {} }, { log }), { written: false, error: 'no verdict' });
  assert.equal(none.calls.length, 0);
  assert.deepEqual(await writeVerdictProperty(none, 'PAY-1', undefined, { log }), { written: false, error: 'no verdict' });
});

test('a property that is not an object reads as empty', async () => {
  assert.deepEqual(await readProperty(mockJira({ props: { 'PAY-1': [1, 2] } }), 'PAY-1'), {});
  assert.deepEqual(await readProperty(mockJira({ props: { 'PAY-1': 'stop' } }), 'PAY-1'), {});
  assert.deepEqual(await readProperty(mockJira(), 'PAY-1'), {});
  await assert.rejects(readProperty(mockJira({ failGet: 500 }), 'PAY-1'));
});

test('badge shows the worse of the person\'s and the agent\'s verdict', () => {
  assert.equal(badgeOf(undefined), null);
  assert.equal(badgeOf({ builtOn: {} }), null);
  assert.deepEqual(badgeOf({ verdict: 'stop', score: 55 }), { label: 'Stop 55', lozenge: 'removed', verdict: 'stop', score: 55, agent: false });
  assert.equal(badgeOf({ verdict: 'check', score: 43 }).label, 'Check 43');
  assert.equal(badgeOf({ verdict: 'go', score: 4 }).label, 'Go');
  assert.equal(badgeOf({ verdict: 'go', score: 4 }).lozenge, 'success');
  const agent = badgeOf({ verdict: 'check', score: 40, agentVerdict: 'stop', agentScore: 70 });
  assert.deepEqual([agent.label, agent.agent], ['Stop 70', true]);
  assert.equal(badgeOf({ verdict: 'stop', score: 70, agentVerdict: 'stop', agentScore: 60, decision: 'approved' }).label, 'Stop 70 · approved');
});

test('manifest guards still hold for the badge resource: no external fetch in its source', () => {
  const src = readFileSync(new URL('../forge/static/badge/src/main.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\bfetch\(/);
  assert.doesNotMatch(src, /https?:\/\//);
});
