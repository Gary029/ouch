// A small in-memory Jira Cloud REST fake: enough of the API for seed.js and graphSource.js.
// project: 'legacy' (PAY made by the old seed: demo name, no owner property; the default), 'ouch' (owner property set),
// 'foreign' (someone else's PAY), 'hidden' (a PAY the caller cannot see: GET 404, create 400) or 'none'.
// currentUser: the account id JQL currentUser() stands for (the caller of a user-context request).
// linkTypes: the site's issue link types (GET /issueLinkType); default Jira Cloud's built-in four. null: the read fails.
// linkSource: which field of POST /issueLink names the link's source (the item the outward text is said of):
// 'outwardIssue' (Atlassian's docs and KB) or 'inwardIssue' (the reversal some clients report). The seed checks.
export const CLOUD_LINK_TYPES = [
  { id: '10000', name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
  { id: '10001', name: 'Cloners', inward: 'is cloned by', outward: 'clones' },
  { id: '10002', name: 'Duplicate', inward: 'is duplicated by', outward: 'duplicates' },
  { id: '10003', name: 'Relates', inward: 'relates to', outward: 'relates to' },
];
export const INCIDENT_LINK_TYPE = { id: '10004', name: 'Problem/Incident', inward: 'is caused by', outward: 'causes' };
export function fakeJira({ accountTypeOf = {}, userLookup = 'ok', project: kind = 'legacy', currentUser = 'me', linkTypes = CLOUD_LINK_TYPES, linkSource = 'outwardIssue' } = {}) {
  const fail = (status) => { throw new Error(`Jira request failed (${status})`); };
  const project = {
    key: 'PAY', id: '10000', name: kind === 'foreign' ? 'Payments' : 'Payments (Ouch demo)',
    issueTypes: [{ id: '1', name: 'Task', subtask: false }, { id: '2', name: 'Sub-task', subtask: true }],
  };
  let exists = kind !== 'none' && kind !== 'hidden';
  const projectProps = kind === 'ouch' ? { 'ouch-demo': { createdBy: 'ouch' } } : {};
  const created = [];
  const issues = new Map();
  let seq = 0;
  let linkSeq = 0;
  const calls = [];
  const jqls = [];
  const jira = async (path, { method = 'GET', body } = {}) => {
    calls.push(`${method} ${path.split('?')[0]}`);
    const p = path.split('?')[0];
    let m;
    if (method === 'GET' && p === '/rest/api/3/project/search') return exists ? { values: [{ key: project.key }] } : { values: [] };
    if (method === 'GET' && p === `/rest/api/3/project/${project.key}`) return exists ? structuredClone(project) : fail(404);
    if (method === 'POST' && p === '/rest/api/3/project') {
      if (exists || kind === 'hidden' || body.key !== project.key) fail(400);
      created.push(body);
      exists = true;
      project.name = body.name;
      return { id: project.id, key: project.key };
    }
    if ((m = /^\/rest\/api\/3\/project\/PAY\/properties\/([\w-]+)$/.exec(p))) {
      if (!exists) fail(404);
      if (method === 'GET') return m[1] in projectProps ? { key: m[1], value: structuredClone(projectProps[m[1]]) } : fail(404);
      if (method === 'PUT') { projectProps[m[1]] = body; return {}; }
      if (method === 'DELETE') { delete projectProps[m[1]]; return {}; }
    }
    if (method === 'POST' && p === '/rest/api/3/search/jql') {
      jqls.push(body.jql);
      // Task check: key = "<KEY>" AND assignee = currentUser() | "<accountId>". Jira answers 400 for a key that does
      // not exist (or that the caller cannot see).
      const tk = /^key = "([A-Z][A-Z0-9_]*-\d+)" AND assignee = (?:"([A-Za-z0-9:_-]+)"|currentUser\(\))$/.exec(body.jql);
      if (tk) {
        const i = issues.get(tk[1]);
        if (!i) fail(400);
        const who = tk[2] ?? currentUser;
        return { issues: i.fields.assignee?.accountId === who ? [{ key: i.key, fields: { summary: i.fields.summary } }] : [] };
      }
      // Account type lookup: assignee = "<id>" OR reporter = "<id>".
      const ar = /^assignee = "([A-Za-z0-9:_-]+)" OR reporter = "\1" ORDER BY updated DESC$/.exec(body.jql);
      if (ar) {
        const hit = [...issues.values()].find((i) => i.fields.assignee?.accountId === ar[1] || i.fields.reporter?.accountId === ar[1]);
        return { issues: hit ? [{ key: hit.key, fields: { assignee: hit.fields.assignee ?? null, reporter: hit.fields.reporter ?? null } }] : [] };
      }
      // Assignment search: assignee = "<accountId>" | currentUser(), AND statusCategory != Done. Anything else
      // in an assignee query (for example a broken-out quote) is a JQL error, as in Jira.
      if (/^assignee /.test(body.jql)) {
        const am = /^assignee = (?:"([A-Za-z0-9:_-]+)"|currentUser\(\)) AND statusCategory != Done ORDER BY updated DESC$/.exec(body.jql);
        if (!am) fail(400);
        const who = am[1] ?? currentUser;
        return {
          issues: [...issues.values()]
            .filter((i) => i.fields.assignee?.accountId === who && i.fields.status?.name !== 'Done')
            .slice(0, body.maxResults ?? 50)
            .map((i) => ({ key: i.key, fields: { summary: i.fields.summary } })),
        };
      }
      const label = /labels = ([\w-]+)/.exec(body.jql)?.[1];
      return { issues: [...issues.values()].filter((i) => i.fields.labels.includes(label)).map((i) => ({ key: i.key, fields: i.fields })) };
    }
    // GET /rest/api/3/user?accountId= (read:jira-user): accountTypeOf first, then an account seen on an item, then the
    // account id's prefix as on Atlassian Cloud (557058: app accounts, 712020: and 5x hex people, qm: customers).
    // userLookup: 'ok' (default) | 'error' (the call fails, e.g. the scope was not granted) | 'missing' (404 for all).
    if (method === 'GET' && p === '/rest/api/3/user') {
      if (userLookup === 'error') fail(403);
      const id = new URLSearchParams(path.split('?')[1] || '').get('accountId') || '';
      if (userLookup === 'missing') fail(404);
      const seen = [...issues.values()].flatMap((i) => [i.fields.assignee, i.fields.reporter, i.fields.creator]).find((u) => u?.accountId === id);
      const type = accountTypeOf[id] ?? seen?.accountType ?? (/^557058:/.test(id) ? 'app' : /^(712020:|5[0-9a-f]{23}$)/.test(id) ? 'atlassian' : /^qm:/.test(id) ? 'customer' : null);
      return type ? { accountId: id, accountType: type } : fail(404);
    }
    // Workflow statuses (the validator reads the category of the target status): 11 To Do, 21 In Progress, 31 Done.
    if (method === 'GET' && (m = /^\/rest\/api\/3\/status\/(\d+)$/.exec(p))) {
      const key = { 11: 'new', 21: 'indeterminate', 31: 'done' }[m[1]];
      return key ? { id: m[1], statusCategory: { key } } : fail(404);
    }
    if (method === 'POST' && p === '/rest/api/3/issue') {
      const key = `PAY-${++seq}`;
      issues.set(key, { id: String(10000 + seq), key, fields: { ...structuredClone(body.fields), issuelinks: [], subtasks: [], status: { name: 'To Do' } }, properties: {} });
      return { id: String(10000 + seq), key };
    }
    if (method === 'POST' && p === '/rest/api/3/issue/bulk') {
      return {
        issues: body.issueUpdates.map(({ fields }) => {
          const key = `PAY-${++seq}`;
          issues.set(key, { id: String(10000 + seq), key, fields: { ...fields, issuelinks: [], subtasks: [], status: { name: 'To Do' } }, properties: {} });
          return { key };
        }),
        errors: [],
      };
    }
    if (method === 'GET' && p === '/rest/api/3/issueLinkType') return linkTypes ? { issueLinkTypes: structuredClone(linkTypes) } : fail(500);
    if (method === 'POST' && p === '/rest/api/3/issueLink') {
      const type = (linkTypes || CLOUD_LINK_TYPES).find((t) => t.name === body.type?.name || t.id === body.type?.id);
      if (!type) fail(404);
      const other = linkSource === 'outwardIssue' ? 'inwardIssue' : 'outwardIssue';
      const src = issues.get(body[linkSource].key);
      const dst = issues.get(body[other].key);
      const id = String(++linkSeq);
      src.fields.issuelinks.push({ id, type: { ...type }, outwardIssue: { key: dst.key } });
      dst.fields.issuelinks.push({ id, type: { ...type }, inwardIssue: { key: src.key } });
      return {};
    }
    if (method === 'DELETE' && (m = /^\/rest\/api\/3\/issueLink\/(\d+)$/.exec(p))) {
      let hit = false;
      for (const i of issues.values()) {
        const before = i.fields.issuelinks.length;
        i.fields.issuelinks = i.fields.issuelinks.filter((l) => l.id !== m[1]);
        hit ||= i.fields.issuelinks.length < before;
      }
      return hit ? {} : fail(404);
    }
    if ((m = /^\/rest\/api\/3\/issue\/([\w-]+)\/properties\/ouch$/.exec(p)) && method === 'PUT') {
      issues.get(m[1]).properties.ouch = body;
      return {};
    }
    if ((m = /^\/rest\/api\/3\/issue\/([\w-]+)$/.exec(p))) {
      if (!issues.has(m[1])) fail(404);
      if (method === 'DELETE') { issues.delete(m[1]); return {}; }
      // PUT /rest/api/3/issue/{key} (edit): sets the fields given, as Jira does; 204 with no body.
      if (method === 'PUT') { Object.assign(issues.get(m[1]).fields, structuredClone(body?.fields || {})); return {}; }
      const i = issues.get(m[1]);
      return structuredClone(i);
    }
    throw new Error(`fake jira: unhandled ${method} ${path}`);
  };
  return { jira, issues, calls, jqls, created, projectProps, setCurrentUser(id) { currentUser = id; }, setUserLookup(v) { userLookup = v; }, get currentUser() { return currentUser; }, writes: () => calls.filter((c) => !c.startsWith('GET ') && !c.startsWith('POST /rest/api/3/search/jql')), setAssignee(key, assignee) { issues.get(key).fields.assignee = assignee; }, setStatus(key, name) { issues.get(key).fields.status = { name }; }, setProperty(key, value) { const i = issues.get(key); i.properties.ouch = { ...(i.properties.ouch || {}), ...value }; } };
}
