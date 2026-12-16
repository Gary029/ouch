# Track 5: claims, incident story, brand and presentation check

Checked 17 Dec 2026 against film2/SCRIPT.md, film2/CLAIMS.md, README.md, docs/PITCH.md, docs/incident-case.md.
Quotes are verbatim and ≤15 words. "Unverified" = I could not open a primary page.

## 1. Real-world claims (re-opened today)

| Id | Where | Claim | Source re-opened 17 Dec | Status | Fix |
|---|---|---|---|---|---|
| C1 | Film L01, beat 1 | 12 June 2025, a Google Cloud service hits a blank field and crashes; on screen `10:49 PT`, `Service Control → crash loop` | status.cloud.google.com/incidents/ow5i3PPK96RduMcb1SsW: "This policy data contained unintended blank fields."; "causing the binaries to go into a crash loop"; mini report "Incident Start: 12 June, 2025 10:49" | **Holds** | None. Note: the page header says the incident "began at 2025-06-12 10:51". 10:49 is sourced to the mini report; keep it, or show the date only. |
| C2 | Film L02, beat 2 | Tasks restart together and pile onto one database (`Spanner table`) | same: "it created a herd effect on the underlying infrastructure … (i.e. that Spanner table)" | **Holds** | None |
| C3 | Film L03, quote card | "did not have the appropriate randomized exponential backoff" | same: "Service Control did not have the appropriate randomized exponential backoff implemented" | **Holds**, verbatim | None |
| C3b | (not said) | Duration | Page gives both 10:51–18:18 and "Duration: 3 hours" | Conflicting, correctly left out | Do not add a duration anywhere (film, README, Devpost) |
| C4 | Film L09, stat card; README; PITCH | 53% of organizations: AI agents exceeded their intended permissions, CSA, Apr 2026 | cloudsecurityalliance.org article, 16 Apr 2026: "53% of organizations have had AI agents exceed their intended permissions"; 445 IT/security professionals; commissioned by Zenity | **Holds** | **Fix (small):** card footer should read `Cloud Security Alliance for Zenity, Apr 2026`, matching README and PITCH (both say "for Zenity"). |
| P1 | README, PITCH opener | DataTalks.Club: agent ran `terraform destroy` with wrong state, removed production DB and snapshots, down about 24 h; "I over-relied on the AI agent to run Terraform commands" | aishippingblog.com post by Alexey Grigorev, 6 Mar 2026: DB deleted ~11 PM 26 Feb, back ~10 PM 27 Feb; quote present verbatim; AWS support later found a hidden snapshot | **Holds** | Wording fine. See §2: it is the wrong story to lead with if the film leads with Google. |
| P2 | README, PITCH | Atlassian April 2022: script "followed our standard peer-review process that focused on which endpoint was being called" | atlassian.com post-incident review: the sentence continues "… was being called and how." | **Holds** (mid-sentence quote) | **Fix (small):** end the quote with "and how" so the cut doesn't narrow Atlassian's meaning. |
| P3 | PITCH | Google SRE: "roughly 70% of outages are due to changes in a live system" | sre.google/sre-book/introduction: verbatim | **Holds** | None |
| P4 | PITCH | Salt Security: 49.8% confirmed or suspect an unintended/unauthorized agent action in the past year; 17.5% can stop one mid-action | campustechnology.com, 18 Nov 2026: "49.8% of respondents confirmed or suspected that an AI agent took an action…"; "Only 17.5% … could automatically stop an AI agent mid-action in a production environment" | **Holds** | Optional: add "in production" after "mid-action" to match the source. |
| R1–R4 | CLAIMS (not used) | Replit/SaaStr | Not re-opened (not in the film) | n/a | Keep out unless the cold open is swapped. |

## 2. One incident story (mismatch)

| Surface | Lead incident now |
|---|---|
| Film 2 cold open | Google Cloud Service Control, 12 Jun 2025 (no AI agent; restart herd, no backoff) |
| README "why" | DataTalks.Club, Feb 2026 (AI agent, `terraform destroy`) |
| PITCH / Devpost "Inspiration" | DataTalks.Club, Feb 2026 |
| incident-case.md recommendation | PocketOS, Apr 2026 (Cursor agent, 9 s deletion), partly secondary sources |
| winning-patterns.md §10 video plan | DataTalks.Club at 0:10 (superseded by film 2) |

