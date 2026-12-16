// Writes the labelled demo workspace into a Jira project, using Ouch's own conventions.
// Writes only into a project Ouch created: the project carries the property ouch-demo = { createdBy: 'ouch' }.
// Idempotent: a completion marker (project property ouch-demo-complete) is written last, with the created keys;
// pass reset to delete those issues and recreate them.
// installGuard adds Ouch's workflow validator to the demo project's workflow (only ones used by that project alone).
// Links keep their direction: demo depends_on edges become a dependency link type the site has ("Blocks" on
// every Jira Cloud site unless an admin removed it), caused edges "Problem/Incident" where it exists, everything
// else "Relates". graphSource.js linkEdge reads them back (see LINK_TABLE there).
import { randomUUID } from 'node:crypto';
import demo from './demoWorkspace.js';
import { linkEdge } from './graphSource.js';

const ACTORS = new Set(['person', 'agent', 'team']);
export const DEMO_PROJECT_NAME = 'Payments (Ouch demo)';
const OWNER_PROP = 'ouch-demo';
const DONE_PROP = 'ouch-demo-complete';
const POOL = 5;
const DEFAULT_DESCRIPTION = 'Demo data for Ouch (fictional). Safe to delete.';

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
  if (!reset && done?.keys) {
    // A complete demo: bring it up to the current demo story in place (upgradeDemo), keys unchanged.
    const up = await upgradeDemo(jira, project, done.keys, found);
    if (up.changed) await setProp(jira, project.key, DONE_PROP, { ...done, keys: up.keys });
    return { project: project.key, created: 0, existing: Object.keys(up.keys).length, keys: up.keys, upgrade: up.report };
  }
  if (!reset && stale.length) {
    // A demo written by the old seed has every item and link but no marker: adopt it, so its keys
    // (PAY-12 as the demo item) stay as they are, and upgrade it. Anything less is incomplete.
    const keys = completeDemo(found);
    if (!keys) return { project: project.key, created: 0, existing: stale.length, incomplete: true };
    const up = await upgradeDemo(jira, project, keys, found);
    await setProp(jira, project.key, DONE_PROP, { keys: up.keys });
    return { project: project.key, created: 0, existing: Object.keys(up.keys).length, keys: up.keys, adopted: true, upgrade: up.report };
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
        issueUpdates: chunk.map((n) => ({ fields: issueFields(project, issueType, n) })),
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

// Keys of a complete demo found by search (one issue per artifact, by its current or a former summary, and every
// link present), else null. An artifact upgradeDemo can add on its own (no links to other artifacts, such as the
// typo item) may be missing: the upgrade creates it.
function completeDemo(found) {
  const artifacts = demo.nodes.filter((n) => !ACTORS.has(n.type));
  const keys = {};
  for (const n of artifacts) {
    const match = found.filter((i) => titlesOf(n).includes(i.fields?.summary));
    if (match.length === 0 && addable(n)) continue;
    if (match.length !== 1) return null;
    keys[n.id] = match[0].key;
  }
  if (found.length !== Object.keys(keys).length) return null;
  const isArtifact = (id) => !ACTORS.has(demo.nodes.find((n) => n.id === id).type);
  const expected = demo.edges.filter((e) => isArtifact(e.from) && isArtifact(e.to)).length;
  const ends = found.reduce((s, i) => s + (i.fields?.issuelinks?.length || 0), 0);
  return ends === 2 * expected ? keys : null;
}

/** The summaries a demo node is recognised by: its label, then any former labels (older demo stories). */
const titlesOf = (n) => [n.label, ...(n.formerly || [])];
const isActorId = (id) => ACTORS.has(demo.nodes.find((n) => n.id === id)?.type);
/** An artifact with no link to another artifact: upgradeDemo can create it on its own in an existing demo. */
const addable = (n) => !ACTORS.has(n.type) && !demo.edges.some((e) => (e.from === n.id || e.to === n.id) && !isActorId(e.from) && !isActorId(e.to));

/** The create fields of one demo artifact. */
const issueFields = (project, issueType, n) => ({
  project: { key: project.key },
  issuetype: { id: issueType.id },
  summary: n.label,
  labels: ['ouch-demo', ...(n.type === 'work' ? [] : [`ouch-type-${n.type}`])],
  description: adf(n.description || DEFAULT_DESCRIPTION),
});

/** The Ouch issue property of one artifact made from its actor edges only (people, agents, teams). */
function actorProps(n) {
  const p = {};
  for (const e of demo.edges) {
    const other = e.from === n.id ? e.to : e.to === n.id ? e.from : null;
    const a = other && demo.nodes.find((x) => x.id === other);
    if (a && ACTORS.has(a.type)) addPerson(p, a);
  }
  if (n.attrs?.version) p.version = n.attrs.version;
  return p;
}

/** The plain text of an ADF document (or a string), whitespace trimmed. */
function adfText(doc) {
  if (doc == null) return '';
  if (typeof doc === 'string') return doc.trim();
  const out = [];
  const walk = (x) => {
    if (!x || typeof x !== 'object') return;
    if (typeof x.text === 'string') out.push(x.text);
    (Array.isArray(x.content) ? x.content : []).forEach(walk);
  };
  walk(doc);
  return out.join('').trim();
}

/**
 * Brings a complete demo, written by an older seed, up to the current demo story in place: keys never change.
 * - a node whose item still has a former summary (node.formerly) gets the current one;
 * - a node with its own description whose item still has the old generic description gets the new one;
 *   text anyone changed by hand is left alone;
 * - an artifact missing from the demo that has no links to other artifacts (the typo item) is created, with its
 *   people property, or adopted when an earlier run created it (same summary, label ouch-demo) but did not record it.
 * Runs only after ownProject, so only in a PAY project Ouch created. Idempotent: a second run writes nothing.
 * found: the label search's issues when the caller already ran it (adoption), else it searches when needed.
 * -> { keys, changed, report: { retitled: [key], described: [key], added: [key] } }
 */
async function upgradeDemo(jira, project, keysIn, found = []) {
  const keys = { ...keysIn };
  const report = { retitled: [], described: [], added: [] };
  for (const n of demo.nodes) {
    const key = keys[n.id];
    if (!key || (!n.formerly?.length && !n.description)) continue;
    let iss;
    try {
      iss = await jira(`/rest/api/3/issue/${encodeURIComponent(key)}?fields=summary,description`);
    } catch (e) {
      if (status(e) === 404) continue; // deleted by hand: Recreate brings it back
      throw e;
    }
    const fields = {};
    if ((n.formerly || []).includes(iss.fields?.summary)) fields.summary = n.label;
    if (n.description && adfText(iss.fields?.description) === DEFAULT_DESCRIPTION) fields.description = adf(n.description);
    if (!Object.keys(fields).length) continue;
    await jira(`/rest/api/3/issue/${encodeURIComponent(key)}`, { method: 'PUT', body: { fields } });
    if (fields.summary) report.retitled.push(key);
    if (fields.description) report.described.push(key);
  }
  const missing = demo.nodes.filter((n) => addable(n) && !keys[n.id]);
  if (missing.length) {
    let candidates = found;
    if (!candidates.length) {
      const res = await jira(`/rest/api/3/search/jql`, {
        method: 'POST',
        body: { jql: `project = "${project.key}" AND labels = ouch-demo`, fields: ['labels', 'summary'], maxResults: 100 },
      });
      candidates = res.issues || [];
    }
    const taken = new Set(Object.values(keys));
    const issueType = pickIssueType(project);
    for (const n of missing) {
      const prior = candidates.find((i) => !taken.has(i.key) && titlesOf(n).includes(i.fields?.summary));
      let key = prior?.key;
      if (!key) {
        key = (await jira(`/rest/api/3/issue`, { method: 'POST', body: { fields: issueFields(project, issueType, n) } }))?.key;
        if (!key) throw new Error(`creating the demo item ${n.id} returned no key`);
        report.added.push(key);
      }
      const p = actorProps(n);
      if (Object.keys(p).length) await jira(`/rest/api/3/issue/${encodeURIComponent(key)}/properties/ouch`, { method: 'PUT', body: p });
      keys[n.id] = key;
      taken.add(key);
    }
  }
  const changed = report.retitled.length + report.described.length + report.added.length > 0 || Object.keys(keys).length !== Object.keys(keysIn).length;
  return { keys, changed, report };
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

// ---------- the Ouch guard on the demo workflow ----------

export const GUARD_MODULE = 'ouch-agent-guard';
export const GUARD_NAME = 'Ouch: stop unsafe agent changes';
/** Jira's wrapper rule for a Forge workflow validator (REST v3 workflowCapabilities, "Forge rules"). */
export const GUARD_RULE = 'forge:expression-validator';
/** The Forge rule's parameters.key: the validator module of this app in this environment. */
export const guardKey = (appId, envId) => `ari:cloud:ecosystem::extension/${appId}/${envId}/static/${GUARD_MODULE}`;
/** Status categories (workflows API: TODO, IN_PROGRESS, DONE) whose incoming transitions get the guard. */
const GUARDED = new Set(['IN_PROGRESS', 'DONE']);
const IN_PROGRESS_MSG = /other workflow updates are in progress/i;
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The three manual steps to add the guard (the get-started page and the panel show them when Ouch could not). */
export const guardSteps = (projectKey = null) => [
  `In ${projectKey ? `the ${projectKey} project` : 'the project'}, open Project settings, then Workflows, and edit the workflow.`,
  `Select the transition into In Progress (and the one into Done), choose Add rule, then the validator ${GUARD_NAME}.`,
  'Save the workflow. A person approves a stopped move in the Ouch panel on that work item.',
];

const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]));
const errorText = (body) => [...(Array.isArray(body?.errorMessages) ? body.errorMessages : []), ...Object.values(body?.errors && !Array.isArray(body.errors) ? body.errors : {}),
  ...(Array.isArray(body?.errors) ? body.errors.map((e) => e?.message) : [])].filter(Boolean).map(String).join(' ').slice(0, 300);

