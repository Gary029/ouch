# Codegeist 2026: rules and judging (Track 1)

Seen 17 Dec 2026. The official page (codegeist2026.devpost.com/rules) returned 403 again to a direct fetch; web.archive.org cannot be fetched from this environment. No primary rules text was read. Every fact below comes from search snippets of the official page or from secondary mirrors (aggregator sites, other teams' notes on GitHub, a community thread). **Label: all unverified against primary text.** Agreement across sources is noted; treat single-source items as weaker.

Sources (all seen 17 Dec 2026):
- S1 search snippet of https://codegeist2026.devpost.com/rules (search-engine summary, not page text)
- S2 https://tierones.io/opportunities/codegeist-2026 (aggregator)
- S3 https://earnkit.com/programs/codegeist-2026 (aggregator)
- S4 https://potenue.com/2026/11/27/codegeist-2026-atlassian-hackathon/ (blog, 27 Nov 2026)
- S5 https://devgrantsdaily.com/items/2026-10-28-codegeist-2026/ (aggregator)
- S6 https://raw.githubusercontent.com/malperk/codegeist-2026/main/docs/HACKATHON-NOTES.md (another entrant's rules notes)
- S7 https://github.com/JannetEkka/DSProjects/issues/86 (another team's rules digest, 8 Nov and 7 Dec 2026)
- S8 https://community.developer.atlassian.com/t/codegeist-2026-two-installation-links-and-which-bitbucket-plan-do-judges-test-on/103715 (community thread, no staff reply)

## (a) Judging criteria and weights

| Item | Finding | Sources | Confidence |
|---|---|---|---|
| Two stages | Stage 1 pass/fail on theme and required APIs; Stage 2 scored | S1, S6, S7 | Medium (3 agree) |
| Stage 2 criteria | Technological Implementation, Design, Potential Impact, Innovation (S5 says "idea"), Presentation | S1, S3, S5, S6 | Medium-high (4 agree) |
| Weights | Equal, 20% each | S1, S3, S4, S5, S7 | Medium-high |
| Tie-break | Criterion by criterion in listed order, so Tech Implementation first | S6, S7 | Medium (2 entrant notes) |

Quotes: S3 "Judged equally on technological implementation, design, potential impact, innovation and presentation." S6 glosses the criteria (entrant's paraphrase, not rules text): Tech = "genuine, non-trivial, not a single hardcoded demo path"; Presentation = "video shows it working end to end; who it is for and why it matters".

Note: S1's search summary also mentioned a GitHub repo claiming only three Stage 2 criteria; no source read here shows that. Five criteria is the consistent reading.

## (b) Required submission items

| Item | Finding | Sources | Confidence |
|---|---|---|---|
| Video | Under 5 min, public on YouTube | S1–S7 | High (all agree) |
| 3-minute note | "Judges don't have to watch past 3 minutes" (S7); S2 "need not watch past three" | S2, S7 | Medium; land the story by 3:00 |
| Install link | Forge installation link plus full setup/testing instructions; must install on judge's own site and work as the video shows | S1, S3, S4, S6, S7 | High |
| Text fields | Description, how it meets the technology requirement, category, write-up per bonus prize | S4, S7 | Medium |
| Public repo | Conflict: S2 "the rules do not require a public open-source repository"; S3 "Needs a repo with recent commits" | S2, S3 | Low; keep the repo public anyway |
| Tech requirement | Forge app integrating at least one of Jira, Confluence, JSM, Bitbucket, Teamwork Graph, Rovo; S3 "a Forge manifest file and at least one Forge module" | S3, S6 | Medium |
| Screenshots / "built with" | Not mentioned in any source | none | Not found |
| Language | English | S7 | Low |

## (c) Bonus prizes and eligibility

All sources: four bonus categories, US$1,500 each, 6 winners per category.

| Bonus | Eligibility condition found | Sources | Confidence |
|---|---|---|---|
| Best Agents (Rovo) | Built with Rovo modules (`rovo:agent`, `rovo:skill`, `rovo:action`) | S6 | Low-medium |
| Best app with Atlassian MCP | `rovo:mcp` module; S7 adds "only one rovo:mcp module, with at most 50 tools" (platform limit, not a rule) | S6, S7 | Low-medium |
| Best Teamwork Graph integration | Uses Teamwork Graph; no further condition found | S2–S6 | Low |
| Best Marketplace published app | S7: "published, or submitted for listing (the review ticket link is enough)". No separate deadline found; the only date is the 22 Dec submission deadline | S7 only | **Low (single entrant note, unverified)** |

Marketplace trap (S7, S8): a Marketplace submission or a `licensing` manifest entry disables the installation link. S8 (community member, not staff): "A `licensing` entry in the manifest or a Marketplace submission kills the link." S7: judges would then need "a separate, unlisted copy". If we go for this bonus, keep a second app ID for the judge install link.

## (d) Category name

"Apps for Software Teams" (others: Apps for Business Teams, Apps for Specialized Industries). Sources S2, S3, S4, S6. Confidence: medium-high.

## (e) Category + several bonuses?

- S7: "One submission can win at most one category prize and one bonus prize." "We can enter several bonuses, but only one pays out."
- S2: "A project can win at most one grand prize and one bonus prize."
- S6: bonus is "one per submission, stackable with a grand prize".
- Three sources agree: max one category prize + one bonus. Entering several bonuses is fine; only one pays. Confidence: medium.

## (f) Judging period and second round

- Submission deadline: Tue 22 Dec 2026, 12:00 PT (S1, S5, S6, S7).
- Judging: 5 Jan 2027 13:00 PT to 3 Feb 2027 17:00 PT (S1 snippet gives times; S2, S4, S5, S6 give dates).
- Winners: on or around 15 Feb 2027 (S1, S3, S4, S5).
- Rounds: S1 snippet says judging "may happen in one or more rounds with one or more panels" at sponsor's discretion. No live demo round found. Confidence: medium (standard Devpost wording).

## (g) AI-generated content, teams, prior work

| Item | Finding | Sources | Confidence |
|---|---|---|---|
| AI-generated narration/assets | Not mentioned in any source read | none | **Not found** (check rules text by hand) |
| Teams | Individuals, teams (through one representative), organisations; above age of majority; Atlassian/Devpost employees, families, judges excluded | S2, S3, S4, S6 | Medium-high |
| Prior work | New and not published before 27 Oct 2026, or existing app rebuilt/updated on Forge after 27 Oct | S2, S3, S7 | Medium-high |
| Funding | Projects built with Atlassian/Devpost funding, contracts or commercial licences ineligible | S3 | Low |
| Multiple entries | Allowed if substantially different | S7 | Low |
| Swag | First 300 eligible submissions | S5, S6 | Medium |

## Routes tried

1. Direct fetch codegeist2026.devpost.com/rules: 403.
2. web.archive.org fetch: blocked in this environment; archive availability API via shell: blocked by the environment's permission check.
3. Web search (standard and extended): got official-page snippets plus mirrors S2–S5.
4. GitHub entrant notes: S6, S7 (useful, but second-hand).
5. Atlassian developer community: S8 only; no staff answer on install links or bonuses. Not tried within time box: Google cache, LinkedIn/X DevRel posts, Reddit.

## What to do with this

- Devpost headings: follow the five criteria in order, Tech Implementation first (tie-break).
- Film: main story done by 3:00, total under 5:00, public YouTube.
- Pick one bonus to lead with in the write-up; only one can pay out.
- Before submitting, a human with a browser should open the rules page and check: AI-content clause, Marketplace "published" definition, whether a public repo is required.

---

## VERIFIED 17 Dec 2026 from the official rules page (https://codegeist2026.devpost.com/rules, read in a browser)

- Submission period ends Tue 22 Dec 2026 12:00 pm PT (= 23 Dec 03:00 GMT+7). Judging 5 Jan – 3 Feb 2027; winners ~15 Feb 2027.
- Stage One: pass/fail — "reasonably fits the theme and reasonably applies the required APIs/SDKs".
- Stage Two, equally weighted, tie-break in this order:
  1. Technological Implementation — "genuine, working, non-trivial implementation when tested, not just a shallow wrapper or a single hardcoded demo path"
  2. Design — "a complete, coherent product experience — not just a technical proof of concept"
  3. Potential Impact — "a credible, specific case for solving a real problem for a real audience"
  4. Innovation/Idea — creative, novel, differs from existing concepts
  5. Presentation — video shows it "working end-to-end"; pitch says what problem, who it's for, why it matters; easy to follow.
- Category used: "Apps for Software Teams — Give dev teams the context to ship with confidence. Think smarter code reviews, deployment awareness, issue triage that actually understands what matters."
- Bonus eligibility (verbatim-ish): Best Agents = Forge app with rovo:agent / rovo:agentConnector / reusable rovo:skill + rovo:action; Best MCP = exposes tools via rovo:mcp, "can also be combined with open-source skill.md files"; Teamwork Graph = "connects data into the graph and/or consumes data from the Teamwork Graph API"; Marketplace = "published to the Marketplace or submitted for listing" with a listing or review-ticket link.
- "The same Submission can win up to one Grand Prize and one Bonus Prize."
- Video: under 5 min ("Judges are not required to watch beyond five minutes"), public on YouTube, shows the project functioning, "must not include third party trademarks, or copyrighted music or other material unless the Entrant has permission".
- Must: installation link (Forge distribute / start sharing), "Detailed instructions ... for all configuration steps", text description, explain how it meets the main technology requirement, pick category + bonus prizes with a write-up per bonus. English.
- Not in the rules: no public-repo requirement, no clause on AI-generated narration or assets.
