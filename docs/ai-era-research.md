# Running AI agents on real work: what teams need, and where Ouch fits

Research note, 16 Dec 2026, for the Codegeist 2026 build (deadline 23 Dec 2026 03:00 GMT+7, about 4 build days).
Quotes are exact and under 15 words. "Unverified" marks anything we read only in secondary sources or could not open.
Ouch state is read from the repo on 16 Dec (README.md, docs/PITCH.md, engine/risk.js, forge/src/validator.js, forge/src/index.js).

## 1. What teams need to run agents safely (2025-2026 sources)

### 1.1 Identity and least privilege

- OWASP LLM06:2025 Excessive Agency names three root causes: excessive functionality, permissions and autonomy. Mitigation: "Implement authorization in downstream systems rather than relying on an LLM". https://genai.owasp.org/llmrisk/llm062025-excessive-agency/ (2025 list)
- OWASP Top 10 for Agentic Applications 2026 (published 9 Dec 2025) lists ASI01 Agent Goal Hijack, ASI02 Tool Misuse, ASI03 Identity & Privilege Abuse, ASI04 Agentic Supply Chain, ASI05 Unexpected Code Execution, ASI06 Memory & Context Poisoning, ASI07 Insecure Inter-Agent Communication, ASI08 Cascading Failures, ASI09 Human-Agent Trust Exploitation, ASI10 Rogue Agents. https://genai.owasp.org/2025-12-09/owasp-top-10-for-agentic-applications-the-benchmark-for-agentic-security-in-the-age-of-autonomous-ai/
- ASI03 mitigations: "per-agent identities and short-lived credentials" and "Issue short-lived, narrowly scoped tokens per task." https://genai.owasp.org/agentic-applications-2026/asi03-identity-and-privilege-abuse/ (page undated; list dated 9 Dec 2025)
- "Least agency" (minimum autonomy, not only minimum access) is attributed to the OWASP agentic list by TechRepublic and Auth0. Unverified in the OWASP text itself.
- NIST NCCoE concept paper (5 Feb 2026) asks about "identification, authorization, auditing and non-repudiation of AI agents." https://www.nist.gov/news-events/news/2026/02/new-concept-paper-identity-and-authority-software-agents . A comment summary says many respondents wanted multi-agent use cases covered, and a Sept 2026 note says the first use case comes from the DevSecOps project. https://pages.nist.gov/nccoe-ai-identity/summary-of-comments.html (read via search snippet: unverified wording)
- Google (2025): "agents must have well-defined human controllers", "their powers must be carefully limited", "their actions and planning must be observable". https://research.google/pubs/an-introduction-to-googles-approach-for-secure-ai-agents/

### 1.2 Human in the loop, oversight, stop

- OWASP LLM06: "require a human to approve high-impact actions before they are taken." (same URL as above)
- Anthropic, 4 Aug 2025: Claude Code "must ask for human approval before taking any actions that modify code or systems." Also: "A central tension in agent design is balancing agent autonomy with human oversight." https://www.anthropic.com/news/our-framework-for-developing-safe-and-trustworthy-agents
- OpenAI Agents docs: "Approvals are the human-in-the-loop path for tool calls"; "the run pauses until you approve or reject it." https://developers.openai.com/api/docs/guides/agents/guardrails-approvals (accessed 16 Dec 2026, undated)
- EU AI Act Art. 14 (high-risk systems only): overseers must be able to "disregard, override or reverse the output" and "interrupt the system through a 'stop' button". It also names "automation bias". https://artificialintelligenceact.eu/article/14/ . A Jira change tool is not a high-risk system under Annex III as far as we can tell, so Art. 14 is a design reference, not a legal requirement for Ouch. The site lists application on 2 Dec 2027 (Annex III); unverified against the Official Journal.

### 1.3 Audit trail and "who approved"

- MCP spec 2025-11-25 warns that token passthrough breaks accountability: the server "will be unable to identify or distinguish between MCP Clients". It says "Log elevation events (scope requested, granted subset) with correlation IDs". https://modelcontextprotocol.io/specification/2025-11-25/basic/security_best_practices
- GitHub Copilot cloud agent: commits "are authored by Copilot" and the requester is "marked as the co-author"; it "cannot approve or merge a pull request"; "Only users with write access to the repository can trigger" it. https://docs.github.com/en/copilot/concepts/agents/cloud-agent/risks-and-mitigations (accessed 16 Dec 2026)
- Atlassian, 25 Feb 2026: agents "respect your permissions, project configurations, workflows, and audit trails"; "Approved agent updates are captured alongside the rest of the work item history." https://www.atlassian.com/blog/announcements/ai-agents-in-jira
- Atlassian support: "only the person who adds the agent as an assignee" (or who transitions the item that triggers it) can interact with it. Permission to collaborate is given "once per agent" and you can "Turn this on or off any time." https://support.atlassian.com/jira-software-cloud/docs/collaborate-on-work-items-with-ai-agents/ (accessed 16 Dec 2026). Note: that toggle is per person, not a team-wide stop.

