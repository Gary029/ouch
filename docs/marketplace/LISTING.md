# Ouch for Jira: Marketplace listing fields

Every field is ready to paste. Character counts were checked with a script. Placeholders end in `_TODO`.

Important: list a **separate copy** of the app with its own app ID. Do not list the app ID in `forge/manifest.yml` (`66484f8c…`), which the Codegeist judges install. Once an app is listed, "you can't distribute the app via the developer console" (see `docs/research/marketplace-feasibility.md`).

---

## App name

```
Ouch for Jira
```

("App X for Jira" follows Atlassian's trademark rules. "Jira X" does not.)

## Tagline (max 80 characters, this one is 70)

```
See what a Jira change reaches, and hold AI agents to their clearance.
```

Alternative (74): `Blast radius for every Jira change. Jira refuses an AI agent's risky move.`

## Summary (max 250 characters, this one is 246)

```
Ouch shows what a Jira change reaches and the path to each thing: services, decisions, customers, incidents. It holds AI agents to that boundary: Jira refuses an agent's risky transition until a person approves. Runs on Atlassian, no data egress.
```

## Highlights (3)

The Marketplace form limits the length of highlight titles and text. Check the counter in the form. The drafts below are kept short.

### Highlight 1

- **Title:** `See the blast radius before you change it`
- **Text:** `Open any work item and Ouch walks its links, parents and subtasks to the services, decisions, customers and incidents it reaches. Every reason shows its hop count and path, in 3D or 2D.`
- **Screenshot:** 1 (issue panel on PAY-12, person view)

### Highlight 2

- **Title:** `Jira refuses an AI agent's risky move`
- **Text:** `Add the workflow rule and an agent's transition is refused when its change reaches past its assignment. A person's own move is never blocked. A person can approve the agent's item in one click.`
- **Screenshot:** 3 (refusal from "See what Jira does") or 2 (agent view, stop)

### Highlight 3

- **Title:** `An audit trail and a kill switch for agents`
- **Text:** `Jira admins see every agent check, refusal and approval, with who approved. They can pause an agent, set clearance per project and export to CSV. Ask the Ouch Rovo agent or search with JQL.`
- **Screenshot:** 4 (Ouch: agents page)

## Full description

```
AI agents now take work in Jira. A small task can still reach a production service, a signed-off decision or a customer. Ouch shows what a change reaches before anyone makes it, and stops an AI agent at the Jira transition when the change goes past what it was given.

WHAT OUCH DOES

Blast radius on every work item
- Ouch walks the work graph from a work item through links, parents and subtasks, following the direction of each link (if A blocks B, a change to A reaches B).
- It scores the change from 0 to 100 and gives a verdict: pass, warn or stop. Every reason shows its hop count and the path to the item.
- Labels such as ouch-type-service and ouch-type-decision give items a type. Anything else counts as a work item.
- The issue panel draws the radius in 3D, with a 2D fallback. It works by keyboard, with reduced motion, and in light and dark themes.

A guardrail for AI agents
- An agent's clearance is anchored on the work assigned to it. By default it may reach 1 hop from that work, and no decision, customer, incident or goal may be within 2 hops of the change.
- The workflow rule "Ouch: stop unsafe agent changes" refuses an agent's transition on a stop and names the path, with work item keys only. It fails closed for agents if the check cannot finish.
- A person's own transition is never blocked.
- A person approves an agent's item with "Approve for this agent". Ouch records who approved, when and for which agent. Reassigning the item voids the approval. Adding the ouch-approved label by hand approves nothing.
- Multiple agents: when two agents' changes overlap, the second is held until the first is done or a person approves. Daily limits cap how much one agent can change per project.

Governance for Jira admins
- "Ouch: agents" lists every agent check, refusal, approval, pause and lane event, with CSV export.
- Pause an agent: every guarded transition it makes is refused.
- Clearance settings per project.

Ask from anywhere
- A Rovo agent and skill: "Can an AI agent safely change PAY-12?"
- An MCP server with three tools for AI coding clients, enabled by a site admin. Every MCP call is checked as an agent.
- JQL: ouchAgentVerdict = stop, ouchVerdict = warn, ouchScore > 50.

Try it in 5 minutes
Load the demo project from "Ouch: get started". It creates the project PAY with 14 fictional, linked work items. Open PAY-12 and switch the panel between "Person" (warn) and "AI agent" (stop).

PRIVACY AND SECURITY
- Runs on Atlassian: Forge functions and Forge SQL only. No external hosts, no remote back end, no analytics.
- Checks run as the signed-in user, so Ouch never shows an item the user cannot open.
- No AI decides a verdict. The score is fixed rules over the graph.
- Data residency follows your Jira site.

WHAT OUCH DOES NOT DO
Ouch sees Jira only. It cannot see an agent's API calls, tokens or databases. It stops an agent at a guarded Jira transition, or when the agent asks Ouch before it acts. It does not predict incidents. Its value is the path it shows and the line it holds.

Ouch is an independent app. It is not made or endorsed by Atlassian. Jira and Rovo are trademarks of Atlassian.
```

## Categories

Pick from the Marketplace dropdown. Category names were not checked against the live form.

1. **Security** (primary)
2. **Workflow**
3. **Admin tools**
4. **Artificial intelligence**, if the form offers it

## Keywords

```
AI agents, agent governance, blast radius, change management, change risk, impact analysis, dependency, workflow validator, approval, guardrail, audit trail, Rovo, MCP, risk score, kill switch
```

(Check the form's keyword limit. If it is lower, keep the first 5.)

## Pricing

Option A, recommended for the first listing: **Free during beta**

- Listing type: Free.
- Listing text: `Free during beta. Paid plans for sites over 10 users will be announced at least 30 days before they start.` <!-- 30-day notice: our own commitment; Atlassian's own rules on moving a free app to paid were not checked. -->
- Why:
  - A paid listing adds payment, tax and banking setup to Partner Verification. That makes the listing slower to land.
  - The AI-agent-governance category has few installs (AgentGate has 5, CogniRunner 29). Installs and reviews are worth more now than revenue.
  - Ouch is Runs on Atlassian, so there is no hosting cost to recover.

Option B: **Free up to 10 users, then paid** (from the pricing comparables in `docs/research/marketplace-feasibility.md`, 17 Dec 2026)

| Users | Price |
|---|---|
| 1–10 | Free |
| 11–100 | about USD 0.75 per user per month |
| 101–1,000 | tapering to about USD 0.40 per user per month at 1,000 |
| 1,001+ | about USD 0.25 per user per month (our assumption, no comparable checked) |

This sits between the agent-governance apps (USD 0.10–0.45 at 100 users) and the approval apps (USD 0.94–1.25 at 100 users). Use it once there are installs and reviews, or if the partner account is set up for paid apps from day one.

**Recommendation: A now, B after about 90 days or 50 installs.**

## Documentation link

```
https://github.com/Gary029/ouch#readme
```

## Other URLs

- Privacy policy: `PRIVACY_URL_TODO`. Suggested: `https://gary029.github.io/ouch/marketplace/PRIVACY`. GitHub Pages is not enabled yet. The blob URL `https://github.com/Gary029/ouch/blob/main/docs/marketplace/PRIVACY.md` also works once this folder is pushed.
- Support / SLA page: `SUPPORT_URL_TODO`, the same way with `SUPPORT.md`.
- Issue tracker: `https://github.com/Gary029/ouch/issues`
- End User Terms: use Atlassian's standard customer agreement option in the form.
- Demo video: `VIDEO_URL_TODO` (the Devpost film can be reused)
- Support email: `SUPPORT_EMAIL_TODO`

## Trademark line (in the description and the footer of the support page)

```
Ouch is an independent app. It is not made or endorsed by Atlassian. Jira and Rovo are trademarks of Atlassian.
```

## Reviewer test instructions

```
Test site: REVIEWER_SITE_TODO.atlassian.net
Account: provided in the private reviewer notes field / ECOHELP ticket (a Jira admin on the test site). The demo data is already loaded. You can also install Ouch on your own test site and follow step 1.

1. Install and load demo data (about 1 minute)
   Jira settings (gear) > Apps > Manage apps > Ouch for Jira > Get started. This opens "Ouch: get started". Click "Load demo data". Ouch creates the company-managed project PAY ("Payments (Ouch demo)") with 14 linked, fictional work items. It refuses to write into a PAY project it did not create.

2. Add the workflow rule (3 steps, once)
   a. PAY > Project settings > Workflows > edit the PAY workflow.
   b. Select the transition into In Progress > Rules > Add rule > Validate details > "Ouch: stop unsafe agent changes". Do the same for the transition into Done.
   c. Save (publish) the workflow.

3. Open PAY-12 ("PAY-301 retry backoff")
   If the Ouch panel is not shown, click the Ouch button under the work item title (Jira adds issue panels by button), or pin it with "Show for all work items".
   - "Person" view: risk 43, warn.
   - "AI agent" view: risk 55, stop. The path to the decision PAY-11 ("retries max 3"), one hop away, is highlighted.

4. "See what Jira does" (in the agent view)
   Ouch's own app account tries to move PAY-12 to In Progress, the way an AI agent would. Jira refuses it and shows Ouch's message, which names the path with work item keys only. Moving the card yourself goes through: people are never blocked.

5. "Approve for this agent"
   Click it, then "See what Jira does" again. The move goes through. Ouch records who approved, when and for which agent, and adds the ouch-approved label as a mirror. Click "Undo approval" and move the item back to reset.

6. Ouch: agents
   Jira settings > Apps > Ouch: agents (Jira admins only). The refusal, the approval with the approver's name, and the simulated move are listed. Try Pause on an agent, the clearance settings, and CSV export.

7. Rovo agent (sites with Rovo)
   Open Rovo chat > Agents > Ouch. Ask "Can an AI agent safely change PAY-12?" The answer gives the verdict first (stop), with the path to PAY-11.

8. JQL
   In Search work items (advanced): ouchAgentVerdict = stop. PAY-12 appears once it has been checked for an agent. Also try ouchVerdict = warn and ouchScore > 40.

Notes for the reviewer
- No data leaves Atlassian. The manifest declares no external hosts and no remote back end.
- manage:jira-project and manage:jira-configuration are used only when an admin clicks "Load demo data", to create the PAY project. See the scope justifications in the Privacy & Security tab.
- Teamwork Graph scopes are optional. If they are not granted, the reviewer suggestion falls back to Jira data.
- Demo video: VIDEO_URL_TODO
```
