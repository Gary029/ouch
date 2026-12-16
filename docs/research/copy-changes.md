# Copy changes, wave 3 (UI clean-up and human wording)

Every user-visible string changed in this wave, before → after. Rules applied: plain everyday words, say who and
what, short sentences, contractions, active voice, the reason first and then what to do, no engine words (hop, node,
clearance, lane, verdict, epicentre, "assessed as"), no filler. A decision work item is a **team decision**; **rule**
means only the Ouch rule (validator) on the Jira workflow. Go / Check / Stop stay only as lozenges (activity log,
badge) and JQL values.

Sources: `forge/static/panel/**`, `forge/static/activity/**`, `forge/static/admin/**`, `forge/static/badge/**`,
`forge/src/validator.js`, `lanes.js`, `budget.js`, `panelActions.js`, and `activity.js` (HINT_RE only).

## Panel: verdict

| Where | Before | After |
|---|---|---|
| Title, Go | Go | Good to go |
| Title, Check | Check | Worth a second look |
| Title, Stop, AI agent view | Stop | Needs a person’s OK first |
| Title, Stop, person view (advice only) | Stop | Talk to someone before you change this |
| Title, agent approved | (Stop, plus "Approved by you" in the action row) | Approved by you / Approved by Gary M / Approved by a person |
| Title, agent paused | Stop + lead "An admin paused the AI agent on this item, so Ouch stops its changes." | This agent is paused |
| Title, unknown verdict | Risk checked | Ouch checked this change |
| Header number | Risk 55/100 | bold lozenge from the verdict of the view shown: Good to go → "Low risk" (green), Worth a second look → "Medium risk" (yellow), Stop → "High risk" (red). The score moves to Details. |
| Stamp over the 3D view | Stopped (rotated) | (deleted) |
| Lead sentence (person) | This change reaches the path of past incident INC-212 and the decision "retries max 3". | (deleted: it repeated the bullets) |
| Lead sentence (agent) | An AI agent changing this would reach the decision "retries max 3" 1 hop away and the path of past incident INC-212. | (deleted) |
| Bullet, breach | Outside clearance: reaches decision "Decision: retries max 3" (1 hop) | Linked to the team decision “retries max 3” (1 link away), which is outside the agent’s work |
| Bullet, outside reach | Outside clearance: PAY-5 is outside the agent's assignment: not within 1 hop of PAY-2 | This isn’t part of the agent’s work: it’s more than 1 link away from PAY-2 |
| Bullet, no assignment | Outside clearance: no assignment found, so every change is outside clearance | No work is assigned to this AI agent, so any change is outside its work |
| Bullet, incident | Same path as INC-212 March outage, 3 hops (100% of its path) | Same route as the March outage (INC-212) |
| Bullet, reach | Reaches 14 open customer tickets in 4 hops | Can affect 14 open customer tickets (4 links away) |
| Bullet, reach (other) | Reaches decision X in 2 hops | Can affect the team decision “X” (2 links away) |
| Bullet, other agent | Overlaps Payments API and Checkout with the lane held by Triage agent on PAY-305 | Triage agent is already working on Payments API and Checkout (PAY-305) |
| Bullet, paused | Ouch: this agent is paused by an admin. | A Jira admin paused this AI agent |
| Empty state | Go + "Nothing linked to this work item reaches anything Ouch guards." | Nothing guarded is linked to this work item. / No decisions, past incidents, customers or goals are linked here, so there’s nothing to check. |

## Panel: status, actions, results

