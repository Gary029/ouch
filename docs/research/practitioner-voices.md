# Practitioner voices and late competitors (Track 6)

Researched 17 Dec 2026. Every quote below is copied word for word from the linked page (15 words or fewer, cut only at the ends). Atlassian Community comment dates come from the page's own data. Hacker News dates come from the Algolia API. Reddit was not reachable: its search API blocked the script, and web search returned no r/jira, r/atlassian, r/devops or r/ExperiencedDevs threads on this topic. All the people quoted are therefore from Atlassian Community or Hacker News.

## (a) Quotes

### Atlassian Community: Jira admins on agents

1. "each door has a different lock, and none of the locks is about the agent."
   Sami Shaik, 30 Jul 2026. Original post of "AI agents now enter Jira through three doors. Where are you putting the gate?"
   https://community.atlassian.com/forums/Jira-Cloud-Admins-discussions/AI-agents-now-enter-Jira-through-three-doors-Where-are-you/td-p/3269188
   *Use:* this is the core of Ouch's problem statement. Jira's controls are about people, not agents.

2. "for now that layer is a promise, not a control."
   Sami Shaik, 30 Jul 2026, same post. He is describing the org-level agent policies, which were not yet visible on his site.
   Same link.

3. "nobody reviews an agent step firing inside a rule at 2 AM"
   Sami Shaik, 30 Jul 2026, a reply in the same thread.
   Same link.

4. "I'd rather start with AI as a co-pilot than an autopilot"
   Brita Moorus, 30 Jul 2026, a reply in the same thread (comment 3269315).
   Same link.

5. "This seems like it could create indirect permission bypass scenarios"
   Andrew Zimmerman (Community Champion), 25 May 2026. Original post of "Discussing governance for Rovo agents within Automation flows".
   https://community.atlassian.com/forums/discussion/3239485/discussing-governance-for-rovo-agents-within-automation-flows

6. "That feels like a data leakage risk"
   Andrew Zimmerman, 25 May 2026, same post. Same link.

7. "each require separate certification and approvals before permissions are granted"
   Rebekka Heilmann _viadee_, 2 Jul 2026, a reply in the same thread. She is describing Jira Automation and Rovo agent creation. *Use:* real organisations already put a person in front of agent permissions.
   Same link.

### Hacker News

8. "I spent more time thinking about the approval step than the tools."
   ragen1377, 3 Dec 2026. The sentence before it reads "I run an agent that works on Jira bugs over MCP".
   https://news.ycombinator.com/item?id=50742192

9. "lets agents move fast on reversible stuff, slows them down where it matters."
   PaiDxng, 10 Jul 2026. *Use:* this is the selective-holding idea in one line.
   https://news.ycombinator.com/item?id=48855304

10. "decision fatigue is real when you're constantly approving agent actions."
    kxbnb, 21 Jan 2026. *Use:* the argument against "approve everything" tools such as AgentGate.
    https://news.ycombinator.com/item?id=46708170

11. "Full user permissions → agent inherits the blast radius of everything the user can do."
    shawneechase, 29 Sep 2025. The author is a vendor (Arcade.dev); say so if you use it.
    https://news.ycombinator.com/item?id=45419467

12. "If an agent gets prompt-injected or hallucinates, a broad blast radius is guaranteed."
    tonyww, 2 Mar 2026.
    https://news.ycombinator.com/item?id=47219800

13. "each approval is bound to one concrete plan."
    tobiaszander, 15 Dec 2026. Context: changes to networks or the cloud.
    https://news.ycombinator.com/item?id=50904164

14. "there are still plenty of manual guardrails and workarounds."
    alexrezvov, 23 Feb 2026. Context: an enterprise agentic dev loop that uses Jira.
    https://news.ycombinator.com/item?id=47120440

**Top five for Devpost "Inspiration":** #1, #8, #9, #10 and #3. #1 states the gap, #8 shows a real person working on Jira agents, #9 is Ouch's thesis, #10 makes the case against gating everything, and #3 shows that nobody is watching automated agents.

## (b) JRACLOUD-98947 and related suggestions (checked 17 Dec 2026)

| Key | Title | Status | Votes / watchers | Dates |
|---|---|---|---|---|
| JRACLOUD-98947 | Allow Rovo to Perform AI-Powered Pre-Action Validation in Jira (Workflows, Fields, and More) | Gathering Interest | **3 / 5**, no comments | created 24 Oct 2025, updated 22 Jul 2026 |
| JSDCLOUD-17888 | Same title and the same numbers (it appears to resolve to the same issue) | Gathering Interest | 3 / 5 | same |
| AUTO-2337 | Rovo agent invoked by manual trigger/playbook - use intersecting permissions with invoking user | Gathering Interest | 14 / 21 | created 1 May 2026, updated 20 Jul 2026 |
| AUTO-2432 | When a Rovo agent updates a Jira issue, change history shows the invoking user, not the agent | Gathering Interest | 13 / 12 | created 31 Jul 2026, updated 6 Sep 2026 |
| ROVO-261 | Enable Rovo Agents actions with confirmations through Automation rules | **Closed, Fixed** | 96 / 79 | created 25 Aug 2025, updated 6 Oct 2026 |

