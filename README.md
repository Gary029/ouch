![Ouch](docs/img/banner.png)

# Ouch

Ouch shows what a Jira change reaches and the path to each thing, then holds AI agents to that boundary: Jira refuses an agent's move until a person approves it.

- Video (under 3 minutes): VIDEO_URL_TODO
- Install on your Jira Cloud site: INSTALL_LINK_TODO
- Codegeist 2026, Apps for Software Teams. A Forge app for Jira with a Rovo agent, an MCP server and Teamwork Graph.

![Ouch panel on PAY-12](docs/img/panel.png)

## Why

In February 2026 an AI coding agent ran `terraform destroy` against the wrong state file and removed the DataTalks.Club course platform's production database and its snapshots. The platform was down about 24 hours. The owner wrote: "I over-relied on the AI agent to run Terraform commands." ([post-mortem](https://aishippingblog.com/p/how-i-dropped-our-production-database))

The task was small. Its reach was not. Atlassian's own April 2022 review found the same gap in a human change: the deletion script "followed our standard peer-review process that focused on which endpoint was being called" ([post-incident review](https://www.atlassian.com/blog/atlassian-engineering/post-incident-review-april-2022-outage)). Review looked at the call, not at what it reached.

- "Roughly 70% of outages are due to changes in a live system" ([Google SRE book](https://sre.google/sre-book/introduction/)).
- 49.8% of organisations confirmed or suspect an AI agent took an unintended or unauthorized action in the past 12 months. Only 17.5% can automatically stop an agent mid-action ([Salt Security survey, reported Nov 2026](https://campustechnology.com/articles/2026/11/18/survey-half-of-companies-confirm-unauthorized-ai-agent-actions.aspx)).
- 53% say AI agents have exceeded their intended permissions ([Cloud Security Alliance for Zenity, Apr 2026](https://cloudsecurityalliance.org/articles/more-than-half-of-organizations-experience-ai-agent-scope-violations-cloud-security-alliance-study-finds)).
- The OWASP Top 10 for Agentic Applications 2026 asks for "blast-radius guardrails such as quotas, progress caps, circuit breakers" ([ASI08](https://genai.owasp.org/agentic-applications-2026/asi08-cascading-failures/)) and names delegation "without applying least-privilege scoping" as a risk ([ASI03](https://genai.owasp.org/agentic-applications-2026/asi03-identity-and-privilege-abuse/)).

Agents now take work in Jira, so Ouch puts the check there. It sees only what is in Jira (work items, links, labels). It stops an agent at a guarded Jira transition, or when the agent asks Ouch before it acts.

## Try it in 5 minutes

You need a Jira Cloud site where you are a Jira admin.

1. Install Ouch: INSTALL_LINK_TODO
2. Open Jira settings (gear) > **Apps**. In the sidebar, under Ouch, open **Ouch demo data** (the get-started page, `/jira/settings/apps/get-started/<appId>/<envId>`). Click **Load demo data**. Ouch creates the company-managed project PAY with 14 linked work items labelled `ouch-demo`. It refuses to write into a PAY project it did not create.
3. Open **PAY-12** ("PAY-301 retry backoff"). The Ouch panel is on the work item.
   - **Change by a person**: risk 43, warn. A shockwave goes out from PAY-12, one shell per hop.
   - **Change by an AI agent**: risk 55, stop. The wave stops at the decision PAY-11 "retries max 3", one hop away, and the breach path glows.
4. Add the guard to the workflow (once, as an admin): Project settings > **Workflows** > edit the PAY workflow > select the transition into **In Progress** > **Rules** > **Add rule** > **Validate details** > **Ouch: stop unsafe agent changes**. Do the same for the transition into **Done**, then save. In a team-managed project: Project settings > **Work types** > **Edit workflow** > the transition > **Add rule** > **Validate details**.
5. Assign PAY-12 to a Rovo agent (or another assignable app account). Ouch checks it as that agent and comments "Ouch stopped this change".
6. Ask the agent to move PAY-12 to **In Progress** (for a Rovo agent, in its chat). Jira refuses the agent's transition: *Ouch stopped this: PAY-12 → PAY-11 (a decision outside the agent's clearance). A person can approve it in the Ouch panel on this work item.* The guard decides by who makes the transition: if you drag the card yourself, it goes through, because people are never blocked.
7. In the Ouch panel, click **Approve as a person**. Ouch records who approved, when, and for which agent. Ask the agent again. It goes through.
8. Open Jira settings > **Apps** > **Ouch agent activity**. The refusal, the override and the person who approved are listed. Pause the agent there: every guarded transition it makes is refused, and an approval does not lift a pause.

No agent to assign? Steps 1 to 3 show the whole verdict. The agent view runs the same clearance rule the guard runs.

Without Jira (Node 20 or later, no dependencies at the root):

```sh
npm test          # 175 tests
npm run replay    # synthetic blind replay, rewrites docs/replay-results.md
```

## At a glance

| Claim | Proof |
|---|---|
| PAY-12 is a warn for a person (43) and a stop for an agent (55): the decision PAY-11 is 1 hop away. | "seeded demo pins the numbers" in [test/forge.test.js](test/forge.test.js); [test/clearance.test.js](test/clearance.test.js) |
| Jira refuses an agent's transition on a stop and names the path. A person making a transition is never blocked. | [test/validator.test.js](test/validator.test.js) |
| Only a person can approve, in the Ouch panel. The approval is recorded and tied to the current agent. A label added by hand or through the API does not let an agent through. | [test/validator.test.js](test/validator.test.js), [test/panelActions.test.js](test/panelActions.test.js) |
| A second agent on overlapping work is held, with the shared items and the item holding the lane. | 24 tests in [test/multiagent.test.js](test/multiagent.test.js) (lanes, budget, delegation, handoff) |
| Every agent check, refusal, approval and pause is recorded, and only Jira admins can read it. | 17 tests in [test/activity.test.js](test/activity.test.js) |
| Agent changes outside their assignment: 119 of 120 stopped over 40 fresh synthetic seeds. | [docs/replay-results.md](docs/replay-results.md) |
| Ouch does not predict incidents: mean AUC 0.553 over 40 fresh seeds, against 0.500 for a coin flip. | [docs/replay-results.md](docs/replay-results.md) |
| On a real Jira (MariaDB, 13,656 issues), the links-only path reached the later regression for 8.7% of 312 pairs. | [docs/realworld-results.md](docs/realworld-results.md) |
| No AI decides a verdict. The score is fixed rules over the graph. | [engine/risk.js](engine/risk.js) |
| The panel works from 320 to 720 px, light and dark, 3D and 2D, by keyboard and with reduced motion. | 307 panel checks and 17 activity-page checks in the browser suite, [test/ui/README.md](test/ui/README.md) |

## What it does

### Blast radius

Ouch walks the Jira work graph from a work item through links, parents and subtasks. A label such as `ouch-type-service` or `ouch-type-decision` gives an item a type; anything else is a work item. Impact flows the way failures do: change, code, its service, the services that depend on it, then customers, goals and incidents. Link direction counts: if A blocks B, a change to A reaches B, and a change to B does not reach A. Every reason in the panel has a hop count and a path. A past incident counts only if its recorded path starts at something this change touches.

### A guardrail for AI agents

An agent's clearance is anchored on the work it was given:

- Workflow guard and assignment trigger: the agent's open assigned work items (up to 20), plus the item itself.
- Rovo and MCP: the `taskKey` the agent states, which counts only if that item is assigned to the caller (otherwise the check fails closed: "not assigned to you"); else the caller's open assigned work items; else nothing, so every change is outside clearance.

By default an agent may reach 1 hop from that work, and no decision, customer, incident or goal may sit within 2 hops of the change. A breach is a fixed rule, separate from the score.

Every MCP call is checked as an agent, whatever the caller says. A Rovo check is an agent check unless the caller says a person makes the change.

### Real blocking

The workflow validator **Ouch: stop unsafe agent changes** decides by who makes the transition. A person is never blocked, even on a paused agent's item. An app account is checked as an agent, even if it reassigned the item to a person first. On a stop, Jira refuses the transition and the message names the path, with work item keys only. Ouch reuses a verdict under 10 minutes old if the item has not changed since. Otherwise it walks up to 40 items and 4 hops within a 9 s guard. If the check fails or times out, the agent's transition is refused (fail closed) and the message says how to get it through.

A person lets an agent through with **Approve as a person** in the Ouch panel. Ouch records who approved, when, and for which agent. The label `ouch-approved` appears on the item as a visible mirror; adding that label by hand or through the API does not let an agent through. An approval belongs to the agent the item was assigned to and is void once the item is reassigned. The panel can also ask the next expert to review, as a comment with an @mention.

### Multi-agent

- **Collision radar.** When an agent starts work (assigned, moved to In Progress, or a Rovo or MCP check on a verified task with no breach), Ouch records a lane: the services, code and high-risk items its change reaches. If a second agent's change overlaps an open lane, the first agent keeps it. The second gets a warn (shared code only) or a stop (a shared service or high-risk item), and the guard holds its transitions with a message naming the shared items and the holding item. It waits, or a person approves and the lane is shared. Lanes end on Done, on reassignment, or after 24 hours. Lanes opened from a person's own login (MCP or Rovo) never block app agents. People are never blocked; they see the overlap "for information". Open panels on both items redraw, and the shared nodes turn amber.
- **Daily blast budget** (OWASP ASI08 quotas and progress caps). Per project and UTC day: at most 5 agent changes touching one service, and at most 20 high-risk items reached per agent. Only allowed or approved agent moves count. Over budget, the guard refuses.
- **Delegation** (OWASP ASI03). When an agent acts for another (`onBehalfOf`, or the issue property `ouch.delegatedFrom`), its clearance is the overlap of both: anchors inside both reaches, the smaller reach, the larger guard distance, the union of protected types. Delegation can only narrow. At most 3 hops; loops are refused and fail closed. The chain is recorded.
- **Handoff.** A stopped change names who can take it: the next expert, and another agent whose clearance covers the change if there is one. It appears in the panel, the comment and the guard's message.

### Governance

- **Ouch agent activity** (Jira admins only): every agent check, guard decision (allowed, blocked, overridden with the approver), pause and resume, and lane event. Last 24 hours, 7, 30 or 90 days; filter by agent or to blocked and overridden; CSV export with spreadsheet formulas neutralised.
- **Pause an agent.** The guard refuses all its guarded transitions, and Rovo and MCP checks return stop. An approval does not lift a pause. Every pause and resume is recorded with who and when.
- **Clearance settings**, default and per project: reach 0 to 3, guard distance 1 to 4 hops, protected item types, the two daily budgets, and an optional "big components count less" (hub cap, off by default). If settings cannot be read, the strictest values apply. Each verdict says which settings it used.

## How it works

```mermaid
flowchart LR
  J["Jira: links, parents, subtasks,<br/>labels ouch-type-*, issue property ouch,<br/>assignee (app account = agent)"] --> GS["graphSource.js<br/>breadth-first read, 6 levels, 80 items<br/>directional link table"]
  GS --> E["engine/risk.js<br/>typed, directed walk, 4 hops<br/>clearance check"]
  E --> V["verdict: pass / warn / stop<br/>score, reasons, paths, handoff"]
  V --> P["Issue panel, 3D"]
  V --> R["Rovo agent and skill"]
  V --> M["MCP server"]
  V --> T["Assignment trigger: comment"]
  V --> W["Workflow validator: refuse or allow"]
  SQL[("Forge SQL<br/>lanes, budget, settings,<br/>pauses, audit")] <--> V
  V --> RT["Realtime: data-free ping,<br/>open panels re-check"]
  TWG["Teamwork Graph<br/>who worked on what is reached<br/>2 s timeout, Jira fallback"] --> V
```

The link table: Blocks (A blocks B means B depends on A) and link types named "depends on", "requires" or "needs" are dependencies. Problem/Incident links join a cause and its incident and are walked both ways. Duplicate, Cloners, Relates and anything else are undirected. When it loads the demo, Ouch picks a dependency link type if the site has one, else Blocks.

The score maps raw points to 0 to 100 with `100 * (1 - exp(-raw / 100))`. Warn at 35, stop above 75. A clearance breach is at least a warn, and a stop when the change has real impact (10 raw points or more).

For the handoff, the panel asks Teamwork Graph, as the signed-in user, who was assigned to or updated the most reached items in the last 30 days, and which teams they are in. If it does not answer within 2 s, returns an error, or returns nothing, Ouch keeps the person it picked from Jira.

## Atlassian features used

| Module or API | What Ouch does with it |
|---|---|
| `jira:issuePanel` (Custom UI, three.js) | The 3D blast radius, verdict, person/agent toggle, collision view, Approve as a person, Ask to review. 2D SVG fallback without WebGL. |
| `jira:workflowValidator` | **Ouch: stop unsafe agent changes**. Refuses an agent's transition on a stop, a held lane, a spent budget or a pause. Company-managed and team-managed projects. |
| `jira:adminPage` (2) | **Ouch demo data** (`useAsGetStarted`) loads the PAY project. **Ouch agent activity** holds the audit, pause and clearance settings. |
| `rovo:agent`, `rovo:skill` | The Ouch agent ([prompt](forge/prompts/agent.md)) and the `safe-change` skill ([skill](forge/skills/safe-change/SKILL.md)): check before changing, report the verdict first, never add `ouch-approved`. |
| `action` (6) | `check-change`, `context-pack`, `explain-path` for Rovo; `check-change-mcp`, `context-pack-mcp`, `explain-path-mcp` for MCP, which always check as an agent. |
| `rovo:mcp` | The three MCP tools for Claude Code, Cursor and other clients. A site admin enables external MCP exposure. Client skill: [skills/ouch-mcp](skills/ouch-mcp). |
| `trigger` | `avi:jira:assigned:issue`: on assignment to an agent, check, comment and open its lane. `avi:jira:updated:issue`: re-check, and release lanes on Done or reassignment. |
| `consumer`, `@forge/events` | The trigger's walk runs off the event path, in a 300 s function. |
| Forge SQL | Verdicts, guard decisions with the approver, lanes and lane events, daily usage, pauses, clearance settings. Append-only migrations. |
| `@forge/realtime` | Data-free pings (`{ phase: 'verdict' }`, `{ phase: 'lanes' }`) tell open panels to re-check with their own user's permissions. |
| Teamwork Graph | The curated queries `atlassianUserWorkItems` and `atlassianUserInTeams` for the handoff, behind a 2 s Jira fallback. |

## Security model

| Path | Runs as | Why |
|---|---|---|
| Panel, panel actions, Rovo, MCP, Teamwork Graph | the signed-in user (`asUser`) | Ouch never shows an item the caller cannot open; unreadable items are skipped. Comments and labels show as that person. |
| Demo data page, activity page | the signed-in user | Jira decides who may create the project. The activity resolver also checks the module key and that the user is a Jira admin on every call. |
| Assignment trigger, workflow validator | the app (`asApp`) | There is no user to act as. |

- **Fail closed for agents.** A failed or slow check, an unreadable lane registry or budget, a `taskKey` that is invalid or not assigned to the caller, a refused delegation: the agent's item is held or its verdict raised. Unreadable settings mean the strictest values.
- **People are never blocked.** The guard decides by who makes the transition: a person always goes through, even on a paused agent's item. An app account is checked as an agent even if it reassigned the item to a person first. A person sees other agents' lanes for information only.
- **Only people approve.** The panel's approve action checks `/myself` and refuses app accounts. The approval is a record (who, when, which agent), void after reassignment. The `ouch-approved` label only mirrors it.
- **No keys from the browser.** The panel uses the work item from the Forge context. Every key from Rovo, MCP or the queue must match `^[A-Z][A-Z0-9_]{0,9}-\d{1,9}$`, and account ids are validated before they go into JQL.
- **Data-free realtime.** Pings carry no issue data.
- **Keys and counts only.** The guard's messages and the automatic comment carry work item keys and counts by type. No summaries, no names.
- **Bounded.** The graph read stops at 6 levels and 80 items (4 and 40 in the validator), the walk at 4 hops and 200 nodes per hop.
- **Runs on Atlassian.** No web triggers, no remote back ends, no egress. `forge eligibility` reported the 5.x major version eligible. RUNS_ON_ATLASSIAN_RECHECK: the Teamwork Graph scopes make a new major version; run `forge eligibility` again after deploy.
- **Scopes.** `read:jira-work`; `write:jira-work` (comments, labels, demo items, properties); `manage:jira-project` and `manage:jira-configuration` (creating the demo project); `storage:app`; `read:graph:user:atlassian`, `read:graph:issue:jira`, `read:graph:team:atlassian` (Teamwork Graph, granted by an org admin).

## What we measured

Ouch does not predict incidents. We tested it, and the numbers below say so.

**Synthetic blind replay.** A generator builds an org from a hidden causal model. Ouch scores 40 changes per org without seeing which ones caused incidents. Averages over 40 fresh seeds never used for tuning ([docs/replay-results.md](docs/replay-results.md)):

| Measure | v1 | v2 (shipped) | v3 hub cap (not adopted) |
|---|---|---|---|
| Score AUC (coin flip 0.500) | 0.512 | 0.553 | 0.552 |
| Precision of warn-or-stop (base rate 20.0%) | 20.0% | 21.1% | 21.7% |
| Recall of warn-or-stop | 100.0% | 90.0% | 61.3% |
| False stops, of 32 safe changes | 31.6 | 6.8 | 5.3 |
| False warns, of 32 safe changes | 0.3 | 20.3 | 12.6 |
| Agent changes outside their assignment, stopped | 120 of 120 | 119 of 120 | 119 of 120 |
| In-scope agent changes, stopped | 383 of 386 | 159 of 386 | 148 of 386 |

- v2 fixed v1 stopping almost everything. Its ranking is still close to a coin flip, and below 0.5 on 12 of 40 seeds. A warn means "look at this".
- v3 cut false warns about as much as a higher warn threshold would, and lost recall. It ships as a per-project setting, off by default.
- The agent guard is a separate rule: 119 of 120 out-of-assignment changes stopped. It is also strict: 159 of 386 in-scope agent changes stopped, because a decision, customer, incident or goal sat within 2 hops. That is the policy, and admins can tune it per project.
- v2's rules were written with the generator's source visible. The replay tests the implementation, not whether the rules fit a real organisation.

**A real Jira.** We ran the same engine on MariaDB's public Jira (project MDEV, 13,656 issues, 332 changes resolved in 2023 and 2024; [docs/realworld-results.md](docs/realworld-results.md)). Reading links only, as the app does, the later regression was on Ouch's path for 8.7% of 312 change-to-regression pairs. When found, it was near the top of the list (median row 4). An agent with the default clearance would have been stopped on 46.7% of the 332 changes. Treating components as services finds 79.2% of pairs, but buries them (median row 76) and stops nearly everything. Neither is a regression detector. What holds is narrower: the paths are real paths through real tickets.

## Limits

- An AI that uses a person's own login token (for example an MCP client signed in as that person) looks to Jira like that person. Ouch checks MCP calls as an agent, but a transition made with that token is a person's transition and is not blocked.
- The guard's message names the keys on the blocking path. The person reading it may not be allowed to open those items; it shows keys only, no summaries.
- MCP lanes are keyed by the calling user's account, because MCP calls run as that user. Two MCP clients of the same person never collide with each other, and such lanes never block app agents.
- Realtime pings go out on site-wide channels named after the work item key. They carry no data; each panel re-reads with its own permissions.
- Ouch listens to every work item update, so a busy site does extra work on update events.
- Reasons on the activity page can include work item summaries. Only Jira admins can open that page.
- An approval stays on the item until a person removes it (**Undo approval**).
- A lane opens on assignment even when the agent's own verdict is stop.
- Teamwork Graph has not been verified on a live site. The fallback to Jira is tested.
- The evidence is synthetic plus one real project. MariaDB is a database server with careful linking; a product team's Jira may look different.
- The graph is only as good as the links and labels. On a site with no `ouch-type-*` labels, impact travels through plain work items, which reaches more.
- Ouch sees Jira only. It cannot see an agent's API calls, tokens or databases, unless the agent checks first or moves a guarded item.
- The hub cap is off by default. With it on, PAY-12 scores 40 for a person instead of 43.

## Build from source

Engine and tests (no Atlassian account needed):

```sh
npm test                          # syncs engine/ into forge/src, then runs 175 tests
npm run replay                    # synthetic replay
node scripts/realworld-eval.mjs   # MariaDB study from the cached data, about 20 s
```

Browser tests for the panel and the activity page: [test/ui/README.md](test/ui/README.md).

Forge app (needs an Atlassian developer site). The CLI is pinned to 14.2.0 because Forge CLI 15 and later need Node 22.23.4+, 24.22.1+ or 26.12.1+. In Windows PowerShell, call `forge.cmd` instead of `forge`.

```sh
npm install -g @forge/cli@14.2.0
forge login
cd forge
npm ci
npm run build     # sync the engine; bundle the panel, demo-data and activity pages
forge register    # once, to get your own app id
forge deploy -e development
forge install -e development --site <your-site>.atlassian.net --product jira
```

Then, as a Jira admin: load the demo data (Jira settings > Apps > Ouch demo data), add the validator to the PAY workflow (step 4 of [Try it in 5 minutes](#try-it-in-5-minutes)), and enable external MCP exposure for Ouch if you use an MCP client. Tick **Recreate** on the demo data page to delete and recreate the demo work items. After a deploy that adds scopes, run `forge install --upgrade` for each site and have an org admin grant the new scopes.

CI runs `npm test` on every push and pull request; the deploy workflow ships to Forge when secrets are set: [docs/CICD.md](docs/CICD.md).

## Licence

MIT. See [LICENSE](LICENSE).
