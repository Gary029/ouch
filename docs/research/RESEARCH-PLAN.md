# Ouch: research plan (17 Dec 2026, deadline 22 Dec 12:00 PT)

## 1. What is already researched

| Topic | File | Confidence |
|---|---|---|
| Past winners 2021–2025, staff advice, prize list, 2025 criteria wording | research/winning-patterns.md | Primary (Atlassian blog/community); **2026 criteria unverified** (Devpost 403) |
| Competitors (Agents in Jira governance, Rovo Ops, AgentGate, GitHub, Harness, LinearB) | research/winning-patterns.md §3 | Primary docs; install counts secondary |
| Forge module patterns + audit (panel, issueContext, entityProperty, validator, triggers, SQL, realtime) | research/jira-forge-best-practice.md | Primary docs; ignoreSelf from community threads |
| Rovo agent, MCP, Teamwork Graph best practice + audit | research/rovo-mcp-twg-best-practice.md | Primary docs; MCP error mapping, TWG read limits, Rovo Evals for Forge **unverified** |
| Persona walk-throughs, bypasses, judge risks, gap list | research/persona-review.md | Code-read; its 5 "criteria" are a guess, not sourced |
| Agent-safety needs (OWASP, NIST, audit, HITL) | ai-era-research.md | Mostly primary; listed items unverified |
| Incident cases (PocketOS, Replit, DataTalks, Atlassian 2022) | incident-case.md | Primary/reputable; PocketOS details secondary |
| Synthetic replay, 40 seeds | replay-results.md | Own data, reproducible |
| MariaDB real-Jira study | realworld-results.md | Own data, reproducible |
| Film beats, narration, 3D | ouch-video/research/video-craft.md | Secondary (blogs) |
| Film 2 claims (Google Cloud Jun 2025, CSA 53%, Replit) | ouch-video/film2/CLAIMS.md | Primary, opened 17 Dec; D11/D12 unverified live |
| Manifest | forge/manifest.yml | Ground truth (no `app.rovo`, starters hard-code PAY-12) |

## 2. Open questions, ranked (effect on score/bonus × risk if wrong)

1. **2026 judging criteria, required submission fields, video limit, category wording, bonus eligibility rules.** Everything in PITCH/README is shaped around 2025 wording. High × high.
2. **Judge environment:** are Agents in Jira / assignable Rovo agents and Teamwork Graph live on judge demo sites? Does `forge install` on a fresh site get TWG data? If not, steps 5–7 of the judge path and the TWG bonus collapse. High × high.
3. **Forge facts the app leans on:** issueContext payload, entityProperty types (boolean?), ignoreSelf, whether property writes fire `avi:jira:updated:issue` (loop/cost), programmatic validator install via `/rest/api/3/workflows/update`, `app.rovo` on CLI 14.2, MCP error mapping, what account a Rovo agent's transition shows to a validator. Medium-high × high (silent failure in front of a judge).
4. **Marketplace bonus feasibility** (approval time for a free Forge app, required listing assets, whether "submitted/pending" counts). $1,500 × medium.
5. **Claims and presentation hygiene:** consistent incident story (README = DataTalks, film = Google Cloud, case file = PocketOS), stat wording, Atlassian brand/logo use in film, music licence, Devpost video/gallery norms. Low score effect, high embarrassment risk.
6. **Real-user validation:** practitioner quotes about agent guardrails in Jira (Reddit, HN, Atlassian Community, JRACLOUD votes) to back "potential impact". Medium × low.
7. **Business model / pricing expectation and late competitors** (Marketplace apps launched Nov–Dec 2026). Medium × low.

Not worth a track: accessibility law (fold ADS/a11y checks into Track 4 listing requirements; captions into Track 5).

## 3. Briefs

