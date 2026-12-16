# Ouch for Jira: Marketplace screenshots

Five screenshots at **1840 × 900 px**, PNG, with no browser chrome (crop to the Jira page). Capture them on the reviewer test site after **Load demo data**, in the light theme. Optionally add one dark-theme alternative of screenshot 1. Use the fictional demo data only: no real names, emails or site URLs other than the test site. Before capturing, hide personal avatars and use the demo people.

Tip: set the browser window to 1840 × 900 at 100% zoom (Chrome DevTools > device toolbar > Responsive 1840 × 900), or capture at 2× and scale down.

| # | File name | What it shows | How to get there | Caption (paste into the form) |
|---|---|---|---|---|
| 1 | `01-blast-radius-person.png` | PAY-12 open, Ouch panel expanded on the right. **Person** view: risk 43, warn. The 3D radius around PAY-12 and the reasons list with hop counts and paths. | Open PAY-12. In the panel, select **Person**. Wait for the shockwave to finish. | See what a change reaches before anyone makes it: services, decisions, customers and incidents, each with its path. |
| 2 | `02-agent-stop.png` | The same item in the **AI agent** view: risk 55, stop. The breach path PAY-12 → PAY-11 "retries max 3" glows. The verdict box says the change is outside the agent's clearance, and **Approve for this agent** and **See what Jira does** are visible. | In the panel, select **AI agent**. | The same change by an AI agent is a stop: the decision PAY-11 is one hop outside its clearance. |
| 3 | `03-jira-refuses.png` | The panel after **See what Jira does**: Jira refused the agent's move to In Progress, with Ouch's message naming the path in work item keys. | AI agent view > **See what Jira does** (the workflow rule must be on the In Progress transition). | Jira refuses the agent's transition and says why. A person's own move is never blocked. |
| 4 | `04-agents-page.png` | **Ouch: agents** admin page: activity list with the refusal, the approval (approver name), and the simulated move; pause button and clearance settings visible. | Click **Approve for this agent**, then **See what Jira does** again (it goes through). Open Jira settings > Apps > **Ouch: agents**, last 24 hours. | Every agent check, refusal and approval, with who approved. Pause an agent, set clearance per project, export CSV. |
| 5 | `05-rovo-and-jql.png` | Split image: left, Rovo chat with the Ouch agent answering "Can an AI agent safely change PAY-12?" (verdict first: stop, path to PAY-11); right, issue search with `ouchAgentVerdict = stop` returning PAY-12. | Rovo > Agents > Ouch, ask the conversation starter. Then Filters > advanced search, `ouchAgentVerdict = stop`. Compose the two at 920 × 900 each. | Ask the Ouch Rovo agent, or find every stopped agent change with JQL. |

Highlight mapping (see `LISTING.md`): highlight 1 = screenshot 1; highlight 2 = screenshot 3 (or 2); highlight 3 = screenshot 4.

Other images:
- **Logo:** 144 × 144 px PNG (`forge/static/panel` icon is SVG; export a PNG).
- **Banner:** `docs/img/banner.png` exists. Check that the form's required size is 1120 × 548 (UNVERIFIED: the size was not checked against the live form) and re-export if needed.
- If Rovo is not enabled on the test site, use a 2D panel view (`prefers-reduced-motion` or no WebGL) for screenshot 5 instead, with the caption "Works without WebGL: a 2D view with the same paths."
