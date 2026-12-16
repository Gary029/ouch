# Ouch: demo video script

Length: 3:00 at most (limit 5:00). Narration: about 370 words. Demo numbers come from the seeded demo (PAY-12: person 43 warn, agent 55 stop, breach PAY-12 → PAY-11). Measurement numbers come from [replay-results.md](replay-results.md) and [realworld-results.md](realworld-results.md). Outside sources are listed at the end.

On-screen message text marked (confirm) must be copied from the live app on the day: the security fix changes the exact wording.

| Time | On screen | Narration |
|---|---|---|
| 0:00-0:20 | Black. Plain text lines, one at a time: "Feb 2026", "terraform destroy", "production database and snapshots: gone", "down about 24 hours". Then: "49.8% say an AI agent took an unintended action. 17.5% can stop one mid-action." Small source lines: DataTalks.Club post-mortem; Salt Security, Nov 2026. | February 2026. An AI coding agent ran terraform destroy against the wrong state file. A course platform's production database and its snapshots were gone, and the site was down for about a day. In a recent survey, 49.8 percent of companies said an agent had done something unintended. Only 17.5 percent can stop one mid-action. |
| 0:20-0:35 | Jira board of project PAY. Cursor hovers PAY-12 "PAY-301 retry backoff", then its linked items. | In Jira, agents now take tickets. A ticket looks small. What it is linked to is not: a payments service, a checkout, a decision the team made, a queue of customer tickets. Nobody walks those links before the change. |
| 0:35-1:05 | PAY-12, Ouch panel, **Change by a person**. Shockwave, shell by shell. Verdict: warn, risk 43. Zoom on two reasons with hop counts. Click **Change by an AI agent**: wave stops at PAY-11, clearance shell red, path glows. Verdict: stop, risk 55. **Wow 1.** | This is Ouch, in Jira. PAY-12 changes retry backoff. As a person's change, it is a warn, risk 43. The shockwave goes out one hop per shell, and every reason has a path. Now the same change by an AI agent. Risk 55, stop. The wave hits the decision "retries max 3", one hop away, outside the agent's clearance. |
| 1:05-1:35 | Assign PAY-12 to Agent A (a Rovo agent). Comment "Ouch stopped this change" appears. Agent A tries to move PAY-12 to In Progress. Jira shows the refusal: "Ouch stopped this: PAY-12 → PAY-11 ..." (confirm). Cut to the panel: click **Approve as a person**. Agent A moves it again: it goes through. | Now PAY-12 goes to a Rovo agent. Ouch checks it as that agent and comments. The agent tries to start work. Jira refuses, and the message names the path. Agents get a hard stop. People get the final say. A person approves in the panel, and Ouch records who and when. The move goes through. |
| 1:35-2:00 | PAY-5 "Notifications", panel in agent view. Two shockwaves, one from PAY-2 and one from PAY-5, meet at PAY-3 Payments API. Shared nodes turn amber. First reason: "Overlaps PAY-3 Payments API, ... with the lane held by Agent A on PAY-2". Verdict stop. Agent B's move to In Progress is refused with the lane message (confirm). **Wow 2.** | Two agents at once. Agent A holds a lane on PAY-2, the retry code. Agent B picks up Notifications. Two shockwaves leave two items and meet at Payments API. The shared items turn amber. Agent B waits until A is done, or a person approves. |
| 2:00-2:20 | Claude Code terminal. Task: PAY-13. It is about to edit retry code for PAY-12 and calls `check-change-mcp` (issueKey PAY-12, taskKey PAY-13). Result: stop, outside its assignment, with a handoff. Claude Code stops and names who to hand it to. | Over MCP, a coding agent with task PAY-13 asks Ouch before editing retry code for PAY-12. Stop: outside its assignment. It makes no edit and names who should take it. |
| 2:20-2:35 | Jira settings > Apps > Ouch agent activity. Filter "blocked and overridden": the refusal and the override with the approver. In Paused agents, click **Pause** on Agent A. Cut to PAY-2 panel, agent view: stop, paused. | Admins see every agent check, every refusal, and who approved. One click pauses an agent. Every guarded move it makes is refused until an admin resumes it. |
| 2:35-2:50 | Plain slide, two columns. Left, "Not a predictor": "AUC 0.553 vs coin flip 0.500 (40 synthetic orgs)", "false warns 20.3 of 32 safe changes", "MariaDB real Jira: regression on the path in 8.7% of 312 pairs". Right, "The guard": "agent changes outside their assignment: 119 of 120 stopped". | We measured it. Ouch does not predict incidents. On 40 synthetic orgs its ranking is close to a coin flip, and it warns on most safe changes. On MariaDB's real Jira, the path reached the later regression in 8.7 percent of cases. What holds is the guard: 119 of 120 out-of-assignment agent changes stopped. |
| 2:50-3:00 | Logo on dark (docs/img/logo-dark.svg). Under it: "Ouch for Jira. github.com/Gary029/ouch". | Ouch. See what a change reaches before an agent makes it. |

