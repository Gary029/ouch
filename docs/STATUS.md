# Ouch build status

Deadline: 23 Dec 2026 03:00 GMT+7 (22 Dec 12:00 PT). Updated 17 Dec 2026.

## Current state

- **App:** version 6.7.0 deployed to development, eligible for Runs on Atlassian. Features frozen.
- **Demo:** Load demo data creates PAY (15 work items) and adds the Ouch rule to the PAY workflow automatically (the three manual steps remain as a fallback). PAY-12 "Raise payment retries to 10" is linked to the team decision PAY-11 "retries max 3" (written after INC-212). The typo item PAY-15 goes straight through.
- **Panel wording:** *Worth a second look* (person), *Needs a person's OK first* (agent), *Try it as an agent*, *Approve for &lt;agent&gt;*. Approvals are honoured by the validator, Rovo and MCP alike (`decision.mayProceed`).
- **Admin and leads:** Ouch: agents page (activity, pause, observe-only), JQL `ouchAgentVerdict = "stop"`, `ouchVerdict = "check"`, `ouchScore > 40`, issue badge.
- **Tests:** 368 unit tests pass (`npm test`, re-run 17 Dec); 591 panel UI checks and 204 negative UI checks.
- **Evidence:** [stop-rate.md](stop-rate.md) (41 of 100 in-task holds in replay, 47 of 100 on MariaDB, 120 of 120 out-of-task), [replay-results.md](replay-results.md) (AUC 0.553), [realworld-results.md](realworld-results.md).
- **Docs:** README (judge-first, short), [DEVPOST.md](DEVPOST.md) (every field), [PITCH.md](PITCH.md). The film script is `C:\Users\marve\ouch-video\film2\SCRIPT.md`; [VIDEO-SCRIPT.md](VIDEO-SCRIPT.md) points to it.

## Remaining steps

- [ ] Commit the working tree (docs and any open app changes) and push, once the user says so.
- [ ] Live checks on the dev or demo site, after the final deploy: Try it as an agent on PAY-12 (held) and PAY-15 (goes through); approval then the move goes through; Rovo chat answer before and after approval; MCP from Claude Code; Teamwork Graph reviewer line; `ouchAgentVerdict = "stop"` returns PAY-12.
- [ ] A real agent on its own account is held by the validator (record `accountType` in the logs). If it can't be shown, keep the video's tag "Ouch's own app account, moving as an agent".
- [ ] Rehearse the README's 5-minute path on a brand-new Forge demo site (`forge site provision`, install from the distribution link).
- [x] Render and upload the film (https://youtu.be/7HfCtNiPPtY) (public YouTube, captions from narration.json); replace `VIDEO_URL_TODO` in README, PITCH and DEVPOST.
- [x] Distribution install link for judges; replace `INSTALL_LINK_TODO`.
- [ ] Replace `docs/img/panel.png` and capture the 6 gallery images ([DEVPOST.md](DEVPOST.md#gallery-plan-6-images-1500--1000-png-under-5-mb-light-theme-demo-data-only)).
- [ ] Marketplace: submit the listing copy under a separate app ID ([marketplace/STEPS-FOR-USER.md](marketplace/STEPS-FOR-USER.md)); fill `MARKETPLACE_LINK_TODO` or drop that bonus.
- [ ] Paste [DEVPOST.md](DEVPOST.md) into Devpost, click every link from a logged-out browser, submit with a buffer before the deadline.
