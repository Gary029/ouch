# Marketplace listing feasibility and pricing comparables (Track 4)

Researched 17 Dec 2026 (Thu). Codegeist deadline: Mon 22 Dec 2026 12:00 PT. That leaves about 3 Atlassian business days: Fri 18, Mon 21 and the morning of Tue 22 in Sydney time.

## Verdict: NO-GO on winning the Marketplace bonus with an approved listing. Submitting is an optional hedge.

- An approved, public listing before 22 Dec 12:00 PT is very unlikely. Atlassian's own figures are "within one week" (Forge listing page) and "10-15 business days" (approval guidelines). Community reports from 2026 are 10+ business days to over 2 weeks. On top of that, a new partner first needs Partner Verification, which has no stated time.
- The bonus wording does not say what "published" means. The 28 Oct 2026 announcement says only "Best Marketplace Published App" ($1,500). Track 1 must settle whether "submitted/pending" counts. Until it does, assume it does not.
- Listing has a hidden cost to the judge path. Once an app is listed, "you can't distribute the app via the developer console". If approval landed during judging, the installation link the judges use could stop working. Any submission must therefore use a **separate copy of the app (new app ID)**, never the app ID in `forge/manifest.yml` (66484f8c…).
- **Recommendation:** drop the bonus from the Devpost bonus selections unless Track 1 finds that "submitted" counts. If the team has a spare half-day after the film and README are locked, submit a copy anyway as post-hackathon groundwork. Do not claim it in the Devpost text as published.

## Approval time evidence (dated)

| Source | Date (page/post) | Statement |
|---|---|---|
| developer.atlassian.com/platform/marketplace/listing-forge-apps/ | updated 26 Aug 2026 | "we aim to provide a decision within one week"; "Actual times may vary" |
| developer.atlassian.com/platform/marketplace/app-approval-guidelines/ | updated 15 May 2026 | Approvals take 10-15 business days; reviewed in chronological order; multiple review rounds are common; expedited SLAs only for Platinum, Gold and Silver partners |
| developer.atlassian.com/platform/marketplace/onboarding-hub/launch/submit-for-review/ | updated 19 May 2026 | "Review timelines vary" |
| community.developer.atlassian.com/tag/app-approval/964 | threads active 28 Jan and 11 Feb 2026 | "10+ business days pending"; Forge apps "stuck in 'Submitted' status for over 2 weeks" |
| same tag, thread "App Rejected due to 'Timeout' after 20 days wait" | last activity 30 Dec 2025 | 20-day wait, over the last holiday period |
| community thread 103220, "Ten Forge apps through Marketplace review as a solo developer" | 12 Oct 2026 | 10 apps went from private to public over 3 weeks; quick once complete, but a missing verification ticket stalls review |
| developer.atlassian.com/platform/marketplace/partner-due-diligence/ (via search) | policy enforced since 2 Jun 2025 | Every **new app** needs a Partner Verification ticket: identity form, Stripe Identity check, then an asynchronous business check. Time is set on the ticket, not published. |

Holiday slowdown: no official notice found for Dec 2026. The 30 Dec 2025 timeout thread is the only seasonal datapoint. Assume reviewers are slower from 22 Dec to 2 Jan.

**Estimate:** first decision 5 to 15 business days after a complete submission, plus verification. The earliest realistic approval is around 24 Dec, and more likely 5 to 9 Jan 2027. That is after the deadline in every scenario except a best case with no verification step.

## Minimum assets for a free Forge listing

From the listing-forge-apps page (26 Aug 2026), the approval guidelines (15 May 2026) and community thread 103220 (12 Oct 2026):

1. Partner profile with a **generic support email** (not a personal one) and a published support SLA: response target and hours.
2. Partner Verification ticket completed: business and identity.
3. App sharing enabled in the developer console, the developer space published, and the app deployed to **production** (Forge changelog 1 Dec 2026: promoting to production makes an app eligible for listing).
4. Privacy policy URL, which is required for all apps.
5. End User Terms. Atlassian's standard customer agreement is allowed. A DPA is needed only if the app acts as a GDPR processor.
6. **Privacy & Security tab** completed and submitted (not left in draft). It covers personal data (Ouch stores accountIds in the audit trail, so it needs report and erase flows per Forge user-privacy guidance), data residency scope (Forge SQL and storage), and the new scope-justification field.
7. A justification for every scope (250–5,000 characters each). Expect questions on `manage:jira-configuration` and `manage:jira-project`, and on the Teamwork Graph `read:graph:*` scopes. Teamwork Graph is in Preview, and Preview is allowed in production per Forge's "What's coming" page (28 Aug 2026). Marketplace eligibility of Preview modules is **unverified**.
8. No remote egress declared in the manifest, so the app has to list no hostnames.
9. Listing fields: name, tagline, summary, categories, keywords, and documentation link (the README is fine). Logo, banner and screenshots are "recommended but not required for free apps". Add them anyway, since they take an hour.
10. Name per trademark rules: "App X for Jira" is approved, "Jira App X" is rejected. Use **"Ouch for Jira"**.
11. A reviewer test site and account with seed data and project access. Reviewers rejected apps whose test account showed no data. A short demo video is welcomed, and the Devpost film can be reused.
12. Accessibility and ADS: no separate listing check was found. Brand and ADS review is folded into "branding guidelines followed" in the submit checklist.