## Narration word count

About 370 words. At about 130 words a minute that is 2:50, inside the 3:00 plan.

## Prep checklist

Site and data

- [ ] Use the live site whose PAY project was seeded with Relates links. Do not tick **Recreate**: on a site reseeded with Blocks links, Notifications no longer reaches Payments API, and the collision shares only PAY-5 (test "demo, reseeded with Blocks links" in [test/multiagent.test.js](../test/multiagent.test.js)). PAY-12 is 43/55 on both.
- [ ] Demo data loaded (Jira settings > Apps > Ouch demo data > Load demo data). PAY-12 unassigned at the start, no `ouch-approved` label, no earlier approval.
- [ ] Validator added to the PAY workflow on the transitions into In Progress and Done (README, Try it, step 4).
- [ ] Hub cap off for PAY (the default), so PAY-12 shows 43 and 55.

Agents

- [ ] Two assignable app accounts, Agent A and Agent B (Rovo agents), with Browse and Assignable User permission in PAY.
- [ ] Rehearse once: an agent itself transitions PAY-12 and the refusal shows. The guard decides by who makes the transition, so a person dragging the card is never blocked. If a Rovo agent cannot transition on cue, find another way to make the move as an app account before recording, and check the refusal text.
- [ ] Collision scene: assign PAY-2 to Agent A first (the lane opens on assignment). Then assign PAY-5 to Agent B.
- [ ] For the collision take, set PAY's protected item types to none (Ouch agent activity > Clearance settings). With the defaults, Agent B's own clearance breach (an incident 2 hops from PAY-5) is refused first and the message names that path, not the lane. Record the PAY-12 scene before this change, and restore the defaults after.
- [ ] The daily budget counts distinct agent items per UTC day (5 per service by default). Rehearsals on the same items count once; avoid rehearsing on many items in one UTC day.

MCP

- [ ] A site admin has enabled external MCP exposure for Ouch.
- [ ] Claude Code has the Ouch MCP server (`claude mcp add --transport http ouch https://mcp.atlassian.com/forge/66484f8c-7ce8-42ad-945a-13ac07de1eed`) and the `ouch-mcp` skill ([skills/ouch-mcp](../skills/ouch-mcp)).
- [ ] PAY-13 is assigned to the person whose login Claude Code uses: a `taskKey` counts only if the item is assigned to the caller.

Activity and pause

- [ ] Agent A's override is in the last 24 hours, so the default 7-day view shows it.
- [ ] After the pause shot, resume Agent A.

Recording

- [ ] Open the Ouch panel once before recording so the first load is warm.
- [ ] Copy the exact refusal and comment text from the app for the lines marked (confirm).

## Source for every claim

| Claim | Source |
|---|---|
| DataTalks.Club: `terraform destroy`, production database and snapshots removed, about 24 hours down | Alexey Grigorev's post-mortem, https://aishippingblog.com/p/how-i-dropped-our-production-database (via [incident-case.md](incident-case.md)) |
| 49.8% unintended agent action; 17.5% can stop an agent mid-action | Salt Security survey, reported by Campus Technology, 18 Nov 2026, https://campustechnology.com/articles/2026/11/18/survey-half-of-companies-confirm-unauthorized-ai-agent-actions.aspx |
| PAY-12 person 43 warn, agent 55 stop, breach PAY-12 → PAY-11 | Test "seeded demo pins the numbers" in [test/forge.test.js](../test/forge.test.js); [test/validator.test.js](../test/validator.test.js) |
| Agent A on PAY-2 and Agent B on PAY-5 collide on Payments API; B is held | [test/multiagent.test.js](../test/multiagent.test.js), "demo: agent B on PAY-5 collides with agent A holding PAY-2" |
| An agent whose task is PAY-13 is stopped when it checks PAY-12 | [test/clearance.test.js](../test/clearance.test.js), "demo: an agent whose task is another work item (PAY-13)" |
| Pause: guard refuses, panel agent view stops | [test/activity.test.js](../test/activity.test.js), kill switch tests |
| AUC 0.553 vs 0.500; 20.3 false warns of 32; 119 of 120 out-of-assignment stops | [replay-results.md](replay-results.md), 40 fresh seeds |
| MariaDB: 8.7% of 312 pairs on the links-only path | [realworld-results.md](realworld-results.md), Q2 |