/** A new Ouch rule, in the shape Jira stores a hand-added one: config is an empty string, no disabled/tag. */
export const guardRule = (key, id) => ({ ruleKey: GUARD_RULE, parameters: { key, config: '', id } });

/**
 * The pure part of installGuard: given the POST /rest/api/3/workflows response body, the workflows update payload
 * that adds the guard to every transition into an In Progress or Done status that lacks it (matched by
 * parameters.key). -> { targets, added, payload } (payload null when nothing changes). Used by
 * scripts/guard-dryrun.js too.
 */
export function guardChange(readBody, { key, uuid = randomUUID } = {}) {
  const workflows = [...new Map((readBody?.workflows || []).filter((w) => w?.id).map((w) => [w.id, w])).values()];
  const categoryOf = new Map((readBody?.statuses || []).map((st) => [st.statusReference, st.statusCategory]));
  const changed = [];
  let targets = 0;
  for (const w of workflows) {
    let added = 0;
    const transitions = (w.transitions || []).map((t) => {
      if (t?.type === 'INITIAL' || !GUARDED.has(categoryOf.get(t?.toStatusReference))) return t;
      targets++;
      const validators = Array.isArray(t.validators) ? t.validators : [];
      if (validators.some((v) => v?.ruleKey === GUARD_RULE && String(v.parameters?.key ?? '') === key)) return t;
      added++;
      return { ...t, validators: [...validators, guardRule(key, uuid())] };
    });
    if (added) changed.push({ w, transitions, added });
  }
  const added = changed.reduce((n, c) => n + c.added, 0);
  if (!changed.length) return { targets, added, payload: null };
  const used = new Set(changed.flatMap(({ w }) => (w.statuses || []).map((st) => st.statusReference)));
  const payload = {
    statuses: (readBody?.statuses || []).filter((st) => used.has(st.statusReference)).map((st) => pick(st, ['id', 'name', 'statusCategory', 'statusReference', 'description'])),
    workflows: changed.map(({ w, transitions }) => ({ ...pick(w, ['id', 'version', 'description', 'statuses', 'startPointLayout', 'loopedTransitionContainerLayout']), transitions })),
  };
  return { targets, added, payload };
}