### Track 1: Codegeist 2026 rules and judging (researcher)
- **Questions:** (a) Exact 2026 judging criteria and weights. (b) Required submission items (video length/host, public repo?, install link type, testing instructions, screenshots, "built with"). (c) Bonus prize eligibility text for Best Agents, Best App with Atlassian MCP, Best Teamwork Graph Integration, Best Marketplace Published App (what counts as "published"; deadline). (d) Category name for software teams. (e) Can one entry win a category + several bonuses? (f) Judging period, any second-round demo. (g) Rules on using AI-generated narration/assets, team eligibility, prior work.
- **Where:** search `"codegeist 2026" judging criteria`, `site:codegeist2026.devpost.com rules` (read snippets), `web.archive.org/web/2026*/codegeist2026.devpost.com/rules`, Google cache, `site:community.developer.atlassian.com codegeist 2026`, Atlassian developer blog Dec 2026, LinkedIn/X posts by Atlassian DevRel, internshala/devpost mirrors, Reddit r/atlassian.
- **Don't repeat:** 2021–2025 winners and criteria, prize pool, the "judges' sites have Rovo" thread (winning-patterns.md).
- **Output:** research/codegeist-2026-rules.md (verbatim quotes ≤15 words + URL + date seen; "unverified" label where only snippets).
- **Success:** criteria list with source, or a clear "not found via N routes" list; table of bonus eligibility conditions.
- **Time box:** 15 min.

### Track 2: Judge environment, Rovo agents and Teamwork Graph availability (researcher docs + LIVE by lead)
- **Questions:** (a) Which plans/editions enable Agents in Jira and assigning work items to Rovo agents; can a Forge `rovo:agent` be assigned? (b) What account type/accountId does a Rovo agent's transition carry? (c) Teamwork Graph API status (Preview/EAP/GA), opt-in, admin consent; does a new site return data for `atlassianUserWorkItems`, `atlassianUserInTeams`, `jiraWorkItemDevelopmentArtifacts` without connectors? (d) `forge install --demo-site` / developer site Rovo entitlements.
- **Where:** support.atlassian.com (Agents in Jira, Rovo agent accounts), developer.atlassian.com/platform/teamwork-graph (overview, curated queries, changelog), developer.atlassian.com/platform/forge/changelog, community threads tagged codegeist/rovo/teamwork-graph Nov–Dec 2026.
- **Don't repeat:** curated-query list and Cypher notes (rovo-mcp-twg-best-practice.md §3).
- **LIVE (lead, dev site):** assign PAY-12 to a Rovo agent; validator refuses it; TWG returns rows in panel logs; Rovo chat; MCP from Claude Code; repeat on a fresh site.
- **Output:** research/judge-environment.md.
- **Success:** yes/no per item with source; a fallback judge path if any answer is no.
- **Time box:** 15 min (docs part).

### Track 3: Forge platform facts (researcher docs + LIVE by lead)
- **Questions:** (a) `jira:issueContext` dynamicProperties: payload fields, re-run triggers, allowed status types. (b) entityProperty `type` values (is `boolean` indexable? JQL operators for `string` vs `text`). (c) `ignoreSelf` reliability and whether `selfGenerated` exists. (d) Does a property PUT by the app emit `avi:jira:updated:issue`? (e) Adding a Forge validator via `/rest/api/3/workflows/update`: rule key format, scope needed. (f) `app.rovo` block on CLI 14.2 and the 5 Jan 2027 requirement. (g) MCP bridge: thrown error → `isError`? (h) Validator timeout, team-managed support.
- **Where:** developer.atlassian.com manifest refs (issue-context, entity-property, trigger, workflow-validator, rovo), Jira REST v3 workflows API docs, Forge CLI changelog, community.developer.atlassian.com search per term.
- **Don't repeat:** module UX patterns, retry/idempotency, realtime token advice (jira-forge-best-practice.md).
- **LIVE (lead):** log the issueContext payload; check `forge logs` after a property write; read a hand-configured workflow via API to get the rule key; `forge lint` with `app.rovo`.
- **Output:** research/forge-facts.md (one row per fact: answer, source, confidence, live-check needed).
- **Time box:** 15 min.

