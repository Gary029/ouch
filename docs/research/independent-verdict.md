# Ouch: independent verdict

17 Dec 2026. Written by an outside reviewer, who formed a view from the code, the tests, the screenshots and new web research before reading `persona-review.md` and `winning-patterns.md`.

## Verdict

Ouch is a strong hackathon prototype built on a real but narrow idea. The engineering is well above typical Codegeist work. 356 Node tests pass (I ran `npm test`). The validator fails closed, handles tampering, honours a pause, and records who approved. The app is already live on a Jira site. The idea is weaker than the build. The incident used as the hook (an agent running `terraform destroy`) happens outside Jira, where Ouch cannot see it. Inside Jira, the most common coding-agent path (Claude Code or Cursor over the Rovo MCP server with OAuth) acts as the person, so the validator does not block it. The pitch is "block only what reaches something important". Yet the team's own numbers show the guard stopping 41% of in-scope agent changes in the replay and 46.7% on MariaDB's Jira. That is close to "approve everything", the very approach it claims to beat. It can still place, and it is a plausible contender for the Rovo and MCP bonuses. To win, the story has to be narrower and more honest than the feature list.

## Scores (1–10)

| Criterion | Score | Reason |
|---|---|---|
| Technological implementation | **8** | It uses ten Forge modules (validator, trigger with queue and consumer, Forge SQL, Realtime, Rovo agent and skill, `rovo:mcp`, entity property with JQL, Teamwork Graph). The engine is deterministic, bounded and directed, and the security reasoning is careful (mover-based checks, approvals stored in SQL rather than labels, snapshot-based tamper holds). Held back because the end-to-end path with a real Rovo agent, MCP from Claude Code and Teamwork Graph is still unchecked live (`docs/STATUS.md`), and the working tree has uncommitted changes to the validator four days out. |
| Design | **6** | The verdict card is clear: Stop, a one-line reason, three bullet points and one primary action. The 3D graph is attractive but decorative: unlabelled grey spheres add noise, and a 2D path (PAY-12 → PAY-11) says more. The panel claims a lot of issue-view space for a "Go" that says nothing. Vocabulary is inconsistent (Go/Check/Stop vs pass/warn/stop), and "Risk 55/100" sits beside a published AUC of 0.553. |
| Potential impact | **6** | The demand is real (below), and Jira is where agents now take work. Reach is capped by three things: agents acting with a person's token are not blocked, the graph needs `ouch-type-*` labels and good linking, and a 41–47% in-scope stop rate would make real teams turn it off or switch to observe-only. |
| Innovation | **7** | Gating agents with a Jira validator is not new on its own: CogniRunner, AgentGate, miniOrange and the Codegeist entry Rulebook all gate or approve at transitions or MCP. Using the blast radius of the work graph as the gating rule, with the path shown and identical answers from the validator, Rovo and MCP, is new. So are the multi-agent lanes and the rule that delegation can only narrow clearance. |
| Presentation | **5 now, 8 possible** | There is no video yet, and `VIDEO_URL_TODO` and `INSTALL_LINK_TODO` are still in the README and Devpost text. The README runs about 3,700 words. Publishing the negative results (AUC 0.553, 8.7% recall) is rare and earns trust, but the first screen should lead with the one loop: refused, path named, a person approves. |

## Independent research

