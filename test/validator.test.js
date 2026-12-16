// The Jira workflow validator (upgrade 3: real blocking). Runs forge/src/validator.js, the code the Forge
// handler runs, on the seeded demo in test/fakeJira.js, with the Forge SQL cache replaced by an in-memory one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeJira } from './fakeJira.js';
import { seedDemo } from '../forge/src/seed.js';
import { validateTransition, lastLabelAdd, parseJiraTime, OVERRIDE_LABEL, FRESH_MS } from '../forge/src/validator.js';

const BOT = { accountId: '557058:0d1e2f3a-aaaa-bbbb-cccc-1234567890ab', displayName: 'Coding agent', accountType: 'app' };
const PERSON = { accountId: '712020:11111111-2222-3333-4444-555555555555', displayName: 'Dewi', accountType: 'atlassian' };
const OTHER_APP = { accountId: '557058:ffffffff-0000-0000-0000-000000000000', displayName: 'Automation', accountType: 'app' };
const T0 = Date.parse('2026-12-16T03:00:00.000Z');

/** The seeded fake plus what the validator reads that seed.js never writes: `updated` and the changelog. */
async function site() {
  const f = fakeJira({});
  await seedDemo(f.jira, {});
  f.calls.length = 0; // count only what the validator does
  f.jqls.length = 0;
  const changelog = new Map();
  for (const i of f.issues.values()) i.fields.updated = '2026-12-16T09:00:00.000+0700'; // T0 - 1 h
  const jira = async (path, opts = {}) => {
    const m = /^\/rest\/api\/3\/issue\/([\w-]+)\/changelog\?startAt=(\d+)&maxResults=(\d+)$/.exec(path);
    if (m && (opts.method ?? 'GET') === 'GET') {
      f.calls.push(`GET /rest/api/3/issue/${m[1]}/changelog`);
      if (!f.issues.has(m[1])) throw new Error('Jira request failed (404)');
      const all = changelog.get(m[1]) || [];
      const start = Number(m[2]);
      const values = all.slice(start, start + Number(m[3]));
      return { startAt: start, maxResults: Number(m[3]), total: all.length, isLast: start + values.length >= all.length, values };
    }
    return f.jira(path, opts);
  };
  const addLabel = (key, label, author) => {
    const fields = f.issues.get(key).fields;
    const from = fields.labels.join(' ');
    fields.labels = [...fields.labels, label];
    const list = changelog.get(key) || [];
    list.push({ id: String(list.length + 1), author, created: '2026-12-16T09:30:00.000+0700', items: [{ field: 'labels', fieldtype: 'jira', fromString: from, toString: fields.labels.join(' ') }] });
    changelog.set(key, list);
  };
  const noise = (key, n, author) => {
    const list = changelog.get(key) || [];
    for (let i = 0; i < n; i++) list.push({ id: String(list.length + 1), author, items: [{ field: 'summary', fromString: 'a', toString: 'b' }] });
    changelog.set(key, list);
  };
  return { ...f, jira, addLabel, noise };
}

/** In-memory stand-ins for the Forge SQL tables. */
function store({ now = () => T0 } = {}) {
  const verdicts = [];
  const decisions = [];
  return {
    verdicts, decisions,
    deps: {
      now,
      cachedVerdict: async ({ issueKey, accountId }) => verdicts.filter((v) => v.issueKey === issueKey && v.accountId === accountId).sort((a, b) => b.atMs - a.atMs)[0] ?? null,
      saveVerdict: async (v) => { verdicts.push(v); },
      recordDecision: async (d) => { decisions.push(d); },
      log: () => {},
    },
  };
}

const run = (f, s, key, extra = {}) => validateTransition({ issue: { key, id: '1' }, transition: { from: { id: '1' }, to: { id: '31' } }, user: { accountId: BOT.accountId } }, f.jira, { ...s.deps, ...extra });
const walked = (f) => f.calls.some((c) => c === 'POST /rest/api/3/search/jql');

test('a work item assigned to a person always passes, even with a stop-level graph', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-12', PERSON);
  const r = await run(f, s, 'PAY-12');
  assert.equal(r.result, true);
  assert.equal(r.decision, 'allowed');
  assert.equal(r.source, 'human');
  assert.equal(walked(f), false, 'no graph walk for a person');
  f.setAssignee('PAY-13', null);
  assert.equal((await run(f, s, 'PAY-13')).result, true, 'unassigned passes too');
  assert.deepEqual(s.decisions.map((d) => d.decision), ['allowed', 'allowed']);
});

