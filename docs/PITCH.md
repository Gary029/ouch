# Ouch: Devpost text

Category: Apps for Software Teams

Bonus tracks: Rovo agents (Rovo agent, skill and actions), MCP (`rovo:mcp` server exposing the same actions). Teamwork Graph: not claimed. The app requests three `read:graph` scopes and has an echo probe, but the blast radius is read from the Jira REST API.

## Name

Ouch

## Tagline options (60 characters or fewer)

- See what a change hits before you make it (41)
- Blast radius and agent guardrails for Jira (42)
- Know who says ouch before you ship (34)

## Inspiration

A small change to retry logic can reach a payments service, the checkout that depends on it, and a customer queue. The links are already in Jira. Nobody walks them before a change.

AI agents make this sharper. An agent assigned a ticket will change what it is pointed at, and it has no sense of what sits next to that ticket: a decision the team agreed on, a past outage, a customer. We wanted a check that runs before the change, shows its working, and can tell an agent "not this one, hand it to a person".

## What it does

Ouch is a Forge app for Jira. Before a change to a work item, it walks the Jira work graph from that item and shows what the change reaches and the path to each thing.

- In the issue panel, a 3D view puts the work item at the centre and each hop on its own shell. A shockwave goes out and lights what it reaches. The panel gives a verdict (pass, warn or stop), a risk score, the reasons with hop counts, the score split (graph, incident path, clearance) and who to hand it to.
- For AI agents, Ouch checks a clearance. In the app it is anchored on the item being checked: one hop around it, and no decision, customer, incident or goal within 2 hops. The engine can also anchor it on the agent's real assignment, which the replay uses; the app does not look up the assignment yet. A breach is a fixed rule. It is at least a warn, and it stops the change when the change has real impact.
- Past incidents are shown as evidence along the path. If a recorded incident started at something this change touches and the walk runs along its path, the panel says so. It is not a prediction.

The same check is available four ways: the Jira panel, a Rovo agent with a `safe-change` skill, an MCP server for coding agents such as Claude Code, and a trigger that checks automatically when a work item is assigned to an app account and posts a comment.

In the demo project, PAY-12 (retry backoff) is a warn for a human at risk 43. Switch to agent and it becomes a stop at risk 55: the item sits 1 hop from the decision "retries max 3", which is outside an agent's clearance.

## How we built it

- Engine (plain JavaScript, no dependencies, about 470 lines): a bounded, typed, directed walk. Impact moves from a change to code, to its service, to services that depend on it, then to customers, goals and incidents. People, teams, agents, decisions, pages and other work items are shown when reached, but impact never travels through them. Raw points map to 0..100 with diminishing returns. No AI decides a verdict.
- Graph source: reads Jira as the user (as the app for the background trigger), breadth-first over issue links, parents and subtasks (up to 6 levels, 80 issues). Labels such as `ouch-type-decision` set a node's type. An issue property holds decision versions and incident paths. An assignee with account type `app` is an agent.
- Forge app: Custom UI issue panel with three.js (2D SVG fallback), three Forge actions shared by a Rovo agent, a Rovo skill and a `rovo:mcp` server, a trigger that pushes to a queue, a consumer that walks the graph and comments, Realtime to tell open panels to re-check, Forge SQL to log verdicts, and key-protected web triggers for a probe and the demo seed.
- Blind replay: a generator builds a synthetic org from a hidden causal model. Ouch scores every change without the labels. We froze the engine before scoring a held-out seed (self-attested: nothing was committed at freeze time), then ran 40 fresh seeds that anyone can rerun.
- Tests and CI: 45 tests, 16 of them negative cases. GitHub Actions runs them on every push; a deploy workflow ships to Forge when the secrets are set.

## Challenges we ran into

Our first engine walked the graph in every direction and added up weights. In a dense workspace that reached almost everything through shared people and decisions, so nearly every change scored 100 and was stopped. On the replay it stopped 31.6 of 32 safe changes on average.

The fix was to make impact directional and typed, to count a past incident only if its path starts where the change starts, and to stop the score from saturating. That brought false stops down to 6.8 of 32. The cost: false warns rose from 0.3 to 20.3 of 32.

Then the harder result: it still does not predict incidents. Mean AUC across 40 fresh seeds is 0.553, against 0.500 for a coin flip, and it is below 0.5 on 12 of them. We changed the pitch to match. Ouch shows an explainable blast radius and enforces an agent boundary. It does not forecast outages.

On Forge, reads for the panel, Rovo and MCP had to run as the user so nobody sees a work item they cannot open, while the background trigger runs as the app. The automatic comment and the realtime message had to carry no linked-issue data for the same reason.

## Accomplishments that we're proud of

- One engine and one code path (runAssessment) behind the panel, Rovo, MCP and the assignment trigger.
- Every reason has a hop count, and `explain-path` gives a shortest path step by step.
- In the replay engine, which knows each agent's real assignment, every agent change outside that assignment was stopped (3 of 3 on each of the two named seeds). The Forge app currently applies the "too close to a decision, customer, incident or goal" rule.
- We published the negative result next to the positive one, with a reproducible `npm run replay`.

## What we learned

- A blast radius you can read is useful on its own. A risk score that claims to predict is a different product, and we could not back it.
- Undirected graph walks reach almost everything in a dense workspace. Direction and node types matter more than weights.
- Testing against a held-out seed and then 40 fresh seeds changed our story. The tuning seed alone said AUC 0.787.
- A strict agent policy has a cost: on the held-out seed it stopped 4 of 8 in-scope agent changes. That is a setting a team should be able to tune.

## What's next

- Per-agent clearances set by the team, anchored on the agent's real assignment, instead of one default.
- Read the Teamwork Graph for the blast radius, so Confluence pages, Bitbucket code and teams come in without labels.
- Directed dependency links on Jira, so impact between services flows one way as it does in the engine.
- Run the replay on a real organisation's history before making any claim about prediction.

## Built with

atlassian-forge, jira, rovo, mcp, forge-sql, forge-realtime, forge-events, custom-ui, three.js, javascript, node.js, esbuild, github-actions