**Pick: Google Cloud June 2025 as the one story.** Reasons: it is the only primary-source, official
post-mortem of the four (PocketOS has no formal post-mortem and conflicting backup reports; DataTalks is a
personal blog); its mechanism (no randomized backoff) is exactly the rule PAY-11 encodes, so film, demo data
and closing line are one thread; the film is the most-watched surface and is already locked around it.
The agent angle is carried by the CSA 53% stat (C4), which all three surfaces already share.

**Fix:** In README §"why" and PITCH "Inspiration", replace the DataTalks opener with a 2-sentence Google
Cloud paragraph (C1–C3 wording, same quote, same URL), then one bridge line: "Teams write rules after
outages like this. An AI agent working at 2 a.m. can't see them." Keep DataTalks as one supporting line
under the numbers ("an agent destroyed DataTalks.Club's production database, Feb 2026"), or drop it. Do not
cite PocketOS anywhere public (secondary sourcing). Update winning-patterns.md §10 note if it is reused.

## 3. Product and demo claims (from CLAIMS.md; not re-tested live by me)

| Id | Status | Fix |
|---|---|---|
| D1, D2 | Demo fiction, tagged `Reenacted on our Jira dev site` | **Fix:** make the PAY-11 description edit and PAY-12 retitle before capture (CAPTURES.md). |
| D3, D4, D6, D7, D8, D10, D13, D14, D15 | Holds per CLAIMS.md and tests | Re-check node keys/scores (43/55) on the new capture after retitle. |
| D5, D9 | Labels "Check" and "Approve for this agent" were uncommitted | **Fix:** commit and `forge deploy` before recording; confirm on screen. |
| D11 | Unverified: `ouchAgentVerdict = stop` JQL and the badge | **Fix:** run the JQL on the dev site and see PAY-12 returned before recording beat 16; never show `issue.property[ouch]…`. |
| D12 | Needs new MCP run with task PAY-12 and re-captured Rovo answer | **Fix:** record new MCP run (PAY-12 assigned to the caller) and Rovo after the retitle; both must say Stop 55 and name Budi, or change L25. |
| PITCH testing steps | Still say "warn", "Approve as a person", "Ouch agent activity" | **Fix:** rename to Check, "Approve for this agent", "Ouch: agents" (noted in RESEARCH-PLAN). |

## 4. Atlassian brand rules (names, logos, screenshots)

Sources: developer.atlassian.com/platform/marketplace/atlassian-brand-guidelines-for-marketplace-partners/
(last updated 18 Jul 2025, opened today); atlassian.com/legal/trademark (page body did not load for me:
unverified beyond search snippets).

| Question | Rule found | Ouch verdict |
|---|---|---|
| Product names in a third-party video | Nominative use is fine; casing must be right: "JIRA --> Jira", "ROVO --> Rovo". Must make clear "you are a third-party and not Atlassian itself." | **Yes.** Script spells Jira, Rovo, Teamwork Graph correctly. Add a disclaimer (below). |
| App name | Product name must not lead: "Atlassian app names shouldn't be at the beginning…"; needs a preposition other than "by"; no "app", "add-on", "plugin", "beta", "Atlassian" in the name. | **"Ouch for Jira" is allowed**; plain "Ouch" is fine. Never "Jira Ouch", "Ouch by Jira", "Ouch app". End card `Forge app for Jira` is a descriptor, not the name: fine. |
| Atlassian / Jira / Rovo logos | Partners "may use our logos in your marketing assets", official files only, unmodified, latest version; app/company logos "must not incorporate any elements of our brand"; don't use "the wordmark font", proprietary fonts or brand colors in your own marks. | **Brand-safe answer for the film: no Atlassian logos.** Logos are permitted only on partner terms, Ouch is not yet a listed partner, and the film doesn't need them: real UI already shows Jira. The Ouch logo must not use Atlassian shapes, the Atlassian blue gradient or Charlie Sans. |
| UI screenshots / screen recording | "show the most recent versions of our products in your screenshots, demo videos, etc." | **Yes.** Capture the live Cloud UI (current nav, light theme). Don't redraw or fake Jira UI in the diagram beats; the beat 18–19 diagram should use Ouch's own shapes, not Atlassian icons. |
| Endorsement | Avoid anything implying Atlassian built or endorses it. | `Codegeist 2026` on the end card is fine (factual). Don't say "official" or "Atlassian's". |

