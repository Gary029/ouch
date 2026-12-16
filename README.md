# Ouch

Before a person or an AI agent changes a Jira work item, Ouch shows what the change reaches, the path to each thing it reaches, and whether an agent is about to step outside its clearance.

Video: VIDEO_URL_TODO

![Ouch 3D blast radius in Jira](docs/img/panel.png)

Ouch is an Atlassian Forge app for Jira, built for Codegeist 2026 (Apps for Software Teams). It walks the work graph by fixed rules, shows you the result, and holds AI agents to a boundary.

## At a glance

| Claim | Proof |
|---|---|
| The demo change PAY-12 is a warn for a human (risk 43) and a stop for an agent (risk 55), because it sits 1 hop from a decision. | Breach path `PAY-12 -> PAY-11 Decision: retries max 3`. Pinned by the test "seeded demo pins the numbers" in [test/forge.test.js](test/forge.test.js). Data: [data/demo-workspace.json](data/demo-workspace.json) |
| In the replay engine, which knows each agent's real assignment, agent changes outside that assignment were stopped 3 of 3 times on each of the two named seeds. The Forge app does not look up the assignment yet; it applies the "too close to a decision, customer, incident or goal" rule. | [docs/replay-results.md](docs/replay-results.md) (only 3 such changes per seed, so treat it as a smoke test) |
| Compared with v1, false stops on safe changes fell from 31.6 to 6.8 of 32, but false warns rose from 0.3 to 20.3, averaged over 40 fresh seeds. | [docs/replay-results.md](docs/replay-results.md), rerun with `npm run replay` |
| Ouch is not a good incident predictor: mean AUC 0.553 on 40 fresh seeds (coin flip 0.500), warn-or-stop precision 21.1% against a 20.0% base rate. | [docs/replay-results.md](docs/replay-results.md) |
| No AI decides a verdict. The score is fixed rules over the graph. | [engine/risk.js](engine/risk.js) |
| The same check is reachable from the Jira panel, a Rovo agent and skill, an MCP server, and a trigger on assignment to an agent. | [forge/manifest.yml](forge/manifest.yml) |
| 58 tests pass, 16 of them negative cases (bad input, cycles, missing permissions, caps). | `npm test`, [test/](test/) |

Ouch does not predict incidents. We tested that and it doesn't work well: see [What we measured](#what-we-measured).

## See it in 2 minutes

In Jira:

1. Install Ouch on your site: INSTALL_LINK_TODO
2. Load the demo data. On your own site, go to Jira settings > Apps > Manage apps > Ouch > Get started and click **Load demo data**. It creates the project PAY with 14 linked work items, labelled ouch-demo. You need Jira admin permission. If your site already has a PAY project that Ouch did not create, Ouch refuses to write into it. Then open the demo work item "PAY-301 retry backoff" (key PAY-12 in a new project). The Ouch panel sits under the issue.
3. The panel opens as **Human**: risk 43, warn. The 3D view sends a shockwave out from PAY-12, one shell per hop. Reasons list the decision at 1 hop, the past incident INC-212 at 3 hops and the customer tickets at 4 hops.
4. Click **Agent**: risk 55, stop. The wave stops at the decision PAY-11, the clearance shell turns red and the breach path glows.
5. Assign PAY-12 to an app user (an AI agent). The trigger runs the check as an agent, posts a comment ("Ouch stopped this change", risk and counts only) and any open panel on PAY-12 reloads itself.

Without Jira (Node 20 or later, no dependencies at the root):

```sh
npm test && npm run replay
```

`npm test` runs 58 tests. `npm run replay` regenerates the synthetic org, scores 40 changes on the tuning seed, the held-out seed and 40 fresh seeds, and rewrites [docs/replay-results.md](docs/replay-results.md).

## How it works

```mermaid
flowchart LR
  J["Jira site<br/>issue links, parent/subtasks<br/>labels ouch-type-*<br/>issue property 'ouch'<br/>assignee (accountType app = agent)"] --> GS["graphSource.js<br/>breadth-first read as the user<br/>(as the app for the background trigger)<br/>max depth 6, max 80 issues"]
  GS --> E["engine/risk.js<br/>typed, directed walk, max 4 hops<br/>incident paths that start at the change<br/>agent clearance check"]
  E --> V["verdict<br/>pass / warn / stop<br/>score, reasons, paths, hand-to"]
  V --> P["Jira issue panel<br/>3D blast radius"]
  V --> R["Rovo agent + safe-change skill"]
  V --> M["MCP server (rovo:mcp)"]
  T["Trigger: assigned to an agent<br/>or issue updated"] --> Q["Queue + walker"] --> E
  Q --> C["Jira comment (risk and counts only)"]
  Q --> RT["Realtime signal: panel re-checks"]
```

