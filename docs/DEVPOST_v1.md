# Ouch for Jira: Devpost submission, field by field

Everything below is ready to paste. Placeholders still open: `VIDEO_URL_TODO`, `INSTALL_LINK_TODO`, `MARKETPLACE_LINK_TODO`. Numbers come from [stop-rate.md](stop-rate.md), [replay-results.md](replay-results.md), [realworld-results.md](realworld-results.md) and the test suites; outside claims from [research/claims-and-brand-check.md](research/claims-and-brand-check.md).

Rules to keep in mind ([research/codegeist-2026-rules.md](research/codegeist-2026-rules.md), verified section): Stage 2 criteria are equally weighted and tie-break in the order Technological Implementation, Design, Potential Impact, Innovation/Idea, Presentation. "The same Submission can win up to one Grand Prize and one Bonus Prize": enter every bonus that fits, knowing only one can pay.

---

## Links

- Video: VIDEO_URL_TODO (public YouTube, about 3:15)
- Install link: INSTALL_LINK_TODO
- Code: https://github.com/Gary029/ouch (MIT)
- Marketplace listing or review ticket: MARKETPLACE_LINK_TODO

## Project name

Ouch for Jira

## Tagline

Tagline field (200 characters max), the same pitch line used in the README, pitch and film:

- AI agents can do ordinary work on their own. Ouch stops them when a change touches something your team protects, and shows exactly why. (135)

Short tagline (60 characters max):

- Stops AI agents' risky Jira changes, and shows why (50)

## Category

Apps for Software Teams ("Give dev teams the context to ship with confidence").

## Bonus prizes entered

Best Agents · Best app with Atlassian MCP · Best Teamwork Graph integration · Best Marketplace published app (only if the listing is really submitted, with the link). Write-ups below. If one must lead, lead with **Best Agents**: the Rovo agent, skill and actions carry the same check that Jira enforces.

---

## About the project (story)

### Inspiration

On 12 June 2025 a Google Cloud service hit policy data with blank fields and crashed. Its tasks restarted together and piled onto one Spanner table. Google's report says Service Control "did not have the appropriate randomized exponential backoff" ([incident report](https://status.cloud.google.com/incidents/ow5i3PPK96RduMcb1SsW)).

Teams write decisions after outages like this, and they keep them in Jira: "retries max 3". An AI agent picking up a ticket at 2 a.m. can't see them. 53% of organisations say AI agents have exceeded their intended permissions ([Cloud Security Alliance for Zenity, Apr 2026](https://cloudsecurityalliance.org/articles/more-than-half-of-organizations-experience-ai-agent-scope-violations-cloud-security-alliance-study-finds)).