### 1.4 Change control, rollback, blast and rate limits

- OWASP LLM06: "Implement rate-limiting to reduce the number of undesirable actions" (sentence continues).
- OWASP ASI08 Cascading Failures: a single fault "propagates across autonomous agents, compounding into system-wide harm." Mitigation: "Implement blast-radius guardrails such as quotas, progress caps, circuit breakers" and "Detect fast-spreading commands and throttle or pause on anomalies." https://genai.owasp.org/agentic-applications-2026/asi08-cascading-failures/ (undated page)
- MCP spec: broad scopes mean "Expanded blast radius"; it recommends "a progressive, least-privilege scope model". (same MCP URL)
- GitHub: the agent pushes only to a `copilot/` branch and workflows "are not triggered until Copilot cloud agent's code is reviewed". That is change control by branch and review, which a Jira-side tool can mirror with a workflow validator.
- Atlassian: agents can be triggered "when work transitions from one status to another." So the workflow transition is the natural control point in Jira. Forge `jira:workflowValidator` runs a function or Jira expression on each transition; a returned string is shown as the error. https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-workflow-validator/ (module in Preview per search snippet: unverified)
- Rollback: none of the primary sources we read gives an agent-specific rollback standard. GitHub relies on PR review before merge; Jira on item history. Treat rollback as out of scope for Ouch beyond listing what an agent changed.
- Context: Gartner (25 Jun 2025) predicts over 40% of agentic AI projects canceled by end of 2027, citing cost, unclear value or "inadequate risk controls". https://www.gartner.com/en/newsroom/press-releases/2025-06-25-gartner-predicts-over-40-percent-of-agentic-ai-projects-will-be-canceled-by-end-of-2027 (quote from search snippet: unverified wording)

## 2. Multi-agent: what goes wrong when several agents and humans share a workspace

- MAST (Cemri et al., arXiv 2503.13657, v1 17 Mar 2025, v3 26 Oct 2025, NeurIPS 2025): 14 failure modes in 3 categories from 1,600+ annotated traces across 7 frameworks. Abstract: MAS "performance gains on popular benchmarks are often minimal." Modes most relevant to Ouch: FM-1.2 Disobey role specification, FM-2.3 Task derailment, FM-2.4 Information withholding, FM-2.5 Ignored other agent's input, FM-3.2 No or incomplete verification. Authors: "Failures originate from system design decisions". https://arxiv.org/abs/2503.13657v3
- Concurrent agent PRs (Xu et al., arXiv 2607.04697, 6 Jul 2026, preprint): "40.2% of repositories contain co-active agent-authored PR pairs." Conflict rate for cross-agent pairs vs same-agent pairs: "41.7% vs. 19.8%". "only 0.5% of co-active pairs were cross-agent", so the cross-agent figure rests on few pairs. https://arxiv.org/abs/2607.04697
- Semantic collisions: a 2026 preprint (STORM, arXiv 2605.20563) argues per-agent worktrees defer conflicts to merge time, and that semantic conflicts (both sides compile, combined breaks) escape current tooling. Read via search snippet only: unverified.
- Cognition (Walden Yan, June 2025): "Actions carry implicit decisions, and conflicting decisions carry bad results." https://cognition.ai/blog/dont-build-multi-agents . Parallel subagents without shared context make conflicting choices; this maps directly to Ouch's "decision" nodes.
- Delegation chains: ASI03 risk "Occurs when a high-privilege manager delegates tasks without applying least-privilege scoping" and "A compromised low-privilege agent can relay valid-looking instructions to a high-privilege agent." (ASI03 URL above). Okta (1 Dec 2025, vendor blog): "Each hop crosses a trust boundary and inherits original authority"; each agent "should have narrower permissions than the one before it." https://www.okta.com/blog/ai/agent-security-delegation-chain/
- Cascades: OWASP ASI08 (above). In Jira terms, several small agent changes around one service add up, and no single check sees the sum.
- A2A: Google donated A2A to the Linux Foundation in June 2025. Per a 2026 analysis, A2A defines authentication via a self-asserted Agent Card but leaves authorization to each remote agent. https://linuxfoundation.org/press/linux-foundation-launches-the-agent2agent-protocol-project-to-enable-secure-intelligent-communication-between-ai-agents (authorization gap from secondary sources: unverified)
- MCP in multi-agent setups: the spec's confused deputy section is about OAuth proxy servers with static client IDs, not agent-to-agent delegation. Its lesson for Ouch: an MCP server must not let a caller borrow someone else's authority, and must log who asked.
- Responsibility gap: Atlassian limits interaction to the person who assigned or triggered the agent, and GitHub co-authors the requester. Neither, in the docs we read, records who approved a specific risky step when a guard said stop. That is the gap an Ouch approval record fills.