### Track 4: Marketplace listing and business model (researcher)
- **Questions:** (a) Steps and minimum assets for a free Forge app listing (partner profile, privacy policy, EULA/terms, security questionnaire, data-residency, screenshots, a11y/ADS checks). (b) Typical review time Dec 2026, holiday slowdowns. (c) Is "Runs on Atlassian" badge self-claimed or reviewed? (d) Pricing norms for Jira governance/compliance apps (per-user tiers, free ≤10 users) and what judges read as "potential impact".
- **Where:** developer.atlassian.com/platform/marketplace (listing, approval guidelines, security requirements, Forge pricing), community "marketplace approval time" threads, comparable listings (AgentGate, Compliant Workflows, Secure Notes pricing).
- **Don't repeat:** Runs on Atlassian technical requirements (jira-forge-best-practice.md #9).
- **Output:** research/marketplace-feasibility.md with go/no-go and a 1-day checklist.
- **Success:** a dated estimate of approval time with ≥2 sources; pricing table of 4–5 comparables.
- **Time box:** 15 min.

### Track 5: Film and Devpost claims, brand and presentation norms (researcher)
- **Questions:** (a) Re-open every CLAIMS.md URL; confirm wording and that Google's report still reads the same. (b) Pick one incident story across README, PITCH, film; list mismatches. (c) Atlassian brand rules for using Jira/Rovo names, logos and UI screenshots in a third-party video and app name ("Ouch for Jira"?). (d) Music/voice licence terms for the tracks and TTS used. (e) Devpost/YouTube norms: public vs unlisted, captions, thumbnail, gallery size/ratio.
- **Where:** URLs in CLAIMS.md and incident-case.md; atlassian.design/brand and Marketplace "brand guidelines"; Devpost help center (via search snippets); the music/TTS provider's licence page.
- **Don't repeat:** beat structure and narration craft (video-craft.md); incident research itself (incident-case.md).
- **Output:** research/claims-and-brand-check.md (claim id, status, fix).
- **Success:** every said/shown fact marked Holds/Fix; a brand-safe yes/no for logos.
- **Time box:** 15 min.

### Track 6: Practitioner voices and late competitors (researcher)
- **Questions:** (a) 5–8 real practitioner quotes (≤15 words, linked) about wanting approval gates/guardrails for AI agents in Jira or on change risk. (b) Votes/comments on JRACLOUD-98947 and related suggestions. (c) Any Marketplace or Codegeist 2026 entries doing agent guardrails or blast radius (Devpost gallery via search, Marketplace search "agent", "guardrail", "approval").
- **Where:** reddit.com/r/jira, r/atlassian, r/devops, r/ExperiencedDevs; news.ycombinator.com (Algolia search "Rovo agent", "agents in Jira"); community.atlassian.com; jira.atlassian.com; marketplace.atlassian.com search.
- **Don't repeat:** competitor table and incidents already in winning-patterns.md and incident-case.md.
- **Output:** research/practitioner-voices.md.
- **Success:** ≥5 quotes usable in Devpost "Inspiration"/impact; a list of any new competitor with the one-line gap.
- **Time box:** 15 min.

## 4. Decisions this research unlocks

- Devpost headings and README order (Track 1 criteria).
- Whether the judge path leads with a real Rovo agent or the panel's "Try agent move" (Tracks 2, 3).
- Whether to claim the Teamwork Graph bonus, and whether to spend 6–8 h deepening TWG (Track 2).
- Auto-install the validator in the demo seed vs. a "guard missing" message only (Track 3e).
- Fix or keep the update trigger filter and property-write loop guard (Track 3c–d).
- Submit a Marketplace listing today or drop the bonus (Track 4).
- Final incident in the cold open and any wording edits before upload (Track 5).
- Which quotes and competitor rows go into the "Why not just Jira/Rovo" section (Track 6).
- Noticed while reading (no research needed): PITCH testing steps still say "warn", "Approve as a person" and "Ouch agent activity", while the app now says Check, "Approve for this agent" and "Ouch: agents".
