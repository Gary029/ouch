// Writes the labelled demo workspace into a Jira project, using Ouch's own conventions.
// Writes only into a project Ouch created: the project carries the property ouch-demo = { createdBy: 'ouch' }.
// Idempotent: a completion marker (project property ouch-demo-complete) is written last, with the created keys;
// pass reset to delete those issues and recreate them.
// Links keep their direction: demo depends_on edges become a dependency link type the site has ("Blocks" on
// every Jira Cloud site unless an admin removed it), caused edges "Problem/Incident" where it exists, everything
// else "Relates". graphSource.js linkEdge reads them back (see LINK_TABLE there).
import demo from './demoWorkspace.js';
import { linkEdge } from './graphSource.js';

const ACTORS = new Set(['person', 'agent', 'team']);
export const DEMO_PROJECT_NAME = 'Payments (Ouch demo)';
const OWNER_PROP = 'ouch-demo';
const DONE_PROP = 'ouch-demo-complete';
const POOL = 5;

export class NotOurProjectError extends Error {
  constructor(key) {
    super(`A project with key ${key} already exists and was not created by Ouch. Ouch will not write into it.`);
    this.code = 'NOT_OUR_PROJECT';
  }
}

const status = (e) => Number(/\((\d{3})\)/.exec(String(e?.message))?.[1] || 0);

