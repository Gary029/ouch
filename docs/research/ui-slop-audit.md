⚠️ DEGRADED: single-context (this audit itself ran as a delegated subagent with a fixed brief; Assessment A (design review) was written before the detector ran, so the detector did not anchor it, but the two were not isolated sub-agents)

# Ouch UI: "AI slop" audit

Date: 17 Dec 2026. Method: impeccable `critique` (Nielsen scores, cognitive load, personas) plus the `audit` integrity lens and `craft-floor` bans. Mode for every screen: **Operate** (a Jira app panel and admin pages), so the bar is "a Jira user trusts it at a glance". Familiar ADS patterns count in its favour. Expressive ones have to earn their place.

Evidence used:
- Panel: `test/ui/out/after_{agent,person,empty,guard,noperm}_{340,700}_w2.png`, `panel_agent_700_details.png`, `shots/05_agent_midwave_560_dark.png`.
- Activity: `shots/activity_1000.png`, `activity_340.png`, `activity_advanced_1000.png`.
- Get started: `shots/getstarted_640.png`. This capture predates the current copy in `admin/build/index.html:38`, which now also says the page adds the guard to the PAY workflow.
- Live Jira PAY-12: tool-results `mcp-Claude_Browser-blob-1797454062886-zn4n7e.jpg` and `-1797455158761-vssloc.jpg`.
- Source: `forge/static/panel/build/index.html`, `panel/src/main.js`, `panel/src/view3d.js`, `activity/build/index.html`, `activity/src/main.js`, `admin/build/index.html`, `admin/src/main.js`.

## What reads as "AI slop" in product UI (research, 2025–2026)