/** The project ids using a workflow (GET /rest/api/3/workflow/{id}/projectUsages, every page), or null if unreadable. */
async function projectUsages(call, workflowId) {
  const ids = [];
  let token = null;
  for (let page = 0; page < 50; page++) {
    const q = token ? `?nextPageToken=${encodeURIComponent(token)}` : '';
    const res = await call(`/rest/api/3/workflow/${encodeURIComponent(workflowId)}/projectUsages${q}`);
    if (res.status >= 300) return null;
    const projects = res.body?.projects;
    for (const v of Array.isArray(projects?.values) ? projects.values : []) ids.push(String(v?.id));
    token = projects?.nextPageToken ?? null;
    if (!token) return ids;
  }
  return null;
}

/**
 * Adds Ouch's workflow validator ("Ouch: stop unsafe agent changes") to every transition into an In Progress or Done
 * status of the demo project's workflows, as the signed-in admin. Idempotent: transitions that already carry the
 * rule with this app's key are left as they are.
 * Never touches a workflow of a project Ouch did not create (project property ouch-demo), nor one any other project
 * uses (GET /rest/api/3/workflow/{id}/projectUsages), nor a read-only one. Reads with POST /rest/api/3/workflows
 * (projectAndIssueTypes by projectId, every work type, deduped by workflow id), dry-runs the change with
 * /rest/api/3/workflows/update/validation, then writes it with /rest/api/3/workflows/update, retried once (after
 * `wait`) when Jira answers "Other workflow updates are in progress".
 * opts: projectKey, appId, envId (getAppContext()), raw(path, opts) -> { status, body } (optional: a client that
 * does not throw, so Jira's error text is readable; else `jira` is used and only the status is known), uuid(), wait(ms).
 * Never throws: -> { installed: true, added, already? } | { installed: false, reason, steps }.
 */
