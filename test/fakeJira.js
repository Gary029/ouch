// A small in-memory Jira Cloud REST fake: enough of the API for seed.js and graphSource.js.
export function fakeJira({ accountTypeOf = {} } = {}) {
  const project = { key: 'PAY', id: '10000', issueTypes: [{ id: '1', name: 'Task', subtask: false }, { id: '2', name: 'Sub-task', subtask: true }] };
  const issues = new Map();
  let seq = 0;
  const calls = [];
  const jira = async (path, { method = 'GET', body } = {}) => {
    calls.push(`${method} ${path.split('?')[0]}`);
    const p = path.split('?')[0];
    let m;
    if (method === 'GET' && p === '/rest/api/3/project/search') return { values: [{ key: project.key }] };
    if (method === 'GET' && p === `/rest/api/3/project/${project.key}`) return project;
    if (method === 'POST' && p === '/rest/api/3/search/jql') {
      const label = /labels = ([\w-]+)/.exec(body.jql)?.[1];
      return { issues: [...issues.values()].filter((i) => i.fields.labels.includes(label)).map((i) => ({ key: i.key })) };
    }
    if (method === 'POST' && p === '/rest/api/3/issue/bulk') {
      return {
        issues: body.issueUpdates.map(({ fields }) => {
          const key = `PAY-${++seq}`;
          issues.set(key, { key, fields: { ...fields, issuelinks: [], subtasks: [], status: { name: 'To Do' } }, properties: {} });
          return { key };
        }),
        errors: [],
      };
    }
    if (method === 'POST' && p === '/rest/api/3/issueLink') {
      const a = issues.get(body.inwardIssue.key);
      const b = issues.get(body.outwardIssue.key);
      a.fields.issuelinks.push({ outwardIssue: { key: b.key } });
      b.fields.issuelinks.push({ inwardIssue: { key: a.key } });
      return {};
    }
    if ((m = /^\/rest\/api\/3\/issue\/([\w-]+)\/properties\/ouch$/.exec(p)) && method === 'PUT') {
      issues.get(m[1]).properties.ouch = body;
      return {};
    }
    if ((m = /^\/rest\/api\/3\/issue\/([\w-]+)$/.exec(p))) {
      if (method === 'DELETE') { issues.delete(m[1]); return {}; }
      const i = issues.get(m[1]);
      if (!i) throw new Error(`404 ${m[1]}`);
      return structuredClone(i);
    }
    throw new Error(`fake jira: unhandled ${method} ${path}`);
  };
  return { jira, issues, calls, setAssignee(key, assignee) { issues.get(key).fields.assignee = assignee; } };
}