### The graph

Ouch reads plain Jira. A label `ouch-type-decision` (or `incident`, `customer`, `goal`, `service`, `code`, `page`) sets a node's type; anything unlabelled is a work item. Issue links, parents and subtasks are edges. An issue property `ouch` holds a decision's version, the decision version an item was built on, and an incident's path (the chain that broke). An assignee whose account type is `app` is read as an agent. See [forge/src/graphSource.js](forge/src/graphSource.js).

### The walk

Impact flows the way failures flow: change, then code, then its service, then the services that depend on it, then customers, goals and incidents. People, teams, agents, decisions, pages and other work items are shown when reached, but impact never travels through them. Each node type has a weight, discounted by distance, and raw points map to 0..100 with `100 * (1 - exp(-raw / 100))`. Warn at 35, stop above 75. On a site with no `code` or `service` labels, work items carry impact instead.

### Past incidents are evidence, not a forecast

An incident counts only if its recorded path starts at something the change touches and the change's own walk runs along at least half of it. It then shows as a reason ("Same path as INC-212 March outage") and adds points.

### Agent clearance

In the engine, an agent gets a clearance: anchors (the work it was assigned), how far from them it may reach, and node types that must not sit close to the change. The Forge app uses one default for every agent, anchored on the item being checked (it does not look up the agent's assignment): reach 1, and no `decision`, `customer`, `incident` or `goal` within 2 hops. So in the app the rule that fires is "too close to a decision, customer, incident or goal". A breach is a fixed rule, separate from the score. It is always at least a warn, and it stops the change when the change has real impact (10 raw points or more).

### Every reason has a hop count

The panel shows reasons with hop counts, the score split (graph + incident path + clearance) and the breach path in 3D. The `explain-path` tool returns a shortest path step by step. It uses an undirected walk, so it can differ from the directed path used for scoring. For example: `PAY-12 -> PAY-2 retry.ts -> PAY-3 Payments API -> PAY-4 Checkout -> PAY-8 14 open customer tickets`.

## Atlassian features used

| Module or API | What Ouch does with it |
|---|---|
| `jira:issuePanel` (Custom UI, three.js) | The 3D blast radius, the verdict, the Human/Agent toggle. Falls back to a 2D SVG when WebGL is not available. |
| `rovo:agent` | The Ouch agent. Its prompt ([forge/prompts/agent.md](forge/prompts/agent.md)) tells it to report the verdict first and never invent a reason. |
| `rovo:skill` | `safe-change` ([forge/skills/safe-change/SKILL.md](forge/skills/safe-change/SKILL.md)): check before editing, obey the verdict, cite only tool output. |
| `action` (3) | `check-change`, `context-pack`, `explain-path`. Shared by the Rovo agent and the MCP server. |
| `rovo:mcp` | Exposes the same three actions to MCP clients such as Claude Code or Cursor. A site admin has to enable external MCP exposure. Agent skill for those clients: [skills/ouch-mcp](skills/ouch-mcp). |
| `trigger` | `avi:jira:assigned:issue` (checks as an agent when the assignee is an app account, and comments if not pass) and `avi:jira:updated:issue` (re-checks as a human, no comment). |
| `consumer` + `@forge/events` queue | The walk runs off the trigger path, in a 300 s function. |
| `@forge/realtime` | After a background check, tells open panels on that issue to re-check. |
| Forge SQL | Logs each verdict (issue key, actor kind, score, verdict, reasons). |
| `jira:adminPage` (Custom UI, `useAsGetStarted`) | `Ouch demo data`: one button that creates the demo project PAY on your site, or recreates its work items. Runs as the signed-in admin. |
| Teamwork Graph | Not used. The graph is read from the Jira REST API. |

## Security model

- Reads made for a person or their agent (panel, Rovo, MCP) go through `api.asUser()`, so Ouch never shows a work item the caller cannot open. Items it cannot read are skipped.
- `api.asApp()` is used only for the assignment trigger's walker.
- The admin page runs as the signed-in user, so Jira decides whether they may create the demo project. Its resolver is a separate function from the panel's, and it also refuses any call whose module is not the admin page. It returns only the project key, the created count and the key range; errors reach the browser as a short generic message.
- The admin page writes only into a PAY project that Ouch created, marked with the project property `ouch-demo`. If PAY exists and is not Ouch's, it stops before any write. Recreate deletes only the work items Ouch listed in its completion marker (project property `ouch-demo-complete`).
- The panel checks only the issue it is open on, taken from the Forge context, never a key sent by the browser. Every key from Rovo, MCP or the queue must match `^[A-Z][A-Z0-9_]{0,9}-\d{1,9}$`.
- No web triggers, no remote back ends and no external egress. Version 5.0.0 is eligible for Runs on Atlassian: `forge eligibility` reports it eligible after deploy.
- The realtime message carries no issue data, only `{ phase: 'verdict' }`; each panel then re-reads with its own user's permissions.
- The automatic comment has the risk score and counts by type, never labels of linked items, since readers of the comment may not be allowed to see them.
- The graph read is bounded (6 link levels, 80 issues) and the walk is bounded (4 hops, 200 nodes per hop).
- `manage:jira-project` and `manage:jira-configuration` are in the scopes because the admin page can create the demo project. `write:jira-work` is for the comment, the demo work items and issue properties.

## What we measured

We built a blind replay: a generator creates a synthetic org (about 120 nodes, 40 changes, 8 incidents) from a hidden causal model, Ouch scores every change without seeing the labels, and only then are the labels loaded. Tests check that the workspace carries no ground truth and that removing the future does not change a verdict. Everything is synthetic, so these are numbers about a simulated organisation.

Averages over 40 fresh seeds that were never used for tuning:

| Measure | Flag every change | v1 | v2 (shipped) |
|---|---|---|---|
| Score AUC | 0.500 | 0.512 | 0.553 |
| Seeds with AUC below 0.5 | - | 1 of 40 | 12 of 40 |
| Precision of warn-or-stop | 20.0% | 20.0% | 21.1% |
| Recall of warn-or-stop | 100% | 100.0% | 90.0% |
| False stops (of 32 safe changes) | 0 | 31.6 | 6.8 |
| False warns (of 32 safe changes) | 32 | 0.3 | 20.3 |

What that means:

- Ouch does not predict incidents. Its ranking is barely better than a coin flip and is worse than one on 12 of 40 seeds. For scale, the simulator's own hidden incident probability reaches only 0.718 mean AUC.
- v1 stopped almost everything. v2 stops far less (6.8 false stops of 32 instead of 31.6), but it warns on most safe changes (20.3 of 32). A warn means "look at this", nothing more.
- In the replay engine, which anchors each agent's clearance on its real assignment, the 3 agent changes outside their assignment were all stopped on each of the two named seeds. That is a small sample. The Forge app anchors on the item being checked instead (see [Agent clearance](#agent-clearance)).
- The agent guard is strict. On the held-out seed it stopped 4 of 8 in-scope agent changes because a decision, customer, incident or goal sat within 2 hops. That is the policy as designed. Clearance breaches account for 5 of that seed's 6 false stops.
- v2's propagation rules were written with the generator's source visible and mirror its causal rule. The replay tests whether the rules are implemented well, not whether they are the right rules for a real organisation.

Full protocol, the tuning and held-out seeds, the design log and every change: [docs/replay-results.md](docs/replay-results.md).

## Limits

- The demo data is fictional and the replay is synthetic. Ouch has not been run against a real organisation's history.
- The graph is only as good as the links and labels on the site. Missing links mean a missing radius.
- On Jira, service dependencies are plain issue links, so impact between services travels both ways. The engine supports directed `depends_on`, but the Jira graph source does not produce it.
- On a site with no `ouch-type-*` labels, Ouch falls back to walking through work items. That reaches more and flags more, and the replay does not measure it.
- Every agent gets the same default clearance, anchored on the item being checked, not on the agent's assignment. There is no per-agent clearance setting in the app yet.
- Rovo and MCP callers say whether the actor is an agent through `actorKind`. Ouch does not detect the caller. The skills tell agents to pass `agent` and to use it when unsure.
- Teamwork Graph is not used for the blast radius (see the table above).

## Build from source

Engine and tests (no Atlassian account needed, no dependencies at the root):

```sh
npm test          # syncs engine/ into forge/src, then runs 58 tests
npm run replay    # synthetic blind replay, rewrites docs/replay-results.md
```

Forge app (needs an Atlassian developer site). The CLI is pinned to 14.2.0 because Forge CLI 15 and later need Node 24.22.1 or later. In Windows PowerShell, call `forge.cmd` instead of `forge`.

```sh
npm install -g @forge/cli@14.2.0
forge login
cd forge
npm ci
npm run build     # sync engine, bundle the panel and the admin page with esbuild
forge register    # once, to get your own app id
forge deploy -e development
forge install -e development --site <your-site>.atlassian.net --product jira
```

To load the demo project, go to Jira settings > Apps > Manage apps > Ouch > Get started and click **Load demo data**. Ouch refuses an existing PAY project it did not create. In a new project the keys start at PAY-1, and "PAY-301 retry backoff" is PAY-12. Tick **Recreate** to delete and recreate the demo work items.

CI runs `npm test` on every push and pull request. The deploy workflow tests, then deploys to Forge when secrets are set: [docs/CICD.md](docs/CICD.md).

## Licence

MIT. See [LICENSE](LICENSE).