**The problem is real and growing.** Atlassian made agents assignable in Jira, both Rovo and third-party agents such as Claude Code, Cursor and Copilot ([Atlassian](https://www.atlassian.com/blog/announcements/ai-agents-in-jira), [TechCrunch, Feb 2026](https://techcrunch.com/2026/02/25/jiras-latest-update-allows-ai-agents-and-humans-to-work-side-by-side)). Gartner says only 13% of organisations think their agent governance is adequate ([Apr 2026](https://www.gartner.com/en/newsroom/press-releases/2026-04-28-gartner-identifies-six-steps-to-manage-artificial-intelligence-agent-sprawl)). It also predicts that by 2027, 40% of enterprises will demote or decommission agents after incidents, and it argues for *proportional* governance by autonomy level rather than uniform controls ([May 2026](https://gartner.com/en/newsroom/press-releases/2026-05-26-gartner-says-applying-uniform-governance-across-ai-agents-will-lead-to-enterprise-ai-agent-failure)). That last point is the best external support for Ouch's thesis, and the team does not cite it. Budgets are still thin: Gartner expects guardian agents to reach 10–15% of the agentic market by 2030 ([2025](https://www.gartner.com/en/newsroom/press-releases/2025-06-11-gartner-predicts-that-guardian-agents-will-capture-10-15-percent-of-the-agentic-ai-market-by-2030.)).

**What Atlassian ships itself.** Atlassian's September 2026 "governed agent loops" offers Agent Context Controls (which agents may work in a space and what data they can see), human approval at merge, Standards and AI Review, and a usage dashboard. It has no impact-based gate on transitions ([Atlassian](https://www.atlassian.com/blog/jira/governed-agent-loops)). Ouch fills that gap, but Atlassian could close it, and these controls make the activity page and pause look less unique.

**Who already sells adjacent controls.** [AgentGate](https://marketplace.atlassian.com/apps/588250174/agentgate-supervised-access-for-ai-agents-to-jira) approves every agent write and has 5 installs. [CogniRunner](https://marketplace.atlassian.com/apps/298437877/cognirunner-ai-workflow-validators-agents-for-jira?hosting=cloud) offers AI and premade validators that "check an AI agent moving an issue over REST the same way as a person" and has 29 installs. [miniOrange MCP governance](https://marketplace.atlassian.com/apps/2903572107/ai-agent-governance-for-jira-confluence-claude-chatgpt) sets per-operation policy on MCP access and has 12 installs. [Rulebook](https://community.developer.atlassian.com/t/feedback-wanted-rulebook-codegeist-2026-enforces-confluence-policy-pages-at-jira-transitions/104747), a Codegeist 2026 entry, enforces Confluence policy at transitions. Install counts are tiny across the board. The category exists, but buyers have not shown up in numbers yet. On the plain baseline: a workflow condition that says "app accounts cannot move to Done" takes a few minutes in Jira today. Ouch has to prove that its proportionality reduces approvals, and its own numbers do not show that yet.

**Weak spots confirmed.**
- *The person-token gap.* With OAuth, Rovo MCP tool calls run as and are logged as the signed-in user ([Atlassian](https://support.atlassian.com/security-and-access-policies/docs/monitor-atlassian-mcp-server-activity/)). That is how Claude Code and Cursor usually connect, so the validator cannot stop them. Ouch's MCP answer is advice the agent can ignore.
- *Link hygiene.* Public Jira datasets have roughly 1 million links across 2.7 million issues ([Montgomery et al. 2022](https://arxiv.org/abs/2201.08368)), so most issues have no link at all. The team's own MariaDB study found the regression on the path for only 8.7% of pairs. Labels such as `ouch-type-decision` are an extra habit that teams will not keep up.
- *Edits without a transition.* Field edits, new unlinked issues and deletions are not gated. Forge has no pre-edit hook.
- *False-positive fatigue.* Synthetic replay: 159 of 386 in-scope agent changes stopped and 20.3 of 32 safe human changes warned. Real Jira: 46.7% of changes would stop an agent.

## Three strongest points

1. **A real stop at the platform's control point.** Jira itself refuses the agent's transition, names the path by key and records which person approved. It fails closed, and people are never blocked. This is the most concrete agent guardrail I found among Forge apps.
2. **The same deterministic answer in five places** (panel, validator, trigger, Rovo, MCP), with one shared approval rule. It fits the Rovo and MCP bonus tracks closely.
3. **Rigour and honesty.** It has 356 tests, two security-review rounds, rate and time bounds, and published negative results. Judges rarely see an entry that measured itself and reported a near-coin-flip AUC.

## Three weakest points

1. **The coverage gap at the heart of the pitch.** The headline incident happens outside Jira, and the most common coding-agent identity (a person's OAuth token) passes the guard.
2. **Proportionality is claimed, not shown.** At a 41–47% in-scope stop rate, "only what reaches something important" is hard to tell apart from "approve all agent transitions".
3. **Feature sprawl.** Lanes, budgets, delegation, handoff, the hub cap, Teamwork Graph and a 3D shockwave pull in different directions. A judge with ten minutes will not take in one clear idea, and each extra surface is another way the live demo can break.

## What would most likely make a judge mark it down

A failed live path: no assignable Rovo agent, a skipped "add the validator" step, or a stale Rovo answer after approval. Then the question "what about Claude Code with my token?", answered only by a Limits bullet.

## The single change for the next 4 days

**Record the real loop end to end, on a live site, with a real Rovo agent, and make that the video and the first screen of the README.** The agent is assigned and Ouch comments. The agent tries to move the item and Jira refuses it with the path named. A person approves, the agent tries again and it goes through. The activity log shows the approver. The same moment through MCP gets the same answer. Then put in one number that shows proportionality, "approvals needed: Ouch X% vs approve-all 100%", measured on the demo or the replay. If X is not clearly low, change the default so the guard blocks only on protected items within 1 hop. Commit the uncommitted validator work first and freeze features.

## Where I disagree with the team's research

- `winning-patterns.md` dismisses AgentGate for "review fatigue". Ouch's own in-scope stop rate is 41–47%, so that argument does not hold until the default is tuned and measured.
- `persona-review.md` rates Innovation "High". I give a 7, because transition gating of agents is already on the Marketplace. The new part is the reach-based rule, and the pitch should say exactly that.
- Both treat the person-token gap as a limit to state. I think it is the first question a security-minded judge will ask. It needs a stated answer in the pitch: Ouch covers agents with their own accounts (Atlassian's direction), and admins can restrict user OAuth for MCP.

## Is it worth continuing after the hackathon?

Yes, as a narrow product rather than a broad platform. Gartner's "proportional governance" framing and Atlassian's lack of an impact gate leave a real opening. But Marketplace demand is unproven (single- or double-digit installs for every competitor), and Atlassian may ship its own approval gates. Continue if a few real teams, in observe-only mode on their own Jira, show the guard would have held fewer than 10% of agent changes and caught at least one that mattered. Drop the label taxonomy for Teamwork Graph and dev-info (PRs, services) sources. If observe-only pilots do not produce that, stop: the blast-radius view is useful, but on its own it is not a business.