export async function installGuard(jira, { projectKey = 'PAY', appId, envId, raw = null, uuid = randomUUID, wait = (ms) => new Promise((r) => setTimeout(r, ms)), retryMs = 2000 } = {}) {
  const fail = (reason) => ({ installed: false, reason, steps: guardSteps(projectKey) });
  const call = raw ?? (async (path, opts) => {
    try { return { status: 200, body: await jira(path, opts) }; } catch (e) {
      if (e?.name === 'NEEDS_AUTHENTICATION_ERR') throw e;
      return { status: status(e) || 500, body: { errorMessages: [String(e?.message ?? 'request failed')] } };
    }
  });
  try {
    if (!ID_RE.test(String(appId ?? '')) || !ID_RE.test(String(envId ?? ''))) return fail('Ouch could not read its own app and environment ids.');
    const key = guardKey(appId, envId);
    // Only the project Ouch created.
    const owner = await getProp(jira, projectKey, OWNER_PROP);
    if (owner?.createdBy !== 'ouch') return fail(`Ouch did not create ${projectKey}, so it does not change its workflow.`);
    const project = await jira(`/rest/api/3/project/${encodeURIComponent(projectKey)}`);
    const projectId = project?.id != null ? String(project.id) : '';
    const types = (project?.issueTypes || []).filter((t) => t?.id != null);
    if (!projectId || !types.length) return fail(`Ouch could not read the work types of ${projectKey}.`);
    const read = await call('/rest/api/3/workflows', {
      method: 'POST', body: { projectAndIssueTypes: types.map((t) => ({ projectId, issueTypeId: String(t.id) })) },
    });
    if (read.status >= 300) return fail(`Ouch could not read the ${projectKey} workflow (${read.status}).`);
    const workflows = [...new Map((read.body?.workflows || []).filter((w) => w?.id).map((w) => [w.id, w])).values()];
    if (!workflows.length) return fail(`Ouch found no workflow for ${projectKey}.`);
    for (const w of workflows) {
      if (w.scope?.type === 'PROJECT' && String(w.scope.project?.id) !== projectId) return fail(`The ${projectKey} workflow belongs to another project, so Ouch did not change it.`);
      if (w.isEditable === false) return fail(`The ${projectKey} workflow cannot be edited.`);
      const used = await projectUsages(call, w.id);
      if (used === null) return fail(`Ouch could not check which projects use the ${projectKey} workflow.`);
      if (!used.length || used.some((id) => id !== projectId)) return fail(`The ${projectKey} workflow is used by other projects too, so Ouch did not change it.`);
    }
    const { targets, added, payload } = guardChange({ ...read.body, workflows }, { key, uuid });
    if (!targets) return fail(`The ${projectKey} workflow has no transition into an In Progress or Done status.`);
    if (!payload) return { installed: true, added: 0, already: true };
    const dry = await call('/rest/api/3/workflows/update/validation', { method: 'POST', body: { payload, validationOptions: { levels: ['ERROR'] } } });
    if (dry.status >= 300) return fail(`Jira did not check the workflow change (${dry.status}).`);
    const problems = Array.isArray(dry.body?.errors) ? dry.body.errors : [];
    if (problems.length) return fail(`Jira would not accept the workflow change: ${String(problems[0]?.message ?? problems[0]?.code ?? 'invalid').slice(0, 200)}`);
    let res = await call('/rest/api/3/workflows/update', { method: 'POST', body: payload });
    if (res.status >= 300 && (IN_PROGRESS_MSG.test(errorText(res.body)) || res.status === 409)) {
      await wait(retryMs);
      res = await call('/rest/api/3/workflows/update', { method: 'POST', body: payload });
    }
    if (res.status >= 300) {
      const why = errorText(res.body);
      return fail(IN_PROGRESS_MSG.test(why) ? 'Jira says other workflow updates are in progress. Add the guard by hand, or load the demo again later.' : `Jira did not save the workflow change (${res.status}).`);
    }
    return { installed: true, added };
  } catch (e) {
    if (e?.name === 'NEEDS_AUTHENTICATION_ERR') throw e;
    return fail(`Ouch could not add the guard (${String(e?.message ?? 'error').slice(0, 120)}).`);
  }
}
