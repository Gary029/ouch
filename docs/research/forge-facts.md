# Forge platform facts (Track 3, docs part)

Researched 17 Dec 2026. Docs and code reading only: nothing was deployed and the Jira site was not touched. Confidence: **H** means the official page or spec says it outright, **M** means official but indirect, or community-backed, **L** means inference.
Ground truth used: `forge/manifest.yml`, `forge/src/{index,validator}.js`, the globally installed `@forge/cli` 14.2.0 (bundled `@forge/manifest` 13.7.0), and the Jira REST v3 OpenAPI spec (`dac-static.atlassian.com/cloud/jira/platform/swagger-v3.v3.json`, fetched 17 Dec 2026).

## Summary table

| # | Fact | Answer | Source | Conf. | Live check needed |
|---|---|---|---|---|---|
| a | `jira:issueContext` dynamicProperties | Payload is `{ cloudId, extension: { type: "jira:issueContext", issue: {id,type,key,typeId}, project: {id,type,key} } }`. No user or accountId is documented. The handler returns `{ status: { type, value } }`. It re-runs on first render (first expand) and again on **collapse**. Status types are `badge` (label is a numeric string such as `'3'`), `lozenge` (`value.type` is one of `default`, `inprogress`, `moved`, `new`, `removed`, `success`) and `icon` (`value.url` is a `resource:` or `data:image` URI). The value always needs `label`. | [issue context](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-context/) | H | Yes. Log the payload and check whether `context.accountId` is present |
| b | entityProperty `type` values | Allowed types are `number`, `text`, `string`, `user` and `date`. There is **no `boolean`**, so store `"true"`/`"false"` as `string`. `string` supports `=` and `!=` only (exact). `text` supports `~` and `!~` only (no `=`, no ORDER BY). `number` and `date` support `=`, `!=`, `<`, `<=`, `>`, `>=` and ordering. `user` supports `=`, `!=` and `currentUser()`. The limit is **100 indexed values across all `jira:entityProperty` modules**; Ouch uses 7. | [entity property](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-entity-property/) | H | No |
| c | `ignoreSelf` and `selfGenerated` | Both exist. The trigger reference defines `filter.ignoreSelf` as "Ignore and filter out self-generated events". The Jira events reference now lists **`selfGenerated` (boolean)** on issue events: "whether the event was triggered by the app receiving it". Community threads (2025–26) report loops despite `ignoreSelf`, and one reports an `asApp` update arriving with `selfGenerated:false`. Delivery can take "up to 3 minutes". | [trigger](https://developer.atlassian.com/platform/forge/manifest-reference/modules/trigger/), [Jira events](https://developer.atlassian.com/platform/forge/events-reference/jira/), [loop thread](https://community.developer.atlassian.com/t/ignoreself-true-not-stopping-trigger-loop-on-issue-update/94193), [selfGenerated thread](https://community.developer.atlassian.com/t/what-is-the-selfgenerated-property-in-a-forge-event/99627) | H that both exist; M that they are unreliable | Yes |
| d | Does an app's property PUT emit `avi:jira:updated:issue`? | **Probably not.** The Jira events list (56 events) has **no issue-property event**, and an entity property is not an issue field, so it creates no changelog entry and, by Jira's long-standing behaviour, no issue-updated event. No doc states this outright. A label write (the `ouch-approved` mirror) **is** a field change and does fire the event. | [Jira events](https://developer.atlassian.com/platform/forge/events-reference/jira/) (absence) | M | Yes, this is the main one |
| e | Add the Forge validator via `/rest/api/3/workflows/update` | Rule `ruleKey: "forge:expression-validator"`, with `parameters.key = "ari:cloud:ecosystem::extension/{appId}/{environmentId}/static/{moduleKey}"`. Scope is `manage:jira-configuration` (beta granular: `write:workflow:jira`). Ouch already declares the classic scope. Doing it programmatically is possible. Doing it **automatically on install** is technically possible but not recommended; see §e. | REST v3 spec (`workflowCapabilities` description, "Forge rules"; `updateWorkflows` security) | H for shape and scope; M that it works from Forge `asApp` | Yes |
| f | `app.rovo` and CLI 14.2 | `app.rovo: { tag ≤8 chars, description ≤100, keywords[] ≤50 chars combined }` is **required when the manifest has `rovo:skill` or `rovo:mcp`**. Ouch has both. Enforcement starts **5 Jan 2027** (CHANGE-3601). Deployments without it will be blocked, but existing deployed versions are not affected. The schema bundled with CLI 14.2.0 (`@forge/manifest` 13.7.0) has **no `rovo` on App**, with `additionalProperties:false`. So on 14.2, adding it will very likely fail `forge lint`/`deploy`. A community post (15 Dec 2026) says `@forge/manifest` 13.10/13.11-next still lacks it, yet CLI 16.1.0 deploys it. | [manifest ref](https://developer.atlassian.com/platform/forge/manifest-reference/), [rovo:mcp](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/), [community 104841](https://community.developer.atlassian.com/t/forge-manifest-schema-has-no-app-rovo-but-the-cli-now-asks-for-it/104841), local `manifest.d.ts` | H for rule and date; M for the 14.2 behaviour | Yes |
| g | MCP bridge: does a thrown error become `isError`? | **Not documented.** The `rovo:mcp` page (Preview) covers only `tools: [actionKey]`, OAuth 2.1 consent, "subject to the invoking user's own permissions", and admin opt-in per installation. It says nothing about result mapping, errors or timeouts. Community reports show Rovo MCP failures reaching clients as a generic "We are having trouble completing this action". Safe pattern: **never throw**. Return a normal result such as `{ ok:false, error:"…" }` so the model sees the text. | [rovo:mcp](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/), [community](https://community.atlassian.com/forums/Rovo-questions/Rovo-MCP-tools-returning-quot-We-are-having-trouble-completing/qaq-p/3225289) | L | Yes |
| h | Validator timeout; team-managed | No validator-specific timeout is documented. The limits page gives **55 s for action and web-trigger functions**, and `timeoutSeconds` (up to 900) applies only to consumer and scheduled functions, so it cannot be raised for the validator. Community reports show "Limit of 25.01 seconds" for synchronous functions. Ouch's own 15 s deadline (`validator.js:76`) is safely under both. **Team-managed works only when declared**: `projectTypes: [company-managed, team-managed]`. The default is company-managed only, and Ouch declares both. When a validator fails, post functions don't run. If the app is uninstalled, the validator evaluates to false. | [validator](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-workflow-validator/), [limits](https://developer.atlassian.com/platform/forge/limits-invocation/), [25 s thread](https://community.developer.atlassian.com/t/timeout-issue-in-forge-post-function/95222) | H for team-managed; M for the timeout | Optional (time a cold validator call) |

Also from the validator page (H): the function receives `{ issue:{id,key}, configuration?, context:{cloudId}, user:{accountId}, transition:{from?,to}, modifiedFields }` and returns `{ result:boolean, errorMessage }`. So the mover's accountId is `args.user.accountId`, and that is what a Rovo agent's transition will show (Track 2b).

## e in detail: adding the Ouch validator to an existing workflow

**Endpoints** (REST v3 spec, 17 Dec 2026):

| Step | Request | Scope |
|---|---|---|
| Read | `POST /rest/api/3/workflows` body `{"projectAndIssueTypes":[{"projectKey":"PAY","issueTypeId":"10001"}]}` (or `workflowNames`/`workflowIds`) | `manage:jira-configuration` (beta `read:workflow:jira`) |
| Optional | `GET /rest/api/3/workflows/capabilities?projectId=…&issueTypeId=…` lists available rules, including Forge ones and their keys | same |
| Dry run | `POST /rest/api/3/workflows/update/validation` body `{"payload": <update body>}` | `manage:jira-configuration` (beta `write:workflow:jira`) |
| Write | `POST /rest/api/3/workflows/update` | `manage:jira-configuration` (beta `write:workflow:jira`) |

Permissions: *Administer Jira* for global workflows, or *Administer projects* for project-scoped (team-managed) workflows. The Connect scope is `INACCESSIBLE`; that does not apply to Forge, which uses the OAuth scopes above.

**Body shape.** `WorkflowUpdate` requires `id`, `statuses`, `transitions` and `version`. Send back **every** transition and status exactly as read, because the update replaces the workflow's transitions. Change only the target transition's `validators` array:

```json
{
  "statuses": [ /* every status the workflow uses, as returned by the read: statusReference, name, statusCategory, description */ ],
  "workflows": [{
    "id": "<workflow id from read>",
    "version": { "id": "<version.id from read>", "versionNumber": <versionNumber from read> },
    "statuses": [ /* workflow.statuses from read: statusReference, layout, properties */ ],
    "transitions": [
      /* every other transition unchanged */
      {
        "id": "31", "name": "Done", "type": "DIRECTED",
        "toStatusReference": "<done status ref>",
        "links": [ /* unchanged */ ], "actions": [ /* unchanged */ ], "triggers": [], "properties": {},
        "validators": [
          /* existing validators unchanged, then: */
          {
            "ruleKey": "forge:expression-validator",
            "parameters": {
              "key": "ari:cloud:ecosystem::extension/66484f8c-7ce8-42ad-945a-13ac07de1eed/<environmentId>/static/ouch-agent-guard",
              "config": "{}",
              "id": "<new random UUID>",
              "disabled": "false",
              "tag": ""
            }
          }
        ]
      }
    ]
  }]
}
```

- `environmentId` differs between development, staging and production. Get it at runtime from `getAppContext().environmentAri` in `@forge/api` 8.6.1. Its format is `ari:cloud:ecosystem::environment/{appId}/{envId}`, so take the last segment. The module key is `ouch-agent-guard`.
- The spec describes the Forge rule parameters as: `key` "the identifier for the Forge app", `config` "the persistent stringified JSON configuration", `id` "the ID of the Forge rule", plus `disabled` and `tag`. All values are strings.
- Ouch's validator has no config UI. Whether `config` should be `""` or `"{}"` is unverified. The community poster used `""`. Copy whatever the hand-configured read returns.
- The response may carry a `taskId` (async) when statuses migrate. Adding a validator should not need migration.
- Known failure modes (community, 5 Apr 2026, [thread](https://community.developer.atlassian.com/t/forge-workflow-validator-deployment-via-rest-api-returns-invalid-request-payload-or-update-in-progress/100057)): (1) using the manifest module key as `ruleKey` gives "Invalid Request Payload", which the `forge:expression-validator` wrapper fixes; (2) `"Other workflow updates are in progress. Check the workflow editor…"` even with no open draft. No staff answer was posted. Plan for a retry, then fall back to the manual steps.

**Possible on install?**
- **Technically yes (M).** The `avi:forge:installed:app` lifecycle trigger runs as the app. `asApp().requestJira(route\`/rest/api/3/workflows/update\`)` with `manage:jira-configuration` should be authorised, because the app user is granted admin-level access by that scope. The docs neither say that Forge `asApp` is allowed nor that it is excluded. Community posts show apps calling this endpoint, but none confirms `asApp` from an install trigger.
- **Not recommended.** On install the PAY project does not exist yet; the seed creates it. Silently editing a customer's workflows on install will also concern Marketplace and security reviewers and admins. If the update fails mid-way, the admin has no feedback.
- **Recommendation for Ouch.** Do it in the admin's own action. When the admin clicks "Load demo data" (seed), add the validator to the PAY workflow's transitions, `asUser()` if available, otherwise `asApp()`. Run the dry run first. If it fails, fall back to the "guard missing" message with the manual steps (persona-review gap 1a). Never touch workflows other than the demo project's.

## Live checks for the lead (in order of value)

1. **(e) Rule key from a hand-configured workflow.** This is read only; nothing changes until step 1d.
   a. In the Jira UI, open the PAY workflow (Project settings → Workflows → Edit). Add rule → Validate details → "Ouch: stop unsafe agent changes" on one transition. Publish.
   b. Find the IDs. Use `GET /rest/api/3/project/PAY` for the project id and `GET /rest/api/3/issuetype/project?projectId=<id>` for the issue type id.
   c. Read the workflow: `curl -u EMAIL:API_TOKEN -H 'Content-Type: application/json' -X POST https://SITE.atlassian.net/rest/api/3/workflows -d '{"projectAndIssueTypes":[{"projectKey":"PAY","issueTypeId":"<id>"}]}'`. In the transition's `validators`, note the exact `ruleKey`, `parameters.key` (including the environmentId), `config`, `disabled` and `tag`. Compare `parameters.key` with `getAppContext().environmentAri` logged from any function.
   d. Delete the rule in the UI. Then POST the same read body, with the validator re-added and a new UUID, to `/rest/api/3/workflows/update/validation` (`{"payload": …}`), then to `/rest/api/3/workflows/update`. Confirm that the editor shows the rule again.
   e. Repeat 1d from inside the app (`asApp().requestJira`, for example from a temporary admin resolver). This confirms that Forge can call the endpoint with `manage:jira-configuration`.
2. **(d) Property-write event.** Run `forge logs -e development --since 5m` while the panel or walker writes the `ouchVerdict` property on PAY-12. Do not change any field. Wait 3 minutes. No `on-change` invocation for that write means no loop and no cost. Then add or remove the `ouch-approved` label and confirm that one invocation does arrive.
3. **(c) Self events.** Temporarily log `event.selfGenerated` and `event.atlassianId` in `onChange`. Make an `asApp` field update (for example the label from the panel's approve). Check whether `ignoreSelf` drops the event, or whether it arrives with `selfGenerated:false` and the app's `atlassianId`. Keep the `/myself` comparison (index.js:45) either way.
4. **(a) issueContext payload.** Temporarily add `console.log(JSON.stringify(payload), JSON.stringify(context))` in `badge.status`. Open PAY-12, expand and collapse the context. Look for an accountId in `context` and confirm the collapse re-run.
5. **(f) `app.rovo` on CLI 14.2.** In a scratch copy of the manifest, add `app.rovo: {tag: ouch, description: "Checks who and what a Jira change hits before people or AI agents make it", keywords: [blast-radius, change-risk, agents]}` (keywords total 37 chars). Run `forge lint`. If it fails on an unknown property, install `npm i -g @forge/cli@latest` and lint again. The fix must deploy before 5 Jan 2027, but the Codegeist deadline (22 Dec) comes first, so it is not a submission blocker.
6. **(g) MCP errors.** From Claude Code via the Ouch MCP, call `check-change-mcp` with `issueKey: "NOPE-1"`. See whether the client shows `isError:true` and the message, or a generic failure. If generic, make the handlers return the error as a normal result.
7. **(h) Optional.** Time a cold validator run on PAY-12 from `forge logs`, and keep it under 15 s.