There is broad agreement across these sources:
- [Fountain Institute, "7 tells"](https://pages.thefountaininstitute.com/posts/7-tells-that-a-ui-is-ai-generated)
- [Kosta Canatselis, "Spot the slop"](https://world.hey.com/kostac/spot-the-slop-a-ui-designer-s-guide-to-fixing-ai-defaults-4c448c9c)
- [Laith0003 anti-slop ban list](https://github.com/Laith0003/ux-skill/wiki/Anti-AI-slop-ban-list)
- [Built In, "AI makes bad design look good enough"](https://builtin.com/articles/ai-design-slop-era)
- [Gigazine on design slop (Apr 2026)](https://www.gigazine.net/gsc_news/en/20260423-design-slop)
- [impeccable anti-patterns](https://www.mintlify.com/pbakaus/impeccable/concepts/anti-patterns)

The tells they list:
- Purple and blue gradients.
- Glows and auroras behind content.
- Emoji used as icons.
- Cards on cards, with the same radius and padding everywhere.
- A coloured side stripe on every block.
- A status dot or chip on every element.
- A hero metric: a big number with a small label.
- Generic or hedged copy.
- Decorative motion and showpiece 3D.
- Missing empty and error states.
- Everything shown at once instead of disclosed progressively.

The authors stress that these are defaults, not proof that AI made the page. A UI reads as AI-made when its choices could belong to any product.

What native Atlassian looks like (ADS):
- **SectionMessage** for any in-context notice. It has a status icon, a short bold title, body text and optional actions. Appearances are information, warning, error, success and discovery ([ADS SectionMessage](https://atlassian.design/components/section-message/examples)).
- **Lozenge** for state, in **sentence case**: the current guidance says to avoid all caps. It is used for workflow status and system state, never for descriptive metadata, and colour must not be the only signal ([ADS Lozenge](https://atlassian.design/components/lozenge/usage)). Jira's own status control in the live screenshot ("Backlog ▾") is sentence case.
- **Button** appearances: primary (one per group), default, subtle, warning, danger, link.
- **DynamicTable** for logs: 14px rows, 12px semibold subtle headers, one line per row where possible.
- **Jira issue view scale:** a section title like "Linked work items" is `heading.small` (16/20, 653 weight). Body text is `body` (14/20). Meta text is `body.small` (12/16). Nothing in an app panel should be louder than the host's section titles.

---

## 1. Verdict per screen

### Panel (issue view, 340 and 700 px). Score 25/40, Acceptable

| # | Heuristic | Score | Key issue |
|---|---|---|---|
| 1 | Visibility of status | 3 | The verdict, live status and the try-move result are all clear. "Live · 21 nodes" reports the wrong thing (graph size, not freshness). |
| 2 | Match real world | 2 | "hops", "nodes", "clearance", "lane", "Risk 55/100" and "100% of its path" are engine words, not Jira words. |
| 3 | User control | 3 | Undo approval and Move back are present. |
| 4 | Consistency | 2 | Four different alert styles (see S3). "Stop" / "Stopped" / "Check" / "Go" vocabulary drifts. |
| 5 | Error prevention | 3 | The guard-missing state explains the fix. |
| 6 | Recognition | 3 | The reviewer is named on the button. |
| 7 | Flexibility | 2 | Keyboard rotation exists. There is no shortcut to the key node list. |
| 8 | Aesthetic / minimal | 2 | The 3D stage takes 60–70% of the panel height. Stamp, halo and the lead sentence repeat the bullets. |
| 9 | Error recovery | 3 | The guard steps are good. The permission error is plain but has no next step. |
| 10 | Help | 2 | No "how Ouch decides" link. The score breakdown is buried in Details. |
| **Total** | | **25/40** | **Acceptable** |

Cognitive load: 3 checklist failures, which is moderate.
- **Visual hierarchy:** the 3D view competes with the verdict.
- **Minimal choices:** at 700px the agent state shows 4 actions with mixed appearances.
- **Chunking:** the lead sentence and three bullets say the same thing twice.

Slop tells, in order of how strongly they read as machine-made:

- **S1. The rotated rubber stamp, "Stopped".**
  - Where: `panel/build/index.html:66-67` (`.stamp`, `transform:rotate(-3deg)`, scale-pop keyframes) and `panel/src/main.js:268-275`. It is shown from `view3d.js` `onStop`, and at line 455.
  - Why it reads as AI-made: a skeuomorphic costume with no ADS equivalent. It repeats the verdict 200px above it; its own `aria-hidden` comment admits "the verdict box already says". The 22px bold red text inside a 2px red border is the loudest element on screen. It also covers part of the graph, so `view3d.js:561` has to route labels around it.
- **S2. A hero-metric verdict block.**
  - Where: `index.html:27-34` (`.verdict`, `.vt b{font:var(--f-h)}` = 24/28 at 653, `.score`) and `main.js:479`.
  - The panel says "Stop" in 24px over a full-tint red box, with "Risk 55/100" set against it. The host's own section titles are 16px, so the app shouts louder than Jira (see the live PAY-12 screenshot, where "Check" towers over "Linked work items").
  - "55/100" is false precision. It is three summed sub-scores (`main.js:521`), and the reader cannot act on the number.
  - Big word + number + tinted card is the dashboard stat-card template.
- **S3. Four alert styles for one concept.**
  - (a) The tinted verdict box, `index.html:29`.
  - (b) The outlined red box `.refused`, `:97-99`, which carries its own title "Stopped" (`main.js:619`).
  - (c) The outlined orange box `.guardmiss`, `:100-105`.
  - (d) A 3px red left stripe `.tryerr.perm`, `:108`. This is a craft-floor ban (a coloured `border-left` above 1px) and one of the Fountain tells.
  - In ADS all four are SectionMessage error or warning.
- **S4. Decorative 3D lighting.**
  - The halo is a soft glow sprite: `view3d.js:81-86` `ringTexture`, placed at `:484-489`, opacity 0.45/0.55.
  - The spheres are satin: `MeshStandardMaterial roughness .45`, `:328`, with hemi, key and rim lights at `:126-131`.
  - Grey "clearance fence" ellipses (`:367-377`) are never explained.
  - In `05_agent_midwave_560_dark.png` a red wireframe ball fills the centre mid-pulse; it reads as a sci-fi shockwave.
  - About 8 of the 21 nodes are unlabelled grey marbles floating at the edges. They carry no information and read as decoration. A glow behind the key node is a textbook tell.
- **S5. The copy repeats itself and leaks the engine** (full list in section 2b).
  - The lead sentence (`main.js:177`) restates bullets 1 and 2.
  - The bullet reads `reaches decision "Decision: retries max 3"`, which doubles the type.
  - Status line: "Walking the graph…" (`main.js:729`) and "Live · 21 nodes" (`:765`).
- **S6. Buttons and links in one row with no hierarchy logic.**
  - Primary "Approve for this agent", default "Ask Dewi Lestari", link "See what Jira does", link "Pause this agent" (`main.js:561-577`).
  - "Pause this agent" changes system state but is styled as a quiet link. "See what Jira does" gives no clue what it does; the explanation sits only in a hover `title`.
- **S7. The empty state says "Go" in a green banner.**
  - Where: `after_empty_340_w2.png`, with "Risk 0/100" above a second grey card saying nothing reaches anything guarded.
  - It celebrates an absence of data, and the two boxes stack as a card on a card.

### Activity page, "Ouch: agents" (1000 and 340 px). Score 28/40, Good

| # | Heuristic | Score | Key issue |
|---|---|---|---|
| 1 | Status | 3 | The summary line and Needs attention work. |
| 2 | Match | 2 | "lane", "Checked through MCP: Stop", "(tester profile)" and "clearance" are jargon. |
| 3 | Control | 3 | Pause and Resume, filters. |
| 4 | Consistency | 3 | Chips are uppercase while ADS lozenges are now sentence case. Headings use hard-coded px instead of tokens. |
| 5 | Error prevention | 3 | |
| 6 | Recognition | 3 | |
| 7 | Flexibility | 3 | Filters, CSV export. |
| 8 | Aesthetic | 2 | Colour-coded semibold "What happened" text in almost every row. The full date is repeated 13 times. |
| 9 | Recovery | 3 | |
| 10 | Help | 3 | Inline hints under every control. |
| **Total** | | **28/40** | **Good** |

Slop tells:
- **A1. Uppercase chips with a status colour on every row**, so every agent is green "ACTIVE".
  - Where: `activity/build/index.html:17-19` (`.chip`, `text-transform:uppercase`, `.chip.active` success colours) and `activity/src/main.js:109`.
  - This is the "status dot on every element" tell. The normal state should be quiet and only the exception coloured.
- **A2. Rainbow log.**
  - Where: `index.html:69-71`. `.stop`, `.warn`, `.collision` and `.pass` colour the "What happened" cell red, amber or green at weight 600. Ten of thirteen rows are coloured, so colour stops meaning anything.
- **A3. Machine-flavoured parenthetical links:** "(admin profile)", "(approver profile)", "(tester profile)" (`activity/src/main.js:80-82`). Jira would show the person's name with an avatar.
- **A4. A full timestamp on every row:** "16 Dec 2026, 15:59" (`td.when`, `:66`). A Jira log groups by day or shows relative time ("2 hours ago") with the full date in a tooltip.
- **A5. A sub-caption under every heading.** Each heading carries 12px grey explainer prose ("Agents seen in this period, and paused agents. Pause stops…"). That is the uniform rhythm of generated pages: heading, grey line, block, repeated. Two of them are needed (Scope, Apps). The rest restate the heading.

### Get started (640 px). Score 26/36 (72%), Good. Heuristic 7 is n/a on a one-shot setup page.

This is the most native screen: plain headings, one primary action, a numbered list, a muted footer.

Tells:
- **G1. Two primary buttons on one short page.** "Load demo data" and "Open PAY-12" are both `primary`. ADS allows one primary per view. After loading, Open PAY-12 should become the primary and Load should become default.
- **G2. A destructive option as a checkbox next to the primary button**, "Recreate (delete the demo work items and load them again)", at `admin/build/index.html:41`. The deletion is hidden in a parenthesis. Make it a separate subtle button, "Delete and reload demo data", with a confirm step.
- **G3. A success message as bare green text**: "Created PAY-1 to PAY-14." (`admin/src/main.js:49`). Use SectionMessage success, or a Jira flag.

### Detector (Assessment B, run after A)

- `impeccable detect` on the three `build/index.html` files: **0 findings**. The UI is JS-rendered, so static markup shows little.
- On the rendered harness pages (`index.html?case=demo`, dark, `activity.html`, `admin.html` at 700×900): only `body-text-viewport-edge` warnings, for `p.lead`, `#summary`, `#personHint` and `#scopeHint`. These are **false positives**: Jira wraps the Forge iframe in its own page gutter, as the live screenshot shows.
- The detector caught none of S1–S7. It does not model stamps, WebGL glow or copy redundancy, so the findings above come from the manual review.

---

## 2. Fixes, ordered by visible impact

### 2a. Visual and component fixes

1. **Delete the stamp (S1).**
   - Remove `.stamp` and its `@keyframes` from `index.html:66-67` and `:118`, `showStamp` and `clearStamp` from `main.js:265-275`, and the `onStop` hook.
   - Drop the stamp-avoidance branch in `view3d.js:561-566`.
   - The verdict already carries the message, and the red story path in the graph shows the outcome.
2. **Rebuild the verdict as an ADS SectionMessage (S2).**
   - Container: `background: var(--ds-background-danger)` for stop, `--ds-background-warning` for check, `--ds-background-success` for go; `border-radius: var(--ds-border-radius-100, 4px)` (ADS 2025 uses 4px, not 8); padding `var(--ds-space-200) var(--ds-space-200)` (16px); a 24px status icon on the left (`error`, `warning`, `check-circle` from `@atlaskit/icon`, in `--ds-icon-danger`, `--ds-icon-warning`, `--ds-icon-success`), with a 16px gap to the text.
   - Title: `font: var(--ds-font-heading-xsmall)` (14/20 at 653), **not** 24px. Text: "Ouch stopped this for AI agents", "Check before you change this", "Nothing at risk".
   - Remove "Risk 55/100" from the header. If a number must stay, put a single default-appearance `Lozenge` beside the title reading "High impact", "Medium impact" or "Low impact", and move the number into Details ("Impact score 55: graph 25.7 + incident path 12.3 + clearance 17").
   - Put actions inside the message as `SectionMessageAction`s (links in a row under the body), or keep the button row directly below. Do not have both.
3. **Collapse the four alert styles into SectionMessage (S3).**
   - `.refused` becomes SectionMessage error. Its title is not a repeat of "Stopped". Use "Jira blocked the move", which says what happened.
   - `.guardmiss` becomes SectionMessage warning, titled "The Ouch rule isn't on this workflow".
   - `.tryerr.perm` (`:108`) becomes SectionMessage error with no left stripe, or plain text in `--ds-text-subtle`.
   - Delete the `border-left: 3px` everywhere.
4. **Calm the 3D view (S4).** See section 3. In short: no halo sprite, matte flat-shaded nodes, unlabelled far nodes faded to near-invisible dots or removed, the clearance rings either labelled or removed, and the stage height capped at 240px (340 wide) or 280px (700 wide).
5. **Make the action row follow ADS hierarchy (S6).**
   - One primary: "Approve for this agent".
   - Default: "Ask Dewi to review".
   - Move "Pause this agent" into an overflow `•••` (DropdownMenu, subtle icon button), or render it as `appearance="warning"` only on the activity page. It is an admin action and does not belong in every issue panel.
   - Rename "See what Jira does" to "Try it as an agent" and keep it a link button.
   - Gap between buttons: `var(--ds-space-100)` (8px), not 6px (`.actions`, `index.html:84`).
6. **Fix the empty state (S7).** Drop the green "Go" box when nothing is reached. Show one SectionMessage information box, titled "Nothing guarded is linked to this work item", with the demo link as its action. No risk number.
7. **Activity chips become sentence-case Lozenges (A1).**
   - Remove `text-transform:uppercase` at `activity/build/index.html:17`.
   - Active uses the **default** (neutral) lozenge: `--ds-background-neutral`, `--ds-text`.
   - Paused uses **removed**: `--ds-background-danger`, `--ds-text-danger`.
   - Keep 11px/16px at 653 weight and 3px radius. Only the exception gets colour.
8. **De-rainbow the log (A2).**
   - The "What happened" cell becomes plain `--ds-text` at weight 400.
   - Prefix the outcome with a subtle lozenge: Stopped (removed), Approved (success), Check (moved/warning), Go (default). Lane released or opened gets no lozenge.
   - Change `index.html:69-71` accordingly. Drop weight 600 from `.warn`, `.collision` and `.pass`.
9. **Log rows (A3, A4).**
   - Time: day group headers ("Today", "Yesterday", "16 Dec"), with only "15:59" in the row. Or use relative time, with the full date in `title`.
   - Replace "(admin profile)" with the person's display name as a link, e.g. "Paused by Gary M.".
10. **Type tokens on the activity and admin pages.**
    - `h1` (`index.html:11`, 20px/600) becomes `font: var(--ds-font-heading-medium)` (20/24 at 653).
    - `h2` (`:12`) becomes `var(--ds-font-heading-small)` (16/20).
    - `h3` becomes `var(--ds-font-heading-xsmall)`.
    - Body (`:10`, 14px/1.45) becomes `var(--ds-font-body)` (14/20).
    - This matches the panel, which already uses the tokens.
11. **Cut the sub-captions (A5).** Keep the hints for Scope and for Apps and AI agents. Delete or shorten "What Ouch decided about AI agents on this site…" to "Only Jira admins see this page." Delete the Agents caption. The Pause button explains itself, and the "until you resume it" detail can go in its tooltip.
12. **Get started (G1–G3).** Keep one primary at a time, make Recreate a separate subtle "Delete and reload…" with a confirm step, and show success as a SectionMessage.

### 2b. Copy: every line that sounds generated, and its rewrite

| Where | Now | Problem | Rewrite |
|---|---|---|---|
| `main.js:273` stamp | Stopped | Duplicate costume | (delete) |
| `main.js:9` TITLE | Stop / Check / Go | A traffic-light word used as a heading, which is AI-template brevity | Ouch stopped AI agents here / Check before changing this / Nothing at risk |
| `main.js:479` | Risk 55/100 | False precision | (move to Details: "Impact score 55") |
| `main.js:177` lead | An AI agent changing this would reach the decision "retries max 3" 1 hop away and the path of past incident INC-212. | Restates bullets 1–2, and "1 hop away" is jargon | Drop the lead when there are bullets. If kept: "This touches a decision and a past outage." |
| Bullet (engine) | Outside clearance: reaches decision "Decision: retries max 3" (1 hop) | Doubled type, plus jargon | Linked directly to decision **retries max 3**, outside the agent's assigned work |
| Bullet | Same path as INC-212 March outage, 3 hops (100% of its path) | "100% of its path" is meaningless to users | Follows the same path as the **INC-212 March outage** |
| Bullet | Reaches 14 open customer tickets in 4 hops | "in 4 hops" | Can affect **14 open customer tickets** |
| `main.js:729` | Walking the graph… | Engine voice | Checking linked work… |
| `main.js:765` | Live · 21 nodes / Updated live · 21 nodes | Node count is noise | Updated just now (or nothing; drop the node count, move it to Details) |
| `main.js:561` | See what Jira does | Vague | Try it as an agent |
| `main.js:572` | Approve for this agent | OK | Keep. Optionally "Approve AI agent change". |
| `main.js:573` | Ask Dewi Lestari | Unclear what is asked (the person variant says "to review") | Ask Dewi to review |
| `main.js:619` | **Stopped** (refused title) | Third "Stop" word | Jira blocked the move |
| `main.js:598` | Jira let this move through: the Ouch rule isn't on this workflow yet. | Fine but long as a title | Title: "The Ouch rule isn't on this workflow". Body: "Jira let the move through." |
| `main.js:599` | You need permission to transition this work item to try an AI agent move. | "transition" is OK in Jira. The grammar is clunky. | You can't move this work item, so you can't try an agent move here. |
| `main.js:620` | An AI agent's move to X went through: Ouch did not stop it. | Repeats itself | Moved to X. Ouch allowed it. |
| `main.js:703` | Agent paused. It cannot move work items until an admin resumes it. | OK | Keep. |
| `main.js:709` | Approved. An AI agent can now move this item. | OK | Keep. |
| Details foot `main.js:521` | Score: graph 25.7 + incident path 12.3 + clearance 17 | Raw | Impact 55 = links 26 + past incident 12 + outside assigned work 17 |
| Details counts | 1 decision · 1 incident · 1 customer · 1 goal · 3 services · … · 1 agent | A wall of 9 counts | "Linked: 1 decision, 1 incident, 1 customer, 3 services, +5 more" |
| Empty `main.js:297-298` | Nothing linked to this work item reaches anything Ouch guards. | Double negative-ish | Nothing guarded is linked to this work item. |
| Activity h1 | Ouch: agents | Colon naming | AI agent activity |
| Activity sub | What Ouch decided about AI agents on this site. Only Jira admins can see this page. | Redundant first sentence | Only Jira admins see this page. |
| `activity.js:191` summary | Last 7 days: 3 agent checks, 3 stopped, 1 approved by a person, 1 lane collision. | "lane collision" | Last 7 days: 3 checks, 3 stopped, 1 approved, 1 overlap between agents. |
| Log | Checked through MCP: Stop / Checked through Rovo: Go | Protocol in the headline | Lozenge "Stopped" + "via MCP" in subtle text |
| Log | Stopped (simulated AI agent move, tried by a person) (tester profile) | Two parentheses | Test move by Gary M.: stopped |
| Log reason | A person approved it in the Ouch panel | Generic | Approved by Gary M. |
| `validator.js:129` | Ouch stopped this: PAY-12 → PAY-11 Decision: retries max 3. | OK as an audit line; the arrow chain is fine | Keep, but drop "Ouch stopped this:" in the log (the lozenge says it). |
| Log | Lane released / Lane opened on assignment | "Lane" is internal | Agent finished PAY-9 / Agent started on PAY-5 |
| Agents | Pause Rovo/MCP checks for this person | Long button | Pause checks (tooltip: "Only Rovo and MCP checks for this login") |
| Get started | Recreate (delete the demo work items and load them again) | Destructive meaning hidden in brackets | Separate button: "Delete and reload demo data" |

---

## 3. The 3D view: **restyle**, keep it, but not as the hero

Keep it, because it is the only thing that shows *why*: the story path from PAY-301 to the decision and the incident path is real understanding the bullets cannot give. It also differentiates the product.

As shipped, though, it reads as a "decorative 3D" tell:
- Glow sprite, satin spheres with rim light.
- Unlabelled marbles drifting at the edges.
- Ellipse rings with no legend.
- A wireframe shockwave mid-pulse.
- It takes most of the panel's height.

Restyle spec:
- **Height:** cap the stage at 240px (≤419px wide) and 280px (wider), down from about 430px at 700. The verdict and actions must sit above the fold in the Jira sidebar.
- **Nodes:** `MeshLambertMaterial` or flat `MeshBasicMaterial` in ADS tokens. Origin in `--ds-icon-brand`, target in `--ds-icon-danger` or `--ds-icon-warning`, reached labelled nodes in `--ds-icon`, unreached and unlabelled nodes in `--ds-border` at 0.35 opacity and 60% scale. Remove the rim light (`view3d.js:131`). Keep a single hemi light at about 1.0.
- **Halo:** delete the `ringTexture` sprite (`:81-86`, `:484-489`). Mark the target with a 2px token-coloured outline ring, a flat `RingGeometry` that faces the camera, or rely on the label's red text and the thick path.
- **Clearance fence (`:367-377`):** either label it ("assigned work") with a leader line or remove it. Unlabelled geometry is ornament.
- **Pulse:** keep one blue pulse of 600ms or less (`PULSE_MS = 1200` at `:22` is long for Operate; craft-floor wants 150–250ms for UI and one authored moment). No wireframe ball. Reduced motion stays as is, which is already correct.
- **Labels:** keep the HTML labels with leader lines; they are good. Use `--ds-font-body-small` at 12px, not 11/10.5px (`index.html:62`, `:119`).
- **Legend:** add one subtle line under the stage: "● this item ● what it reaches ━ path an agent would take". That turns a picture into a diagram.
- **Default:** keep the 2D SVG fallback as is. Consider making 2D the default at ≤419px; it already reads cleaner (`shots/2d_w340_demo.png`).

---

## 4. What NOT to change (already native)

- **Token plumbing in the panel** (`index.html:8-15`): `--ds-*` with correct fallbacks, ADS type tokens, space tokens, and dark mode via `data-color-mode`. This is the right foundation.
- **Focus rings:** `outline 2px var(--ds-border-focused)`, offset 2px, on buttons, stage and summary. The panel also has live regions and `aria-pressed` on the Person/AI agent toggle.
- **Button base** (`index.html:24`, `activity :48-52`): 32px min height, 3–4px radius, neutral default and brand-bold primary. This matches ADS Button.
- **The activity table structure:** 12px semibold subtle headers, 1px `--ds-border` row lines, right-aligned tabular numerals for Impact, the stacked layout under 640px, the filters row and Export CSV. It reads like a Jira admin DynamicTable.
- **Inline forms on Advanced settings:** labelled fields, `--ds-border-input`, 32px controls, one primary per form.
- **The guard-missing numbered steps:** concrete, ordered, with the real menu names. Keep the content; only move it into a SectionMessage.
- **The logo mark:** a simple, own, two-colour glyph. No sparkle, no gradient.
- **No gradients, emoji, purple, glassmorphism, or nested cards anywhere.** The UI avoids the most common tells already, so the remaining problem is concentrated in S1–S5.
- **The get-started page layout:** headings, numbered steps and muted footer. Only the button hierarchy and the Recreate checkbox need work.

---

## Priority issues (summary)

- **[P1] Stamp and hero-metric verdict (S1, S2).** These are the most visible "made by AI" moments, and they are louder than Jira itself. Commands: `$impeccable quieter`, `$impeccable distill`.
- **[P1] Glow and satin 3D dominating the panel (S4).** Command: `$impeccable quieter`.
- **[P1] Copy redundancy and engine jargon (S5, table 2b).** Command: `$impeccable clarify`.
- **[P2] Four alert styles and the 3px stripe (S3).** Command: `$impeccable polish`.
- **[P2] Coloured log and uppercase chips on the activity page (A1, A2).** Command: `$impeccable quieter`.

Personas:
- **Alex, a Jira power user:** "Stop" plus the stamp plus "Stopped" make three reads of one fact. The node count and the score add no value, and the score breakdown is hidden.
- **Sam, an accessibility user:** colour carries the meaning in the log (A2). Lozenge text fixes that. Labels at 10.5–11px are below a comfortable size in the 340 panel.

Questions for the user (the caller should relay them):
1. Should the verdict keep a numeric score at all? Options: remove it / move it to Details / show it as a High-Medium-Low lozenge.
2. 3D at 340px: restyled 3D / 2D by default with 3D on 700+ / 2D only.
3. Scope: P1s only (stamp, verdict, 3D calm-down, copy) / everything in section 2.

Run notes:
- Target: the panel, activity and admin builds.
- No ignore list.
- Assessment independence: degraded single-context, as banner.
- CLI detector: ran, 0 static findings and 10 rendered findings, all false positives.
- The harness server on 127.0.0.1:5191 was started by this audit and stopped (killed by PID, port confirmed closed).
- Snapshot persistence was skipped, because the brief asked only for this file.
- No app files were edited.
