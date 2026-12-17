# Ouch for Jira: Privacy & Security tab answers

Answers for the Marketplace **Privacy & Security** tab, based on `forge/manifest.yml` and `forge/src` as of 17 Dec 2026 (app version 6.0.0). The form's exact question wording was not available offline, so the answers are grouped by topic. Items marked **UNVERIFIED** or **ACTION** need attention before you submit.

---

## 1. Data storage

**Does the app store data?** Yes, end-user data and app configuration.

**Where?** Only in Atlassian-hosted Forge storage: Forge SQL (`sql: main`, MySQL-compatible), one database per installation. Ouch has no external servers or databases, and stores nothing in the browser beyond the session.

**What is stored?** (All tables are created in `forge/src/migrations.js`. The earlier `reviewer_picks` table from `forge/src/teamwork.js`, which held names, is dropped by migration v028.)

| Table | Contents | Personal data |
|---|---|---|
| `verdicts` | Risk check log: issue key, actor kind, score, verdict, reasons JSON, account ID checked, entry point, delegation chain | accountId. Reasons can include issue summaries. |
| `agent_verdicts` | Cached agent verdict for the workflow validator: issue key, agent accountId, verdict, score, reason (keys only), reached nodes, handoff, inputs hash, breach | accountId (app accounts) |
| `validator_decisions` | Each workflow validator decision, with approver, simulator and mover classification | accountId |
| `approvals` | A person's approval of an agent's item: issue key, agent ID, approver, time, revoked by and when | accountId |
| `agent_pause_events` | Kill switch history | accountId |
| `lanes`, `lane_events` | Which agent works on which part of the graph, collisions | accountId |
| `agent_changes` | Daily change budget per agent | accountId |
| `clearance_settings` | Admin policy per project, `updated_by` | accountId |
| `app_accounts` | Admin list of which app accounts are AI agents | accountId |
| `reviewer_accounts` | Cached reviewer suggestion (1 h TTL): issue key, reach hash, source, accountId, time. Names and teams are read live, never stored | accountId |
| `comment_keys` | Dedupe key of the assignment comment: issue key, agent accountId, assignment id | accountId |
| `__migrations` | Schema version | none |
| `privacy_runs` | One row per weekly personal data report: day, times, counts, status | none |

**Data written into Jira (stored by Jira, not by the app):**
- Issue property `ouchVerdict` (verdict, score, agentVerdict, agentScore, breach, decision, updatedAt; indexed for JQL).
- Label `ouch-approved`.
- Comments: an automatic counts-only comment on assignment to an agent, posted as the app; "Ask to review" with an @mention, posted as the user.
- On request, a demo project `PAY` with 14 issues, links, labels, issue property `ouch`, and project properties `ouch-demo` and `ouch-demo-complete`.

**Does the app store data outside the Atlassian product?** No. Forge SQL is Atlassian-hosted.

## 2. Data residency

- Forge SQL is persistent Forge-hosted storage, and Atlassian lists all of these as "data residency-enabled". Forge pins and migrates the data with the host product. Source: https://developer.atlassian.com/platform/forge/data-residency/ (updated 28 Sep 2026).
- Supported locations follow Forge: Global, Australia, Canada, EU, Germany, India, Japan, Singapore, South Korea, Switzerland, UK, USA.
- Ouch has no remote storage, so it declares no `inScopeEUD` remotes.
- Answer "Yes, the app supports data residency (Forge-hosted storage only)".

## 3. Encryption

- **At rest:** provided by the platform. Atlassian's Forge SOC 2 page says Forge app storage is encrypted at rest with AES-256 (https://developer.atlassian.com/platform/forge/forge-and-soc2/). Ouch adds no encryption of its own.
- **In transit:** every call goes through Forge's `requestJira` / `requestTeamworkGraph` over Atlassian's TLS. There are no other network calls.
- **UNVERIFIED:** the Forge SQL page itself does not mention encryption. The AES-256 statement comes from the general Forge SOC 2 page, found by search and not opened in full.

## 4. Data egress

- **None.** The manifest has no `permissions.external.fetch`, no `remotes`, no web triggers, and no Connect modules.
- The content security policy only allows `unsafe-inline` styles. It does not allow external scripts, images or fonts.
- Teamwork Graph calls (`api.asUser().requestTeamworkGraph`) go to Atlassian's API, not out of the platform.
- Realtime (`publishGlobal`) sends a data-free ping (`{ phase: 'verdict' | 'lanes' }`) on the channel `ouch-issue-<KEY>`.
- **Note for the form:** the Rovo agent and the MCP server return Ouch's answers to Rovo (Atlassian) or to an MCP client that a site admin chose to enable. Ouch does not initiate that egress. The customer enables and controls it.

