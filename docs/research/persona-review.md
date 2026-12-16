# Ouch: persona review

17 Dec 2026, five days before the deadline. This review reads the code as it stands, uncommitted redesign included: README, PITCH, STATUS, manifest, `forge/src/*` and the panel. It does not change any code. Findings are tagged **[code]** (read in the source), **[web]** (sourced) or **[judgement]**.

## The loop under review

Impact → Verdict (Go / Check / Stop) → Approve → Done. The demo is PAY-12 "Raise payment retries to 10". It reaches PAY-11 "Decision: retries max 3", which was written after INC-212. A person gets Check 43 and an agent gets Stop 55. The verdict is written to the issue property `ouchVerdict` (JQL aliases `ouchVerdict`, `ouchAgentVerdict`, `ouchScore`, `ouchBreach`, `ouchDecision`, `ouchCheckedAt`) and shown as an issue-context badge. The validator `ouch-agent-guard` refuses an app account's transition on Stop or on any breach until a person approves.

---

## 1. Codegeist judge (about 10 minutes on a fresh site, then the video and Devpost)

**Walk-through**

1. *Install, then open the get-started page.* `useAsGetStarted` sends the judge to "Ouch: get started", which offers **Load demo data**. Good. The first friction is consent: the panel and the admin page run `asUser`, so Forge's "Allow access" prompt appears. The panel handles it (`CONSENT` message). The three Teamwork Graph scopes need an org admin, and a judge on a personal site is usually one.
2. *Before loading the demo, a judge often opens one of their own tickets first.* **[code]** On a site with no `ouch-type-*` labels, `conduitsFor` treats plain work items as conduits. A ticket with no links gives Go and "Nothing else depends on this work item." Correct, but there is no aha, and nothing points them to PAY-12. **This is the cold-start problem.**
3. *Load the demo, then open PAY-12.* The 3D shockwave, Check 43 / Stop 55 and the breach path to PAY-11 are the strongest 30 seconds in the app. **Aha #1.**
4. *Agent view, then "See what Jira does".* **[code]** `tryAgentMove` moves the item as Ouch's own app account, so a judge needs no Rovo agent. That is an excellent cold-start answer. **The trap:** the validator is not on the PAY workflow until the judge adds it by hand (README step 4: Workflows > transition > Rules > Validate details). `seedDemo` creates the project but never adds the rule. If the judge skips step 4, the move goes through and the panel says *"An AI agent's move to In Progress went through: Ouch did not stop it."* That reads as "the product doesn't work". **This is the single biggest judge risk.**
5. *Approve, then try again.* It goes through. **Aha #2:** Jira itself refused, and a person's click let it through.
6. *Open "Ouch: agents".* The refusal, the override and the approver are listed, along with a pause control. Good governance proof.
7. *Rovo chat.* **[code]** This contradicts step 5. `checkChangeVia` / `summary()` never read the approvals table, so after a person approves, Rovo and MCP still answer **stop**. The agent prompt says "Do not offer to make the change yourself." README step 7 ("ask the agent again. It goes through") therefore likely fails with a real Rovo agent. The agent will refuse before it ever tries the transition. The claim that "Rovo agent and MCP tools give the same answer" is false after approval.

**Likely scores**

| Criterion | Score | Why |
|---|---|---|
| Technological implementation | High | Validator, triggers, queue consumer, Forge SQL, Realtime, Rovo agent, skill, MCP, entity property with JQL aliases, Teamwork Graph, a fail-closed design, 175 tests. Deeper than most entries. Docked if the live Rovo check or step 4 fails in front of the judge. |
| Design | Medium-high | The 3D blast radius is memorable. The redesign's "one primary action per state" is right. The vocabulary is inconsistent: Go/Check/Stop in the UI and property, pass/warn/stop in the tool output and docs. |
| Potential impact | Medium-high | Agent governance in Jira is timely (Agents in Jira became GA in 2026). It is capped by the person-token gap and by needing links and labels to say anything. |
| Innovation | High | "Blast radius from the work graph" plus "a Jira validator as the agent stop" is novel. The negative AUC result, published openly, signals rigour. |
| Presentation | Medium until the video exists | VIDEO_URL_TODO, INSTALL_LINK_TODO and the stale panel.png remain. The README is long: 3,700 words is too much for a 10-minute judge. |

Bonus tracks: Rovo is a credible contender. MCP is plausible, and "MCP calls are always checked as an agent" is a good story. Teamwork Graph is weak: it is used only for the reviewer pick and is unverified live.

