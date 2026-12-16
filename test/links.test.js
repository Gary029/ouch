// Directional issue links: graphSource.js linkEdge (Jira link -> Ouch edge), the seed's link type choice, and the
// demo numbers on a site seeded with Blocks against the live site seeded with Relates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeJira, CLOUD_LINK_TYPES, INCIDENT_LINK_TYPE } from './fakeJira.js';
import { seedDemo, linkPlan } from '../forge/src/seed.js';
import { buildGraph, defaultClearance, conduitsFor, linkEdge, LINK_TABLE } from '../forge/src/graphSource.js';
import { assess, Graph } from '../engine/index.js';
import demo from '../forge/src/demoWorkspace.js';

const BLOCKS = CLOUD_LINK_TYPES[0];
const RELATES_ONLY = CLOUD_LINK_TYPES.filter((t) => t.name === 'Relates');
const out = (key, type) => ({ type, outwardIssue: { key } });
const inn = (key, type) => ({ type, inwardIssue: { key } });

test('linkEdge reads both ends of a Blocks link the same way: A blocks B -> B depends_on A', () => {
  // On A: outwardIssue B ("A blocks B"). On B: inwardIssue A ("B is blocked by A").
  assert.deepEqual(linkEdge('A', out('B', BLOCKS)), { from: 'B', to: 'A', type: 'depends_on' });
  assert.deepEqual(linkEdge('B', inn('A', BLOCKS)), { from: 'B', to: 'A', type: 'depends_on' });
});

test('linkEdge: dependency types by their text, Problem/Incident, Duplicate, Cloners, Relates, and links with no type', () => {
  const dep = { name: 'Dependency', outward: 'depends on', inward: 'is depended on by' };
  assert.deepEqual(linkEdge('A', out('B', dep)), { from: 'A', to: 'B', type: 'depends_on' }, 'A depends on B');
  assert.deepEqual(linkEdge('B', inn('A', dep)), { from: 'A', to: 'B', type: 'depends_on' });
  const reversed = { name: 'Depend', outward: 'is depended on by', inward: 'depends on' };
  assert.deepEqual(linkEdge('A', out('B', reversed)), { from: 'B', to: 'A', type: 'depends_on' }, 'A is depended on by B');
  // Text wins over the name: a renamed Blocks type still reads by its labels.
  assert.deepEqual(linkEdge('A', out('B', { name: 'Blocker', outward: 'blocks', inward: 'is blocked by' })), { from: 'B', to: 'A', type: 'depends_on' });
  assert.deepEqual(linkEdge('A', out('INC', INCIDENT_LINK_TYPE)), { from: 'A', to: 'INC', type: 'caused' }, 'A causes INC');
  assert.deepEqual(linkEdge('INC', inn('A', INCIDENT_LINK_TYPE)), { from: 'A', to: 'INC', type: 'caused' }, 'INC is caused by A');
  assert.equal(linkEdge('A', out('B', CLOUD_LINK_TYPES[1])).type, 'clones');
  assert.equal(linkEdge('A', out('B', CLOUD_LINK_TYPES[2])).type, 'duplicates');
  assert.deepEqual(linkEdge('A', inn('B', CLOUD_LINK_TYPES[3])), { from: 'A', to: 'B', type: 'linked' });
  assert.deepEqual(linkEdge('A', { outwardIssue: { key: 'B' } }), { from: 'A', to: 'B', type: 'linked' }, 'no type: undirected');
  assert.equal(linkEdge('A', { type: BLOCKS }), null);
  assert.ok(LINK_TABLE.every((r) => r.edge && r.impact));
});

test('engine: impact crosses depends_on only from provider to consumer, between work items too', () => {
  const g = new Graph(
    [{ id: 'prov', type: 'work', label: 'prov' }, { id: 'cons', type: 'work', label: 'cons' }, { id: 'c', type: 'customer', label: 'c' }],
    [{ from: 'cons', to: 'prov', type: 'depends_on' }, { from: 'prov', to: 'c', type: 'affects' }],
  );
  const conduits = ['code', 'service', 'work'];
  assert.ok(assess(g, { epicenters: ['prov'], maxHops: 3, conduits }).hits.some((h) => h.id === 'cons'));
  const fromConsumer = assess(g, { epicenters: ['cons'], maxHops: 3, conduits });
  assert.deepEqual(fromConsumer.hits, [], 'a change to the consumer does not reach its provider or the provider’s customer');
});

