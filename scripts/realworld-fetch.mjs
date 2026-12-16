// Real-world evidence, step 1: fetch a bounded slice of a public Jira and cache it in data/realworld/.
// Run once, online:  node scripts/realworld-fetch.mjs
// Everything after this (scripts/realworld-eval.mjs, test/realworld.test.js) runs offline on the cache.
//
// Source: the MariaDB Server Jira (https://jira.mariadb.org), project MDEV. Public, read-only, no login.
// Why not the Apache Software Foundation Jira: issues.apache.org/robots.txt disallows every user agent
// that is not on its list ("Disallow: /" for "*") and asks bot operators to contact root@apache.org first.
// jira.mariadb.org/robots.txt disallows only some UI paths (/sr/, /si/, /charts, /secure/...), not /rest/.
//
// Politeness: generic User-Agent with no personal data, 100 issues per page, 2 s between requests
// (the crawl-delay the ASF asks for; MariaDB sets none), at most MAX_REQUESTS requests in total,
// and only the fields the evaluation uses are kept.
import { writeFileSync, mkdirSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = join(ROOT, 'data', 'realworld');
const OUT = join(OUT_DIR, 'mdev-issues.json');
const PARTIAL = join(OUT_DIR, 'mdev-issues.partial.json');

export const BASE = 'https://jira.mariadb.org';
export const JQL = 'project = MDEV AND created >= "2021-01-01" AND created < "2026-01-01" ORDER BY key ASC';
const FIELDS = 'summary,issuetype,priority,labels,components,created,resolutiondate,resolution,fixVersions,issuelinks,parent,subtasks';
const PAGE = 100;
const DELAY_MS = 2000;
const MAX_REQUESTS = 300;
const UA = 'ouch-research-script';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Keep only what the evaluation reads. Link entries: [linkTypeName, 'o'|'i', otherKey, otherIssueType, otherPriority]. */
export function compact(issue) {
  const f = issue.fields;
  return {
    k: issue.key,
    s: (f.summary || '').slice(0, 90),
    t: f.issuetype?.name || null,
    p: f.priority?.name || null,
    l: f.labels || [],
    c: (f.components || []).map((c) => c.name),
    cr: f.created,
    rd: f.resolutiondate || null,
    r: f.resolution?.name || null,
    fv: (f.fixVersions || []).map((v) => v.name),
    pa: f.parent?.key || null,
    st: (f.subtasks || []).map((s) => s.key),
    ln: (f.issuelinks || []).map((l) => {
      const other = l.outwardIssue || l.inwardIssue;
      return [l.type?.name, l.outwardIssue ? 'o' : 'i', other?.key, other?.fields?.issuetype?.name || null, other?.fields?.priority?.name || null];
    }).filter((x) => x[2]),
  };
}

/** Link entries to issues that are themselves in the cache do not need the embedded type and priority. */
export function prune(issues) {
  const have = new Set(issues.map((i) => i.k));
  for (const i of issues) i.ln = i.ln.map((x) => (have.has(x[2]) ? x.slice(0, 3) : x));
  return issues;
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  let state = existsSync(PARTIAL) ? JSON.parse(readFileSync(PARTIAL, 'utf8')) : { requests: 0, startAt: 0, total: null, issues: [] };
  while (state.total == null || state.startAt < state.total) {
    if (state.requests >= MAX_REQUESTS) throw new Error(`request cap ${MAX_REQUESTS} reached at startAt ${state.startAt}`);
    const url = `${BASE}/rest/api/2/search?jql=${encodeURIComponent(JQL)}&fields=${FIELDS}&maxResults=${PAGE}&startAt=${state.startAt}`;
    state.requests++;
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (res.status === 429 || res.status >= 500) {
      console.log(`HTTP ${res.status}, backing off 30 s`);
      await sleep(30000);
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} for startAt ${state.startAt}`);
    const body = await res.json();
    state.total = body.total;
    state.issues.push(...body.issues.map(compact));
    state.startAt += body.issues.length;
    if (!body.issues.length) break;
    writeFileSync(PARTIAL, JSON.stringify(state));
    console.log(`request ${state.requests}: ${state.issues.length}/${state.total}`);
    await sleep(DELAY_MS);
  }
  const out = {
    _note: 'Compact cache of public MariaDB Server Jira issues (project MDEV). Fetched by scripts/realworld-fetch.mjs. Field names: see compact() there.',
    source: BASE, jql: JQL, fields: FIELDS, fetchedAt: new Date().toISOString(),
    requests: state.requests, total: state.total, issues: prune(state.issues),
  };
  writeFileSync(OUT, JSON.stringify(out));
  rmSync(PARTIAL, { force: true });
  console.log(`wrote ${state.issues.length} issues in ${state.requests} requests to ${OUT}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch((e) => { console.error(e); process.exit(1); });