## 5. Third parties / sub-processors

None. Ouch uses no analytics, no error-tracking service and no AI provider of its own. Verdicts come from fixed rules (`engine/risk.js`).

## 6. Scope justifications

Each justification is at least 250 characters, to meet the form's minimum. Paste them as written.

### `read:jira-work`
Ouch reads work items to compute the blast radius of a change: issue fields (summary, status, labels, links, parent, subtasks, assignee, reporter, creator, updated), changelogs, issue and project properties, statuses, issue link types and JQL search. It also reads `/mypermissions` to confirm that a user is a Jira admin before it shows the agent activity page. The panel, Rovo actions and MCP tools read as the signed-in user, so Ouch never shows an item the user cannot open. Only the assignment trigger and the workflow validator read as the app, because no user is present.

### `write:jira-work`
Ouch writes only what a feature the user started, or the app's own event handling, needs.

- It stores its verdict in the issue property `ouchVerdict`, which powers JQL (`ouchAgentVerdict = stop`) and the issue badge.
- It adds or removes the `ouch-approved` label when a person clicks "Approve for this agent" or "Undo approval".
- It posts one counts-only comment when a work item is assigned to an AI agent and the check is not a pass.
- It posts an "Ask to review" comment with an @mention, as the user.
- For "See what Jira does", it performs one In Progress transition as the app, and moves the item back only if the app made the last move.
- When an admin clicks "Load demo data", it creates and links the 14 demo issues in the project PAY, which Ouch created. With "Recreate" it deletes them again.

### `manage:jira-project`
Used only by the "Ouch: get started" admin page when a Jira admin clicks "Load demo data". The call runs as that admin, so Jira's own permission check applies. The page creates the demo project PAY ("Payments (Ouch demo)") and writes its project properties `ouch-demo` and `ouch-demo-complete`. Those properties mark the project as Ouch's, so Ouch refuses to write into any PAY project it did not create. No other code path uses project management APIs, and the risk checks, panel, validator and Rovo/MCP tools never need it.

**UNVERIFIED:** whether `POST /rest/api/3/project` and project property writes need this scope, `manage:jira-configuration`, or both. ACTION: deploy the listing copy without `manage:jira-project`, click Load demo data, and drop the scope if it still works.

### `manage:jira-configuration`
Used only to create the demo project PAY when a Jira admin clicks "Load demo data" on the "Ouch: get started" page. Jira's create-project API is an administration action. The call runs as the signed-in admin (`asUser`), so a non-admin cannot create anything. Ouch does not change workflows, schemes, custom fields or global settings. Admins add Ouch's workflow validator themselves in the workflow editor. Without the demo, Ouch would not need this scope. It is kept so that a new customer can see the app working in one click.

### `storage:app`
Ouch stores its audit trail and configuration in Atlassian-hosted Forge storage (Forge SQL): risk checks, workflow validator decisions with the approving person, approvals, agent pause events, agent lanes, the daily change budget, clearance settings per project, and the admin's list of which app accounts are AI agents. Nothing is stored outside Atlassian. The workflow validator needs this data to honour approvals, pauses and budgets, and admins see it on the "Ouch: agents" page.

**UNVERIFIED:** whether Forge SQL itself requires `storage:app`. The Forge SQL page does not say. Keep the scope unless `forge lint` and a test deploy show it is unused.

### `read:jira-user`
The workflow validator decides by who makes a transition. People are never blocked, and AI agents (app accounts) are checked. To tell them apart it calls `GET /rest/api/3/user?accountId=` as the app and reads `accountType` (`atlassian` or `app`). The admin-only "Ouch: agents" page uses the same endpoint, as the signed-in admin, to show display names next to account IDs in the audit trail. Ouch does not read or store email addresses.

### `report:personal-data`
Ouch stores Atlassian account IDs in its audit trail (who checked, approved, paused or changed a setting) and declares that it stores personal data. Once a week a scheduled trigger lists every account ID Ouch holds in Forge SQL and reports them to Atlassian's personal data reporting API (`privacy.reportPersonalData` from `@forge/api`, called as the app), as Atlassian's user privacy guidelines require. For every account the API marks closed, Ouch deletes or anonymises the rows that hold it. The scope is used for nothing else.