test('seed: dependencies become Blocks (provider blocks consumer), read back as the demo’s depends_on edges', async () => {
  const f = fakeJira();
  const s = await seedDemo(f.jira, {});
  assert.deepEqual(s.linkTypes, { depends_on: 'Blocks', caused: 'Relates' });
  assert.equal(s.note, undefined);
  assert.equal(s.links, 13);
  assert.deepEqual(f.projectProps['ouch-demo-complete'].linkTypes, s.linkTypes);
  const k = s.keys;
  // "Payments API blocks Checkout": on Payments API the link has outwardIssue Checkout.
  const pay = f.issues.get(k['payments-api']).fields.issuelinks.filter((l) => l.type.name === 'Blocks');
  assert.deepEqual(pay.map((l) => l.outwardIssue?.key).sort(), [k.checkout, k.notify].sort());
  const { graph } = await buildGraph(f.jira, k.checkout);
  const deps = graph.edges.filter((e) => e.type === 'depends_on').map((e) => `${e.from}>${e.to}`).sort();
  const want = demo.edges.filter((e) => e.type === 'depends_on').map((e) => `${k[e.from]}>${k[e.to]}`).sort();
  assert.deepEqual(deps, want);
});

test('seed: a site that reads POST /issueLink the other way round still gets the right direction (checked on the first link)', async () => {
  const f = fakeJira({ linkSource: 'inwardIssue' });
  const s = await seedDemo(f.jira, {});
  const k = s.keys;
  const pay = f.issues.get(k['payments-api']).fields.issuelinks.filter((l) => l.type.name === 'Blocks');
  assert.deepEqual(pay.map((l) => l.outwardIssue?.key).sort(), [k.checkout, k.notify].sort());
  assert.equal(f.calls.filter((c) => c.startsWith('DELETE /rest/api/3/issueLink/')).length, 1, 'only the probe link is redone');
  const links = [...f.issues.values()].reduce((n, i) => n + i.fields.issuelinks.length, 0);
  assert.equal(links, 2 * 13);
});

test('seed: a dedicated dependency type beats Blocks; Problem/Incident carries caused; Relates only falls back with a note', async () => {
  const dep = { id: '20000', name: 'Dependency', outward: 'depends on', inward: 'is depended on by' };
  assert.deepEqual((await linkPlan(fakeJira({ linkTypes: [...CLOUD_LINK_TYPES, dep, INCIDENT_LINK_TYPE] }).jira)).used, { depends_on: 'Dependency', caused: 'Problem/Incident' });
  const f = fakeJira({ linkTypes: [...CLOUD_LINK_TYPES, dep, INCIDENT_LINK_TYPE] });
  const s = await seedDemo(f.jira, {});
  const { graph } = await buildGraph(f.jira, s.keys.checkout);
  assert.ok(graph.edges.some((e) => e.type === 'depends_on' && e.from === s.keys.checkout && e.to === s.keys['payments-api']), 'Checkout depends on Payments API');
  assert.ok(graph.edges.some((e) => e.type === 'caused' && e.from === s.keys['payments-api'] && e.to === s.keys.inc212));
  const r = await seedDemo(fakeJira({ linkTypes: RELATES_ONLY }).jira, {});
  assert.deepEqual(r.linkTypes, { depends_on: 'Relates', caused: 'Relates' });
  assert.match(r.note, /Relates, which has no direction/);
  const unreadable = await linkPlan(fakeJira({ linkTypes: null }).jira);
  assert.match(unreadable.note, /could not be read/);
});