test('an agent item with a stop verdict is blocked, and the message names the path', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-12', BOT);
  const r = await run(f, s, 'PAY-12');
  assert.equal(r.result, false);
  assert.equal(r.decision, 'blocked');
  assert.equal(r.source, 'computed');
  assert.equal(r.errorMessage, 'Ouch stopped this: PAY-12 → PAY-11 Decision: retries max 3 (a decision outside the agent\'s clearance). A person can review and add the label ouch-approved to let it through. Hand it to Budi.');
  assert.deepEqual(s.decisions, [{ transitionTo: '31', issueKey: 'PAY-12', accountId: BOT.accountId, verdict: 'stop', score: 55, decision: 'blocked', source: 'computed', message: r.errorMessage }]);
  assert.equal(s.verdicts.length, 1, 'the computed verdict is cached for a retry');
  assert.match(f.jqls.at(-1), new RegExp(`^assignee = "${BOT.accountId}"`), 'clearance anchored on the agent’s own assignments');
});

test('the message carries nothing from outside the blocking path', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-12', BOT);
  f.setAssignee('PAY-13', BOT); // another assignment of the agent: an anchor, not on the path
  const r = await run(f, s, 'PAY-12');
  const onPath = new Set(['PAY-12', 'PAY-11']);
  for (const [k, i] of f.issues) {
    if (onPath.has(k)) continue;
    assert.equal(r.errorMessage.includes(`${k} `) || r.errorMessage.includes(`${k})`), false, `${k} not in the message`);
    assert.equal(r.errorMessage.includes(i.fields.summary), false, `summary of ${k} not in the message`);
  }
  assert.equal(r.errorMessage.includes(f.issues.get('PAY-12').fields.summary), false, 'only the end of the path carries a summary');
  assert.equal(r.errorMessage.includes(BOT.displayName), false);
  assert.equal(r.errorMessage.includes(BOT.accountId), false);
});

test('an agent item with a pass verdict is allowed', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-6', BOT);
  const r = await run(f, s, 'PAY-6');
  assert.equal(r.result, true);
  assert.equal(r.verdict, 'pass');
  assert.equal(r.errorMessage, undefined);
  assert.equal(s.decisions[0].decision, 'allowed');
});

test('an agent item with a fresh warn verdict is allowed without walking the graph', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-12', BOT);
  s.verdicts.push({ issueKey: 'PAY-12', accountId: BOT.accountId, verdict: 'warn', score: 40, reason: null, atMs: T0 - 60_000 });
  const r = await run(f, s, 'PAY-12');
  assert.equal(r.result, true);
  assert.equal(r.source, 'cache');
  assert.equal(r.verdict, 'warn');
  assert.equal(walked(f), false);
});

test('a fresh cached stop blocks without walking, with the recorded reason', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-12', BOT);
  s.verdicts.push({ issueKey: 'PAY-12', accountId: BOT.accountId, verdict: 'stop', score: 55, reason: 'PAY-12 → PAY-11 Decision: retries max 3 (a decision outside the agent\'s clearance)', atMs: T0 - 60_000 });
  const before = f.calls.length;
  const r = await run(f, s, 'PAY-12');
  assert.equal(r.result, false);
  assert.equal(r.source, 'cache');
  assert.match(r.errorMessage, /^Ouch stopped this: PAY-12 → PAY-11 Decision: retries max 3/);
  assert.deepEqual(f.calls.slice(before), ['GET /rest/api/3/issue/PAY-12'], 'one issue read, nothing else');
});

test('a cached verdict is not reused when it is old, belongs to another agent, or the item changed since', async () => {
  const f = await site();
  f.setAssignee('PAY-12', BOT);
  const cachedPass = (over) => ({ issueKey: 'PAY-12', accountId: BOT.accountId, verdict: 'pass', score: 0, reason: null, atMs: T0 - 60_000, ...over });
  for (const [name, row] of [
    ['too old', cachedPass({ atMs: T0 - FRESH_MS - 1 })],
    ['other agent', cachedPass({ accountId: OTHER_APP.accountId })],
    ['item updated after it', cachedPass({ atMs: parseJiraTime(f.issues.get('PAY-12').fields.updated) - 1 })],
  ]) {
    const s = store();
    s.verdicts.push(row);
    const r = await run(f, s, 'PAY-12');
    assert.equal(r.source, 'computed', name);
    assert.equal(r.result, false, `${name}: the real verdict (stop) applies`);
  }
});

test('override: ouch-approved added by a person lets the agent item through', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-12', BOT);
  f.noise('PAY-12', 3, PERSON);
  f.addLabel('PAY-12', OVERRIDE_LABEL, PERSON);
  const r = await run(f, s, 'PAY-12');
  assert.equal(r.result, true);
  assert.equal(r.decision, 'overridden');
  assert.equal(walked(f), false);
  assert.equal(s.decisions[0].decision, 'overridden');
});