// Runs fn over items with at most n calls in flight: concurrent enough for the 25 s UI resolver limit,
// gentle enough for Jira's rate limits.
export async function pool(items, n, fn) {
  const out = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

async function getProp(jira, key, prop) {
  try {
    return (await jira(`/rest/api/3/project/${encodeURIComponent(key)}/properties/${prop}`)).value ?? null;
  } catch (e) {
    if (status(e) === 404) return null;
    throw e;
  }
}
const setProp = (jira, key, prop, value) =>
  jira(`/rest/api/3/project/${encodeURIComponent(key)}/properties/${prop}`, { method: 'PUT', body: value });

export async function seedDemo(jira, { projectKey = 'PAY', reset = false, lead } = {}) {
  const project = await ownProject(jira, projectKey, lead);
  const done = await getProp(jira, project.key, DONE_PROP);
  let stale = done?.keys ? Object.values(done.keys) : null;
  let found = [];
  if (!stale) {
    // No marker: fall back to the label search, still scoped to this project.
    const existing = await jira(`/rest/api/3/search/jql`, {
      method: 'POST',
      body: { jql: `project = "${project.key}" AND labels = ouch-demo`, fields: ['labels', 'summary', 'issuelinks'], maxResults: 100 },
    });
    found = existing.issues || [];
    stale = found.map((i) => i.key);
  }
  if (!reset && done?.keys) return { project: project.key, created: 0, existing: stale.length, keys: done.keys };
  if (!reset && stale.length) {
    // A demo written by the old seed has every item and link but no marker: adopt it, so its keys
    // (PAY-12 as the demo item) stay as they are. Anything less is incomplete.
    const keys = completeDemo(found);
    if (!keys) return { project: project.key, created: 0, existing: stale.length, incomplete: true };
    await setProp(jira, project.key, DONE_PROP, { keys });
    return { project: project.key, created: 0, existing: stale.length, keys, adopted: true };
  }

  // Remove the marker first, so a run that fails part way reads as incomplete.
  if (done) await jira(`/rest/api/3/project/${encodeURIComponent(project.key)}/properties/${DONE_PROP}`, { method: 'DELETE' });
  await pool(stale, POOL, async (k) => {
    try {
      await jira(`/rest/api/3/issue/${encodeURIComponent(k)}`, { method: 'DELETE' });
    } catch (e) {
      if (status(e) !== 404) throw e; // already gone
    }
  });

  const issueType = pickIssueType(project);
  const artifacts = demo.nodes.filter((n) => !ACTORS.has(n.type));
  const keyOf = new Map();
  for (let i = 0; i < artifacts.length; i += 50) {
    const chunk = artifacts.slice(i, i + 50);
    const res = await jira(`/rest/api/3/issue/bulk`, {
      method: 'POST',
      body: {
        issueUpdates: chunk.map((n) => ({
          fields: {
            project: { key: project.key },
            issuetype: { id: issueType.id },
            summary: n.label,
            labels: ['ouch-demo', ...(n.type === 'work' ? [] : [`ouch-type-${n.type}`])],
            description: adf('Demo data for Ouch (fictional). Safe to delete.'),
          },
        })),
      },
    });
    (res.issues || []).forEach((iss, j) => keyOf.set(chunk[j].id, iss.key));
    if (res.errors?.length) throw new Error(`bulk create failed: ${JSON.stringify(res.errors).slice(0, 500)}`);
  }

  const props = new Map([...keyOf.keys()].map((id) => [id, {}]));
  for (const n of artifacts) if (n.attrs?.version) props.get(n.id).version = n.attrs.version;
  const plan = await linkPlan(jira);
  const linkCalls = [];
  const directed = [];
  for (const e of demo.edges) {
    const a = demo.nodes.find((n) => n.id === e.from);
    const b = demo.nodes.find((n) => n.id === e.to);
    if (ACTORS.has(a.type) && !ACTORS.has(b.type)) addPerson(props.get(b.id), a);
    else if (ACTORS.has(b.type) && !ACTORS.has(a.type)) addPerson(props.get(a.id), b);
    else if (!ACTORS.has(a.type) && !ACTORS.has(b.type)) {
      if (e.type === 'built_on') props.get(e.from).builtOn = { key: keyOf.get(e.to), version: e.attrs.version };
      const how = plan[e.type];
      const from = keyOf.get(e.from);
      const to = keyOf.get(e.to);
      if (how) {
        // source: the item the type's outward text is said of
        const [source, dest] = how.sourceIsFrom ? [from, to] : [to, from];
        directed.push({ name: how.name, source, dest });
      } else {
        linkCalls.push(() => postLink(jira, 'Relates', from, to, 'outwardIssue'));
      }
    }
  }
  // Which POST field names the source is checked on the first directed link (read back from the source item),
  // so the direction is right whichever way the site reads the request.
  let sourceField = 'outwardIssue';
  if (directed.length) sourceField = await firstDirected(jira, directed[0]);
  for (const d of directed.slice(1)) linkCalls.push(() => postLink(jira, d.name, d.source, d.dest, sourceField));
  await pool(linkCalls, POOL, (call) => call());
  const links = linkCalls.length + (directed.length ? 1 : 0);
  for (const inc of demo.incidents) props.get(inc.id).path = inc.path.map((id) => keyOf.get(id));
  await pool([...props].filter(([, p]) => Object.keys(p).length), POOL,
    ([id, p]) => jira(`/rest/api/3/issue/${keyOf.get(id)}/properties/ouch`, { method: 'PUT', body: p }));
  const keys = Object.fromEntries(keyOf);
  await setProp(jira, project.key, DONE_PROP, { keys, linkTypes: plan.used });
  return { project: project.key, created: keyOf.size, links, keys, linkTypes: plan.used, ...(plan.note ? { note: plan.note } : {}) };
}

const postLink = (jira, name, source, dest, sourceField) => jira(`/rest/api/3/issueLink`, {
  method: 'POST',
  body: { type: { name }, [sourceField]: { key: source }, [sourceField === 'outwardIssue' ? 'inwardIssue' : 'outwardIssue']: { key: dest } },
});

/** Posts the first directed link, reads it back from its source, and fixes it if the site read the fields the other way. Returns the source field. */
async function firstDirected(jira, { name, source, dest }) {
  await postLink(jira, name, source, dest, 'outwardIssue');
  const iss = await jira(`/rest/api/3/issue/${encodeURIComponent(source)}?fields=issuelinks`);
  const mine = (iss.fields?.issuelinks || []).filter((l) => l.type?.name === name);
  if (mine.some((l) => l.outwardIssue?.key === dest)) return 'outwardIssue';
  const flipped = mine.find((l) => l.inwardIssue?.key === dest);
  if (!flipped) return 'outwardIssue'; // not readable back: keep Atlassian's documented reading
  await jira(`/rest/api/3/issueLink/${encodeURIComponent(flipped.id)}`, { method: 'DELETE' });
  await postLink(jira, name, source, dest, 'inwardIssue');
  return 'inwardIssue';
}

/**
 * The link type for each directed demo edge type, from the site's link types (GET /issueLinkType):
 *   depends_on (consumer -> provider): a type whose text reads "depends on" (or "is depended on by"), else "Blocks"
 *   caused (cause -> incident): a type whose outward text reads "causes" ("Problem/Incident")
 * Each entry is { name, sourceIsFrom }: whether the demo edge's `from` is the link's source. Missing types fall
 * back to Relates (no direction), with a note. `used` names the type per edge type.
 */
export async function linkPlan(jira) {
  let types = null;
  try {
    types = (await jira('/rest/api/3/issueLinkType')).issueLinkTypes || [];
  } catch {
    types = null;
  }
  const read = (t, from, to) => linkEdge(from, { type: t, outwardIssue: { key: to } });
  const plan = { used: { depends_on: 'Relates', caused: 'Relates' } };
  const notes = [];
  // depends_on: prefer a dedicated dependency type over Blocks, Blocks over nothing
  const dep = (types || [])
    .map((t) => ({ t, e: read(t, 'A', 'B') }))
    .filter(({ e }) => e.type === 'depends_on')
    .sort((x, y) => rank(x.t) - rank(y.t))[0];
  if (dep) {
    plan.depends_on = { name: dep.t.name, sourceIsFrom: dep.e.from === 'A' };
    plan.used.depends_on = dep.t.name;
  } else notes.push('no dependency link type (for example Blocks) on this site');
  const cause = (types || []).map((t) => ({ t, e: read(t, 'A', 'B') })).find(({ e }) => e.type === 'caused');
  if (cause) {
    plan.caused = { name: cause.t.name, sourceIsFrom: cause.e.from === 'A' };
    plan.used.caused = cause.t.name;
  }
  if (types == null) notes.splice(0, notes.length, 'the site’s link types could not be read');
  if (notes.length) plan.note = `${notes[0]}: dependencies were linked with Relates, which has no direction, so impact is walked both ways`;
  return plan;
}
const rank = (t) => (/depend/i.test(`${t.name} ${t.outward} ${t.inward}`) ? 0 : t.name === 'Blocks' ? 1 : 2);

// Keys of a complete demo found by search (one issue per artifact, by summary, and every link present), else null.
function completeDemo(found) {
  const artifacts = demo.nodes.filter((n) => !ACTORS.has(n.type));
  if (found.length !== artifacts.length) return null;
  const keys = {};
  for (const n of artifacts) {
    const match = found.filter((i) => i.fields?.summary === n.label);
    if (match.length !== 1) return null;
    keys[n.id] = match[0].key;
  }
  const isArtifact = (id) => !ACTORS.has(demo.nodes.find((n) => n.id === id).type);
  const expected = demo.edges.filter((e) => isArtifact(e.from) && isArtifact(e.to)).length;
  const ends = found.reduce((s, i) => s + (i.fields?.issuelinks?.length || 0), 0);
  return ends === 2 * expected ? keys : null;
}

function addPerson(p, actor) {
  p.people = p.people || [];
  if (!p.people.some((x) => x.id === actor.id)) p.people.push({ id: actor.id, label: actor.label, type: actor.type });
}

// The project to write into, only if Ouch created it. Creates it (with the caller as lead) when it does not exist.
async function ownProject(jira, key, lead) {
  const path = `/rest/api/3/project/${encodeURIComponent(key)}`;
  let project;
  try {
    project = await jira(path);
  } catch (e) {
    if (status(e) !== 404) throw e;
  }
  if (project) {
    const owner = await getProp(jira, key, OWNER_PROP);
    if (owner?.createdBy === 'ouch') return project;
    // Projects made by the old seed web trigger have no property yet; they carry the exact demo name.
    if (project.name !== DEMO_PROJECT_NAME) throw new NotOurProjectError(key);
    await setProp(jira, key, OWNER_PROP, { createdBy: 'ouch' });
    return project;
  }
  if (!lead) throw new Error('no project lead given to create the demo project');
  try {
    await jira(`/rest/api/3/project`, {
      method: 'POST',
      body: {
        key, name: DEMO_PROJECT_NAME, projectTypeKey: 'software',
        projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic', leadAccountId: lead,
        description: 'Fictional demo data for Ouch.',
      },
    });
  } catch (e) {
    // 400: the key is taken, by a project this user cannot see or one that is not ours.
    if (status(e) === 400) throw new NotOurProjectError(key);
    throw e;
  }
  await setProp(jira, key, OWNER_PROP, { createdBy: 'ouch' });
  return jira(path);
}

function pickIssueType(project) {
  const types = (project.issueTypes || []).filter((t) => !t.subtask);
  return types.find((t) => t.name === 'Task') || types.find((t) => t.name === 'Story') || types[0];
}

const adf = (text) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
