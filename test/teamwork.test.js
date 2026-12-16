// Teamwork Graph enrichment of the handoff (forge/src/teamwork.js) with a mocked requestTeamworkGraph, on the
// seeded demo. The fallback (Jira's own pick) must hold on errors, HTTP-200 GraphQL errors, timeouts and no rows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeJira } from './fakeJira.js';
import { seedDemo } from '../forge/src/seed.js';
import { runAssessment, summary, resolveActor } from '../forge/src/assessment.js';
import { reviewerOf } from '../forge/src/handoff.js';
import { teamworkPick, applyPick, candidates, issueIdOf, userAri, TWG_TIMEOUT_MS, TWG_MAX_PEOPLE, RECENT_WORK_QUERY, USER_TEAMS_QUERY, resolveReviewer, pickCache, reachHash, clearPickMemory, PICK_TTL_MS, REVIEWER_PICKS_MIGRATION } from '../forge/src/teamwork.js';
import { askReview, PANEL_MODULE } from '../forge/src/panelActions.js';

const DEWI = { accountId: '712020:dewi', displayName: 'Dewi', accountType: 'atlassian' };
const RAKA = { accountId: '712020:raka', displayName: 'Raka', accountType: 'atlassian' };
const CLOUD = 'c0ffee00-0000-0000-0000-000000000000';
const workAri = (id) => `ari:cloud:jira:${CLOUD}:issue/${id}`;

/** Demo site where Dewi is assigned PAY-12 (the item checked) and Raka is assigned Checkout (PAY-4). */
async function checked(verdictOf = 'agent') {
  const f = fakeJira();
  await seedDemo(f.jira, {});
  f.setAssignee('PAY-12', DEWI);
  f.setAssignee('PAY-4', RAKA);
  const actor = resolveActor({ via: 'panel', actorKind: verdictOf });
  const clearance = verdictOf === 'agent' ? { anchors: ['PAY-12'], reach: 1, guardHops: 2, denyTypes: ['decision', 'customer', 'incident', 'goal'] } : null;
  const out = await runAssessment(f.jira, 'PAY-12', { actor, clearance });
  return { f, out, id: (key) => f.issues.get(key).id };
}

/** A mock of requestTeamworkGraph: recent work and teams per account id; records every call. */
function mockTwg({ recent = {}, teams = {}, errors = null, hang = false } = {}) {
  const calls = [];
  const twg = async (query, variables, op) => {
    calls.push({ op, variables, query });
    if (hang) return new Promise(() => {});
    if (errors) return { data: null, errors };
    const who = String(variables.userId).replace('ari:cloud:identity::user/', '');
    if (op === 'ouch_recentWork') {
      return { data: { atlassianUserWorkItems: { edges: (recent[who] || []).map((id) => ({ node: { __typename: 'JiraWorkItem', id: workAri(id) } })) } } };
    }
    if (op === 'ouch_userTeams') {
      return { data: { atlassianUserInTeams: { edges: (teams[who] || []).map((name, i) => ({ node: { __typename: 'AtlassianTeam', id: `ari:cloud:identity::team/${i}`, displayName: name } })) } } };
    }
    throw new Error(`unexpected ${op}`);
  };
  return { twg, calls };
}

