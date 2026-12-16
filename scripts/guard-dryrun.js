#!/usr/bin/env node
// Prints the exact body installGuard (forge/src/seed.js) would send for a saved workflows read, so it can be
// dry-run by hand against POST /rest/api/3/workflows/update/validation (nothing here calls Jira).
//
//   node scripts/guard-dryrun.js <workflows.json> [usages.json ...] [--app <appId>] [--env <envId>] [--update]
//
// workflows.json: the response of POST /rest/api/3/workflows with
//   {"projectAndIssueTypes":[{"projectId":"<PAY id>","issueTypeId":"<id>"}, ...]}
// usages.json (optional, one per workflow): the response of GET /rest/api/3/workflow/{id}/projectUsages; the
//   script warns if any lists a project other than --project (PAY's id), as installGuard would refuse.
// Prints the validation body ({ payload, validationOptions }) by default; --update prints the bare payload
// installGuard would then POST to /rest/api/3/workflows/update.
import { readFileSync } from 'node:fs';
import { guardChange, guardKey } from '../forge/src/seed.js';

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : dflt; };
const appId = opt('--app', '66484f8c-7ce8-42ad-945a-13ac07de1eed');
const envId = opt('--env', '9ff434d7-5446-4ec4-8fb0-0c8396f1a87d');
const projectId = opt('--project', null);
const update = args.includes('--update') && args.splice(args.indexOf('--update'), 1);
const [workflowsFile, ...usageFiles] = args;
if (!workflowsFile) {
  console.error('usage: node scripts/guard-dryrun.js <workflows.json> [usages.json ...] [--app id] [--env id] [--project id] [--update]');
  process.exit(2);
}
const load = (f) => JSON.parse(readFileSync(f, 'utf8').replace(/^﻿/, ''));

for (const f of usageFiles) {
  const u = load(f);
  const ids = (u?.projects?.values || []).map((v) => String(v?.id));
  if (u?.projects?.nextPageToken) console.error(`note: ${f} has a nextPageToken; installGuard reads the next page too.`);
  if (!ids.length || (projectId && ids.some((id) => id !== String(projectId)))) console.error(`REFUSE: workflow ${u?.workflowId} is used by projects ${ids.join(', ') || '(none)'}; installGuard would not change it.`);
}
const read = load(workflowsFile);
for (const w of read.workflows || []) if (w?.isEditable === false) console.error(`REFUSE: workflow ${w.id} is not editable.`);

const key = guardKey(appId, envId);
const { targets, added, payload } = guardChange(read, { key });
console.error(`key ${key}\n${targets} guarded transition(s), ${added} to add.`);
if (!payload) { console.error(targets ? 'Nothing to change: the guard is already on every target.' : 'No transition into an In Progress or Done status.'); process.exit(0); }
console.log(JSON.stringify(update ? payload : { payload, validationOptions: { levels: ['ERROR'] } }, null, 2));