test('seed with direction stays idempotent, and an existing Relates demo (the live site) is kept as it is', async () => {
  const f = fakeJira({ linkTypes: RELATES_ONLY });
  await seedDemo(f.jira, {});
  f.issues.forEach((i) => assert.ok(i.fields.issuelinks.every((l) => l.type.name === 'Relates')));
  // Blocks becomes available later: without reset, nothing is rewritten.
  const before = f.writes().length;
  const again = await seedDemo(f.jira, {});
  assert.equal(again.created, 0);
  assert.equal(f.writes().length, before);
  // A foreign PAY is never written to.
  const foreign = fakeJira({ project: 'foreign' });
  await assert.rejects(seedDemo(foreign.jira, {}), { code: 'NOT_OUR_PROJECT' });
  assert.deepEqual(foreign.writes(), []);
});

/** Human and agent scores for one demo artifact on a seeded site. */
async function scores(f, key) {
  const { graph, incidents } = await buildGraph(f.jira, key);
  const conduits = conduitsFor(graph);
  const h = assess(graph, { epicenters: [key], actor: { kind: 'human' }, maxHops: 4, conduits }, { incidents });
  const a = assess(graph, { epicenters: [key], actor: { kind: 'agent', clearance: defaultClearance(key) }, maxHops: 4, conduits }, { incidents });
  return [h.score, h.verdict, a.score, a.verdict];
}

test('demo numbers: PAY-12 is 43 warn / 55 stop on both sites; consumers stop reaching their providers on the Blocks site', async () => {
  const live = fakeJira({ linkTypes: RELATES_ONLY });
  const reseeded = fakeJira();
  const k = (await seedDemo(live.jira, {})).keys;
  await seedDemo(reseeded.jira, {});
  const want = {
    // key: [Relates site (live)], [Blocks site]
    'PAY-12': [[43, 'warn', 55, 'stop'], [43, 'warn', 55, 'stop']],
    'PAY-4': [[46, 'warn', 58, 'stop'], [27, 'pass', 43, 'stop']],
    'PAY-5': [[34, 'pass', 49, 'stop'], [3, 'pass', 3, 'warn']],
    'PAY-8': [[26, 'pass', 42, 'stop'], [14, 'pass', 33, 'stop']],
    'PAY-9': [[29, 'pass', 45, 'stop'], [18, 'pass', 36, 'stop']],
    'PAY-14': [[25, 'pass', 25, 'pass'], [8, 'pass', 8, 'pass']],
    'PAY-3': [[45, 'warn', 57, 'stop'], [45, 'warn', 57, 'stop']],
  };
  assert.equal(k.checkout, 'PAY-4');
  assert.equal(k.notify, 'PAY-5');
  for (const [key, [rel, blk]] of Object.entries(want)) {
    assert.deepEqual(await scores(live, key), rel, `${key} on the Relates site`);
    assert.deepEqual(await scores(reseeded, key), blk, `${key} on the Blocks site`);
  }
});

test('the typo item is Go for a person and an agent on both sites: no links, nothing guarded in reach', async () => {
  for (const f of [fakeJira({ linkTypes: RELATES_ONLY }), fakeJira()]) {
    const k = (await seedDemo(f.jira, {})).keys;
    assert.equal(k.typo, 'PAY-15');
    const iss = f.issues.get(k.typo);
    assert.equal(iss.fields.summary, 'Fix typo in receipt email');
    assert.deepEqual(iss.fields.issuelinks, []);
    assert.deepEqual(iss.properties.ouch, { people: [{ id: 'budi', label: 'Budi', type: 'person' }] });
    assert.deepEqual(await scores(f, k.typo), [0, 'pass', 0, 'pass']);
  }
});

test('the Blocks site gives the same human scores as the demo workspace itself (no Jira in between)', async () => {
  const f = fakeJira();
  const k = (await seedDemo(f.jira, {})).keys;
  const g = new Graph(demo.nodes, demo.edges);
  for (const id of ['checkout', 'notify', 'sup', 'goal-uptime', 'runbook', 'pay301', 'payments-api']) {
    const mem = assess(g, { epicenters: [id], actor: { kind: 'human' }, maxHops: 4 }, { incidents: demo.incidents }).score;
    assert.equal((await scores(f, k[id]))[0], mem, id);
  }
});