Links: https://jira.atlassian.com/browse/JRACLOUD-98947, https://jira.atlassian.com/browse/AUTO-2337, https://jira.atlassian.com/browse/AUTO-2432, https://jira.atlassian.com/browse/ROVO-261. AUTO-2337 and AUTO-2432 were linked by a commenter (Suresh, 31 Jul 2026) in the "three doors" thread.

*Reading:* nobody is asking for pre-action validation by votes (3), and there is still no native way to do it. The governance asks with real demand are about agent identity and permissions (AUTO-2337 and AUTO-2432, 13–14 votes each). ROVO-261 went the other way: it let agents act inside automations without a chat confirmation. In practice that removed a confirmation step instead of adding a gate.

## (c) New competitors, not in winning-patterns.md

### Marketplace

| App | What it does | Gap Ouch fills |
|---|---|---|
| Approval Flow: Required Sign-Offs for Jira (Stanki Guild), v4.4.0, 25 Nov 2026, 2 installs. https://marketplace.atlassian.com/apps/1065963381 | Its "agent approval gate" (Pro, "off by default, Preview"): "An AI agent can ask a person to sign off one concrete action". The agent cannot approve itself. | The agent has to *choose* to ask. Nothing checks what the move reaches, and nothing stops an agent that never asks. |
| Secure MCP and Access Control for Jira (Claude, ChatGPT) (miniOrange), v4.2.0, 12 installs. https://marketplace.atlassian.com/apps/2903572107 | An MCP gateway. Policies by group, space and operation type: "Control and block unauthorised AI access and actions before execution." Logs every call. | It decides by operation type, not by reach. There is no human approval, and native Rovo agents are not covered. |

### Codegeist 2026 entries (seen as GitHub repos; the Devpost gallery returned 403 / Cloudflare, so gallery membership is unconfirmed)

**Direct: these gate AI agent writes**
| Entry | Approach | Gap vs Ouch |
|---|---|---|
| **Agent Change Gate** (mubudot), deployed 1 Nov 2026. https://github.com/mubudot/agent-change-gate | "Context-aware approval gate for AI agents (Rovo, MCP) that write to Jira." Context is fix versions, priority, "blocks" links and Teamwork Graph (goals, PRs, deployments). Two-person approval for bulk or destructive changes. | **The closest rival.** Its gate is a policy over context and covers only writes made through its own tools. Ouch walks multi-hop reach in the work graph and enforces at the workflow transition for any agent. Expect judges to compare the two. |
| **Agent Probation** (Ryugi62). https://github.com/Ryugi62/codegeist-agent-probation | Every agent write starts as a draft. A lane (account × write kind × project) earns autonomy after about 22 approvals (Wilson bound). It has a workflow validator for agent accounts. | Gates by track record, not by what a move reaches. Everything is held until trust is earned, so review fatigue comes first. |
| **Earned Autonomy** (Lucumax). https://github.com/Lucumax/earned-autonomy-jira | A JSM agent earns the right to close each ticket type. Validator gate, spot checks. Not on Marketplace. | JSM closes only, and trust comes from history rather than reach. |
| **Agent Foreman** (kd444). https://github.com/kd444/agent-foreman | A Done gate: the validator refuses Done until each acceptance criterion is proven by a mutated test run. Agents can ask over MCP but never approve. | Checks whether the work was done correctly, not whether the move is risky to make. It complements Ouch rather than overlapping it. |

**Adjacent: "blast radius" for changes, not agent-specific.** At least eight Codegeist 2026 repos use the name: W1nnnd/blast-radius, palashpawar/blast-radius, vanshwadhwa24/blast-radius, waw666waw666/blastradius-for-jira, sviswanathanp123-dot/blastradius-ai, bimbem/blastguard-forge-mcp, doanh123491/shipgate-ai (a "deterministic 7-guardrail engine" for release readiness, with a Rovo agent that coding agents call before a PR) and cocvn157/depguard-codegeist-2026 (CVE blast radius). All of them are release or PR risk dossiers that inform people. None of them stops an agent's move at the transition.

**Implication for the Devpost text:** "blast radius" is now a crowded phrase in this year's field. Lead with *selective agent stopping* ("holds only the agent moves that leave the agent's work; people are never blocked") and use "reach" as Ouch's own term. Add Agent Change Gate and Approval Flow's agent gate to the "Why not just…" table.