## 3. Coverage: what Ouch does today, and a concrete feature for each gap

Legend: Yes / Partly / No. Days are rough, for one developer who knows the code.

| Need | Ouch today | Gap | Proposed feature (graph + Forge) | Days |
|---|---|---|---|---|
| Agent identity | Partly. Assignee with accountType `app` is an agent; MCP calls always count as agents. | MCP calls run `asUser`, so Ouch knows the human who connected, not which agent. | Record `via` + human accountId + optional self-declared agent name on every MCP verdict; label it self-declared in the UI. | 0.25 |
| Least privilege (scoped clearance) | Partly. Engine anchors on real assignments; validator walks "anchored on its own open assignments"; panel/Rovo/MCP use one default (reach 1, no decision/customer/incident/goal within 2 hops). | One profile for every agent. | Per-agent clearance profiles (reach, guardHops, denyTypes, allowed services) in Forge SQL, edited on the admin page; used by panel, MCP and validator. | 1 |
| Human-in-the-loop | Yes. Stop verdict, validator blocks the transition, a person adds `ouch-override`; label added by an app account is refused. | None for the core loop. | Keep. | 0 |
| Who approved | Partly. `validator_decisions` stores decision = overridden and the agent's accountId; `lastLabelAdd` finds the human but the approver's accountId is not stored. | No approver, no reason, no export. | Approval records: store approver accountId, time, verdict and breach path at override; ask for a reason (comment or label suffix); admin page CSV export of verdicts + overrides. | 0.5 |
| Audit trail | Partly. Forge SQL `verdicts`, `agent_verdicts`, `validator_decisions`. | No single per-agent timeline. | Per-agent history view on admin page (reuses approval records). | 0.5 |
| Change control | Yes, being added: `jira:workflowValidator` blocks an agent's transition on stop. | Not on create; team-managed projects not covered (validators attach to company-managed workflows, per docs snippet: unverified). | State the limit in README. | 0 |
| Rate / blast limits | Partly. Per-change radius and score only. | Sum of many small changes is never checked (ASI08). | Cumulative radius budget: sum raw impact points per agent per service per day from `agent_verdicts`; over budget = stop with reason "budget for Payments API used: 142/120 today". | 0.5 |
| Kill switch | No. Jira's agent toggle is per person. | No team-wide stop. | Per-agent kill switch on admin page: validator and MCP return stop with "paused by <admin>". | 0.3 |
| Collisions (multi-agent) | No. | Two agents (or agent + human) changing overlapping radii are checked separately. | Collision radar + lane lock (below). | 1.25 |
| Delegation chains | No. | Agent B acting for agent A gets B's own clearance. | Delegation intersection (below). | 0.75 |
| Handoff when stopped | Partly. `handTo` picks a reviewer; engine has `nextExpert`, `soleOwnership`. | Never suggests an agent that could do it safely. | Handoff: list humans (next expert) and agents whose clearance covers the change (run `checkClearance` per known agent); one-click reassign in panel. | 0.5 |
| Rollback | No, and should stay preventive. | Ouch cannot undo code. | Optional "what this agent touched since T" list from changelog; low priority. | 1 |
| Teamwork Graph | No (Jira REST only). | Labels needed. | Out of scope for 4 days. | 3+ |

### 3.1 Candidate features in more detail

**Collision radar + lane lock.** On each agent verdict, store the touched node set (already computed by `propagate`/`touchedBy`) in a Forge SQL table `inflight(issue_key, actor_id, node_id, at_ms)` while the item is open. On a new check, intersect with other open items' sets; filter to nodes of type service, decision, customer, incident or goal so shared people do not trigger it (the v1 lesson: undirected overlap reaches everything). If the overlap is non-empty: warn both; the later agent gets "lane held by PAY-14 (Agent A) on Payments API" and the validator blocks its transition until the first item leaves In Progress or a person overrides. Publish on a Realtime channel per node so both panels redraw: two shockwaves, overlap nodes amber. Risks: Realtime rate limits are not documented in detail (community thread, unverified); keep payloads to issue keys and counts. Maps to MAST FM-2.5, ASI08, and the co-active PR data above.