## 2. Developer on a software team

- **Daily use.** The panel appears on every issue. Without labels and links, most items are Go. That is quiet, which is good, but the panel takes space for nothing. **[judgement]** Collapse it to the badge when the verdict is Go.
- **Nagging.** People are never blocked, and only items assigned to agents get comments. The synthetic replay shows **20.3 false warns out of 32 safe changes** (README). If teams label heavily, Check becomes noise. The fix is honesty in the copy: "Check = look at the path", not "risky".
- **Speed.** The panel walks up to 80 items `asUser` on open, with a 2 s Teamwork Graph timeout. Expect 1–4 s. Acceptable, though the shockwave hides it.
- **Aha.** "This retries change touches a decision written after an outage." That is context the developer would never have dug up.
- **Missing.** No link to code. Dev info (branches and PRs on the item) is ignored, so "code" nodes exist only when someone labels an item `ouch-type-code`.

## 3. Team lead / engineering manager

- **Decisions it helps with:** "Can I hand this to an agent?", "Who must review?" (handTo / next expert), and "Which open items are Stop for agents?" (JQL `ouchAgentVerdict = stop`). That last one is the manager's real dashboard, and it is under-sold in the docs.
- **Reporting:** The activity page has CSV export, but it is limited to Jira admins. A lead who is not an admin sees nothing except JQL. **[judgement]** A filter or dashboard gadget built on the property would cover this. JQL is enough for the hackathon, so ship two saved-filter examples in the README.
- **Trust:** The published AUC of 0.553 is a double-edged sword. Managers will ask, "so the score is noise?" The answer is that the score orders attention and the *rule* (clearance breach) is what stops. The panel shows the score prominently ("Risk 55/100"). **[judgement]** Lead with the path and the rule, and demote the number.
- **Gap:** An approval has no expiry and no separation of duties. Any person with edit rights can approve, including the person who assigned the agent (`approval()` checks only `accountType === 'atlassian'`).

## 4. Jira admin

- **Install:** The scopes are broad for an analysis app: `manage:jira-project` and `manage:jira-configuration` (needed only to create the demo project), `write:jira-work`, `read:jira-user`, and three graph scopes. A security-minded admin will ask why a risk checker needs to manage configuration. Say in the README that these exist for the demo loader (and for auto-adding the guard, if that is built).
- **Workflow setup:** This is a manual step per project and per transition. There is no way to see "which workflows have the guard". The validator is silent when it is absent.
- **Performance:** **[code]** `onChange` enqueues a human walk on *every* `avi:jira:updated:issue`, including description edits and comment-driven updates. That means up to 80 issue reads `asApp` per edit, plus a property read and write. On a 10k-edits-per-day site, that is hundreds of thousands of REST calls a day against Forge and Jira rate limits. The README admits the extra work. The fix is cheap: filter on changelog fields.
- **Data:** Forge SQL holds verdicts, decisions, lanes, approvals and summaries in reasons on the activity page. It stays on Atlassian infrastructure ("Runs on Atlassian" eligible). There is no retention setting or purge.
- **Turning it off:** Remove the validator from the workflows (or uninstall: Jira then drops a Forge validator rule). The kill switch works per agent. There is no global "monitor only" mode. **[judgement]** Adding one ("log, don't block") would make the first rollout far easier.

## 5. Security / platform engineer responsible for AI agents

Does it really stop agents? Only at **guarded transitions made by app accounts**. Bypasses, ranked by realism:

1. **Agents on a person's identity (the most common path in 2026).** The Atlassian Rovo MCP server authenticates with OAuth 2.1 or API tokens *as the user* ([Atlassian](https://support.atlassian.com/atlassian-rovo-mcp-server/docs/authentication-and-authorization/)). Rovo agents can run "on the user's account" ([Atlassian](https://support.atlassian.com/studio/docs/understand-rovo-agent-accounts/)). For these agents the validator sees `accountType: atlassian` and allows the move. Ouch's own MCP tools check as an agent, but that is self-report: the agent has to call them. The limit is acknowledged in the README. It is the main ceiling on the security claim.
2. **Field edits without a transition.** Editing the description, fix version, priority or links, or deleting the issue, is not a transition. Jira has no pre-edit hook for Forge. Ouch neither sees nor stops these edits.
3. **Link tampering to shrink the blast radius.** **[code]** An agent with Link Issues permission can delete the PAY-12 → PAY-11 link, or remove `ouch-type-decision` from PAY-11, and then transition. The cache is invalidated because the item was updated, the validator re-walks, finds nothing and allows the move. This is a real bypass of the product's core promise, and it can be detected cheaply: the validator already reads the changelog.
4. **A new issue as a vehicle.** The agent creates a fresh, unlinked issue and does the risky work under it. Its verdict is Go.
5. **A person moves on the agent's behalf.** This is allowed by design ("people are never blocked"). It is fine, and it is logged as a person's move.
6. **Unclassified apps.** **[code]** An app account that is not the assignee, has no history and is not on the admin list falls back to the assignee rule. A brand-new integration account moving a person's item passes. That is reasonable for Jira Automation, but say it.
7. **Spoofing the property.** Anyone who can edit can write `ouchVerdict` through REST, which poisons the badge and JQL (not the validator, which uses SQL). Note it as a reporting-integrity limit.

