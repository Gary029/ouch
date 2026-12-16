# Winning patterns for Ouch (Codegeist 2026, Apps for Software Teams)

Research date: 17 Dec 2026. Devpost project and hackathon pages returned HTTP 403 to automated fetches, so the winner lists come from Atlassian's own winner posts. Details of individual entries come from Marketplace, vendor and community pages. The 2026 judging criteria could not be read from codegeist2026.devpost.com. Check the Overview tab by hand before submitting; the 2025 wording is the closest confirmed source.

## Top 10 recommendations (ranked)

1. **Put the refusal in the first 20 seconds of the video, and in the first image and first line of the Devpost page.** Atlassian's guide asks you to include why someone would want the app, and judging guides put the hook in the first 15–20 s. The strongest frame Ouch has is Jira's own refusal: "Ouch stopped this: PAY-12 → PAY-11…". Open with it, then rewind to show how it got there. Aim for 2:30–3:00, well under the 5-minute cap.
2. **Use the judging criteria as your Devpost headings.** 2025 judged "problem definition, solution execution, creativity, and potential impact"; 2023 judged Quality of Idea, Implementation and Potential Impact ("help the most Atlassian users"). Give each one a section on Devpost: Problem (DataTalks + Atlassian 2022 outage, one paragraph), What it does / How we built it (execution), What's new (creativity: deterministic reach and clearance, not an LLM verdict), Who it helps (impact: any Jira Cloud site that turns on Agents in Jira).
3. **Add a "Why not just Jira, Rovo or GitHub?" section.** This is the differentiation judges at Atlassian will ask about first. Atlassian's own guide recommends validators and approval steps, but they are generic. Rovo Ops AI risk assessment covers only JSM change requests and "does not automatically approve or reject changes". AI pre-action validation in workflows is an open suggestion, JRACLOUD-98947, still "Gathering Interest". Ouch is the one that knows *reach*: it holds only the agent moves that leave the agent's assigned work. Keep the section to a 4-row table (see Competitors below).
4. **Make the judge path work on a fresh, Rovo-enabled demo site with no agent setup.** Atlassian staff said judges will use the same Rovo-enabled demo sites and the site-agnostic install link. Rehearse the README's "Try it in 5 minutes" on a brand-new `forge install --demo-site`. Make "Try agent move" in the panel the primary path, because assigning a real agent is the step most likely to fail for a judge. Write the steps so they never need the dev site.
5. **Claim every bonus with evidence, one block each.** The 2026 bonuses are Best Agents (Rovo/assignable), Best App with Atlassian MCP, Best Teamwork Graph Integration and Best Marketplace Published App, $1,500 each and stackable. For each bonus give one screenshot, one sentence and one source path. Example: the MCP tool call checked as an agent; the Teamwork Graph reviewer suggestion. 2025 Rovo bonus winners (AI Backlog, FleetOps, Frank) also placed in their categories, so the bonus write-up feeds the main score too. Skip Marketplace unless a listing can really be approved by 22 Dec.
6. **Frame Ouch as a trust/compliance app, because that is what has been winning.** 2025 Software Teams 1st place was Secure Notes for Jira (zero-trust encryption, audit trail). Other 2025 winners included Compliant Workflows for Jira (Specialized 3rd) and Immutable Ledger for Jira (Runs on Atlassian bonus). Ouch's pause switch, approvals tied to a person, and admin-only activity log are the same story. Say "Runs on Atlassian eligible: no data leaves Atlassian" in one line; it was a bonus in 2024 and 2025 and still signals trust.
7. **Keep the honest numbers, and put the useful one first.** Lead with "119 of 120 out-of-scope agent moves stopped (synthetic replay, 40 seeds)" and "people are never blocked". Then give the limits: AUC 0.553 (not a predictor), and 8.7% path reach on the real MariaDB Jira. A short "What Ouch does not do" box builds credibility with enterprise judges. Never let the video imply that Ouch predicts incidents.
8. **Cut the vocabulary for a first read.** Atlassian advice for 2025 was "usefulness over complexity", and "user experience matters as much as functionality". The README introduces clearance, hops, shells, lanes, budget, delegation and handoff in the first screens. On Devpost, define only three terms: *reach*, *clearance*, *stop*. Move multi-agent lanes, budget and handoff under "Also included". Use Atlassian's current nouns ("work item", "space") throughout.
9. **Build a captioned 6-image gallery in a fixed order.** (1) Jira refusal message (thumbnail); (2) panel side by side, person 43 warn vs agent 55 stop; (3) Approve as a person, plus the recorded approval; (4) Ouch agent activity with the pause switch; (5) Rovo chat or MCP call answering "can I do this?"; (6) Teamwork Graph reviewer suggestion. Each caption is a single claim. Judges skim, and walls of text get skipped.
10. **Tell the video as one story with one human, not a feature tour.** A Codegeist 2021 winner credits the win to storytelling over a "typical corporate app overview". Structure: 0:00 refusal; 0:10 the DataTalks agent deleting production (a real quote); 0:25 the PAY-12 shockwave, person vs agent; 1:10 the agent tries, Jira refuses with the path; 1:35 a person approves and the agent passes; 1:55 activity log and pause; 2:15 Rovo/MCP/Teamwork Graph in 20 s; 2:35 honest limits and the install link. Use the real Jira UI, a voice-over and captions. Clarity beats production polish.