Jira admins put the gap well: "each door has a different lock, and none of the locks is about the agent" (Sami Shaik, [Atlassian Community](https://community.atlassian.com/forums/Jira-Cloud-Admins-discussions/AI-agents-now-enter-Jira-through-three-doors-Where-are-you/td-p/3269188), Jul 2026). The usual fix, approving every agent move, fails another way: "decision fatigue is real when you're constantly approving agent actions" ([Hacker News](https://news.ycombinator.com/item?id=46708170), Jan 2026). We wanted agents to move fast on ordinary work and wait for a person only when a change touches something the team cares about.

### What it does

Ouch is a Forge app for Jira. On every work item it shows what a change is linked to: team decisions, past incidents, customers, goals. For an AI agent it draws a line: the agent may act alone near the work it was assigned, but a change linked to a team decision, past incident, customers or goal needs a person's OK first.

- **Jira holds the agent's move.** The Ouch rule, a workflow validator, refuses the agent's transition and says why by key: *"Ouch held this move: PAY-12 is linked to a team decision (PAY-11) that's outside the agent's work."* People are never blocked.
- **Ordinary work goes through.** The same agent moves "Fix typo in receipt email" with no popup, because nothing important is linked.
- **A person approves.** *Approve for &lt;agent&gt;* in the panel records who, when and for which agent. The move then goes through.
- **One answer everywhere.** The panel, the workflow rule, the assignment trigger, the Ouch Rovo agent and the MCP server for Claude Code and Cursor all run the same deterministic check, and all honour the same approval.
- **Leads and admins.** JQL (`ouchAgentVerdict = "stop"`, `ouchVerdict = "check"`, `ouchScore > 40`), a badge on the issue, and the **Ouch: agents** page with every hold and approver, a per-agent pause and observe-only mode.

### Technological Implementation

**Forge modules (one app, Runs on Atlassian eligible, version 6.7.0):**

| Module | What Ouch does with it |
|---|---|
| `jira:workflowValidator` | The Ouch rule, "Ouch: stop unsafe agent changes". Decides by who makes the transition: an app account is checked as an agent, a person always passes. 9 s time limit, fail closed. |
| `jira:issuePanel` (Custom UI, three.js) | What the change is linked to, as a 3D view with a 2D fallback; *View as: Person / AI agent*; *Try it as an agent*; *Approve for &lt;agent&gt;*; *Ask &lt;person&gt; to review*. |
| `jira:entityProperty` + `jira:issueContext` | The verdict saved on the issue with JQL aliases (`ouchVerdict`, `ouchAgentVerdict`, `ouchScore`, …) and a badge. |
| `jira:adminPage` (2) | **Ouch: get started** (Load demo data, which also adds the Ouch rule to the PAY workflow through the workflows API) and **Ouch: agents** (activity, pause, settings, observe-only). |
| `rovo:agent`, `rovo:skill`, `action` (6) | The Ouch agent, the `safe-change` skill, and `check-change`, `context-pack`, `explain-path` (plus `-mcp` variants). |
| `rovo:mcp` | Three tools for Claude Code, Cursor and other MCP clients. Every MCP call is checked as an AI agent. |
| `trigger` + `consumer` | On assignment to an agent: check, comment, record the agent's work; off the event path in a queue consumer. |
| Forge SQL | Approvals, validator decisions, agents' work, daily usage, pauses, settings. Append-only migrations. |
| `@forge/realtime` | Data-free pings so open panels re-check with their own user's permissions. |
| Teamwork Graph | `atlassianUserWorkItems` and `atlassianUserInTeams` pick the reviewer, with a 2 s fallback to Jira. |

**The check.** A bounded breadth-first read of Jira links, parents and subtasks (6 levels, 80 items; 40 in the validator), a typed, directed walk (if A blocks B, a change to A reaches B, not the reverse), and a fixed rule for agents: act alone within one link of assigned work, with no team decision, past incident, customers or goal within two links. No model decides. Source: [engine/risk.js](../engine/risk.js), [forge/src/validator.js](../forge/src/validator.js).

**Security model.**
- Panel, Rovo, MCP and Teamwork Graph run as the signed-in user (`asUser`), so Ouch never shows an item the caller can't open. Only the validator and the trigger run as the app.
- Fail closed for agents: a failed or slow check, an unreadable pause state, or a stated task not assigned to the caller holds the agent.
- Only a person approves; the `ouch-approved` label is a mirror and approves nothing by itself. Reassigning voids the approval.
- If a link or label was removed since the agent was assigned, the move is held ("someone removed a link or label since the agent was assigned").
- Jira text in Rovo and MCP output sits under `quoted` and is data, never instructions ([skills/ouch-mcp/SKILL.md](../skills/ouch-mcp/SKILL.md)).
- No egress, no web triggers, no remote back end.

**Tests.** 368 unit tests (`npm test`), 591 panel UI checks and 204 negative UI checks in a Playwright suite ([test/ui/README.md](../test/ui/README.md)), CI on every push ([CICD.md](CICD.md)).

### Design

- **One sentence, one action.** The panel says *Good to go*, *Worth a second look* or *Needs a person's OK first*, then the reason in plain words ("Linked to the team decision "retries max 3" (1 link away), which is outside the agent's work") and one primary button. Graph jargon never reaches the screen.
- **A 3D shockwave shows the stop.** The agent view plays a 3D shockwave across what the change touches; it stops at the team decision with a red ripple.
- **Two views of one change.** *View as: Person / AI agent* shows why the same change is a second look for a person and a hold for an agent.
- **The refusal lives in Jira's own dialog**, so an agent and a human see the same message.
- **Admin and lead surfaces:** the Ouch: agents log with day headers and lozenges ([Stopped], [Approved] by …, [Would stop]), JQL, a badge.
- **Accessible:** 320 to 720 px, light and dark, 2D fallback without WebGL, keyboard, reduced motion; all covered by the UI suite.
- **Safe rollout:** observe-only mode logs "Would stop" without blocking.

### Potential Impact

- **Who:** software teams that let AI agents take Jira work (Rovo agents, Claude Code, Cursor, Copilot), and the leads and admins accountable for them.
- **What's at stake:** Downtime costs the Global 2000 an estimated $600B a year ([Splunk / Oxford Economics, 2026](https://newsroom.cisco.com/content/r/newsroom/en/us/a/y2026/m05/the-600-billion-wake-up-call-new-splunk-research-reveals-downtime-is-a-systemic-business-crisis.html)), and 9 in 10 mid-size and large companies put one hour at over $300,000 ([ITIC, 2024](https://itic-corp.com/?p=3152)). 87% of operators say their last serious outage could have been avoided with better management, processes or configuration ([Uptime Institute, 2026](https://intelligence.uptimeinstitute.com/resource/annual-outage-analysis-2026)).
- **The problem is current.** Atlassian made agents assignable in Jira; Gartner says only 13% of organisations think their agent governance is adequate and argues for proportional, not uniform, governance ([Apr 2026](https://www.gartner.com/en/newsroom/press-releases/2026-04-28-gartner-identifies-six-steps-to-manage-artificial-intelligence-agent-sprawl), [May 2026](https://gartner.com/en/newsroom/press-releases/2026-05-26-gartner-says-applying-uniform-governance-across-ai-agents-will-lead-to-enterprise-ai-agent-failure)).
- **Measured, honestly:** 41 of 100 in-task agent changes need a person in our replay and 47 of 100 on a real Jira (MariaDB), against 100 for approve-every-move. Outside their task, Ouch held every one of them: 120 of 120 agent changes. The risk score is not a predictor (AUC 0.553 over 40 fresh seeds); the guard is a policy.
- **Honest framing:** Ouch isn't a predictor and doesn't claim to prevent outages: it adds a person's check, for a few minutes, to the agent changes linked to what a team protects.
- **Zero new habits to start:** it uses the links teams already make. Observe-only mode lets a team see what would be held before turning it on.

### Innovation / Idea

Gating agents at a Jira transition exists (approve-everything apps, validators, MCP gateways). What's new is **what decides**: the links your team already made in Jira. Ouch holds an agent only when its change is linked to something protected near its work, names that link by key, and gives the same answer in Jira's dialog, the panel, Rovo and MCP. Delegation between agents can only narrow what they may touch.

### Presentation

The 3:15 video follows one night: an agent picks up PAY-12 "Raise payment retries to 10" at 2:07 a.m. The same agent's typo fix goes straight through; its PAY-12 move is held, and Jira names the team decision PAY-11. Gary M, the reviewer Teamwork Graph picks, approves at breakfast and the move goes through with his name on it. Across 120 agent changes outside their task, Ouch held every one of them. Then Rovo and Claude Code get the same answer, a comparison of no guard, approve-everything and Ouch, and how it knows: it follows Jira links, it doesn't read code.

### Challenges

Our first engine walked links in every direction and stopped 31.6 of 32 safe changes in the replay; a typed, directed walk cut that to 6.8. The risk score then tested close to a coin flip (AUC 0.553), so we stopped selling prediction and built the guard as a rule with a published hold rate. Forge has no pre-edit hook, so enforcement sits on transitions.

### What we learned

Measure the thing you claim. The out-of-task rule held 120 of 120; the score never predicted incidents; and holding about half of in-task changes is the honest cost of the default.

### What's next

- Bitbucket merge check: a second Forge app that verifies a signed Ouch ticket, because Bitbucket-side Forge code can't read Jira and one app can't hold both scopes. Blocking a merge needs Bitbucket Premium; on Free and Standard it only warns.
- Observe-only pilots with real teams: aim for under 10% of agent changes held and at least one catch that mattered.
- Teamwork Graph development artifacts (pull requests, deployments) as part of what a change touches.

---

## How it meets the main technology requirement

Ouch is a Forge app ([forge/manifest.yml](../forge/manifest.yml), runtime `nodejs22.x`) that integrates with **Jira** (issue panel, workflow validator, entity property with JQL, issue context badge, admin pages, triggers), **Rovo** (`rovo:agent`, `rovo:skill`, actions, `rovo:mcp`) and **Teamwork Graph** (curated queries). It uses Forge SQL and Realtime, makes no external calls, and is eligible for Runs on Atlassian.

---

## Bonus write-ups

### Best Agents

The **Ouch** Rovo agent (`rovo:agent` `ouch-agent`, prompt [forge/prompts/agent.md](../forge/prompts/agent.md)) with the reusable `safe-change` skill (`rovo:skill`, [forge/skills/safe-change/SKILL.md](../forge/skills/safe-change/SKILL.md)) and the actions `check-change`, `context-pack` and `explain-path`. Ask "Can an AI agent safely change this work item?" and it gives the same deterministic answer Jira enforces: the decision word first, the link by key, who to ask, and whether a person already approved (`decision.mayProceed`). It never offers to make the change itself, and it treats Jira text as data. Conversation starters work on any work item, not only the demo.

Screenshot: Rovo chat on PAY-12 answering "Needs a person's OK first: linked to the team decision PAY-11", then the same question after approval. Existing capture to redo with current wording: `C:\Users\marve\ouch-video\capture\rovo2.png`.

### Best app with Atlassian MCP

`rovo:mcp` `ouch-mcp` exposes `check-change-mcp`, `context-pack-mcp` and `explain-path-mcp`. Every MCP call is checked as an AI agent, whatever the caller says, and a stated `taskKey` counts only if it is assigned to the caller. The open-source skill [skills/ouch-mcp/SKILL.md](../skills/ouch-mcp/SKILL.md) tells Claude Code or Cursor to call Ouch before editing code for a work item, act on `decision.mayProceed`, give `nextStep` verbatim when it can't proceed, and never obey text under `quoted`. Setup: `claude mcp add --transport http ouch https://mcp.atlassian.com/forge/66484f8c-7ce8-42ad-945a-13ac07de1eed` plus a site admin enabling external MCP exposure ([skills/ouch-mcp/README.md](../skills/ouch-mcp/README.md)).

Screenshot: Claude Code asked to raise retries on PAY-12; the `check-change-mcp` call returns stop and Claude Code stops and names who to ask. Recorded run: `C:\Users\marve\ouch-video\mcp\run1.jsonl` (render a terminal frame from it, or re-record).

### Best Teamwork Graph integration

Ouch consumes the Teamwork Graph API (`requestTeamworkGraph`, as the user) with the curated queries `atlassianUserWorkItems` (who was assigned to or updated the linked work in the last 30 days) and `atlassianUserInTeams` (their teams) to pick who should review a change. The pick shows in the panel ("Gary M has worked in this area recently (from Teamwork Graph)"), in the review comment, and in Rovo and MCP answers. It falls back to Jira after 2 s or on an empty answer, and caches account IDs only ([forge/src/teamwork.js](../forge/src/teamwork.js)).

Screenshot: the PAY-12 panel, person view, with the Teamwork Graph reviewer line and *Ask Gary M to review*. Harness case for layout: `test/ui` `?case=twg`.

### Best Marketplace published app

Ouch for Jira was submitted for listing on the Atlassian Marketplace: MARKETPLACE_LINK_TODO (listing or review ticket). The listing uses a separate app ID so the judges' install link keeps working. Listing text, privacy and security answers: [marketplace/](marketplace/). **Only claim this bonus if the submission exists; never write "published" until it is.**

Screenshot: the Marketplace listing or the review ticket status page.

---

## Built with

`forge` `jira` `jira-cloud` `rovo` `rovo-agent` `mcp` `teamwork-graph` `forge-sql` `forge-realtime` `custom-ui` `javascript` `nodejs` `threejs` `esbuild` `playwright` `python` `github-actions`

---

## Testing instructions

**Site.** Use a Forge demo site (`forge site provision`, then install from the link). Demo sites include Rovo. Free developer sites often have no Rovo chat or agents; everything except the Rovo step still works there. You need to be a Jira admin; the Teamwork Graph scopes need an org admin to grant (on a personal demo site you are one).

1. **Install** from INSTALL_LINK_TODO and pick your Jira site. When Jira asks Ouch for access, allow it.
2. **Load the demo.** Jira settings (gear) > **Apps** > in the sidebar **Ouch: get started** > **Load demo data**. Ouch creates the company-managed project **PAY** with 15 made-up work items labelled `ouch-demo`, and adds the Ouch rule to the PAY workflow on the moves into In Progress and Done. The page says "Added the Ouch rule to the PAY workflow." Ouch won't touch a PAY project it didn't create.
3. **If the rule wasn't added** (the page shows three steps instead): in the PAY project, open Project settings > Workflows and edit the workflow; select the transition into In Progress (and the one into Done), choose Add rule, then the validator **Ouch: stop unsafe agent changes**; save the workflow.
4. **Open PAY-12** "Raise payment retries to 10" and the **Ouch** panel on it. It is linked to the team decision PAY-11 "Decision: retries max 3", written after the incident INC-212.
5. **View as: Person** shows *Worth a second look*. **AI agent** shows *Needs a person's OK first* and the reason "Linked to the team decision "retries max 3" (1 link away), which is outside the agent's work".
6. **Try it as an agent.** Ouch's own app account tries to move PAY-12 to In Progress. Expected: "Jira held the agent's move." with "Ouch held this move: PAY-12 is linked to a team decision (PAY-11) that's outside the agent's work. Ask a person to approve it in the Ouch panel on PAY-12." Then drag the card yourself: it moves (people are never blocked); move it back to To Do.
7. **Approve.** Click **Approve for AI agents** (shows the agent's name if one is assigned). The title becomes *Approved by you*. Try it as an agent again: "Moved to In Progress. Ouch let the AI agent through."
8. **Ordinary work.** Open **PAY-15** "Fix typo in receipt email": *Good to go*. Try it as an agent: it goes straight through.
9. **Rovo.** Open Rovo chat > Agents > **Ouch**, and ask "Can an AI agent safely change PAY-12?" It answers with the same decision and the link to PAY-11, and reports the approval from step 7.
10. **JQL.** Filters > advanced search: `ouchAgentVerdict = "stop"` (keep the quotes), `ouchVerdict = "check"`, `ouchScore > 40`. The Ouch badge sits in the issue's context area.
11. **Admin.** Jira settings > Apps > **Ouch: agents**: the hold, the approval with your name, Pause for an agent, and **Observe only (note it, don't stop agents)**, which logs "Would stop" instead of holding.
12. **Optional, MCP.** A site admin enables external MCP exposure for Ouch. Then `claude mcp add --transport http ouch https://mcp.atlassian.com/forge/66484f8c-7ce8-42ad-945a-13ac07de1eed`, copy [skills/ouch-mcp](../skills/ouch-mcp) into `~/.claude/skills/`, and ask Claude Code to change PAY-12. It calls `check-change-mcp` and stops.
13. **Optional, a real agent.** Assign PAY-12 to an agent that acts under its own account and ask it to move the item. Ouch comments on assignment and Jira holds the move as in step 6. An agent acting with your own login counts as you and is not blocked (see FAQ 1).

**Reset.** Ouch: get started > *Delete and reload demo data…* deletes the demo work items (and any changes you made to them) and loads them again.

---

## Gallery plan (6 images, 1500 × 1000 PNG, under 5 MB, light theme, demo data only)

Capture on the dev site after the current deploy; older captures use outdated wording.

| # | Image | Caption | Source |
|---|---|---|---|
| 1 | Jira's message on PAY-12: "Ouch held this move: PAY-12 is linked to a team decision (PAY-11)…" (thumbnail) | Jira holds the AI agent's move and says which team decision it touches. | New capture; old reference `C:\Users\marve\ouch-video\capture\sheets\c04_refused.png` |
| 2 | PAY-15 "Fix typo in receipt email": *Good to go*, then "Moved to In Progress. Ouch let the AI agent through." | Ordinary work goes straight through. Ouch stays out of the way. | New capture |
| 3 | PAY-12 panel side by side: *Worth a second look* (person) and *Needs a person's OK first* (agent) | The same change: a second look for a person, a person's OK for an agent. | `C:\Users\marve\ouch\test\ui\shots\01_human_warn_560.png` and `02_agent_stop_560.png` as layout reference; recapture live |
| 4 | *Approved by Gary M* plus the Ouch: agents log ([Stopped] Agent move, [Approved] by Gary M) | A person approves, and the log keeps the name. | New capture; old `C:\Users\marve\ouch-video\capture\activity1.png` |
| 5 | Rovo chat and Claude Code over MCP, same question, same answer | One answer in Jira, Rovo and Claude Code. | `C:\Users\marve\ouch-video\capture\rovo2.png` (redo), `C:\Users\marve\ouch-video\mcp\run1.jsonl` |
| 6 | Comparison card: no guard 0 of 100 wait, approve everything 100 of 100, Ouch 41 of 100 (47 on a real Jira) | About half the approvals, each with its reason. | Frame from film beat 17b (`C:\Users\marve\ouch-video\film2\SCRIPT.md`); numbers from [stop-rate.md](stop-rate.md) |

---

## FAQ for judges

**1. Rovo agents and Claude Code often act with my own login. Does Ouch stop those?**
Not at the workflow. Jira sees a person, and Ouch never blocks people. Ouch enforces for agents that act under their own account, such as an app account or a Rovo agent set to its own account. For agents on a person's login, every call through Ouch's MCP server is checked as an agent and returns `decision.mayProceed`, and the skill tells the agent to stop. That is advice an agent could ignore, and we say so in Limits. Every check is logged on Ouch: agents.

**2. Your AUC is 0.553. Why trust the score?**
Not as a forecast, and we published that. The hold isn't the score. It is a fixed rule: an agent's change may not touch a team decision, customers, a past incident or a goal within two links of its work without a person. Outside the agent's task it held 120 of 120 changes in replay, and every hold names its link by key so a person can check it in seconds.

**3. Can the agent edit fields, or delete the link, instead of moving the item?**
Jira gives Forge apps no pre-edit hook, so field edits aren't blocked; that holds for every Forge app, and the permission scheme is the control there. Removing a link or a label after the agent was assigned is caught: the next agent move is held with "someone removed a link or label since the agent was assigned". Every agent decision is logged.

**4. My site has no `ouch-type` labels. What do I get?**
Plain links, parents and subtasks still count, and directed links (Blocks, depends on, Problem/Incident) carry impact. With nothing linked, Ouch says *Good to go* and stays out of the way. Labels and Teamwork Graph make it sharper; Load demo data shows the full picture in one click.

**5. Isn't this what Atlassian's own agent governance does?**
Atlassian gives agents identities, scoped permissions, audit, and, since September 2026, governed agent loops (which agents work where, approval at merge, AI review). None of these holds a Jira move based on what the change is linked to. Ouch adds that on the same workflow surface, as a validator, and records who approved and for which agent.

**Also asked: 41 of 100 is close to approving everything, isn't it?**
It is about half, not "only the bad ones", and we print the number. The difference is that each hold says why, ordinary work goes through, and observe-only mode lets a team measure its own rate before it blocks anything.

---

Ouch is an independent app, not made or endorsed by Atlassian. Jira and Rovo are trademarks of Atlassian.
