// Writes the labelled demo workspace into a Jira project, using Ouch's own conventions.
// Idempotent: issues carry the label ouch-demo; pass reset to delete and recreate them.
import demo from './demoWorkspace.js';

const ACTORS = new Set(['person', 'agent', 'team']);

export async function seedDemo(jira, { projectKey, reset = false, lead } = {}) {
  const project = await pickProject(jira, projectKey, lead);
  const existing = await jira(`/rest/api/3/search/jql`, {
    method: 'POST',
    body: { jql: `project = "${project.key}" AND labels = ouch-demo`, fields: ['summary', 'labels'], maxResults: 100 },
  });
  const found = existing.issues || [];
  if (found.length && !reset) {
    return { project: project.key, created: 0, existing: found.length, note: 'already seeded; pass reset=1 to recreate' };
  }
  for (const iss of found) await jira(`/rest/api/3/issue/${iss.key}?deleteSubtasks=true`, { method: 'DELETE' });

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
  let links = 0;
  for (const e of demo.edges) {
    const a = demo.nodes.find((n) => n.id === e.from);
    const b = demo.nodes.find((n) => n.id === e.to);
    if (ACTORS.has(a.type) && !ACTORS.has(b.type)) addPerson(props.get(b.id), a);
    else if (ACTORS.has(b.type) && !ACTORS.has(a.type)) addPerson(props.get(a.id), b);
    else if (!ACTORS.has(a.type) && !ACTORS.has(b.type)) {
      if (e.type === 'built_on') props.get(e.from).builtOn = { key: keyOf.get(e.to), version: e.attrs.version };
      {
        await jira(`/rest/api/3/issueLink`, {
          method: 'POST',
          body: { type: { name: 'Relates' }, inwardIssue: { key: keyOf.get(e.from) }, outwardIssue: { key: keyOf.get(e.to) } },
        });
        links++;
      }
    }
  }
  for (const inc of demo.incidents) props.get(inc.id).path = inc.path.map((id) => keyOf.get(id));
  for (const [id, p] of props) {
    if (Object.keys(p).length) await jira(`/rest/api/3/issue/${keyOf.get(id)}/properties/ouch`, { method: 'PUT', body: p });
  }
  return { project: project.key, created: keyOf.size, links, keys: Object.fromEntries(keyOf) };
}

function addPerson(p, actor) {
  p.people = p.people || [];
  if (!p.people.some((x) => x.id === actor.id)) p.people.push({ id: actor.id, label: actor.label, type: actor.type });
}

async function pickProject(jira, wanted, lead) {
  if (wanted) {
    try {
      return await jira(`/rest/api/3/project/${encodeURIComponent(wanted)}`);
    } catch (e) {
      if (!lead || !/404/.test(e.message)) throw e;
      await jira(`/rest/api/3/project`, {
        method: 'POST',
        body: {
          key: wanted, name: 'Payments (Ouch demo)', projectTypeKey: 'software',
          projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic', leadAccountId: lead,
          description: 'Fictional demo data for Ouch.',
        },
      });
      return jira(`/rest/api/3/project/${encodeURIComponent(wanted)}`);
    }
  }
  const list = await jira(`/rest/api/3/project/search?maxResults=50&typeKey=software`);
  const first = (list.values || [])[0] || ((await jira(`/rest/api/3/project/search?maxResults=50`)).values || [])[0];
  if (!first) throw new Error('no Jira project found to seed into');
  return jira(`/rest/api/3/project/${first.key}`);
}

function pickIssueType(project) {
  const types = (project.issueTypes || []).filter((t) => !t.subtask);
  return types.find((t) => t.name === 'Task') || types.find((t) => t.name === 'Story') || types[0];
}

const adf = (text) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