**Fix:** Add one line to the end card (small) and to the YouTube and Devpost descriptions: "Ouch is an
independent app, not made or endorsed by Atlassian. Jira and Rovo are trademarks of Atlassian." Also
keep: no Google logo (script already says so); "Claude Code" and "Google Cloud" are nominative text
mentions only.

## 5. Voice, music, fonts licences

| Asset | Terms found | Status | Fix |
|---|---|---|---|
| ElevenLabs (user's voice) | Help centre "Can I publish the content…": free-plan content must carry "elevenlabs.io" or "11.ai" in the title; "All paid plans include a commercial license, provided you're not using Beta Services." | **Holds only on a paid plan** | **Fix:** confirm the account is on a paid plan when generating (and not a beta model); if free, either put "elevenlabs.io" in the YouTube title or use Kokoro. Cloning the user's own voice is fine. |
| Kokoro-82M (local) | HF model card: "License: apache-2.0", weights usable "from production environments to personal projects". VOICES.md gives no separate voice licence; only ff_siwis (SIWIS, CC BY 4.0) and the Japanese voices (koniwa, CC BY 3.0) are flagged CC BY. G2P uses espeak-ng (GPLv3), which does not reach generated audio. | **Holds** for American/British English voices (e.g. af_heart grade A) | Use an English voice not flagged CC BY. Credit optional: "Voice: Kokoro-82M (Apache-2.0)". |
| Music / SFX | No music or SFX files exist yet in ouch-video/film or film2 (only fonts, img, vo, clips, stills). | **Open** | **Fix:** choose tracks/SFX only from a source whose licence allows YouTube and commercial use with no Content ID claims (or generate them); log title, source URL and licence in a credits note and the YouTube description before upload. Avoid any track you can't name a licence for. |
| TeX Gyre Heros | GUST Font License = LPPL 1.3c with a non-binding rename request for modified fonts. Rendering text into video is use, not font distribution. | **Holds**, no attribution needed | None |
| Devpost/sponsor rule on third-party material | Common Devpost rule text (e.g. Chainlink): video "must not include third party trademarks, or copyrighted music … unless the Entrant has permission". Codegeist 2026 rules page returned 403 (unverified). | Treat as applying | Covered by the logo and music fixes above. |

## 6. Devpost and YouTube norms

| Item | Finding | Recommendation |
|---|---|---|
| Length / host | Codegeist 2025: video under 5 min on YouTube or Vimeo (winning-patterns.md, secondary). 2026 page 403. | 2:44 is safe. YouTube. |
| Public vs unlisted | Devpost events generally accept public or unlisted; private fails (judges can't view). | **Public** (also helps any People's Choice and the Marketplace listing later); unlisted acceptable. Never private, no age gate, embedding allowed. Check from a logged-out browser. |
| AI-voice disclosure | YouTube asks for the "altered or synthetic" flag for realistic content that could mislead, e.g. a cloned voice of someone else. | Kokoro: not needed. ElevenLabs clone of the user's own voice narrating a demo: not misleading; optional. Put "Narration: AI voice (ElevenLabs/Kokoro)" in the description either way. The reenactment tag already covers the night scene. |
| Captions | Narration text exists in narration.json with times. | **Fix:** upload an SRT/VTT built from narration.json (caption spelling, e.g. "PAY-12", "MCP") as the English track; don't rely on auto-captions, which will mangle "Ouch", "Rovo", "PAY-12". |
| YouTube thumbnail | YouTube spec 1280x720, 16:9, ≤2 MB (well known; not re-opened). | Use the refusal frame ("Ouch stopped this: PAY-12 → PAY-11") with the Ouch name; no Atlassian logo. |
| Devpost gallery | Devpost-hosted events cite JPG/PNG/GIF, ≤5 MB, 3:2 best (Marina Hacks submission doc; no Devpost help page found: unverified). | Export gallery images at 1500x1000 (3:2), PNG, <5 MB; first image = the refusal. |
| Title | Must include "elevenlabs.io" only if on the free plan. | e.g. "Ouch for Jira: stop AI agents before they break a team's rule (Codegeist 2026)". |