**Audit:** This is strong. Every validator decision is stored with its mover rule and approver, and pauses are logged. It complements Atlassian's own audit, which logs Rovo MCP tool calls on all plans and agent task lifecycles only with Guard Premium ([Atlassian governance guide](https://support.atlassian.com/organization-administration/docs/ai-and-rovo-governance-guide/)).

## 6. An AI agent (Rovo, or Claude Code over MCP)

- **Contract clarity:** The input descriptions are good: `taskKey` must be assigned to the caller, and `onBehalfOf` only narrows. The output is rich but has **no single field that says what to do**. The agent has to combine `verdict`, `breach`, `paused` and `collision` according to prompt rules ("if breach, treat as stop"). An MCP client without Ouch's skill file will get this wrong.
- **Contradiction after approval:** see judge step 7. The tool output never says "approved by X at T, you may proceed".
- **Vocabulary:** pass/warn/stop in tools versus Go/Check/Stop everywhere else.
- **Fix:** add `decision: { word: 'go'|'check'|'stop', mayProceed: bool, approvedBy?, nextStep: 'Ask <person> to approve in the Ouch panel on PAY-12' }` to `summary()` and the context pack.

## 7. Atlassian product / platform team

- **Alignment:** Strong. Atlassian's July 2026 Jira announcement makes "Jira workflows and scoped permissions" the agent guardrail, gives agents their own accounts, and leaves explicit approval gates and human-in-the-loop controls unaddressed ([Futurum](https://futurumgroup.com/insights/atlassian-fuses-the-agent-work-surface-workflow-and-control-plane-into-jira/)). Ouch fills that gap with a validator on the same workflow surface. Native "Trigger agent action" on transitions ([Atlassian](https://support.atlassian.com/jira-software-cloud/docs/collaborate-on-work-items-with-ai-agents/)) is the mirror image: Ouch could sit right before it.
- **Overlap risk:** The audit page overlaps with Guard Premium's agent audit, and the pause overlaps with admin agent controls. Keep both but frame them as "Jira-work-level" rather than org-level.
- **Teamwork Graph:** Atlassian's direction (Team '26: Teamwork Graph connectors GA, a CLI for coding agents, [Atlassian](https://www.atlassian.com/blog/company-news/teamwork-graph-team-26)) argues for building the *blast radius itself* on Teamwork Graph: pages, PRs, services and teams without labels. The API is still Preview or EAP and `asUser`-only, so a full switch is not feasible in 3 days. A pilot is.

---

## Synthesis

### Core value per persona (and whether the app delivers it today)

| Persona | One sentence | Delivered? |
|---|---|---|
| Judge | "Jira itself refuses an AI agent's risky move, names the path, and records which person let it through." | Yes on the demo, **if** the validator is on the workflow. The Rovo re-ask after approval is likely broken. |
| Developer | "Before I touch this, I see the decision or incident it leans on." | Yes where links exist. Silent elsewhere. |
| Lead | "One JQL query lists the agent work that needs a person." | Yes (`ouchAgentVerdict = stop`), but undersold. |
| Admin | "Turn on a guard per workflow and see every agent decision in one log." | Partly. The setup is manual, the guard's presence is invisible, and the update trigger is costly. |
| Security | "App-account agents cannot pass a guarded transition without a recorded human approval." | Yes for that narrow case. Not for person-token agents, field edits or link tampering. |
| AI agent | "Ask once, get a verdict and the next step." | Partly. There is no `mayProceed` or next step, and the answer goes stale after approval. |
| Atlassian | "The missing approval gate on Jira's agent workflow surface." | Yes, conceptually well aligned. |

### Top functional gaps, ranked by judge impact × 3-day feasibility

| # | Gap | Concrete fix | Hours |
|---|---|---|---|
| 1 | **Guard not installed → "Ouch did not stop it"** | (a) In `panelActions.tryAgentMove`, when the move succeeds, check `validator_decisions` for a row on this key in the last 30 s. If there is none, return `guardMissing: true`, and the panel says "The Ouch guard isn't on this transition yet" with the steps or a link. (b) Stretch: in `seed.js`/`admin.js`, add the validator to the PAY workflow through the workflows API (`/rest/api/3/workflows/update`). Get the Forge rule key by reading a workflow where the rule was added by hand. Fall back to (a). | 2 (a) + 5 (b) |
| 2 | **Rovo/MCP still say stop after approval** | In `assessment.checkChangeVia`/`contextPackVia`, read `approvalsFor(key)` with `honouredApproval` (same rule as the validator) and add `approval: { by, at }` and `mayProceed: true`. Update `prompts/agent.md` and `skills/safe-change`: "if `mayProceed`, go ahead". | 3 |
| 3 | **Cold start on the judge's own tickets** | In the panel's empty or Go state (`main.js verdict()`, "Nothing else depends…"), add one line: "See Ouch on a linked example → PAY-12" if PAY exists, else "Load demo data" (admins, `router.navigate` to get-started). The get-started page's success state should open PAY-12 *with the agent view preselected*. | 2 |
| 4 | **One actionable answer for agents** | Add `decision { word, mayProceed, nextStep }` to `summary()`. Use the Go/Check/Stop words in tool output, through the `verdictWord` already in `verdictProperty.js`. | 2 |
| 5 | **Link and label tampering bypass** | In `validator.decide`, the changelog is already read: if any entry since the last assignee change was authored by the moving agent and touches `Link` (link removed) or `labels` removing `ouch-type-*`, block with "Ouch held this: the AI agent removed links from PAY-12 since it was assigned". In `onChange`, record an audit row for agent link or label removals on items with a non-Go agent verdict. | 4 |
| 6 | **Trigger cost on every edit** | In `index.onChange`, skip human walks when `event.changelog.items` touch none of: status, assignee, labels, issuelinks/Link, parent. | 1 |
| 7 | **"Monitor only" mode** | Per-project setting `enforce: false` in `settings.js`. The validator records `would-block` and allows. This makes admin rollout and judge trials safer. | 3 |
| 8 | **Approval hygiene** | Optional setting "approver ≠ person who assigned the agent" (assignee changelog author) and approval expiry (e.g. 7 days) in `honouredApproval`. | 3 |
| 9 | **Lead's view without admin rights** | README and get-started page: three saved JQL filters (`ouchAgentVerdict = stop AND ouchDecision is EMPTY`, `ouchBreach = true`, `ouchCheckedAt >= -1d`). Optionally create them during the demo seed. | 1 |
| 10 | **Teamwork Graph depth** | Add one blast-radius node source from Teamwork Graph (e.g. Confluence pages linked to reached items) behind the same 2 s fallback, and verify it live. This is the only thing that moves the Teamwork Graph bonus. | 6–8 |

Do 1–4 and 6 first: about 10 hours, and they remove every failure a judge can hit in 10 minutes. Then do 5, which is the security story judges will probe.

### Impact case

**Who pays today.** On-call engineers and customers pay when a "small" change reaches something critical, and teams pay when they review a call but not what it reaches.

- About 70% of outages come from changes to live systems ([Google SRE](https://sre.google/sre-book/introduction/)).
- 57% of operators said their latest major outage cost over $100k ([Uptime Institute 2026 analysis, 2025 survey](https://intelligence.uptimeinstitute.com/resource/annual-outage-analysis-2026)). Uptime ties rising failures to change management and misconfiguration ([Uptime 2025](https://intelligence.uptimeinstitute.com/resource/annual-outage-analysis-2025)).
- DORA: elite teams have a change failure rate of about 5%, roughly 8× lower than low performers ([DORA 2024](https://services.google.com/fh/files/misc/2024_final_dora_report.pdf)). AI adoption raises throughput but still raises instability, and 90% of developers now use AI ([DORA 2025](https://services.google.com/fh/files/misc/2025_state_of_ai_assisted_software_development.pdf), [Google blog](https://blog.google/technology/developers/dora-report-2025/)).
- Agents specifically: 49.8% of organisations confirm or suspect an unintended agent action in the past year. Of those, 42% saw data modified or deleted, and only 17.5% can halt an agent automatically ([Salt Security via Campus Technology](https://campustechnology.com/articles/2026/11/18/survey-half-of-companies-confirm-unauthorized-ai-agent-actions.aspx)). 53% report agents exceeding their permissions ([CSA/Zenity](https://cloudsecurityalliance.org/articles/more-than-half-of-organizations-experience-ai-agent-scope-violations-cloud-security-alliance-study-finds)).
- Concrete cases: Replit's agent deleted SaaStr's production database during a code freeze ([The Register](https://www.theregister.com/2025/07/21/replit_saastr_vibe_coding_incident)). The DataTalks.Club `terraform destroy` case is in the README.

**Ouch's measured evidence (honest).**

- The rule works on its own terms: 119/120 out-of-assignment agent changes were stopped (synthetic).
- The rule has a cost: 159/386 in-scope agent changes were also stopped.
- The score does not predict incidents (AUC 0.553). On MariaDB's real Jira, the links-only path reached the later regression in 8.7% of 312 pairs.
- There is no field data, no user study and no live Rovo-agent test yet.

**What can honestly be said.** Ouch turns an already-written decision or incident into a hard stop for app-account agents, in the place where agent work is now assigned. Its value scales with link hygiene. It does not reduce change failure rate by any measured amount.

### What to cut or hide

- **Hide from the demo and the first screen:** delegation (`onBehalfOf`), daily blast budget, hub cap, collision radar details, and the admin app-account lists. Keep them in a "Multi-agent (advanced)" README section. They dilute the 3-minute story and add failure surface.
- **Demote the score.** Lead with the path and the rule. Keep "Risk 55" small, given the published AUC.
- **Cut the 3D-vs-2D emphasis** in the copy. Keep the shockwave and don't explain it.
- **README:** move "What we measured", the security table and multi-agent to the second half or to `docs/`. The first screen should be what it does, a GIF, and Try it in 5 minutes.
- **Unify words:** Go/Check/Stop everywhere, including PITCH ("pass, warn, stop" still appears).
- **Fix the stale comment** in `verdictProperty.js`, which still describes the "ouch" property key while the code uses `ouchVerdict`.

### Five judge questions, with honest answers

1. **"Rovo agents and Claude often act with my own login. Does Ouch stop those?"**
   Not at the workflow. Jira sees a person, and people are never blocked. Ouch covers agents with their own accounts, which Atlassian recommends for automation, and every call through Ouch's MCP server is checked as an agent. For person-token agents Ouch is advice, not enforcement, and we say so in Limits.
2. **"Your AUC is 0.55. Why should I trust the score?"**
   You shouldn't, as a forecast, and we published that result. The stop is not the score. It is a fixed rule: an agent's change may not reach a decision, customer, incident or goal within 2 hops of its assigned work. That rule stopped 119 of 120 out-of-scope changes in replay, and every stop names its path, so a person can check it in seconds.
3. **"Can the agent just edit fields, or delete the link, instead of transitioning?"**
   Jira gives apps no pre-edit hook, so field edits are not blocked. That gap holds for every Forge app, and its mitigation is the permission scheme. Link removal by the agent since assignment is something the validator can see in the changelog and hold; that is gap #5, and it is in place if built before submission. Every agent decision is logged either way.
4. **"My site has no 'ouch-type' labels. What do I get?"**
   Plain links, parents and subtasks still form a blast radius, and directed links (Blocks, depends on, Problem/Incident) carry impact. Without links Ouch says Go and stays out of the way. The labels and Teamwork Graph are how it gets sharper. The demo shows the full picture in one click.
5. **"Isn't this what Atlassian's own agent governance does?"**
   Atlassian gives agents identities, scoped permissions, audit, and workflow triggers. As of mid-2026 there is no approval gate that depends on *what a change reaches*. Ouch adds that gate on the same workflow surface, as a validator, and records who approved and for which agent.

---

Sources (beyond those inline): [Atlassian Rovo agent governance](https://support.atlassian.com/rovo/docs/rovo-agent-permissions-and-governance/), [Codegeist 2026 announcement](https://community.developer.atlassian.com/t/heads-up-developers-codegeist-2026-is-officially-open/103506), [OWASP Agentic Top 10 ASI08](https://genai.owasp.org/agentic-applications-2026/asi08-cascading-failures/), [Teamwork Graph API overview](https://developer.atlassian.com/platform/teamwork-graph/api-reference/overview/).