### `read:graph:user:atlassian`, `read:graph:issue:jira`, `read:graph:team:atlassian` (Teamwork Graph, Preview)
When a change is risky, the issue panel suggests who should review it. It asks Teamwork Graph, as the signed-in user (`api.asUser().requestTeamworkGraph`, the queries `atlassianUserWorkItems` and `atlassianUserInTeams`), which of the people related to the reached work items were assigned to or updated them in the last 30 days, and which teams those people are in. At most 5 people are queried per check, with a 2-second timeout. The answer is cached in Forge SQL. If the scopes are not granted, or the call fails, Ouch falls back to the person it picked from Jira data, so these scopes are optional for the app to work.

**UNVERIFIED:** whether the Marketplace accepts apps that use Teamwork Graph, a Preview capability. Forge allows Preview in production ("What's coming", 28 Aug 2026), but Marketplace eligibility was not confirmed. ACTION: if the reviewer objects, remove the three scopes from the listing copy. The Jira fallback keeps the feature working.

## 7. Personal data handling

- **Personal data stored:** Atlassian account IDs only, in the audit tables and the reviewer cache (`reviewer_accounts`). No display names or team names are stored: the reviewer's name and teams are read from Jira and Teamwork Graph when shown. Work item summaries can appear in `verdicts.reasons`.
- **Not stored:** email addresses, avatars, IP addresses, tokens or credentials.
- **Purpose:** the audit trail (who checked, who approved, who paused) and the workflow validator's decisions.
- **Access:** only Jira admins, through "Ouch: agents", with an `ADMINISTER` check on every resolver call. The panel shows approvals for the open item to people who can open it.
- **Logs:** account IDs and issue keys appear in Forge logs from validator decisions and errors. `index.js` line 70 logs up to 300 characters of Jira error bodies, which can echo field values. ACTION: log only the status and Jira's `errorMessages` before submitting. Atlassian's security requirements say not to log user-generated content.
- **GDPR role:** Ouch acts on the customer's instructions, so it is a processor, and the customer is the controller. A DPA is needed only for processor apps. Because data never leaves Atlassian's platform, Atlassian's standard customer agreement and DPA cover the hosting. **UNVERIFIED:** whether the Marketplace expects a vendor DPA from a Forge-only app. Answer "no DPA" unless the form insists.

### Personal data reporting API: implemented

- Atlassian's user privacy guidelines for Forge (https://developer.atlassian.com/platform/forge/user-privacy-guidelines/) say "All apps storing personal data must report user personal data, using the Personal data reporting API". The Forge runtime wraps that API as `privacy.reportPersonalData` (https://developer.atlassian.com/platform/forge/runtime-reference/privacy-api/).
  - Report every 7 days (or the returned `Cycle-Period`), at most 90 accounts a request, with the scope `report:personal-data`.
  - Erase data for `closed` accounts; `updated` means a stored copy of profile data is stale.
- **What Ouch does** (`forge/src/privacy.js`, scheduled trigger `ouch-privacy-report`, `interval: week`, function `privacy-report`):
  - Collects every distinct account ID from every column that can hold one: `verdicts.actor_id` and the delegation chain, `agent_verdicts.actor_id`, `validator_decisions.actor_id/approved_by/simulated_by`, `clearance_settings.updated_by`, `agent_pause_events.account_id/by_account`, `lanes.agent_id`, `lane_events.agent_id/other_agent`, `agent_changes.agent_id`, `approvals.agent_id/approved_by/revoked_by`, `app_accounts.account_id/updated_by`, `reviewer_accounts.account_id` and the agent ID inside `comment_keys`. A test checks this list against every account column in `migrations.js`.
  - Reports them in batches of 90, sequentially. `updatedAt` is the earliest time Ouch stored that ID. A 429 waits `Retry-After` (at most 60 s, 3 retries); a 400 skips that batch; any other failure stops the run until next week.
  - For each `closed` account: deletes the rows about that account (its checks, cached verdicts, validator decisions as the mover, pauses of it, lanes and lane history, budget rows, approvals for it, its app-account entry, reviewer picks, comment keys, and checks delegated through it). Where it only appears as the person who acted on someone else's row, the column is cleared (`approved_by`, `simulated_by`, `updated_by`, `by_account`, `revoked_by`, `other_agent`); an approval it gave stays in force with `approved_by = 'closed-account'`. Check reasons that quoted its display name (a collision with its lane) are replaced with a fixed sentence before its lanes are deleted.
  - For `updated` accounts: nothing to refresh. Ouch stores no names, emails or avatars (`reviewer_picks`, which held names, was dropped by migration v028).
  - Idempotent and safe on failure: every statement is a parameterised DELETE/UPDATE that can run twice; an account that was only partly erased is still stored, so it is reported and erased again next week. A `privacy_runs` table (migration v034, counts only) stops a duplicate trigger invocation from reporting the same accounts twice in a cycle.
  - Logs carry counts and HTTP status codes only: no account IDs, keys or error bodies.
  - The API is an Atlassian endpoint called through the Forge runtime as the app: no egress, no web trigger, so Runs on Atlassian is unaffected (guarded by `test/admin.test.js` and `test/privacy.test.js`).
