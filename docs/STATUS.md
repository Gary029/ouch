# Ouch build status

Deadline: 23 Dec 2026 03:00 GMT+7 (22 Dec 12:00 PT). Updated 16 Dec 2026.

## Done

- Engine v2: typed, directed walk; incident paths anchored on the change; agent clearance. Hub cap (v3) evaluated, shipped as a per-project setting, off by default.
- Forge app: issue panel (3D, 2D fallback), Rovo agent and skill, MCP server (always checked as an agent), assignment trigger, workflow validator that refuses an agent's transition, demo data page, agent activity page with pause and clearance settings.
- Clearance anchored on real Jira assignments; `taskKey` counts only if assigned to the caller.
- Approval by a person in the panel, recorded with who, when and which agent (security fix in progress; docs written to the new behaviour).
- Multi-agent: collision radar with lanes, daily blast budget, delegation that only narrows, handoff.
- Directional links (Blocks, depends on, Problem/Incident); Teamwork Graph handoff behind a 2 s Jira fallback.
- Evidence: synthetic replay (40 fresh seeds) and the MariaDB real-Jira study, negatives included.
- Tests: 175 Node tests pass (`npm test`); browser suite 307 panel checks plus 17 activity-page checks.
- Docs: README, PITCH, VIDEO-SCRIPT rewritten for the current app.

## Left

- [ ] Confirm the exact refusal, comment and approval strings after the security fix lands; update README, PITCH and VIDEO-SCRIPT where marked.
- [ ] Deploy, upgrade the install, have an org admin grant the Teamwork Graph scopes, re-run `forge eligibility` (RUNS_ON_ATLASSIAN_RECHECK in README and PITCH).
- [ ] Live checks: a Rovo agent's own transition is refused by the validator; Rovo chat; MCP from Claude Code; Teamwork Graph handoff.
- [ ] Replace docs/img/panel.png with a current screenshot.
- [ ] Record the video (docs/VIDEO-SCRIPT.md), upload, replace VIDEO_URL_TODO.
- [ ] Distribution install link for judges, replace INSTALL_LINK_TODO.
- [ ] Devpost submission from docs/PITCH.md, with the testing instructions.
