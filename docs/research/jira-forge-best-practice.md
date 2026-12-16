# Ouch: Jira and Forge best practice, with an audit

Researched 17 Dec 2026 from Atlassian developer docs, the Atlassian Design System (ADS), Marketplace security requirements and developer community threads from 2025 and 2026. The audit covers `forge/manifest.yml`, `forge/src` and `forge/static`, read only. Quotes are under 15 words.

Judging note: secondary sources say Codegeist 2026 scores five equal criteria: technical implementation, design, potential impact, innovation and presentation ([internshala listing](https://internshala.com/competitions/codegeist-2026-build-with-context-ship-with-confidence/)). Check the Devpost page before relying on that. The ranking below assumes those five.

## Top 10 recommendations, ranked by judge impact

| # | Do | Why | Source | Effort |
|---|----|-----|--------|--------|
| 1 | Check the user's `TRANSITION_ISSUES` permission (`/rest/api/3/mypermissions?issueKey=…`, as the user) before `tryAgentMove` moves the item as the app. Do the same for "back". | Today a person who can only *view* an item can move it through the app account. That is a confused-deputy gap, and security-minded judges and Marketplace review look for exactly this. | [Marketplace security requirements](https://developer.atlassian.com/platform/marketplace/security-requirements/): "you must verify the expected permissions" before `asApp()` | S |
| 2 | Tell admins on the Get started page to pin the panel with **Show for all work items**. Say the same in the README judge path. | `jira:issuePanel` is not shown automatically: "When the button is clicked, an issue panel is added." A judge who opens PAY-12 may see no Ouch at all. | [issue panel module](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-panel/) | XS |
| 3 | Guard the trigger twice. First, return early when `event.atlassianId === selfAccountId()`. Second, add a `filter.expression` (for example, only projects with Ouch on) so that unrelated updates never invoke the function. | Community reports say `ignoreSelf` failed to stop self-loops in 2025–26. Also, every delivery counts as an invocation "even if your function returns immediately". | [ignoreSelf thread](https://community.developer.atlassian.com/t/ignoreself-true-not-stopping-trigger-loop-on-issue-update/94193), [selfGenerated thread](https://community.developer.atlassian.com/t/what-is-the-selfgenerated-property-in-a-forge-event/99627), [rate-limit thread](https://community.developer.atlassian.com/t/forge-issue-updated-trigger-hitting-rate-limits-even-when-no-logic-runs/99151), [trigger reference](https://developer.atlassian.com/platform/forge/manifest-reference/modules/trigger/) | S |
| 4 | Skip the walk for updates that cannot change the graph. In `onChange`, check `changelog.items[].field` against the fields the walk reads (links, labels, assignee, status, parent) and push nothing for anything else. Also drop the duplicate `updated` event that every assignment emits. | Each summary or description edit now queues a full walk, which costs invocations, Jira points and SQL rows. Jira's points quotas have been enforced since 2 Mar 2026. | [Jira rate limiting](https://developer.atlassian.com/cloud/jira/platform/rate-limiting/) | S |
| 5 | Make the walker idempotent. Before posting the agent comment, check a comment property or the `verdicts` table for the same (item, agent, assignment changelog id). Return `InvocationError` with `retryAfter` on a 429 instead of sleeping. | Async events are delivered "at least once", so a redelivery posts a second comment today. Retries should go back to the queue, which allows up to 900 s, rather than burn function time. | [Async events API](https://developer.atlassian.com/platform/forge/runtime-reference/async-events-api/) | S |
| 6 | Run SQL migrations from a lifecycle trigger (`avi:forge:installed:app`, plus a scheduled trigger for minor versions) that pushes to a queue. Keep lazy `migrate()` only as a fallback, and keep it off the validator's first call. | Every validator call awaits `migrate()`, and DDL can take up to 20 s. Atlassian recommends queue-based migrations with retry. | [Manage database schemas](https://developer.atlassian.com/platform/forge/storage-reference/sql-api-schema/), [Forge SQL](https://developer.atlassian.com/platform/forge/storage-reference/sql/) | M |
| 7 | Add a `view` resource to `jira:workflowValidator`, and `create`/`edit` resources if there is time (for example, which agents and what threshold). | With no configuration UI, the workflow editor shows only a static description. A read-only view of what the rule enforces is the convention, and judges will see it. | [workflow validator module](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-workflow-validator/) | M |
| 8 | Change `withRetry`: retry only idempotent methods (GET, PUT) on 503; treat Retry-After as a minimum, never cap it below the server's value; add jitter (×0.7–1.3). | Atlassian says to "Retry only idempotent requests". The current helper can retry a comment POST, and the 2 s cap waits less than Jira asks. | [Jira rate limiting](https://developer.atlassian.com/cloud/jira/platform/rate-limiting/) | XS |
| 9 | Run `forge eligibility` and add the **Runs on Atlassian** claim and its output to the README and Devpost. | The manifest has no egress, no remotes and only hosted storage, so it probably qualifies. The program has three requirements: hosted compute and storage, data residency and egress control. It is a cheap, credible trust signal for judges. | [Runs on Atlassian](https://developer.atlassian.com/platform/forge/runs-on-atlassian/), [CLI eligibility](https://developer.atlassian.com/platform/forge/cli-reference/eligibility/), [Forge data residency](https://developer.atlassian.com/platform/forge/data-residency/) | XS |
| 10 | Secure the realtime channel. The panel resolver should sign a subscribe-only token (`signRealtimeToken`) with an issue-key claim, and the walker should publish with a matching token. | `publishGlobal` channels "are not secured by the Atlassian app context". Without a token, anyone who guesses `ouch-issue-KEY` can subscribe. The payload is only a ping, so the risk is low, but judges notice it. | [Authorizing realtime channels](https://developer.atlassian.com/platform/forge/realtime/authorizing-realtime-channels/) | S |

Honourable mentions: ADS font and spacing tokens (§2), plainer validator error copy (§1.4), JSM internal comments (§1.5).

---

## 1. Modules: UX patterns and audit

### 1.1 Issue panel (`jira:issuePanel`, Custom UI + three.js)
- **Pattern.** The panel sits above Activity and holds the detailed, interactive view. It is opened with a button, and "Only users with permission to edit" the item see that button. Admins can choose "Show for all work items". If `viewportSize` is left out, the module resizes itself. If several modules need issue data, Atlassian suggests the issue view background script as "a central place for fetching issue details". `JIRA_ISSUE_CHANGED` tells the panel about edits, with a delay. ([issue panel](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-panel/))
- **Audit: what Ouch already does well.** The issue key comes from `context.extension`, never from the browser. The panel enables `view.theme`, honours `prefers-reduced-motion`, sets `aria-pressed`/`aria-busy`, has a consent-error path, and runs Jira calls as the user.
- **Gaps.**
  - Recommendation #2: tell admins to pin the panel.
  - Optional: refresh on `JIRA_ISSUE_CHANGED` as well as realtime, so a person's own edit updates the panel without waiting for the queue.
  - Make sure the 3D view has a text equivalent (the verdict box), because canvas content is invisible to screen readers.

### 1.2 Issue context badge (`jira:issueContext`)
- **Pattern.** Issue context is the glance replacement. The modernised work item view "will not show a panel" if an app defines only a glance ([community, Dec 2026](https://community.developer.atlassian.com/t/action-required-migrate-glance-panels-to-issue-context-in-modernised-work-item-view/104668)). The status can be a badge, a lozenge or an icon. `dynamicProperties` runs on first render and again on collapse ([issue context](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-context/)). Rule of thumb: the context shows a summary at a glance, and the panel holds the detail.
- **Lozenge semantics.** In ADS, a lozenge is for "important labels that need to be easily noticed". Labels use sentence case. Lozenges are "non-interactive" and capped at about 200 px, and colour must never carry the meaning alone ([ADS lozenge](https://atlassian.design/components/lozenge/usage)).
- **Audit.**
  - The mapping go→`success`, check→`moved` (yellow), stop→`removed` (red) and none→`default` is correct.
  - "Stop 55" carries its meaning in words, not colour alone. "Stop 55 · approved" is close to the truncation limit, so keep labels short.
- **Gaps.**
  - `badge.js` reads the property with `asApp()`. The issue key comes from the Jira-supplied payload, and only Ouch's own fields are shown, so the risk is low. Still, document why, or use `asUser()` if the dynamicProperties invocation has a user, to follow "default to asUser".
  - Add the time checked to the expanded view only. It is already there.

### 1.3 Entity property vs labels (`jira:entityProperty`)
- **Pattern.** Machine state belongs in entity properties, which are indexed for JQL and are not user-editable in the UI. Labels are visible metadata that anyone can edit. ADS gives the same split: a tag for "descriptive metadata", a lozenge for status.
- **Audit.** This is done right.
  - The validator treats the `ouch-approved` label as a mirror only; approvals live in SQL.
  - The property is written only when it changes, which respects the per-issue write limits ("20 writes per 2 seconds").
- **Gap.** The comments in `verdictProperty.js` and `badge.js` still say the property is called "ouch", but the key is `ouchVerdict`. Fix the comments so judges reading the code see JQL examples that work, such as `issue.property[ouchVerdict].verdict = stop` or the alias `ouchVerdict = stop`.

### 1.4 Workflow validator (`jira:workflowValidator`)
- **Pattern** ([module reference](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-workflow-validator/)):
  - `create`, `edit` and `view` resources configure the validator and summarise it read-only. Create and edit for function validators work only in the new workflow editor (`extension.isNewEditor`).
  - When a validator fails, "post functions don't run" and the error is shown.
  - When the providing app is uninstalled, the validator evaluates to false.
  - No execution timeout is documented.
- **Audit.**
  - Ouch fails closed for agents and open for people.
  - It has an internal 15 s deadline, with one capped retry.
  - Messages carry work item keys only.
  - It sets `projectTypes` explicitly.
  - That is strong practice.
- **Gaps.**
  - Recommendation #7: add a `view` resource.
  - Copy: the ADS error pattern is "most likely fix in the first sentence" and "Don't invent a reason". `unsureMessage` puts a technical cause in brackets ("(timeout)"). Suggested wording: "Ouch couldn't check this agent's change, so it's held. Try again, or approve it in the Ouch panel on PAY-12." ([ADS error messages](https://atlassian.design/foundations/content/designing-messages/error-messages))
  - Recommendation #6: keep migrations off the validator's first call.

### 1.5 Comments written by the app
- **Pattern.** Atlassian has no official etiquette page. The consensus in the community and in tutorials:
  - Comment only on events a person must act on.
  - Say that the comment is automated.
  - Update rather than add a new comment.
  - Prefer in-product signals such as realtime or a panel for frequent state. The [Forge App Jam write-up](https://community.atlassian.com/forums/Jira-Cloud-Admins-discussions/Forge-App-Jam-3-Real-Time-Notifications-in-Jira-with-Forge/td-p/3181637) argues for realtime over comments.
  - Notifications cannot be suppressed on comment POSTs ([community](https://community.atlassian.com/forums/Automation-questions/quot-sendNotifications-false-quot-in-Automation-quot-Add-comment/qaq-p/3269067)).
- **Audit.** Ouch is good here:
  - It comments only on a non-pass assignment to an agent.
  - The comment is counts-only, with no keys, names or paths, so it leaks nothing to readers who cannot see linked items.
  - It ends with "Posted automatically by Ouch".
- **Gaps.**
  - Recommendation #5: deduplicate the comment.
  - Store a comment property (`ouch.kind=verdict`) so the walker can edit its last comment instead of stacking new ones when an item is reassigned.
  - On Jira Service Management projects, mark the comment internal (`properties: [{key:'sd.public.comment', value:{internal:true}}]`) so customers never see agent risk notes.

### 1.6 Admin pages (`useAsGetStarted` + a sidebar page)
- **Pattern.** `useAsGetStarted` adds a **Get started** button in Manage apps, and that page "doesn't appear in the sidebar". Only one entry may carry `useAsGetStarted` or `useAsConfig` ([admin page](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-admin-page/)). ADS calls a page like this a "blank slate (first use)": one clear CTA with an imperative verb ([ADS empty state](https://atlassian.design/foundations/content/designing-messages/empty-state)).
- **Audit.**
  - The Get started page is good: one CTA ("Load demo data"), numbered validator steps, and an honest note about fictional data and permissions.
  - The second page, "Ouch: agents", is in the sidebar and checks `ADMINISTER` on every call. Good.
- **Gaps.**
  - Recommendation #2: add a step to pin the panel.
  - Link from the Get started page to the agents page, because Get started is reachable only from Manage apps.

## 2. Atlassian Design System in Custom UI

- **Tokens and theme** ([design tokens and theming](https://developer.atlassian.com/platform/forge/design-tokens-and-theming/)):
  - Call `view.theme.enable()`.
  - Use `var(--ds-*)` tokens.
  - Base dark-mode logic only on `data-color-mode`. `data-theme` "should not be read or modified".
  - Use brand colours in dark mode "sparingly".
  - Use typography tokens such as `var(--ds-font-body)` and spacing tokens such as `var(--ds-space-100)`.
  - Use the Stylelint plugin to flag deprecated tokens.
- **Audit.**
  - All four UIs enable theming and use `--ds-*` colour tokens with fallbacks.
  - Logo colours are overridden only for `data-color-mode=dark`, which is correct.
  - Gap: body type is a hard-coded system font stack (`font:14px/1.45 -apple-system…`), and sizes and padding are raw pixels. Switching to `var(--ds-font-body)`, `--ds-font-heading-*` and `--ds-space-*` makes the panel match Jira exactly. That is a visible design-score win. Effort S.
- **Accessibility.** Atlassian points to ADS alignment and testing across browsers and permission levels ([build and test your Forge app](https://developer.atlassian.com/platform/marketplace/onboarding-hub/build/build-and-test-your-forge-app/)). The UI Kit guidance warns that disabled buttons "aren't reachable in the tab order" and that essential content should stay out of tooltips.
  - Ouch styles `.actions button:disabled`. Where a button is disabled, prefer an enabled button with an inline explanation.
- **Voice and tone.** Atlassian's voice is "bold, optimistic, and practical with a wink". In stressful moments, be more practical: "Offer waypoints, help, and support" ([ADS voice and tone](https://atlassian.design/foundations/content/voice-tone)). Error copy should avoid "sorry" and "please", use sentence case and offer one next step ([ADS error messages](https://atlassian.design/foundations/content/designing-messages/error-messages)).
  - Ouch's copy is plain and mostly follows this. "Could not try the move. Try again." could instead say what to try and where.

## 3. Forge engineering

- **Trigger loops and filters.** `ignoreSelf` filters "self-generated events", but several 2025–26 threads report loops anyway. A May 2026 thread found that an `asApp` update had `atlassianId` set to the app user but `selfGenerated:false`. The recommended belt-and-braces fix is to compare against `/myself` (recommendation #3). Events "may take up to 3 minutes" to arrive, so tell users that. Recommendation #4 covers changelog filtering.
- **Invocation limits.** The documented limits ([invocation limits](https://developer.atlassian.com/platform/forge/limits-invocation/)):

  | Item | Limit |
  |------|-------|
  | Async consumer | 55 s by default, configurable up to 900 s; Ouch sets 300 s |
  | Actions | 55 s |
  | Network requests | 100,000 per minute per app per tenant |
  | Memory | 512 MB by default, up to 1,024 MB |
  | Workflow validators | no timeout documented; Ouch's self-imposed 15 s is a reasonable defence |

- **Rate limits** ([Jira rate limiting](https://developer.atlassian.com/cloud/jira/platform/rate-limiting/)):
  - Read `RateLimit-Reason`.
  - Treat Retry-After as the minimum wait.
  - Use exponential backoff with jitter, about 4 attempts.
  - On quota 429s, "Pause all API requests until the window resets."
  - Points quotas: 65,000 points per hour in the global pool. Burst limits: 100 GET/POST per second.
  - Per-issue writes: 20 per 2 s and 100 per 30 s.
  - Recommendation #8 covers Ouch's retry helper.
- **Async events.** Delivery is at least once. Retry with `InvocationError` and `retryAfter`, up to 900 s, within a 24 h window. A push takes at most 50 events and 200 KB. Use `concurrency: {key, limit}` to cap parallel walks per site. Ouch has none today: consider `limit: 2–4` so a bulk edit does not stampede Jira ([Async events API](https://developer.atlassian.com/platform/forge/runtime-reference/async-events-api/)).
- **Forge SQL** ([Forge SQL](https://developer.atlassian.com/platform/forge/storage-reference/sql/)):
  - Limits: 1 GiB per install, 150 DML requests per second, 25 DDL requests per minute. SELECT times out after 5 s, writes after 10 s, DDL after 20 s.
  - "Avoid `AUTO_INCREMENT`". Use `AUTO_RANDOM`, but only for *new* tables, because Ouch's append-only migration rule is right and must stay.
  - Make DDL idempotent. Ouch's `runMigrations` already handles duplicate-column and duplicate-index races, which is better than the stock runner.
  - No retention or cleanup job exists for `verdicts` and `validator_decisions`. Add a scheduled prune (for example, 90 days) to stay under 1 GiB. Effort S.
- **Realtime.** Async functions must use `publishGlobal`, which Ouch does correctly. Global channels are protected only by a token (recommendation #10).
- **asApp vs asUser** ([shared responsibility](https://developer.atlassian.com/platform/forge/shared-responsibility-model/)):
  - Use `asUser()` for user-initiated work. Before an `asApp()` call, check permissions. Apps "must not rely on client-supplied data alone".
  - Ouch's panel, admin, Rovo and MCP paths are user-initiated and run as the user.
  - The walker, validator and badge run as the app, which is justified because they have no user or show app-owned data.
  - The exception is `tryAgentMove` (recommendation #1).
- **Logging and personal data.** The rules: "Do not log direct identifiers", and do not log user-generated content ([security requirements](https://developer.atlassian.com/platform/marketplace/security-requirements/)).
  - `request()` in `index.js` logs up to 300 characters of Jira error bodies, which can echo field values. Log only the status and Jira's `errorMessages` keys.
  - The validator's `console.log(m)` lines and `tryAgentMove` log account IDs and issue keys. These are pseudonymous, which is acceptable, but keep them to IDs only. Effort XS.
- **Runs on Atlassian and data residency.** Forge SQL is hosted storage and so is data-residency enabled ([data residency](https://developer.atlassian.com/platform/forge/data-residency/)). Teamwork Graph reads stay inside Atlassian, so recommendation #9 should pass.
- **Testing.** Ouch already injects dependencies so the logic runs without Forge (`test/fakeJira.js`, 19 test files, CI on Node 22). Atlassian's onboarding guide also asks for testing across permission levels.
  - Add a test that a browse-only user cannot `tryAgentMove` (recommendation #1).
  - Add a test that a redelivered walker event posts one comment (recommendation #5).
  - Add `forge lint` to CI. Effort XS.

## 4. Gap list (do / why / source / effort)

| Do | Why | Source | Effort |
|----|-----|--------|--------|
| Check TRANSITION_ISSUES before the app-account move | Confused deputy | [security requirements](https://developer.atlassian.com/platform/marketplace/security-requirements/) | S |
| Get started: pin the panel step, link to agents page | Panel is button-added; Get started is not in the sidebar | [issue panel](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-panel/), [admin page](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-admin-page/) | XS |
| `atlassianId` self-check + `filter.expression` | `ignoreSelf` unreliable; every delivery costs | [thread](https://community.developer.atlassian.com/t/ignoreself-true-not-stopping-trigger-loop-on-issue-update/94193) | S |
| Skip walks for changelogs outside graph fields; drop the assign-plus-update double walk | Points quotas | [rate limiting](https://developer.atlassian.com/cloud/jira/platform/rate-limiting/) | S |
| Idempotent comment; `InvocationError` retries; `concurrency` | At-least-once delivery | [async events](https://developer.atlassian.com/platform/forge/runtime-reference/async-events-api/) | S |
| Lifecycle and scheduled migrations | DDL latency on the validator | [schemas](https://developer.atlassian.com/platform/forge/storage-reference/sql-api-schema/) | M |
| Validator `view` (and `create`/`edit`) | Editor convention | [validator](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-workflow-validator/) | M |
| Idempotent-only retries, jitter, honour Retry-After | Atlassian guidance | [rate limiting](https://developer.atlassian.com/cloud/jira/platform/rate-limiting/) | XS |
| `forge eligibility` + RoA claim | Trust signal | [RoA](https://developer.atlassian.com/platform/forge/runs-on-atlassian/) | XS |
| Signed realtime tokens | Global channel unsecured | [authorizing channels](https://developer.atlassian.com/platform/forge/realtime/authorizing-realtime-channels/) | S |
| ADS font and space tokens | Native look | [theming](https://developer.atlassian.com/platform/forge/design-tokens-and-theming/) | S |
| Plainer validator error copy | ADS error pattern | [ADS errors](https://atlassian.design/foundations/content/designing-messages/error-messages) | XS |
| JSM internal comment, edit rather than stack | Comment etiquette | §1.5 | S |
| SQL retention prune; AUTO_RANDOM for new tables | 1 GiB cap; hotspots | [Forge SQL](https://developer.atlassian.com/platform/forge/storage-reference/sql/) | S |
| Trim logged Jira error bodies | No user-generated content in logs | [shared responsibility](https://developer.atlassian.com/platform/forge/shared-responsibility-model/) | XS |
| Fix "ouch" vs `ouchVerdict` in code comments | Correct JQL for judges | manifest | XS |