test('ARIs: a user ARI from an account id, the issue id from a work item ARI', () => {
  assert.equal(userAri('712020:abc'), 'ari:cloud:identity::user/712020:abc');
  assert.equal(issueIdOf(workAri(10003)), '10003');
  assert.equal(issueIdOf('ari:cloud:confluence:x:page/1'), null);
  assert.match(RECENT_WORK_QUERY, /^query ouch_recentWork\(/);
  assert.match(USER_TEAMS_QUERY, /^query ouch_userTeams\(/);
  assert.equal(TWG_TIMEOUT_MS, 2000);
});

test('the person who recently worked on the most reached items is picked, with their teams, and replaces the Jira pick', async () => {
  const { out, id } = await checked('agent');
  assert.equal(out.result.verdict, 'stop');
  const jiraPick = reviewerOf(out);
  // Raka worked on Checkout (PAY-4) and Payments API (PAY-3), both reached; Dewi only on her own PAY-12.
  const { twg, calls } = mockTwg({
    recent: { [RAKA.accountId]: [id('PAY-4'), id('PAY-3'), '99999'], [DEWI.accountId]: [id('PAY-12')] },
    teams: { [RAKA.accountId]: ['Payments team'] },
  });
  const pick = await teamworkPick({ twg, graph: out.graph, result: out.result, issueKey: 'PAY-12', jiraPick });
  assert.equal(pick.source, 'teamwork-graph');
  assert.deepEqual(pick.person, { id: `user:${RAKA.accountId}`, label: 'Raka', accountId: RAKA.accountId, recentItems: ['PAY-3', 'PAY-4'], teams: ['Payments team'] });
  // Every call is a curated query, with the user's ARI and the documented operation names.
  assert.deepEqual(calls.map((c) => c.op).sort(), ['ouch_recentWork', 'ouch_recentWork', 'ouch_userTeams']);
  assert.ok(calls.every((c) => c.variables.userId.startsWith('ari:cloud:identity::user/')));
  const s = applyPick(summary(out), pick);
  assert.equal(s.handTo, 'Raka');
  assert.equal(s.handoff.person.accountId, RAKA.accountId);
  assert.match(s.handoff.why, /^Raka \(Payments team\) worked on PAY-3, PAY-4 in the last 30 days, according to Teamwork Graph\./);
  assert.equal(s.teamwork.source, 'teamwork-graph');
});

test('with no recent work but a team, the Jira pick stays and gains its team', async () => {
  const { out } = await checked('agent');
  // As if Jira's rule had picked Raka (on the demo it picks a demo person, who has no account to ask about).
  const jiraPick = { id: `user:${RAKA.accountId}`, label: 'Raka', accountId: RAKA.accountId };
  const { twg } = mockTwg({ teams: { [jiraPick.accountId]: ['Checkout squad'] } });
  const pick = await teamworkPick({ twg, graph: out.graph, result: out.result, issueKey: 'PAY-12', jiraPick });
  assert.equal(pick.source, 'teamwork-graph');
  assert.equal(pick.person.id, jiraPick.id);
  assert.deepEqual(pick.person.teams, ['Checkout squad']);
  assert.match(applyPick(summary(out), pick).handoff.why, /knows what this change reaches best, according to Teamwork Graph/);
});

test('fallback to the Jira pick: GraphQL errors with HTTP 200, a thrown request, no rows (declined scope), a timeout', async () => {
  const { out } = await checked('agent');
  const jiraPick = reviewerOf(out);
  const before = summary(out);
  const cases = {
    errors: mockTwg({ errors: [{ message: 'DataFetchingException: bad operation name' }] }).twg,
    thrown: async () => { throw new Error('Teamwork Graph request failed (403)'); },
    empty: mockTwg({}).twg,
  };
  for (const [name, twg] of Object.entries(cases)) {
    const pick = await teamworkPick({ twg, graph: out.graph, result: out.result, issueKey: 'PAY-12', jiraPick });
    assert.equal(pick.source, 'jira', name);
    assert.equal(pick.person.id, jiraPick.id, name);
    const s = applyPick(before, pick);
    assert.equal(s.handTo, before.handTo, name);
    assert.deepEqual(s.handoff, before.handoff, `${name}: the handoff is unchanged`);
    assert.equal(s.teamwork.source, 'jira');
  }
  const t0 = Date.now();
  const slow = await teamworkPick({ twg: mockTwg({ hang: true }).twg, graph: out.graph, result: out.result, issueKey: 'PAY-12', jiraPick, timeoutMs: 50 });
  assert.equal(slow.source, 'jira');
  assert.match(slow.note, /no answer within 50 ms/);
  assert.ok(Date.now() - t0 < 1000);
});

test('no Teamwork Graph calls without real Jira users nearby (demo people only) or without a client', async () => {
  const f = fakeJira();
  await seedDemo(f.jira, {});
  const out = await runAssessment(f.jira, 'PAY-12', { actor: resolveActor({ via: 'panel', actorKind: 'human' }) });
  const { twg, calls } = mockTwg({});
  const pick = await teamworkPick({ twg, graph: out.graph, result: out.result, issueKey: 'PAY-12', jiraPick: reviewerOf(out) });
  assert.equal(pick.source, 'jira');
  assert.equal(calls.length, 0);
  assert.equal((await teamworkPick({ twg: undefined, graph: out.graph, result: out.result, issueKey: 'PAY-12', jiraPick: null })).source, 'jira');
});

test('at most TWG_MAX_PEOPLE people are asked about, the Jira pick first, agents never', async () => {
  const f = fakeJira();
  await seedDemo(f.jira, {});
  for (let i = 1; i <= 8; i++) f.setAssignee(`PAY-${i}`, { accountId: `712020:p${i}`, displayName: `P${i}`, accountType: 'atlassian' });
  f.setAssignee('PAY-9', { accountId: '557058:bot', displayName: 'Bot', accountType: 'app' });
  const out = await runAssessment(f.jira, 'PAY-12', { actor: resolveActor({ via: 'panel', actorKind: 'human' }) });
  const jiraPick = reviewerOf(out);
  const people = candidates(out.graph, out.result, jiraPick);
  assert.equal(people.length, TWG_MAX_PEOPLE);
  if (jiraPick?.accountId) assert.equal(people[0].id, jiraPick.id);
  assert.ok(people.every((p) => p.accountId !== '557058:bot'));
});

// ---------- one reviewer per item (resolveReviewer): no flips between runs, views, or the button and the comment ----------

/** An in-memory stand-in for the Forge SQL reviewer_picks table. */
function memStore({ failGet = false } = {}) {
  const rows = new Map();
  return {
    rows,
    async get(k, h) { if (failGet) throw new Error('sql down'); return rows.get(`${k}|${h}`) ?? null; },
    async put(k, h, v) { rows.set(`${k}|${h}`, structuredClone(v)); },
  };
}
const answering = (id) => mockTwg({ recent: { [RAKA.accountId]: [id('PAY-4'), id('PAY-3')], [DEWI.accountId]: [id('PAY-12')] }, teams: { [RAKA.accountId]: ['Payments team'] } });
const resolve = (out, twg, cache, timeoutMs = 50) => resolveReviewer({ twg, cache, graph: out.graph, result: out.result, extras: out.extras, issueKey: 'PAY-12', timeoutMs });

test('reviewer picks: the cache table is a migration of its own, keyed by item and reached set', () => {
  assert.equal(REVIEWER_PICKS_MIGRATION[0], 'v027_reviewer_picks');
  assert.match(REVIEWER_PICKS_MIGRATION[1], /PRIMARY KEY \(issue_key, reach_hash\)/);
  assert.equal(PICK_TTL_MS, 60 * 60 * 1000);
});

test('the reviewer is the same in the person view and the agent view (it never depends on the actor)', async () => {
  clearPickMemory();
  const human = await checked('human');
  const agent = await checked('agent');
  assert.notEqual(human.out.result.verdict, agent.out.result.verdict);
  assert.equal(reachHash('PAY-12', human.out.result), reachHash('PAY-12', agent.out.result));
  // Without a cache and with the same answers: the same person.
  const a = await resolve(human.out, answering(human.id).twg, null);
  const b = await resolve(agent.out, answering(agent.id).twg, null);
  assert.equal(a.person.label, 'Raka');
  assert.equal(b.person.label, 'Raka');
  // Teamwork Graph answers the first view and times out on the second: the cached pick holds.
  clearPickMemory();
  const cache = pickCache(memStore());
  assert.equal((await resolve(human.out, answering(human.id).twg, cache)).person.label, 'Raka');
  const later = await resolve(agent.out, mockTwg({ hang: true }).twg, cache);
  assert.equal(later.person.label, 'Raka');
  assert.equal(later.source, 'teamwork-graph');
});

test('repeated runs: a Teamwork Graph timeout after a cached success keeps the same reviewer, and no Teamwork Graph call is made', async () => {
  clearPickMemory();
  const { out, id } = await checked('agent');
  const cache = pickCache(memStore());
  const names = [];
  const first = answering(id);
  names.push((await resolve(out, first.twg, cache)).person.label);
  for (let i = 0; i < 5; i++) {
    const hang = mockTwg({ hang: true });
    const r = await resolve(out, i % 2 ? hang.twg : mockTwg({ errors: [{ message: 'boom' }] }).twg, cache);
    names.push(r.person.label);
    assert.equal(hang.calls.length, 0);
  }
  assert.deepEqual(names, Array(6).fill('Raka'));
});

test('a timeout before any answer is not cached: the next answer is used, then kept', async () => {
  clearPickMemory();
  const { out, id } = await checked('agent');
  const store = memStore();
  const cache = pickCache(store);
  const jiraFirst = await resolve(out, mockTwg({ hang: true }).twg, cache);
  assert.equal(jiraFirst.source, 'jira');
  assert.equal(store.rows.size, 0);
  assert.equal((await resolve(out, answering(id).twg, cache)).person.label, 'Raka');
  assert.equal(store.rows.size, 1);
  assert.equal((await resolve(out, mockTwg({ hang: true }).twg, cache)).person.label, 'Raka');
});

test('the SQL row is shared by instances (memory cleared), expires after the TTL, and a failing store never breaks the pick', async () => {
  clearPickMemory();
  const { out, id } = await checked('agent');
  const store = memStore();
  let t = 1_000_000;
  const now = () => t;
  await resolve(out, answering(id).twg, pickCache(store, { now }));
  clearPickMemory();
  assert.equal((await resolve(out, mockTwg({ hang: true }).twg, pickCache(store, { now }))).person.label, 'Raka');
  clearPickMemory();
  t += PICK_TTL_MS + 1;
  assert.equal((await resolve(out, mockTwg({ hang: true }).twg, pickCache(store, { now }))).source, 'jira');
  clearPickMemory();
  const broken = await resolve(out, answering(id).twg, pickCache(memStore({ failGet: true })));
  assert.equal(broken.person.label, 'Raka');
});

test('a different reached set is a different cache entry', async () => {
  clearPickMemory();
  const { out } = await checked('agent');
  const other = { ...out.result, hits: out.result.hits.slice(1) };
  assert.notEqual(reachHash('PAY-12', out.result), reachHash('PAY-12', other));
  assert.notEqual(reachHash('PAY-12', out.result), reachHash('PAY-13', out.result));
});

test('askReview mentions exactly the person the button named, even when Teamwork Graph times out on the click', async () => {
  clearPickMemory();
  const { f, out, id } = await checked('human');
  const cache = pickCache(memStore());
  // The panel's assess: Teamwork Graph answers, the button names Raka.
  const button = applyPick({ verdict: out.result.verdict, handTo: 'x' }, await resolve(out, answering(id).twg, cache));
  assert.equal(button.handTo, 'Raka');
  // The click: Teamwork Graph does not answer this time.
  const comments = [];
  const jira = async (path, opts = {}) => {
    if ((opts.method || 'GET') === 'POST' && /\/comment$/.test(path)) { comments.push(opts.body.body); return { id: '1' }; }
    return f.jira(path, opts);
  };
  const reviewerFor = (args) => resolveReviewer({ twg: mockTwg({ hang: true }).twg, cache, timeoutMs: 50, ...args });
  const r = await askReview({ payload: { actorKind: 'human' }, context: { moduleKey: PANEL_MODULE, extension: { issue: { key: 'PAY-12' } } } }, jira, { reviewerFor });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.reviewer, button.handTo);
  assert.equal(r.source, 'teamwork-graph');
  assert.deepEqual(comments[0].content[0].content[0], { type: 'mention', attrs: { id: RAKA.accountId, text: '@Raka' } });
  // And from the agent view of the same item: the same person.
  const r2 = await askReview({ payload: { actorKind: 'agent' }, context: { moduleKey: PANEL_MODULE, extension: { issue: { key: 'PAY-12' } } } }, jira, { reviewerFor });
  assert.equal(r2.reviewer, 'Raka');
});
