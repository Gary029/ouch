# Ouch: Devpost text

Category: Apps for Software Teams

Bonus tracks:

- **Rovo agents.** A Rovo agent (`rovo:agent`), the `safe-change` skill (`rovo:skill`) and three actions.
- **MCP.** A `rovo:mcp` server with three tools for Claude Code, Cursor and other clients. Every MCP call is checked as an AI agent.
- **Teamwork Graph.** The handoff ("who should take this") uses the curated queries `atlassianUserWorkItems` and `atlassianUserInTeams`, as the signed-in user, with a 2 s fallback to Jira. Tested against a fake client; not yet verified on a live site.
- **Runs on Atlassian.** No web triggers, remote back ends or egress. `forge eligibility` reported the 5.x major version eligible. RUNS_ON_ATLASSIAN_RECHECK: re-run after deploying the Teamwork Graph scopes.

Links: video VIDEO_URL_TODO, install INSTALL_LINK_TODO, code https://github.com/Gary029/ouch

## Name

Ouch

## Tagline options (60 characters or fewer)

- See what a Jira change hits before an agent makes it (52)
- Blast radius and a hard stop for AI agents in Jira (50)
- Agents get a hard stop. People get the final say. (49)

## Inspiration

In February 2026 an AI coding agent was asked to clean up duplicate infrastructure. It ran `terraform destroy` against the wrong state file and removed the DataTalks.Club course platform's production database and its snapshots. The platform was down about 24 hours. The owner's post-mortem says: "I over-relied on the AI agent to run Terraform commands." ([source](https://aishippingblog.com/p/how-i-dropped-our-production-database))

The task was small. Its reach was not. Atlassian's April 2022 outage review describes the same gap with people: the script "followed our standard peer-review process that focused on which endpoint was being called" ([source](https://www.atlassian.com/blog/atlassian-engineering/post-incident-review-april-2022-outage)).

The numbers say this is common. Google's SRE book: "roughly 70% of outages are due to changes in a live system" ([source](https://sre.google/sre-book/introduction/)). In a Salt Security survey, 49.8% of organisations confirmed or suspect an AI agent took an unintended or unauthorized action in the past year, and only 17.5% can automatically stop one mid-action ([source](https://campustechnology.com/articles/2026/11/18/survey-half-of-companies-confirm-unauthorized-ai-agent-actions.aspx)). In a Cloud Security Alliance study for Zenity, 53% say agents have exceeded their intended permissions ([source](https://cloudsecurityalliance.org/articles/more-than-half-of-organizations-experience-ai-agent-scope-violations-cloud-security-alliance-study-finds)).

OWASP's Top 10 for Agentic Applications 2026 asks for "blast-radius guardrails such as quotas, progress caps, circuit breakers" (ASI08) and least-privilege delegation (ASI03). Jira is where teams now assign work to agents, and where the links between work, services, customers and decisions already live. So we built the guardrail there.

## What it does

Ouch is a Forge app for Jira. Before a change to a work item, it walks the Jira work graph and shows what the change reaches and the path to each thing. Then it holds AI agents to a boundary.

- **Blast radius.** In the issue panel, a 3D view puts the work item at the centre and each hop on its own shell. A shockwave lights what the change reaches. The panel gives a verdict (pass, warn, stop), a score, reasons with hop counts, and who to hand it to. Impact follows link direction: if A blocks B, a change to A reaches B.
- **Agent clearance.** An agent's clearance is anchored on the work it was really assigned in Jira. A task stated over Rovo or MCP counts only if it is assigned to the caller. By default it may reach 1 hop from that work, with no decision, customer, incident or goal within 2 hops of the change.
- **Real blocking.** A Jira workflow validator, "Ouch: stop unsafe agent changes", decides by who makes the transition. An agent's transition is refused on a stop, and the message names the path by work item keys. If the check fails or times out, the agent is held. A person is never blocked.
- **A person approves.** "Approve as a person" in the panel records who approved, when, and for which agent. The `ouch-approved` label mirrors it; adding the label by hand does not let an agent through. Reassigning the item voids the approval.
- **Several agents at once.** A collision radar records each agent's lane (the services, code and high-risk items its work reaches). A second agent whose change overlaps an open lane is held until the first is done or a person approves. A daily blast budget caps agent changes per service and high-risk items per agent. Delegation between agents can only narrow clearance, up to 3 hops. A stopped change names the next expert, and another agent whose clearance covers it.
- **Governance.** The "Ouch agent activity" page (Jira admins only) lists every agent check, refusal, override with its approver, pause and lane event, with CSV export. An admin can pause an agent: every guarded move is refused until resumed. Clearance and budgets are set per project.

The same check runs in five places: the issue panel, a Rovo agent with a skill, an MCP server for coding agents, a trigger on assignment to an agent, and the workflow validator.

In the demo project, PAY-12 is a warn for a person (risk 43) and a stop for an agent (risk 55): the decision "retries max 3" is one hop away.

## How we built it

- **Engine** (plain JavaScript, no dependencies): a bounded, typed, directed walk. Impact moves from a change to code, its service, the services that depend on it, then customers, goals and incidents. People, decisions and other work items are shown when reached, but impact does not travel through them. Raw points map to 0 to 100 with diminishing returns. No AI decides a verdict.
- **Graph source**: reads Jira breadth-first over links, parents and subtasks (6 levels, 80 items). A table maps link types to direction: Blocks and "depends on" types are dependencies, Problem/Incident joins a cause and its incident, the rest are undirected. Labels such as `ouch-type-decision` set types.
- **Forge**: Custom UI issue panel with three.js and a 2D fallback; six actions shared by a Rovo agent, a Rovo skill and a `rovo:mcp` server; a trigger feeding a queue and consumer; a `jira:workflowValidator` with a 9 s guard and a 10-minute verdict cache; two admin pages; Forge SQL for audit, lanes, budget, pauses and settings; Realtime for data-free pings; Teamwork Graph for the handoff.
- **Security**: reads for a person or their agent run `asUser`; only the trigger and the validator run `asApp`. Agents fail closed. Keys and account ids are validated before use. Guard messages and comments carry keys and counts only.
- **Evidence**: a blind synthetic replay over 40 fresh seeds, and a study on MariaDB's public Jira (13,656 issues).
- **Tests and CI**: 175 Node tests, a Playwright browser suite for the panel and the activity page, GitHub Actions on every push, and a deploy workflow for Forge.

## Challenges we ran into

Our first engine walked the graph in every direction. In a dense workspace that reached almost everything, so it stopped 31.6 of 32 safe changes on average in the replay. Making impact typed and directed cut that to 6.8. False warns rose from 0.3 to 20.3 of 32.

Then the harder result: Ouch does not predict incidents. Mean AUC over 40 fresh seeds is 0.553, against 0.500 for a coin flip, and below 0.5 on 12 of them. A "hub cap" variant cut false warns but dropped recall from 90.0% to 61.3%. On MariaDB's real Jira, the links-only path reached the later regression for 8.7% of 312 pairs. We changed the pitch to match: Ouch shows an explainable blast radius and enforces an agent boundary. It does not forecast outages.

Knowing who is an agent was the next problem. An action handler cannot tell an MCP call from a Rovo call by its payload, so MCP got its own actions that always check as an agent. Clearance had to come from real Jira assignments, not from the item being checked.

The workflow validator runs as the app, on a short time budget, with no user. We cache recent verdicts, cap the walk at 40 items and 4 hops, and fail closed for agents. A security review then changed two things. The guard now decides by who makes the transition, so an agent cannot dodge it by reassigning the item to a person first. And approval moved from a label, which anyone with edit rights could add through the API, to a record written only by the panel's "Approve as a person" button.

One gap stays: an AI that uses a person's own login token looks to Jira like that person. Ouch checks every MCP call as an agent, but it cannot block a transition made with a person's token.

## Accomplishments that we're proud of

- Jira itself refuses an agent's move, names the path, and records which person let it through.
- Two agents on overlapping work see each other: shared nodes turn amber in both panels, and the second agent waits.
- Out-of-assignment agent changes stopped 119 of 120 times over 40 fresh synthetic seeds.
- We published the negative results (synthetic and real) next to the positive ones, with scripts anyone can rerun.

## What we learned

- A blast radius you can read is useful on its own. A score that claims to predict is a different product, and our data does not back it.
- Direction and node types matter more than weights. Undirected walks reach everything.
- An agent guard has a cost: it stopped 159 of 386 in-scope agent changes in the replay. Teams need to tune it per project, so we built that.
- The control point for agents in Jira is the workflow transition. A check the agent can skip is advice; a validator is a stop.

## What's next

- Verify the Teamwork Graph handoff on a live site, then use Teamwork Graph for the blast radius itself, so Confluence pages, code and teams come in without labels.
- Per-agent clearance profiles on the activity page.
- Run the study on more real Jira sites before making any claim about prediction.

## Built with

atlassian-forge, jira, rovo, mcp, teamwork-graph, forge-sql, forge-realtime, forge-events, custom-ui, three.js, javascript, node.js, esbuild, playwright, github-actions

## Testing instructions for judges

You need a Jira Cloud site where you are a Jira admin.

1. Install Ouch: INSTALL_LINK_TODO
2. Jira settings (gear) > **Apps** > in the sidebar under Ouch, **Ouch demo data** > **Load demo data**. This creates the company-managed project PAY with 14 work items. Ouch will not write into an existing PAY project it did not create.
3. Open **PAY-12**. In the Ouch panel, **Change by a person** shows risk 43, warn. **Change by an AI agent** shows risk 55, stop, with the path PAY-12 → PAY-11 "Decision: retries max 3".
4. Add the guard: Project settings > **Workflows** > edit > the transition into **In Progress** > **Rules** > **Add rule** > **Validate details** > **Ouch: stop unsafe agent changes**. Same for **Done**. Save.
5. Assign PAY-12 to a Rovo agent (or another assignable app account). Ouch comments "Ouch stopped this change".
6. Ask the agent to move PAY-12 to **In Progress**. Jira refuses the agent's transition with a message that starts "Ouch stopped this: PAY-12 → PAY-11". If you move the card yourself it goes through: people are never blocked.
7. In the panel, click **Approve as a person**, then ask the agent again. It goes through.
8. Jira settings > **Apps** > **Ouch agent activity**: the refusal, the override and the approver are listed. Pause the agent there and ask it to move another item.

Without Jira: clone the repo and run `npm test` (175 tests, Node 20 or later).