test('override: the label added by an app account (the agent or another app) does not count', async () => {
  for (const author of [BOT, OTHER_APP]) {
    const f = await site();
    const s = store();
    f.setAssignee('PAY-12', BOT);
    f.addLabel('PAY-12', OVERRIDE_LABEL, author);
    const r = await run(f, s, 'PAY-12');
    assert.equal(r.result, false, author.displayName);
    assert.equal(r.decision, 'blocked');
    assert.match(r.errorMessage, /the ouch-approved label on it was not added by a person, so it does not count/);
  }
});

test('override: only the most recent add counts, and it is found past the first changelog page', async () => {
  const f = await site();
  f.setAssignee('PAY-12', BOT);
  f.addLabel('PAY-12', OVERRIDE_LABEL, PERSON);
  // removed by someone, then re-added by the agent, after 150 other changes
  const fields = f.issues.get('PAY-12').fields;
  fields.labels = fields.labels.filter((l) => l !== OVERRIDE_LABEL);
  f.noise('PAY-12', 150, PERSON);
  f.addLabel('PAY-12', OVERRIDE_LABEL, BOT);
  assert.equal((await lastLabelAdd(f.jira, 'PAY-12')).accountType, 'app');
  assert.equal((await run(f, store(), 'PAY-12')).result, false);
});

test('override: a label with no recorded add (set at creation) does not count', async () => {
  const f = await site();
  f.setAssignee('PAY-12', BOT);
  f.issues.get('PAY-12').fields.labels.push(OVERRIDE_LABEL);
  assert.equal(await lastLabelAdd(f.jira, 'PAY-12'), null);
  assert.equal((await run(f, store(), 'PAY-12')).result, false);
});

test('a failing assessment blocks the agent item and says why and how to override', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-12', BOT);
  const logs = [];
  const broken = async (path, opts) => {
    if (path.startsWith('/rest/api/3/search/jql')) return f.jira(path, opts);
    if (/\/issue\/PAY-12\?fields=summary,/.test(path)) throw new Error('Jira request failed (500)');
    return f.jira(path, opts);
  };
  const r = await validateTransition({ issue: { key: 'PAY-12' }, transition: { to: { id: '31' } } }, broken, { ...s.deps, log: (m) => logs.push(m) });
  assert.equal(r.result, false);
  assert.equal(r.source, 'error');
  assert.equal(r.errorMessage, 'Ouch couldn\'t check this change (the check failed), so an AI agent\'s work item is held. A person can review and add the label ouch-approved to let it through.');
  assert.ok(logs.some((l) => /assessment of PAY-12 failed: Ouch cannot open PAY-12/.test(l)), 'the detail is logged, not shown');
  assert.equal(s.decisions[0].source, 'error');
});

test('a slow assessment times out and blocks the agent item', async () => {
  const f = await site();
  const s = store();
  f.setAssignee('PAY-12', BOT);
  const slow = async (path, opts) => {
    if (path.includes('/search/jql')) await new Promise((r) => setTimeout(r, 200));
    return f.jira(path, opts);
  };
  const r = await validateTransition({ issue: { key: 'PAY-12' } }, slow, { ...s.deps, timeoutMs: 20 });
  assert.equal(r.result, false);
  assert.equal(r.source, 'timeout');
  assert.match(r.errorMessage, /^Ouch couldn't check this change \(the check took longer than 0 s\)/);
});

test('a work item that cannot be found or has no key is let through (Ouch cannot tell an agent holds it)', async () => {
  const f = await site();
  const s = store();
  const gone = await run(f, s, 'PAY-999');
  assert.equal(gone.result, true);
  assert.equal(gone.source, 'not-found');
  const created = await validateTransition({ issue: { id: '10001' }, transition: { to: { id: '1' } } }, f.jira, s.deps);
  assert.equal(created.result, true);
  assert.equal(created.source, 'no-key');
  const injected = await validateTransition({ issue: { key: 'PAY-1?fields=x' } }, f.jira, s.deps);
  assert.equal(injected.source, 'no-key', 'a malformed key is never put in a URL');
  assert.deepEqual(s.decisions.map((d) => d.decision), ['allowed', 'allowed', 'allowed']);
});

test('a broken decision store never changes the outcome', async () => {
  const f = await site();
  f.setAssignee('PAY-12', BOT);
  const fail = async () => { throw new Error('sql down'); };
  const r = await run(f, store(), 'PAY-12', { cachedVerdict: fail, saveVerdict: fail, recordDecision: fail });
  assert.equal(r.result, false);
  assert.equal(r.source, 'computed');
});

test('Jira time stamps with +0700 offsets parse', () => {
  assert.equal(parseJiraTime('2026-12-16T10:00:00.000+0700'), Date.parse('2026-12-16T03:00:00.000Z'));
  assert.ok(Number.isNaN(parseJiraTime(undefined)));
});
