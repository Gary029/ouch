// Teamwork Graph enrichment of the handoff (forge/src/teamwork.js) with a mocked requestTeamworkGraph, on the
// seeded demo. The fallback (Jira's own pick) must hold on errors, HTTP-200 GraphQL errors, timeouts and no rows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeJira } from './fakeJira.js';
import { seedDemo } from '../forge/src/seed.js';
import { runAssessment, summary, resolveActor } from '../forge/src/assessment.js';
import { reviewerOf } from '../forge/src/handoff.js';
import { teamworkPick, applyPick, candidates, issueIdOf, userAri, TWG_TIMEOUT_MS, TWG_MAX_PEOPLE, RECENT_WORK_QUERY, USER_TEAMS_QUERY } from '../forge/src/teamwork.js';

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
