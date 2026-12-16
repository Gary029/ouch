# Judge environment: Rovo agents, Agents in Jira, Teamwork Graph (Track 2, docs part)

Researched 17 Dec 2026, about 15 min. Docs only; the Jira site was not touched. Quotes are 15 words or fewer. "Unverified" means the source is a community post or the docs are silent.

## Answers

| # | Question | Answer | Confidence | Source |
|---|---|---|---|---|
| a1 | Which plans enable Agents in Jira? | Not named in the docs. Needs Rovo and Jira AI turned on by a site admin. It is called "a premium AI feature that consume[s] Rovo credits". Rovo itself is sold on Standard, Premium and Enterprise. Still **beta**: "This experience is currently in beta." | Medium | [Jira support](https://support.atlassian.com/jira-software-cloud/docs/collaborate-on-work-items-with-ai-agents/), [Rovo support](https://support.atlassian.com/rovo/docs/collaborate-with-your-rovo-agent-on-work-items/), [Rovo FAQ](https://intercom.help/rovo/en/articles/9462968-frequently-asked-questions) |
| a2 | Do judges' sites have Rovo? | **Yes, per one forum reply (role not shown).** AdamMoore, 11 Nov 2026: "judges will be using the same demo sites which include Rovo." Demo sites include "enterprise editions of Jira, Confluence, Jira Service Management, and Rovo". Judges install into their own sites, so the install link is site agnostic. | Medium-high | [CDAC 103823](https://community.developer.atlassian.com/t/codegeist-2026-will-judges-test-sites-have-rovo-enabled-and-is-the-forge-llm-module-available-on-them/103823), [Provision a demo site](https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/) |
| a3 | Can a work item be assigned to a Rovo agent? | **Yes**, once the agent's Configuration > Surfaces > **Work item** toggle is on. A feature request says the toggle is on by default for agents. The docs list Atlassian agents, agents created in the space, third-party agents and MCP-server agents. | High | [Jira support](https://support.atlassian.com/jira-software-cloud/docs/collaborate-on-work-items-with-ai-agents/), [ROVO-702](https://jira.atlassian.com/browse/ROVO-702) |
| a4 | Can a **Forge `rovo:agent`** (Ouch's own agent) be assigned? | **Unverified.** No doc says either way. Only `rovo:agentConnector` (a remote A2A agent) is documented as assignable: users can assign "them work items, @mentioning them in comments". | Low | [rovo:agentConnector](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-agent-connector/), [Remote agents in Jira](https://developer.atlassian.com/platform/forge/remote-agents-in-jira/) |
| b | Which account does a Rovo agent's transition carry? | **It depends on the agent's identity setting.** With "User's account", changes are logged under the invoking user. With "Agent's account", changes "will appear under the agent's name". Neither doc gives the `accountType` value. A feature request says Rovo actions are recorded as the invoking user. A remote agent using the app user token acts as the user. With the app system token it acts as the app's system user. A separate community report says the transition skill logged Success but nothing changed. | Medium (accountType unverified) | [Configure agent identity](https://support.atlassian.com/studio/docs/configure-a-rovo-agents-identity/), [AUTO-2432](https://jira.atlassian.com/browse/AUTO-2432), [Remote agents](https://developer.atlassian.com/platform/forge/remote-agents-in-jira/), [Community 3269835](https://community.atlassian.com/forums/Rovo-questions/Rovo-Agent-with-Jira-Skills-Edit-issue-Transition-issue-works/qaq-p/3269835) |
| c1 | Teamwork Graph API status | **Preview, open to all**: "available through Forge's Preview release phase". Preview features "are available to all users". No early-access opt-in. Raw `cypherQuery` is not available to new apps; use curated or persisted queries. | High | [TWG API overview](https://developer.atlassian.com/platform/teamwork-graph/api-reference/overview/) |
| c2 | Admin consent | **Yes, needs an org admin.** Apps with graph scopes need "organization administrator permissions" to install. A missing scope gives no error; the rows are just left out. A scope change needs `forge install --upgrade`. | High | [Limitations](https://developer.atlassian.com/platform/teamwork-graph/limitations-and-considerations/), [CDAC 103629](https://community.developer.atlassian.com/t/reading-the-teamwork-graph-api-from-a-forge-rovo-agent-the-failures-that-return-http-200-or-an-empty-list/103629) |
| c3 | `atlassianUserWorkItems` on a new site | **Likely yes.** Native Jira data, no connector named, permission-filtered for the calling user, `since` defaults to P90D. Demo sites are seeded, so they should return rows. | Medium | [Curated queries](https://developer.atlassian.com/platform/teamwork-graph/curated-queries/) |
| c4 | `atlassianUserInTeams` on a new site | **Only if Atlassian Teams exist** and the user belongs to one. Seeded demo data may have none. Needs the `read:graph:team:atlassian` scope, which Ouch has. | Low (live check) | [Curated queries](https://developer.atlassian.com/platform/teamwork-graph/curated-queries/) |
| c5 | `jiraWorkItemDevelopmentArtifacts` without connectors | **Most likely empty.** It returns linked PRs, commits, builds and deployments, which come from DevOps or connector data. A fresh site has none. It takes a work item ARI, not a key. Ouch's manifest also has no dev-artifact scope. | Medium | [Curated queries](https://developer.atlassian.com/platform/teamwork-graph/curated-queries/), [Limitations](https://developer.atlassian.com/platform/teamwork-graph/limitations-and-considerations/) |
| d | Developer site and demo site Rovo entitlement | **Free developer site: often no Rovo Chat or agents** (several Codegeist 2026 threads). **Demo site (`forge site provision` then `forge install --demo-site`): Rovo included.** One active demo site per developer, which lasts 90 days. TWG curated queries did answer on a free site in one developer's test. | High for demo site; medium for free site | [CDAC 103526](https://community.developer.atlassian.com/t/rovo-chat-agents-not-available-on-free-developer-site-for-codegeist-2026/103526), [CDAC 103783](https://community.developer.atlassian.com/t/forge-rovo-agent-deployed-but-no-rovo-chat-or-browse-agents-on-a-new-development-site/103783/2), [Provision a demo site](https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/) |

Other gotchas from [CDAC 103629](https://community.developer.atlassian.com/t/reading-the-teamwork-graph-api-from-a-forge-rovo-agent-the-failures-that-return-http-200-or-an-empty-list/103629) (one developer's reports):
- `requestTeamworkGraph` is available on `asUser()` only.
- Curated queries return at most 25 rows per page.
- The rate limit triggers at about 128 calls in 20 s.
- Errors can come back as HTTP 200 with a DataFetchingException.
- Rovo stops an action after about 20 s and fails on responses over about 1 MB.

The Rovo credit allowances "will be applied starting December 3, 2026", so judge use draws on the judges' Rovo credits.

## Effect on the judge path

- **Rovo chat with the Ouch agent and Rovo MCP:** expected to work on judges' demo sites.
- **"Assign PAY-12 to a Rovo agent" (judge steps 5–7):** at risk on two points. A Forge `rovo:agent` may not show up in the assignee picker. And the transition may be attributed to the human, so the validator would not see an agent.
- **TWG bonus:**
  - Claim is supportable. The API is Preview and open, and native work-item rows should appear.
  - The team rows may be empty on a fresh site.
  - Dev-artifact rows will be empty on a fresh site.
  - Do not spend 6–8 h on dev-artifact depth unless the seed adds teams or links.

## Fallback judge path (if any LIVE check below fails)

1. Install the app and open PAY-12. The Ouch panel shows the risk score and graph paths. TWG rows show if present; otherwise the panel says "no Teamwork Graph rows, falling back to Jira links".
2. Click **Try agent move** in the panel. This simulates the agent transition with the agent identity Ouch already resolves, so the validator refuses it on screen without needing Agents in Jira.
3. Rovo chat: ask the Ouch agent "why is PAY-12 risky?" (Rovo is present on demo sites).
4. Optional: connect Claude Code to Atlassian MCP to show `isError` on a refused move.
5. The video shows the real "assign to Rovo agent" flow recorded on the lead's demo site, labelled as recorded.

The testing instructions should say: "Use a Forge demo site (`forge site provision`); free developer sites may lack Rovo."

## LIVE checks for the lead (demo site, then a fresh site)

1. **Rovo present.** Run `forge site provision`, then `forge deploy`, then `forge install --demo-site`. In Jira, open Rovo Chat and then Browse agents. Expect the Ouch agent to be listed. Repeat on a free developer site and note the difference.
2. **Forge agent assignable (a4).**
   - Go to Studio, then Agents, then Ouch agent, then Configuration, then Surfaces, and confirm the **Work item** toggle is on.
   - Open PAY-12, open the Assignee or Agent picker, and type "Ouch". Record whether it appears.
   - Do the same for an Atlassian built-in agent as a control.
3. **Agent transition and validator (b).**
   - Assign PAY-12 to a built-in Rovo agent that has the Jira transition skill. Ask it to move PAY-12 to Done.
   - In `forge logs`, capture the validator's `context.accountId`. Then call `GET /rest/api/3/user?accountId=…` and record `accountType`.
   - Expect "atlassian" when the agent acts as the user, and an agent or app type when it has its own account.
   - Repeat after switching the agent's identity to **Agent's account** (Studio, then Configure identity).
   - Check that the validator refuses the move, and that the work item History shows who made it.
4. **TWG rows (c3–c5).**
   - Open the Ouch panel on PAY-12 and run `forge logs | grep -i teamwork`.
   - Record the row counts for `atlassianUserWorkItems`, `atlassianUserInTeams` and `jiraWorkItemDevelopmentArtifacts`.
   - If the teams count is 0, create a Team in Atlassian Home, add yourself, wait about a minute, and re-check.
   - Look for errors returned as HTTP 200 (`extensions.classification`).
5. **Admin consent.** In admin.atlassian.com, go to Apps and then Ouch. Confirm that all three `read:graph:*` scopes are granted. If the manifest changed, run `forge install --upgrade`.
6. **Rovo chat.** Ask "Is moving PAY-12 to Done risky?" and check the answer comes within about 20 s.
7. **MCP from Claude Code.** Call the Ouch MCP tool on a refused move and confirm `isError: true` and the error text.
8. **Fresh-site repeat.** Use a second account's demo site, or the same site after uninstalling. Install from the distribution link as a judge would, not with `forge install`. Re-run checks 2–4 with no seed except the demo data.