**Runs on Atlassian badge:** it is not self-claimed or applied for. It is "automatically detected and applied" (developer.atlassian.com/platform/marketplace/runs-on-atlassian/). Check it locally with `forge eligibility`. Ouch declares no remotes and no Connect modules, so it should qualify. Saying it in Devpost as "eligible per `forge eligibility`" is safe. "Badged" is not, until the app is listed.

## One-day checklist (if the hedge is taken; about 5–6 h)

1. [30 min] Read Track 1's bonus rule. If "approved/live by deadline" is required, stop here.
2. [15 min] Create the partner profile on the Marketplace partner portal with a generic support address, and start the Partner Verification ticket at once, since it is the long pole.
3. [30 min] Make a listing copy: a new app ID (`forge register` in a copy dir), `forge deploy -e production`, `forge eligibility`, enable sharing, publish the developer space. Leave the judge app ID untouched.
4. [60 min] Write the privacy policy and support/SLA page as markdown in the repo (GitHub Pages) and use Atlassian's standard End User Terms.
5. [60 min] Fill in the Privacy & Security tab: data stored (accountIds, issue keys, audit rows in Forge SQL), retention, erase flow, residency, no egress, and one justification per scope.
6. [45 min] Fill in the listing: "Ouch for Jira", tagline, summary, highlights, 3–5 screenshots (1840×900 recommended), logo, docs link, and the film link.
7. [30 min] Set up the reviewer test site from the demo seed and write the test steps (reuse the Devpost "testing instructions").
8. [15 min] Submit. Turn on status notifications. Watch the ECOHELP ticket on 18, 19 and 21 Dec and answer questions the same day.
9. Devpost: write "Marketplace listing submitted 17 Dec, in review" only if true. Never write "published".

## Pricing comparables

Pulled from the Marketplace REST API (`/rest/2/addons/{key}/pricing/cloud/live`) on 17 Dec 2026. Prices are USD per user per month at the 100-user tier (monthly billing), with the 1,000-user rate where it differs.

| App (vendor) | Fit | 1–10 users | per user/mo @100 | @1,000 | Installs | Pricing last changed |
|---|---|---|---|---|---|---|
| AgentGate (ORBISCEND) | Closest: AI-agent supervision in Jira, Forge | Free | $0.45 | $0.32 | 5 | 13 Oct 2026 |
| CogniRunner: AI Workflow Validators (LeanZero) | AI and workflow validators | Free | $0.10 | $0.10 | 29 | 13 Oct 2026 |
| Herzum Approval (STAGIL) | Approval gates | $10 flat | $1.00 | $0.85 | 290 | 13 Oct 2026 |
| Approval Path for Jira (Warsaw Dynamics) | Approval gates | $10 flat | $1.25 | $0.95 | 247 | 13 Oct 2026 |
| Group Sign-Off (Werkstack) | Multi-approver gates | $5.50 flat | $0.94 | $0.68 | 204 | 12 Dec 2026 |
| Doctor Governed (AppForge.ai) | Config governance and audit | Free | $1.80 | $0.60 | 147 | 13 Oct 2026 |
| Secure Custom Fields (Ricksoft) | Security and permission | Free | $0.53 | $0.32 | 488 | 18 Nov 2026 |
| Secure Notes for Jira (Trust Logic; Codegeist 2025 winner per winning-patterns.md) | Security, Codegeist precedent | — | $1.50 | $0.80 | 2 | — |

**Norms:**
- "Free up to 10 users" is the default for new Forge entrants. Marketplace allows a $0 1–10 tier and has a filter for it.
- Established approval apps charge $0.90–1.25 per user per month at 100 users.
- AI-agent governance apps are priced low, at $0.10–0.45, and have few installs (5 and 29). The category is new and unproven, not crowded.

**Suggested Ouch line for Devpost "potential impact" or business model:**
- Free for up to 10 users.
- About $0.75 per user per month at 100 users, tapering to about $0.40 at 1,000. That sits between the agent-governance apps and the approval apps.
- Runs on Atlassian and Forge-only, so no hosting cost and full revenue share for RoA apps (Atlassian blog, "Runs on Atlassian apps can now take home 100% of Marketplace revenue").

Judges read impact as who pays and why now. Pair the price with the install counts above, which show an empty category, and with the incident cases.

## Sources

- https://developer.atlassian.com/platform/marketplace/listing-forge-apps/ (updated 26 Aug 2026, read 17 Dec 2026)
- https://developer.atlassian.com/platform/marketplace/app-approval-guidelines/ (updated 15 May 2026)
- https://developer.atlassian.com/platform/marketplace/onboarding-hub/launch/submit-for-review/ (updated 19 May 2026)
- https://developer.atlassian.com/platform/marketplace/partner-due-diligence/ (search snippet)
- https://developer.atlassian.com/platform/marketplace/runs-on-atlassian/ (search snippet)
- https://developer.atlassian.com/platform/forge/whats-coming/ (updated 28 Aug 2026)
- https://community.developer.atlassian.com/tag/app-approval/964 (read 17 Dec 2026)
- https://community.developer.atlassian.com/t/ten-forge-apps-through-marketplace-review-as-a-solo-developer-the-checklist-i-wish-id-had/103220 (12 Oct 2026)
- https://community.developer.atlassian.com/t/heads-up-developers-codegeist-2026-is-officially-open/103506 (28 Oct 2026)
- https://marketplace.atlassian.com/rest/2/addons/{key}/pricing/cloud/live for each key in the table (17 Dec 2026)
- https://www.atlassian.com/blog/developers/runs-on-atlassian-apps-can-now-take-home-100-of-marketplace-revenue (search result, not opened)