## 1. Past Codegeist winners

### 2025 (Atlassian Williams Racing Edition)
Source: https://www.atlassian.com/blog/developer/meet-the-winners-of-codegeist-2025-atlassian-williams-racing-edition

**Software Teams**
- 1st: Secure Notes for Jira. Encrypted notes in Jira with access control and audit. https://devpost.com/software/secure-notes-for-jira-coegvb
- 2nd: Sherlock Sync. Living documentation that links code and docs.
- 3rd: AI Backlog for Jira. AI groups and refines the backlog; also won Best Rovo Apps. https://devpost.com/software/ai-backlog-for-jira

**Business Teams**
- 1st: Frank (HR in Jira/Confluence, permission-aware Rovo). https://devpost.com/software/mystery-nt6xau
- 2nd: Sidekick4All. https://devpost.com/software/sidekick4all-time-tracking-and-capacity-management
- 3rd: File Field. https://devpost.com/software/file-field-cloud

**Specialized Industries**
- 1st: FleetOps. https://devpost.com/software/fleetops-smart-incident-reporting-for-fleet-operations
- 2nd: YardMaster. https://devpost.com/software/test-6y0chd
- 3rd: Compliant Workflows for Jira ("compliance guardrails" in workflows). https://devpost.com/software/compliant-workflows-for-jira

**Bonus prizes**
- Runs on Atlassian: Graph Goose, Immutable Ledger for Jira, PitStop, and others.
- Best Rovo: AI Backlog, FleetOps, Frank, and others.
- Built with Rovo Dev: Risk Manager, DevOps Commander, and others.
- The blog praised Rovo apps that "help teams see around corners, anticipating issues".

