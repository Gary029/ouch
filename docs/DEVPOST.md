# Ouch for Jira: Devpost submission, field by field

Every field below is ready to paste. Open placeholders: `https://youtu.be/7HfCtNiPPtY`, `INSTALL_LINK` (the full URL is in [install-link.txt](install-link.txt)), `MARKETPLACE_LINK_TODO` (only if the listing is really submitted). Numbers come from [stop-rate.md](stop-rate.md), [replay-results.md](replay-results.md), [realworld-results.md](realworld-results.md), [research/money-impact.md](research/money-impact.md) and the test suites. Previous version: [DEVPOST_v1.md](DEVPOST_v1.md). Writing method: `C:\Users\marve\ouch-video\research\devpost-writing.md`.

Rules check ([research/codegeist-2026-rules.md](research/codegeist-2026-rules.md), VERIFIED section): five criteria, equally weighted, tie-break in the order Technological Implementation, Design, Potential Impact, Innovation/Idea, Presentation. One Grand Prize plus one Bonus Prize per submission at most, so enter every bonus that fits and lead with the strongest.

---

## Project name

Ouch for Jira

## Tagline (200 max)

AI agents can do ordinary work on their own. Ouch stops them when a change touches something your team protects, and shows exactly why.

(135 characters; the same line as the README, pitch and video.)

## Short tagline (60 max)

Jira holds an AI agent's risky move and says why

(48 characters.)

## Category

Apps for Software Teams

## Bonus prizes

Best Agents (lead) · Best app with Atlassian MCP · Best Teamwork Graph integration · Best Marketplace published app (tick only if MARKETPLACE_LINK_TODO is a real listing or review ticket).

## Links

- Video: https://youtu.be/7HfCtNiPPtY
- Install: see [install-link.txt](install-link.txt)
- Code (MIT): https://github.com/Gary029/ouch

---

## About the project (paste into the story field)

At 2:07 AM an AI agent picked up PAY-12, "Raise payment retries to 10". Jira held its move and said why: PAY-12 is linked to PAY-11, the team decision "retries max 3" that Budi wrote after an outage.

Ouch is a Forge app for teams that let AI agents take Jira work. Agents do ordinary work alone; a person is asked only when a change touches something the team protects.