| Where | Before | After |
|---|---|---|
| Status while loading | Walking the graph… | Checking linked work… |
| Status after load | Live · 21 nodes | Checked just now |
| Status after a live push | Updated live · 21 nodes | Updated just now |
| View switch | Preview as: Person / AI agent (in Details) | View as: Person / AI agent (at the top on the demo item or when no agent is assigned; in Details otherwise) |
| Approve | Approve for this agent | Approve for Coding agent (assigned agent's name) / Approve for AI agents (no agent assigned) |
| Ask (agent view) | Ask Dewi Lestari | Ask Dewi Lestari to review |
| Ask, done | Review requested | Asked Dewi Lestari · just now (then "2 min ago", …) |
| Ask, message | Asked Dewi Lestari to review. | Asked Dewi Lestari in a comment on this work item. |
| Try link | See what Jira does | Try it as an agent |
| Try tooltip | Ouch's own app account tries to move this to In Progress, the way an AI agent would. Your own moves are never blocked. | Ouch moves this to In Progress the way an AI agent would, so you can see what Jira does. Your own moves are never blocked. |
| Pause | link "Pause this agent" in the row | "Pause this agent" in the ••• menu |
| Pause message | Agent paused. It cannot move work items until an admin resumes it. | Agent paused. It can’t move work items until an admin turns it back on. |
| Undo message | Approval removed. An AI agent needs a person’s approval again. | Approval removed. An AI agent needs a person’s OK again. |
| Generic failure | That did not work. Try again. | That didn’t work. Try again. |
| Consent | Ouch needs your permission. Allow access when Jira asks, then try again. | Ouch needs your OK to read this work item. Allow access when Jira asks, then try again. |
| Try result title | Stopped | Jira held the agent’s move. |
| Moved | An AI agent's move to In Progress went through: Ouch did not stop it. | Moved to In Progress. Ouch let the AI agent through. |
| Rule missing (title) | Jira let this move through: the Ouch rule isn’t on this workflow yet. | The Ouch rule isn’t on this workflow yet (body: Jira let the AI agent’s move through.) |
| No permission | You need permission to transition this work item to try an AI agent move. | You can't move this work item, so you can't try an AI agent move here. |
| Footer | All agent activity | All AI agent activity |
| Legend (new) | – | ● This work item ● What it’s linked to ━ The link an AI agent would cross / The riskiest link |

## Panel: Details

| Before | After |
|---|---|
| Score: graph 25.7 + incident path 12.3 + clearance 17 | Risk score 55 of 100: links 26 + past incident 12 + outside the agent’s work 17. |
| 1 decision · 1 incident · 1 customer · … (9 counts) | Linked: 1 customer, 1 incident, 1 decision, 1 goal, +4 more |
| Agent check, clearance anchored on PAY-2 (assigned to the agent) | Checked as an AI agent working on PAY-2 (assigned to the agent) |
| Agent check: no assignment found, so every change is outside clearance | Checked as an AI agent: no assignment found, so every change is outside its work |
| Lane held by Triage agent on PAY-305 since 03:00 UTC. Shared: Payments API and Checkout. | Triage agent is working on PAY-305 since 03:00 UTC. Both touch Payments API and Checkout. |
| … A person approved sharing this lane. | … A person approved sharing this work. |
| This item holds the lane for Coding agent since 02:00 UTC. Triage agent on PAY-305 overlaps it on Payments API. | Coding agent is working on this item since 02:00 UTC. Triage agent on PAY-305 also touches Payments API. |
| Acting for PAY-2 (Triage agent): clearance narrowed to both. | Working for PAY-2 (Triage agent), so it may only change what both may change. |
| Delegation refused: … | Ouch couldn’t confirm who this AI agent works for: … |
| An AI agent cleared for this change: PAY-305 (Triage agent) | Triage agent on PAY-305 is allowed to make this change. |
| Reviewer suggested from linked work in Jira | Dewi Lestari worked on the linked work items in Jira. |
| Reviewer suggested from recent work in Teamwork Graph | Dewi Lestari has worked in this area recently (from Teamwork Graph). |

## Workflow refusals (validator.js, lanes.js, budget.js), shown in Jira's transition dialog

Two sentences at most. The hint "Ask a person to approve it in the Ouch panel on KEY." is still stripped by
`activity.js` HINT_RE (updated to match the new wording and every older one).

| Case | Before | After |
|---|---|---|
| Decision outside the agent's work | Ouch stopped this: PAY-12 → PAY-11 (a decision outside the agent's clearance). Approve it in the Ouch panel on PAY-12. Hand it to the person the Ouch panel names on this work item. | Ouch held this move: PAY-12 is linked to a team decision (PAY-11) that's outside the agent's work. Ask a person to approve it in the Ouch panel on PAY-12. |
| Longer path | Ouch stopped this: PAY-5 → PAY-3 → PAY-7 (an incident outside the agent's clearance). Approve it … | Ouch held this move: PAY-5 is linked through PAY-3 to an incident (PAY-7) that's outside the agent's work. Ask a person to approve it … |
| Handoff to an agent | … Approve it in the Ouch panel on PAY-12. Hand it to the person the Ouch panel names on this work item, or the AI agent working on PAY-1. | … Ask a person to approve it in the Ouch panel on PAY-12, or hand it to the AI agent working on PAY-1. |
| No assigned work | Ouch stopped this: PAY-5 is outside the AI agent's clearance (the AI agent holds no open assigned work). | Ouch held this move: PAY-5 isn't part of the AI agent's work (no open work is assigned to it). |
| Too far from its work | … (not within reach of its assigned work) | … (it's too far from the work it was given) |
| Rejected delegation | … (the delegation chain was rejected) | … (Ouch couldn't confirm who it works for) |
| High score, no breach | Ouch stopped this: risk 88/100, PAY-12 → PAY-11 (a decision). | Ouch held this move: it's high risk (88/100): PAY-12 is linked to a team decision (PAY-11). |
| Tamper | Ouch stopped this: a link or label was removed since the agent was assigned (…). | Ouch held this move: someone removed a link or label since the agent was assigned (…). |
| Cut | … If a person removed it on purpose, a person can approve it in the Ouch panel on PAY-6. | … If someone removed it on purpose, ask a person to approve it in the Ouch panel on PAY-6. |
| Graph unsure | Ouch couldn't read the whole graph around PAY-6, so it cannot tell whether everything it reached when the agent was assigned is still linked. Try again shortly. Approve it … | Ouch couldn't read everything linked to PAY-6, so it can't tell whether something was unlinked since the agent was assigned. Try again in a minute, or ask a person to approve it … |
| Check failed | Ouch couldn't check this change (the check failed), so an AI agent's work item is held. Approve it … | Ouch couldn't check this change (the check failed), so it held the AI agent's move. Ask a person to approve it … |
| Paused | Ouch: this agent is paused by an admin. A Jira admin can resume it on the Ouch: agents page (Jira settings, Apps). | Ouch: this agent is paused by an admin. A Jira admin can turn it back on from Jira settings, Apps, Ouch: agents. |
| Pause unreadable | Ouch couldn't read whether this AI agent is paused, so its move is held. Try again shortly; a Jira admin can check the Ouch: agents page (Jira settings, Apps). | Ouch couldn't tell whether an admin paused this AI agent, so it held the move. Try again in a minute, or ask a Jira admin to check Ouch: agents. |
| Other agent (lanes.js) | Ouch: this change overlaps PAY-3, PAY-4 with the lane held by another AI agent on PAY-2 since 03:00 UTC. Wait until PAY-2 is done, or let a person approve it to share the lane. Approve it in the Ouch panel on PAY-5. | Ouch held this move: another AI agent has been working on PAY-3, PAY-4 through PAY-2 since 03:00 UTC. Wait until PAY-2 is done, or ask a person to approve it in the Ouch panel on PAY-5. |
| Budget per service | Ouch: daily budget for PAY-3 Payments API reached (2 agent changes today, UTC). Approve it … | Ouch held this move: AI agents have already made 2 changes touching PAY-3 Payments API today (UTC), the daily limit. Ask a person to approve it … |
| Budget per agent | Ouch: daily budget for this AI agent reached (4 high-risk items reached today, UTC, and this change adds 2; the cap is 5). Approve it … | Ouch held this move: this AI agent's changes already touched 4 high-risk items today (UTC), and this one adds 2, over the daily limit of 5. Ask a person to approve it … |

## Panel actions (panelActions.js)

| Where | Before | After |
|---|---|---|
| Review comment | @Dewi, could you review this before it ships? Ouch: stopped, risk 55/100. Outside clearance: reaches decision "PAY-11 Decision: retries max 3" in 1 hop. | @Dewi, could you take a look before this goes ahead? Ouch flagged this as risky. It's linked to the team decision "retries max 3" (PAY-11), 1 link away, which is outside the AI agent's work. |
| Review comment, Check | … Ouch: check before you ship, risk 43/100. Reaches 14 open customer tickets in 4 hops. | … Ouch suggests a second pair of eyes. It can affect 14 open customer tickets (4 links away). |
| Nothing to review | This change is safe to go, so there is nothing to review. | Ouch found nothing risky here, so there's nothing to review. |
| No reviewer | Ouch found no one nearby to ask. Pick a reviewer in Jira. | Ouch couldn't find anyone who knows this area. Pick a reviewer in Jira. |
| No comment permission | You need permission to comment on this work item to ask for a review. | You can't comment on this work item, so Ouch can't ask for a review for you. |
| Ask failed | Could not ask for a review. Try again. | Ouch couldn't ask for a review just now. Try again. |
| Rule missing | The Ouch guard is not on this workflow's transition to In Progress yet, so Jira let the AI agent's move through. Ouch moved PAY-12 back to To Do. | The Ouch rule isn't on this workflow's move to In Progress yet, so Jira let the AI agent through. Ouch moved PAY-12 back to To Do. |
| Rule unknown | The AI agent's move to In Progress went through, and Ouch could not tell whether its guard ran on this transition, so it left PAY-6 in In Progress. Try again in a minute, or move it back by hand. | The move to In Progress went through, and Ouch couldn't tell whether its rule ran, so it left PAY-6 in In Progress. Try again in a minute, or move it back yourself. |
| Observe-only | Observe-only: Ouch would have stopped this AI agent's move to In Progress, and only recorded it. A Jira admin can turn on enforcement on the Ouch: agents page. | Observe-only: Ouch would have stopped this move to In Progress, but only noted it. A Jira admin can turn stopping on in Ouch: agents. |
| Approval status (new fields) | – | agentName, approvedByYou, approverName (for "Approve for Coding agent" and "Approved by Gary M") |

## Activity page

| Before | After |
|---|---|
| Ouch: agents (h1 and tab title) | AI agent activity (the Jira menu item keeps "Ouch: agents", set in manifest.yml) |
| What Ouch decided about AI agents on this site. Only Jira admins can see this page. | Only Jira admins see this page. |
| Last 7 days: 3 agent checks, 3 stopped, 1 approved by a person, 1 lane collision. | Last 7 days: 3 checks, 3 stopped, 1 approved, 1 overlap between agents. (display rewrite of activity.js summary) |
| Nothing needs attention. A stopped agent move shows here until a person approves it. | Nothing needs you right now. When Ouch holds an agent’s move, it shows here until someone approves it. |
| Stopped (simulated) | lozenge "Stopped (test move)" |
| Caption: Agents seen in this period, and paused agents. Pause stops … | (deleted; on the Pause button's tooltip: "Ouch stops this agent on every guarded move until you resume it.") |
| ACTIVE / PAUSED (uppercase, green/red) | Active (neutral lozenge) / Paused (red lozenge), sentence case |
| Pause Rovo/MCP checks for this person | Pause checks (tooltip: Only Rovo and MCP checks for this login …) |
| A person listed through Rovo or MCP is a person’s login: pausing it stops only … | “Through Rovo or MCP” is a person’s login. Pausing it only pauses Ouch’s checks for that login, never their own Jira moves. |
| Checked through MCP: Stop | [Stop] Checked via MCP |
| Validator: blocked → Stopped | [Stopped] Agent move |
| Approved by a person (approver profile) | [Approved] by Rina S (name links to the profile) |
| Stopped (simulated AI agent move, tried by a person) (tester profile) | [Stopped] Test move by Rina S |
| Would stop | [Would stop] Agent move (observe only) |
| Collision with Triage agent on PAY-5 | [Overlap] With Triage agent on PAY-5 |
| Lane opened on assignment / Lane released | Agent started on this item / Agent finished with this item |
| Paused by a person (admin profile) | [Paused] by Rina S |
| Reason: Ouch stopped this: PAY-7 → PAY-3 … | PAY-7 → PAY-3 … (prefix dropped; the lozenge says it), hop counts as "N links away" |
| Reason: Released: another AI agent’s lane was there first … | another AI agent’s work was there first … |
| 16 Dec 2026, 15:59 on every row | Day headers (Today, Yesterday, 16 Dec), time only in the row, full date in the tooltip |
| Ouch decisions, newest first. 13 in all. | Newest first, 13 in all. |
| No Ouch decisions match this period and filter. | Nothing in this period matches the filter. |
| How far an AI agent may reach from the work it was given, in every project without settings of its own. | How far an AI agent may go from the work it was given, in every project without its own settings. |
| Observe only (record, don’t stop agents) | Observe only (note it, don’t stop agents) |
| Observe only: the workflow guard records what it would have stopped … | With observe only on, Ouch lets agents’ moves through and notes what it would have stopped as “Would stop”. … |
| Advanced: "Settings for one project, daily budgets, …" and "A project’s own settings win …" | (deleted) |
| Ouch checks an app’s move as an AI agent when … | Ouch treats an app as an AI agent when it’s assigned the work item or has open assigned work. … |

## Get started

| Before | After |
|---|---|
| Creates the project PAY with 14 linked work items, labelled ouch-demo, and adds the Ouch guard to the PAY workflow. Fictional data, safe to delete. | Loads a small made-up project, PAY, with 14 linked work items (labelled ouch-demo), and adds the Ouch rule to the PAY workflow. It’s safe to delete. |
| checkbox "Recreate (delete the demo work items and load them again)" | subtle button "Delete and reload demo data…" → confirm: "Delete the demo work items and load them again? This deletes PAY-1 to PAY-14, with any comments or changes you made on them. You can’t undo it." [Delete and reload] [Cancel] |
| The demo data is already in PAY (14 work items). Tick Recreate to load it again. | The demo data is already in PAY (14 work items). |
| Created PAY-1 to PAY-14. (green text) | Created PAY-1 to PAY-14. (success section message) |
| Could not load the demo data. | Ouch couldn’t load the demo data. Try again. |
| Open the demo work item. The Ouch panel shows its Impact and Verdict, and lets you try an AI agent move. | Open the demo work item. Its Ouch panel shows what the change is linked to, and lets you try an AI agent’s move. |
| Guard added to PAY workflow. / The guard is already on the PAY workflow. | Added the Ouch rule to the PAY workflow. / The Ouch rule is already on the PAY workflow. |
| Ouch could not add the guard: … Add it by hand, so a stopped AI agent move waits for a person to approve it: | Ouch couldn’t add its rule: … Add it yourself, so an AI agent’s held move waits for a person to approve it: |
| Runs as you. Creating a project needs Jira admin permission. Ouch will not write into a PAY project it did not create, … | Runs as you, so you need to be a Jira admin. Ouch won’t touch a PAY project it didn’t create, and only changes the workflow PAY uses on its own. |

## Badge (issue context)

| Before | After |
|---|---|
| Open the Ouch panel on this work item (Apps, Ouch) for the reasons, the blast radius and who to hand it to. | Open the Ouch panel on this work item (Apps, Ouch) to see why, what it’s linked to and who to ask. |
| For a person: Check (score 43) | For a person: Check |
| For the assigned AI agent: Stop (score 55), outside its clearance | For the assigned AI agent: Stop, outside its work |
| A person approved the agent's change in the Ouch panel. | A person approved the agent’s change. |
| The assigned AI agent is paused. | An admin paused the assigned AI agent. |
| Ouch has not checked this work item yet. / Could not read Ouch's verdict. / Reading Ouch's verdict… | Ouch hasn’t checked this work item yet. / Ouch couldn’t read its check for this work item. / Reading Ouch’s check… |

## Not changed (owned elsewhere or machine-read)

- Engine reason strings (`engine/risk.js`): read by the validator, Rovo/MCP output and tests; the panel, the activity page and the review comment rewrite them for display.
- `forge/src/seed.js` guard steps and `admin.js` replies (another worker), `verdictProperty.js` badge labels, `activity.js` describeRow/summary (rewritten on the page for display), Rovo/MCP `nextStep` text in `assessment.js` (agent-facing instructions).
- `prompts/agent.md`: quotes no panel strings, so no change.