- **Answer:** "Stores personal data: Yes (Atlassian account IDs). Reports them weekly through the personal data reporting API and erases closed accounts."
- **Release note:** adding `report:personal-data` is a new scope, so this is a major version: admins must accept the upgrade (`forge install --upgrade` on test sites).

## 8. Retention and deletion

- **While installed:** rows are kept indefinitely, except that rows of closed Atlassian accounts are erased weekly (section 7). There is no age-based prune job, and the activity page reads up to 90 days. ACTION (recommended): a scheduled prune of `verdicts`, `validator_decisions`, `lane_events` and `agent_changes` older than 180 days, and of `reviewer_accounts` past their TTL and old `comment_keys`. This also keeps the database under Forge SQL's 1 GiB per installation.
- **On uninstall:** Forge soft-deletes the hosted data, keeps it 28 days for recovery, then deletes it. Source: Forge storage reference / hosted storage data lifecycle (found by search). **UNVERIFIED for Forge SQL specifically:** the Forge SQL page (updated 25 Nov 2026) does not state this.
- **On request:** the customer's admin can delete per-project settings and app account entries in the app. Full deletion means uninstalling. ACTION (optional): add a "Delete all Ouch data" button for admins.
- **Data in Jira** (comments, labels, properties, the demo project) remains after uninstall. It is customer Jira data, and an admin can delete it.

## 9. Authentication and authorisation (the form may ask for "security controls")

- **asUser for every user-initiated path:** panel, panel actions, Rovo actions, MCP tools, Teamwork Graph, admin pages.
- **asApp only where no user exists:** the trigger and walker, the workflow validator and the issue badge. Also for "See what Jira does", which deliberately moves the item as the app.
- **Resolver checks:**
  - The issue key comes from `context.extension`, never from the payload.
  - Keys must match `^[A-Z][A-Z0-9_]{0,9}-\d{1,9}$`, and account IDs are validated before they go into JQL.
  - The admin resolvers check the module key and Jira admin permission on every call.
  - Approvals are accepted only from `accountType: atlassian` (a person).
- **SQL:** every query uses bound parameters. The only inlined value is a numeric limit that Ouch clamps itself.
- **Fixed (confused deputy):** `tryAgentMove` ("See what Jira does") first checks, as the signed-in user, that they can view the item, are a person (`accountType: atlassian`) and hold `TRANSITION_ISSUES` on it (`GET /rest/api/3/mypermissions?issueKey=…&permissions=TRANSITION_ISSUES`). Only then does the app account move the item, so a view-only user cannot make the app move it. Marketplace security requirements say "you must verify the expected permissions" before acting as the app; this is that check, covered by tests.
- **Realtime:** global channels are not signed. Pings carry no data, so this is low risk. Optional fix: `signRealtimeToken`.

## 10. Vulnerability handling

- Reports go to GitHub private vulnerability reporting (https://github.com/Gary029/ouch/issues) or through Atlassian's Marketplace security program. Acknowledged within 1 business day; see `SUPPORT.md`.
- Fixes follow Atlassian's Marketplace security bug fix policy timeframes, by severity. **UNVERIFIED:** current day counts. Check https://developer.atlassian.com/platform/marketplace/security-bug-fix-policy/ before quoting numbers.
- Dependencies: `npm ci` from a lockfile. CI runs 175 tests on every push. ACTION (optional): enable Dependabot or `npm audit` in CI.
- No secrets in the app. Forge handles all authentication.

## 11. Runs on Atlassian

- Ouch uses Forge functions, Forge SQL, Forge events, Forge realtime and Atlassian APIs only. It has no remotes, no egress and no Connect modules.
- The README records that `forge eligibility` reported version 6.0.0, including the Teamwork Graph scopes, as eligible.
- The badge is "automatically detected and applied". It cannot be applied for (https://developer.atlassian.com/platform/marketplace/runs-on-atlassian/).
- ACTION: re-run `forge eligibility -e production` on the **listing copy** (new app ID) after deploying it to production, and save the output.
- Answer "Runs on Atlassian: eligible (per `forge eligibility`); badge pending listing". Do not claim the badge until the listing is live.