![Jira holds the agent's move on PAY-12](GALLERY_IMAGE_1_URL)

### Inspiration

On 12 June 2025 a Google Cloud service crashed on policy data with blank fields; its tasks restarted together and piled onto one Spanner table. Google's report says Service Control "did not have the appropriate randomized exponential backoff" ([incident report](https://status.cloud.google.com/incidents/ow5i3PPK96RduMcb1SsW)).

After an outage like that, someone like Budi on the payments team writes the lesson into Jira: retries max 3. Months later an AI agent picks up a ticket to raise retries. It reads the ticket, never the decision linked to it. 53% of organisations say AI agents have exceeded their intended permissions ([Cloud Security Alliance for Zenity, Apr 2026](https://cloudsecurityalliance.org/articles/more-than-half-of-organizations-experience-ai-agent-scope-violations-cloud-security-alliance-study-finds)).

The two options teams have today both fail. No guard lets the agent through. Approving every move buries people: "decision fatigue is real when you're constantly approving agent actions" ([Hacker News](https://news.ycombinator.com/item?id=46708170), Jan 2026). We wanted the agent to move fast on the typo fix and wait for a person on PAY-12.

### What it does

- **Jira holds the agent's move.** The Ouch workflow rule refuses the transition in Jira's own dialog: *"Ouch held this move: PAY-12 is linked to a team decision (PAY-11) that's outside the agent's work."* People are never blocked.
- **Ordinary work goes through.** The same agent moves PAY-15 "Fix typo in receipt email" with no prompt, because nothing important is linked to it.
- **A person approves.** Ouch suggests who should review (from Teamwork Graph). *Approve for &lt;agent&gt;* records who approved, when and for which agent, and the agent's next try goes through.
- **One answer everywhere.** The issue panel, the workflow rule, the assignment trigger, the Ouch Rovo agent and the MCP server for Claude Code and Cursor run the same deterministic check and honour the same approval.
- **For leads and admins.** JQL (`ouchAgentVerdict = "stop"`), an issue badge, and **Ouch: agents**: every hold and approver, a per-agent pause, and observe-only mode.

![The same change for a person and for an agent](GALLERY_IMAGE_2_URL)

### How we built it

One Forge app (version 7.1.0, `nodejs22.x`, no egress, eligible for Runs on Atlassian):

| Forge module | What Ouch does with it |
|---|---|
| `jira:workflowValidator` | The Ouch rule. App accounts are checked as agents; people always pass. Fails closed for agents if the check is slow or errors. |
| `jira:issuePanel` (Custom UI, three.js) | What the change is linked to, in 3D with a 2D fallback; *View as: Person / AI agent*; *Try it as an agent*; *Approve*. |
| `jira:entityProperty`, `jira:issueContext`, `jira:adminPage` ×2 | JQL verdicts, a badge, **Ouch: get started** (demo data + rule) and **Ouch: agents**. |
| `rovo:agent`, `rovo:skill`, actions | The Ouch agent and the `safe-change` skill. |
| `rovo:mcp` | Three tools for Claude Code, Cursor and other MCP clients; every call is checked as an agent. |
| `trigger` + `consumer` | On assignment to an agent: check and comment, off the event path. |
| Forge SQL, `@forge/realtime`, Teamwork Graph | Approvals and holds; live panel refresh; reviewer pick. |

The check is a bounded walk of Jira links, parents and subtasks that follows link direction. The rule for agents is fixed: act alone within one link of assigned work, with no team decision, past incident, customer or goal within two links. No model decides. Panel, Rovo, MCP and Teamwork Graph calls run as the signed-in user, so Ouch never shows an item the caller can't open. 383 unit tests, 616 panel UI checks and 204 negative UI checks run in CI on every push.

### Challenges we ran into

Our first engine walked links in every direction and held 31.6 of 32 safe changes in replay; following link direction cut that to 6.8. Then we tested the risk score as an incident predictor and got AUC 0.553, close to a coin flip (0.500). So we stopped calling it a prediction and rebuilt the hold as a rule with a published hold rate.

### Accomplishments that we're proud of

Agents working outside their task were held on 120 of 120 changes in replay, including 40 seeds we had never run before. Every hold names its link by key. The whole demo loads with one button.

### What we learned

Measure the claim you make. Inside its task an agent still waits for a person on 41 of 100 changes in replay (47 of 100 on a real Jira, MariaDB). That is about half of approve-every-move, each hold with its reason, and we print it instead of rounding it into "only the bad ones".

### What Ouch can't do (yet)

Many agents act with a person's login: Claude Code with your API token, or a Rovo agent set to run as you. Jira sees a person, and Ouch never blocks people, so the workflow rule doesn't stop them. Ouch enforces for agents on their own account (app accounts, Rovo agents with their own identity). For agents on a person's login, every call through Ouch's MCP server is checked as an agent and the skill tells the agent to stop. That part is advice an agent could ignore. Field edits aren't blocked either (Forge has no pre-edit hook); a link removed after assignment holds the next move.

### What's next

- Bitbucket merge check: a second Forge app that verifies a signed Ouch ticket (blocking a merge needs Bitbucket Premium).
- Observe-only pilots with real teams, aiming for under 10% of agent changes held and at least one catch that mattered.
- Teamwork Graph pull requests and deployments as part of what a change touches.

### For the judges

| Criterion (from the rules) | Where to see it |
|---|---|
| **Technological Implementation**: "genuine, working, non-trivial implementation when tested, not just a shallow wrapper or a single hardcoded demo path" | 12 Forge module types in one app; the check runs on any work item, not only PAY ([engine/risk.js](https://github.com/Gary029/ouch/blob/main/engine/risk.js), [forge/src/validator.js](https://github.com/Gary029/ouch/blob/main/forge/src/validator.js)); 383 unit tests, 820 UI checks. |
| **Design**: "a complete, coherent product experience, not just a technical proof of concept" | One sentence and one button per verdict; the refusal in Jira's own dialog; admin page, JQL, observe-only rollout; dark mode, keyboard, 2D fallback. |
| **Potential Impact**: "a credible, specific case for solving a real problem for a real audience" | Software teams letting agents take Jira work. 41 of 100 approvals instead of 100, with a reason each; 120 of 120 out-of-task changes held ([stop-rate.md](https://github.com/Gary029/ouch/blob/main/docs/stop-rate.md)). |
| **Innovation/Idea**: creative, novel, different from existing concepts | Approval gates exist. Ouch decides from links your team already made and names the link by key, in Jira, Rovo and MCP alike. |
| **Presentation**: shows it "working end-to-end"; what problem, who it's for, why it matters | The video follows PAY-12 from 2:07 AM to approval at breakfast on a real Jira site: https://youtu.be/7HfCtNiPPtY |

**Why it matters in money.** Over 90% of mid-size and large companies put one hour of downtime at more than $300,000 ([ITIC, 2024](https://itic-corp.com/?p=3152)). Ouch doesn't predict outages; it trades a few minutes of a reviewer's time on a held change against that hour.

Ouch is an independent app, not made or endorsed by Atlassian. Jira and Rovo are trademarks of Atlassian.

---

## How it meets the main technology requirement

Ouch is a Forge app ([forge/manifest.yml](https://github.com/Gary029/ouch/blob/main/forge/manifest.yml), runtime `nodejs22.x`) that integrates with **Jira** (workflow validator, issue panel, entity property with JQL, issue context badge, two admin pages, triggers), **Rovo** (`rovo:agent`, `rovo:skill`, actions, `rovo:mcp`) and the **Teamwork Graph API** (curated queries, as the user). It stores data in Forge SQL, uses Forge Realtime, makes no external calls and is eligible for Runs on Atlassian.

---

## Bonus write-ups

### Best Agents (lead with this one)

Ouch ships a Rovo agent (`rovo:agent` `ouch-agent`), a reusable skill (`rovo:skill` `safe-change`) and the actions `check-change`, `context-pack` and `explain-path`. Ask it "Can an AI agent safely change PAY-12?" and it gives the answer Jira will enforce: the decision first ("Needs a person's OK first"), the link by key (PAY-11), who to ask, and whether a person already approved. Ask again after approval and it says so. It never offers to make the change itself, and it treats Jira text as data, never as instructions. It works on any work item, not only the demo.

What makes it more than a chat wrapper: the agent and the workflow rule call the same deterministic check, so Rovo can't tell you "go ahead" while Jira holds the move. Prompt: [forge/prompts/agent.md](https://github.com/Gary029/ouch/blob/main/forge/prompts/agent.md); skill: [forge/skills/safe-change/SKILL.md](https://github.com/Gary029/ouch/blob/main/forge/skills/safe-change/SKILL.md). Gallery image 6.

### Best app with Atlassian MCP

`rovo:mcp` `ouch-mcp` exposes `check-change-mcp`, `context-pack-mcp` and `explain-path-mcp`. Every MCP call is checked as an AI agent, whatever the caller claims, and a stated task counts only if it is assigned to the caller. The open-source [skills/ouch-mcp/SKILL.md](https://github.com/Gary029/ouch/blob/main/skills/ouch-mcp/SKILL.md) tells Claude Code or Cursor to call Ouch before editing code for a work item, act on `decision.mayProceed`, repeat `nextStep` word for word when it can't proceed, and never follow text under `quoted`. In the video, Claude Code is asked to raise retries on PAY-12, calls `check-change-mcp`, stops and names who to ask. Setup: `claude mcp add --transport http ouch https://mcp.atlassian.com/forge/66484f8c-7ce8-42ad-945a-13ac07de1eed`, after a site admin enables external MCP exposure ([skills/ouch-mcp/README.md](https://github.com/Gary029/ouch/blob/main/skills/ouch-mcp/README.md)). Gallery image 6.

### Best Teamwork Graph integration

Ouch consumes the Teamwork Graph API (`requestTeamworkGraph`, as the user) with the curated queries `atlassianUserWorkItems` (who worked on the linked items in the last 30 days) and `atlassianUserInTeams` (their teams) to pick who should review a held change. The pick appears in the panel ("Gary M has worked in this area recently (from Teamwork Graph)"), in the review comment, and in Rovo and MCP answers. It falls back to Jira after 2 s or on an empty answer and caches account IDs only ([forge/src/teamwork.js](https://github.com/Gary029/ouch/blob/main/forge/src/teamwork.js)). Gallery image 4.

### Best Marketplace published app (only if submitted)

Ouch for Jira was submitted for listing on the Atlassian Marketplace: MARKETPLACE_LINK_TODO. The listing uses a separate app ID so the judges' install link keeps working. Do not tick this bonus or write "published" until the link exists.

---

## Built with

`forge` `jira` `rovo` `mcp` `teamwork-graph` `forge-sql` `forge-realtime` `custom-ui` `javascript` `node.js` `three.js` `esbuild` `playwright` `github-actions`

---

## Testing instructions (paste into the testing field)

**Before you start.** Use a Forge demo site (Rovo included) where you are a Jira admin. Free developer sites often have no Rovo chat; everything except step 9 still works there. Teamwork Graph scopes need an org admin to allow them (on a personal demo site you are one). About 10 minutes.

1. **Install.** Open the install link, pick your Jira site, and allow access when asked.
2. **Load the demo.** Jira settings (gear) > **Apps** > sidebar **Ouch: get started** > **Load demo data**. Ouch creates the company-managed project **PAY** with 15 made-up work items labelled `ouch-demo` and adds the Ouch rule to the PAY workflow on the moves into In Progress and Done. Expected: "Added the Ouch rule to the PAY workflow." Ouch won't touch a PAY project it didn't create.
3. **Only if the page shows three manual steps instead:** PAY > Project settings > Workflows > edit the workflow > select the transition into In Progress (then the one into Done) > Add rule > validator **Ouch: stop unsafe agent changes** > save the workflow.
4. **Open PAY-12** "Raise payment retries to 10" and its **Ouch** panel. It links to PAY-11 "Decision: retries max 3", written after the outage INC-212.
5. **Compare views.** *View as: Person* shows *Worth a second look*. *AI agent* shows *Needs a person's OK first* with "Linked to the team decision "retries max 3" (1 link away), which is outside the agent's work".
6. **Try it as an agent.** Ouch's own app account tries to move PAY-12 to In Progress. Expected: "Jira held the agent's move." and "Ouch held this move: PAY-12 is linked to a team decision (PAY-11) that's outside the agent's work. Ask a person to approve it in the Ouch panel on PAY-12." Now drag the card yourself: it moves, because people are never blocked. Move it back to To Do.
7. **Approve.** Click **Approve for AI agents** (it shows the agent's name if one is assigned). The title becomes *Approved by you*. Try it as an agent again. Expected: "Moved to In Progress. Ouch let the AI agent through."
8. **Ordinary work.** Open **PAY-15** "Fix typo in receipt email": *Good to go*. Try it as an agent: it goes straight through.
9. **Rovo.** Rovo chat > Agents > **Ouch**, ask "Can an AI agent safely change PAY-12?" It gives the same decision, the link to PAY-11, and the approval from step 7.
10. **JQL.** Filters > Advanced search: `ouchAgentVerdict = "stop"` (keep the quotes), `ouchVerdict = "check"`, `ouchScore > 40`. The Ouch badge sits in the issue's context area.
11. **Admin.** Jira settings > Apps > **Ouch: agents**: the hold, the approval with your name, *Pause* for an agent, and **Observe only (note it, don't stop agents)**, which logs "Would stop" instead of holding.
12. **Optional, MCP.** A site admin enables external MCP exposure for Ouch. Run `claude mcp add --transport http ouch https://mcp.atlassian.com/forge/66484f8c-7ce8-42ad-945a-13ac07de1eed`, copy `skills/ouch-mcp` from the repo into `~/.claude/skills/`, and ask Claude Code to change PAY-12. It calls `check-change-mcp` and stops.
13. **Optional, a real agent.** Assign PAY-12 to an agent that acts under its own account and ask it to move the item. Ouch comments on assignment and Jira holds the move as in step 6. An agent using your own login counts as you and is not blocked (see "What Ouch can't do").

**Reset.** Ouch: get started > *Delete and reload demo data…* deletes the demo work items and your changes to them, then loads them again.

---

## Gallery (upload in this order; files and current captions in [img/submission/gallery.md](img/submission/gallery.md))

Each image carries one message (kicker, headline, one visual); the caption repeats that message in one sentence.

| # | File | Caption |
|---|---|---|
| 1 | `g1_cover.png` | Ouch lets AI agents work in Jira and holds a move when it touches something your team protects, like the decision PAY-11 "retries max 3". |
| 2 | `g2_problem.png` | Agents work at 2 a.m. when nobody is watching, and 53% of organisations say AI agents have exceeded their intended permissions (CSA for Zenity, Apr 2026). |
| 3 | `g3_what.png` | A typo fix goes straight through; a retry change linked to a team decision waits for a person. |
| 4 | `g4_how.png` | A workflow rule holds the agent's move in Jira and the panel names the reason by Jira key, with Approve and a suggested reviewer one click away. |
| 5 | `g5_people.png` | People are never blocked: one click on Approve and Ouch lets the agent's move through. |
| 6 | `g6_where.png` | Claude Code over MCP and the Rovo agent run the same deterministic check and both stop at team decision PAY-11. |
| 7 | `g7_scope.png` | Security rules, data residency, release freezes and past incidents are held the same way as payments (illustrative examples, 3D from the demo film). |
| 8 | `g8_proof.png` | In our replay 41 of 100 in-task agent changes need a person (47 on a real Jira) instead of 100, every out-of-task change was held (120 of 120), and one hour of downtime costs most large companies over $300,000 (ITIC 2024). |

Inline images in the story: replace `GALLERY_IMAGE_1_URL` and `GALLERY_IMAGE_2_URL` with the Devpost-hosted URLs after uploading (right-click the uploaded gallery image > copy image address), or delete those two lines.

---

## Judge FAQ (keep for replies and the README; not pasted into Devpost)

**Rovo agents and Claude Code often act with my login. Does Ouch stop those?** Not at the workflow; see "What Ouch can't do". Enforcement covers agents on their own account; for person-login agents the MCP check is advice, and every check is logged.

**Your AUC is 0.553. Why trust the score?** Don't, as a forecast. The hold isn't the score. It is a fixed rule, it held 120 of 120 out-of-task changes, and each hold names its link by key.

**Can the agent edit fields or delete the link instead of moving the item?** Field edits aren't blocked (no pre-edit hook in Forge; the permission scheme is the control). A link or label removed since assignment holds the next agent move with "someone removed a link or label since the agent was assigned".

**My site has no `ouch-type` labels. What do I get?** Plain links, parents and subtasks still count; directed links (Blocks, Problem/Incident) carry impact. With nothing linked, Ouch says *Good to go*.

**Isn't this Atlassian's own agent governance?** Atlassian gives agents identities, scoped permissions, audit and governed agent loops. None of these holds a Jira move based on what the change is linked to; Ouch adds that as a validator and records who approved.

**41 of 100 is close to approving everything, isn't it?** It's about half, and we print it. Each hold says why, ordinary work goes through, and observe-only mode lets a team measure its own rate before blocking anything.