The Tempo write-up on the Secure Notes win stresses "end-to-end client-side encryption", an audit trail, and keeping everything inside Jira (https://www.tempo.io/news/tempo-team-wins-at-codegeist-2025). The app was on Marketplace, free for up to 10 users.

### 2024
Source: https://www.atlassian.com/blog/developer/codegeist-2024-winners

**World-Class Software Development**
- 1st: Compass Whiteboard (maps component dependencies and scorecards; closest past winner to Ouch's graph idea). https://devpost.com/software/compass-whiteboard
- 2nd: Integrate with AWS for Jira.
- 3rd: Flowsense.

**Other category winners**
- High-Velocity Service Management 1st: Runbook Rabbit (Rovo).
- Teamwork Foundations 1st: Images for Confluence.
- Executive Strategy and Planning 1st: Campaign Analyser.

**Bonus prizes:** Runs on Atlassian, Connect to Forge, and Rovo.

### 2023 (Codegeist Unleashed, AI theme)
Source: https://www.atlassian.com/blog/development/codegeist-unleashed-2023-winners

**Developer Experience**
- 1st: Ada AI.
- 2nd: Junebug ("AI-driven security for Bitbucket").
- 3rd: TLDR This Issue.

**Other awards**
- A separate "Responsible AI" category was judged on privacy, transparency, trust and security.
- GoMood won the live stage show.

### Common traits across winners
- **Narrow scope.** One problem, solved inside the Atlassian product; the 2025 advice was to keep the solution "focused on solving one problem well" (https://www.atlassian.com/blog/developer/codegeist-2025-kickoff).
- **Trust and security themes keep placing.** Examples: Secure Notes, Compliant Workflows, Immutable Ledger, Junebug, and the 2023 Responsible AI category.
- **Heavy use of platform features.** Rovo agents, Forge storage, and Runs on Atlassian. Bonus winners frequently also podium.
- **Marketplace presence.** Several winners were already, or soon became, real Marketplace listings.
- **Humans in control of AI.** The 2023 winner GPT Insights advised to "allow humans and AI to work in harmony" (https://www.atlassian.com/blog/developer/codegeist-2024-inspo).

## 2. What Atlassian judges and staff say they look for

**Judging criteria by year**
- 2025: "Problem definition, solution execution, creativity, and potential impact" (https://www.atlassian.com/blog/developer/codegeist-2025-forge-app-examples).
- 2022/2023: Quality of the Idea ("creativity and originality"), Implementation ("how well the idea was executed"), Potential Impact ("help the most Atlassian users"). Judges also credit how the app was built within Forge's constraints (https://community.developer.atlassian.com/t/codegeist-2022-important-update-coding-judging/62583).

**Staff advice**
- Corey Weathers, 2025: solve what "genuinely frustrates users", and prefer "usefulness over complexity". He praised Monkey SQL because transparency is "non-negotiable" (same 2025 examples post).
- Seven tips post: "Show your understanding of your user's needs"; in the demo, "include why someone would want to use it" (https://www.atlassian.com/blog/development/7-tips-for-creating-award-winning-apps).
- 2021 judges valued "their specific creative use of Forge" and "creative solutions to real customer problems" (https://www.atlassian.com/blog/development/codegeist-2021-winning-forge-apps).

**Submission requirements**
- An install link and a demo video "under 5 minutes" on YouTube or Vimeo (2025 kickoff).
- For 2026, staff said judges will use "the same demo sites which include Rovo", and that the install link is site-agnostic (https://community.developer.atlassian.com/t/codegeist-2026-will-judges-test-sites-have-rovo-enabled-and-is-the-forge-llm-module-available-on-them/103823).

**2026 prizes**
- Pool of $120,000; categories are Software, Business and Specialized.
- 1st prize is $15,000 per category.
- Bonuses: Best Agents, MCP, Teamwork Graph and Marketplace, $1,500 each.
- Deadline 22 Dec 2026, 12:00 PT (https://community.developer.atlassian.com/t/heads-up-developers-codegeist-2026-is-officially-open/103506; https://internshala.com/competitions/codegeist-2026-build-with-context-ship-with-confidence/).

## 3. Competitors and adjacent products (2025–2026)

| Product | What it does that Ouch doesn't | Gap Ouch fills |
|---|---|---|
| Atlassian Agents in Jira + Rovo governance | Native agent assignment, agent accounts, creation permissions, audit logs (some need Guard Premium). Agents "act on behalf of the user", so access is limited "through instructions or… tools" | No policy on *what a move reaches*. Permissions are per user, not per task. https://support.atlassian.com/rovo/docs/rovo-agent-permissions-and-governance/, https://support.atlassian.com/organization-administration/docs/ai-and-rovo-governance-guide/ |
| Atlassian HITL / guardrails guide | Recommends approval steps, transition conditions and validators | These are generic and gate every transition. Ouch gates only the agent moves that are out of reach, and names the path. https://www.atlassian.com/software/jira/guides/agentic-engineering/human-in-the-loop |
| JSM Rovo Ops AI risk assessment | LLM-scored technical, operational, security and business risk on change requests; reads PR links | Covers only JSM change requests and does "not automatically approve or reject". Ouch is deterministic and blocks agents. https://support.atlassian.com/jira-service-management-cloud/docs/assess-potential-risks-to-your-changes-with-rovo-ops/ |
| JRACLOUD-98947 (suggestion) | Asks for AI "validators and conditions within Jira workflow transitions" | Status "Gathering Interest" (created Oct 2025). Ouch ships a deterministic version of this today. https://jira.atlassian.com/browse/JRACLOUD-98947 |
| AgentGate (Marketplace) | Agents propose; "Nothing lands in Jira without approval"; full proposal log | Approves *everything*, so review fatigue is likely; about 5 installs. Ouch holds only out-of-clearance moves. https://marketplace.atlassian.com/apps/588250174 |
| GitHub Enterprise AI Controls / agent control plane | Blocks, approves or allows agent *operation types* in Copilot; enterprise audit | Works on operation type, not on reach in the work graph, and lives outside Jira. https://github.blog/changelog/2026-09-09-enterprise-managed-permissions-for-github-copilot-agent-operations |
| Harness AI Blast Radius Agent | Scores 1–10 risk on a Terraform/OpenTofu plan with a dependency graph | Infrastructure only, LLM-based, and does not block by itself. https://developer.harness.io/docs/infra-as-code-management/pipelines/blast-radius-agent |
| LinearB AI workflow governance | Decides which AI PRs can be fast-tracked and which need human review; review bots | Works at PR and code level, not at Jira work-item level. https://linearb.io/platform/ai-workflow-governance |
| DevAI Blast Radius (Dec 2026) | CMDB/infrastructure dependency impact before patches | IT infrastructure, not software work. https://helpnetsecurity.com/2026/12/03/devai-blast-radius |

**Ouch's clear differentiation, in one line:** native Jira and Rovo let you decide *who* an agent is and *whether* a person signs off. Ouch decides *which* agent moves need a person, by walking what the change reaches in the Jira work graph. The verdict is deterministic, explained by a path, and enforced at the workflow transition. The difference to stress is selective holding: everything else gates all moves or none.

**Where native features overlap (say it before a judge does):**
- Jira approval steps and validators.
- Rovo agent accounts and audit logs.
- Rovo Ops change risk.
- Rovo Dev: Atlassian says changes proposed by Rovo Dev need human approval before they ship. This is reported in secondary coverage (https://uctoday.com/why-your-next-jira-assignee-might-not-be-human) and covers Rovo Dev only.

## 4. Devpost and demo practice for enterprise B2B dev tools

**Devpost write-up**
- Structure: one-line pitch, problem, demo GIF/video, what it does, how we built it, challenges, accomplishments, what we learned, what's next. Use clear headings; avoid "walls of boring text" (https://dev.to/jacklynbiggin/how-to-make-your-devpost-submissions-not-suck-37i0).
- Broken links can mean the project "never gets reviewed" (https://dev.to/kurbaitaev/what-judges-actually-score-notes-from-a-year-of-hackathon-judging-3p4l). Click every install, video and repo link from a logged-out browser.

**Video**
- Put the hook and the proof within 60–90 s, and spend most of the time on the working demo (https://www.revenuecat.com/blog/engineering/how-to-win-shipaton-part-4-pitching-your-app; https://angelhack.com/blog/10-tips-to-help-you-rock-your-next-hackathon-demo/).
- Judges look for working demos, "not professional video editing" (https://tips.hackathon.com/article/creating-the-best-demo-video-for-a-hackathon-what-to-know).
- Storytelling and humour helped a Codegeist winner stand out (https://www.atlassian.com/developers/developer-showcase/elements).

**Measurable impact, stated honestly**
- Pair each number with its source and its condition (synthetic vs real data). Include one negative result, such as AUC 0.553.
- Prefer outcome metrics a buyer recognises: out-of-scope agent moves stopped, people never blocked, time for a person to approve.
- Atlassian's 2025 judges praised transparency as "non-negotiable", so a limits section is an asset, not a weakness.
