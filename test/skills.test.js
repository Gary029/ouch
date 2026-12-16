// The Rovo prompt and both skills describe the multi-agent behaviour (delegation, pause, collision and lanes,
// handoff, budget messages) with the field names the tools really return, and keep their fail-closed rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeJira } from './fakeJira.js';
import { seedDemo } from '../forge/src/seed.js';
import { checkChangeVia, summary } from '../forge/src/assessment.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const DOCS = { prompt: read('forge/prompts/agent.md'), rovo: read('forge/skills/safe-change/SKILL.md'), mcp: read('skills/ouch-mcp/SKILL.md') };

test('prompt and skills cover onBehalfOf, paused, collision, lanes, handoff and the guard’s budget messages', () => {
  for (const [name, text] of Object.entries(DOCS)) {
    for (const word of ['onBehalfOf', 'paused', 'collision', 'handoff.agent', 'handoff.why', 'delegation.rejected', 'ouch-approved', 'budget', 'UTC']) {
      assert.ok(text.includes(word), `${name} mentions ${word}`);
    }
    assert.match(text, /Never add (the label )?`?ouch-approved`? yourself/, `${name}: an agent never approves itself`);
  }
});

test('the fail-closed rules stay in both skills', () => {
  for (const name of ['rovo', 'mcp']) {
    const t = DOCS[name];
    assert.match(t, /If the (tool|call) fails, or returns a verdict other than pass, warn or stop, do not make the change/, name);
    assert.match(t, /`breach` is set/, name);
    assert.match(t, /Do not make (the change, )?a smaller version/, name);
    assert.match(t, /[Nn]ever (downgrade|change) a verdict|Do not change a verdict/, name);
    assert.match(t, /[Nn]ever guess a key/, name);
  }
});

test('the fields the docs name are fields check-change returns', async () => {
  const f = fakeJira();
  await seedDemo(f.jira, {});
  const s = summary(await checkChangeVia(f.jira, { issueKey: 'PAY-12', actorKind: 'agent', taskKey: 'PAY-12', onBehalfOf: 'PAY-1' }, 'rovo', { lanes: { open: [] } }));
  for (const k of ['verdict', 'score', 'assessedAs', 'clearance', 'reasons', 'handTo', 'breach', 'collision', 'lanes', 'handoff', 'delegation']) assert.ok(k in s, k);
  assert.equal(s.verdict, 'stop');
  assert.ok(s.handoff && 'why' in s.handoff && 'agent' in s.handoff && 'person' in s.handoff);
  assert.ok(s.delegation && 'text' in s.delegation && 'rejected' in s.delegation);
  assert.ok('overlapping' in s.lanes);
});