**Cumulative radius budget.** `SELECT SUM(raw) FROM agent_verdicts WHERE actor_id=? AND service=? AND at_ms > now-24h`. Needs `raw` and the top service stored per verdict (small migration v004). Budget is a setting per service. Directly matches OWASP "quotas, progress caps" and LLM06 rate limiting.

**Delegation intersection.** In Jira, delegation is visible: an item created (reporter) or assigned by agent A, assigned to agent B, or a sub-task of A's item held by B. Effective clearance = allowed set of B intersected with allowed set of A (`walk` from both anchor sets, keep common ids; denyTypes = union). Record the chain `human -> A -> B` in the verdict. Matches Okta's narrowing rule and ASI03. Limit: we only see delegation that leaves a trace in Jira; A2A/MCP calls between agents outside Jira are invisible (say so).

**Handoff when stopped.** For each app account with open assignments, run `checkClearance` against the change; agents that pass are candidates. Humans from `nextExpert`. Panel shows "Hand to: Dana (owns retry.ts) or Agent C (clearance covers this)". Reassign uses the panel user's permission (`asUser`).

**Per-agent profiles + kill switch.** Admin page table: agent, reach, guardHops, denyTypes, budget, paused. Validator, MCP and panel read it. Kill switch is a flag in the same table.

**Approval records + export.** On override, store approver accountId, time, verdict, breach path and reason. Admin page button: export CSV of verdicts, overrides and kill-switch events for a date range. Matches NCCoE "auditing and non-repudiation" (as a direction, not a compliance claim).

## 4. Ranking

Scores 1-5 per Codegeist criterion (Tech implementation, Design, Potential impact, Innovation, Presentation), summed (max 25), divided by build days. These are our judgment, not measured.

| Feature | Tech | Design | Impact | Innov. | Present. | Sum | Days | Sum/day |
|---|---|---|---|---|---|---|---|---|
| Kill switch per agent | 2 | 3 | 3 | 1 | 4 | 13 | 0.3 | 43 |
| Cumulative radius budget | 4 | 3 | 4 | 4 | 3 | 18 | 0.5 | 36 |
| Approval records + export | 3 | 3 | 4 | 2 | 3 | 15 | 0.5 | 30 |
| Handoff to covering human or agent | 3 | 3 | 3 | 3 | 3 | 15 | 0.5 | 30 |
| Delegation intersection | 4 | 3 | 4 | 5 | 4 | 20 | 0.75 | 27 |
| Collision radar + lane lock | 5 | 5 | 5 | 5 | 5 | 25 | 1.25 | 20 |
| Per-agent clearance profiles | 3 | 3 | 4 | 2 | 2 | 14 | 1 | 14 |
| MCP caller attribution | 2 | 1 | 3 | 1 | 1 | 8 | 0.25 | 32 (low absolute value) |
| Changed-since list (rollback aid) | 2 | 2 | 2 | 1 | 2 | 9 | 1 | 9 |

Top 5 by ratio: kill switch, cumulative budget, approval records, handoff, delegation intersection. The ratio favours small add-ons. Collision radar has the highest absolute score and is the only one that answers the multi-agent question on screen.

Suggested 4-day plan (about 3.6 days of work, leaving slack for the validator, video and submission): day 1 collision radar data + lane lock in validator; day 2 Realtime overlap in the 3D panel, kill switch; day 3 cumulative budget, approval records + export; day 4 delegation intersection, handoff if time allows. Pin each with a test like the existing "seeded demo pins the numbers".

## 5. Best 20-second video moments

1. Collision radar (best): two agents on PAY-12 and PAY-14. Two shockwaves leave their items, meet at Payments API, the shared nodes turn amber, a "lane held by Agent A" banner appears, and Agent B's Jira transition fails with Ouch's message. One shot shows a problem judges have not seen solved in Jira.
2. Delegation intersection: Agent A hands a sub-task to Agent B; B's clearance shell visibly shrinks to the overlap with A's, and the chain "Mia -> Agent A -> Agent B" is printed in the verdict.
3. Cumulative budget: a counter "Payments API 98/120" ticks up with three small passes; the fourth small change stops with "budget used". Clear but less visual.

## Sources not opened directly (treat as unverified)

TechRepublic and Auth0 on "least agency"; NCCoE comment summary wording; Gartner quote wording; STORM preprint; A2A authorization gap; Realtime rate limits; workflow validator "Preview" status and company-managed-only scope.
