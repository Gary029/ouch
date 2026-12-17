# Ouch for Jira: steps only the account owner can do

These steps need your Atlassian account, legal identity, or acceptance of terms. The assistant cannot do them for you. Times are estimates. Steps 1 and 2 are the long pole, so start them first.

Some URLs are marked **(check)**. They come from Atlassian docs as of December 2026, but the exact path was not opened. If one fails, navigate from the parent page.

## Status (17 Dec 2026)

- **Submitted for approval 17 Dec 2026:** Marketplace app 782500415 "Ouch for Jira" (vendor GM, app key io.github.gary029.ouch, Free, version 2.0.0, build 2000000) is pending Atlassian approval. Manage: https://marketplace.atlassian.com/manage/apps/782500415/versions . The GM developer space was published (this created the GM partner profile; the hand-made ITTU profile is unused). Watch email for the Partner Verification ticket. The Privacy & Security tab is locked while pending; answers are in SECURITY-ANSWERS.md for when the reviewer asks.

- Done: the listing copy lives in `C:\Users\marve\ouch-listing` (a clone of this repo; only `forge/manifest.yml` differs). It is registered as **Ouch for Jira**, app ID `918b64c6-bc46-476d-a2f5-20eb8a759845`, in the GM developer space, and version 2.0.0 is deployed to production (eligible for Runs on Atlassian). The judge app `66484f8c…` is untouched.
- Done: the code fixes below (personal data, confused deputy, logging) were made earlier and are in this repo.
- Next for you: step 1 (partner profile) and step 2 (verification). The partner profile is created on marketplace.atlassian.com: sign in > profile menu > create or join a partner (vendor), or by publishing the GM developer space in the developer console (permanent).
- To update the listing copy later: `git pull` in `ouch-listing`, keep its manifest app ID, `npm run build`, `forge deploy -e production`.

1. **Create the Marketplace partner profile** (about 15 min)
   - URL: sign in at https://marketplace.atlassian.com/ > profile menu > create a partner (vendor) profile; guide: https://developer.atlassian.com/platform/marketplace/onboarding-hub/plan/register-as-an-atlassian-marketplace-partner/
   - Use a **generic support email** (for example a support@ alias), not a personal one. Put it into `SUPPORT_EMAIL_TODO` in PRIVACY.md, SUPPORT.md and LISTING.md.
   - Add support hours and the response target from SUPPORT.md.
   - Accept the **Atlassian Marketplace Partner Agreement** when prompted: https://www.atlassian.com/licensing/marketplace/publisheragreement. Only you can accept it.

2. **Start Partner Verification** (about 20 min of your time; Atlassian's turnaround is not published)
   - Policy: https://developer.atlassian.com/platform/marketplace/partner-due-diligence/
   - Raise the verification ticket from the partner portal or the ECOHELP service desk: https://ecosystem.atlassian.net/servicedesk/customer/portal/14 **(check)**
   - It involves an identity form, a Stripe Identity check (ID document and selfie, done by you), and a business check.
   - Required for every new app since 2 Jun 2025. Reviews stall without it.

3. **Register the separate listing app ID** (about 10 min)
   - Never list the judge app (`66484f8c…`): once an app is listed, its developer-console install link stops working.
   - In a copy of `forge/`, run `forge login` (with your API token, typed by you), then `forge register "Ouch for Jira"`. Accept the Forge terms when the CLI asks. Only you can accept them.
   - Then: `forge deploy -e production`, `forge install -e production --site <test-site> --product jira`, and `forge eligibility -e production`.
   - The assistant can prepare the copy directory and run deploy and eligibility once you are logged in and have accepted the terms.

4. **Developer console: enable sharing and link the app to the partner** (about 10 min)
   - URL: https://developer.atlassian.com/console/myapps/
   - Open the new app > Distribution > enable sharing, and fill in the vendor, privacy and support URLs.
   - Publish the developer space if asked. Set "Personal data" to match SECURITY-ANSWERS.md §7.

5. **Host the privacy and support pages publicly** (about 10 min)
   - Option A, fastest: push `docs/marketplace/` and use the GitHub blob URLs, for example https://github.com/Gary029/ouch/blob/main/docs/marketplace/PRIVACY.md
   - Option B, cleaner: enable GitHub Pages at https://github.com/Gary029/ouch/settings/pages (branch `main`, folder `/docs`). The page is then at https://gary029.github.io/ouch/marketplace/PRIVACY
   - Pushing and enabling Pages publishes content, so you need to approve it. The assistant can do it once you say yes.
   - Then replace `PRIVACY_URL_TODO` and `SUPPORT_URL_TODO` in LISTING.md and SUPPORT.md.

6. **Prepare the reviewer test site** (about 30 min)
   - Use a free Jira Cloud site: https://www.atlassian.com/try/cloud/signup?bundle=jira-software **(check)**
   - Install the listing copy, click **Load demo data**, and add the validator (LISTING.md, reviewer step 2).
   - Create a reviewer account and make it a Jira admin.
   - Creating the site and the account is yours to do. Give the reviewer's password only in the private reviewer field or ticket, never in the repo.

7. **Decide pricing** (about 5 min)
   - LISTING.md recommends **Free during beta**. A paid listing also needs payment and tax details on the partner profile.

8. **Fill in and submit the listing** (about 60–90 min)
   - URL: partner portal > Create new app listing > select the Forge app from step 3: https://marketplace.atlassian.com/manage/apps/create **(check)**
   - Paste from LISTING.md. Upload the screenshots described in SCREENSHOTS.md, plus the logo and banner.
   - Complete the **Privacy & Security** tab from SECURITY-ANSWERS.md. Submit it; do not leave it in draft.
   - Choose Atlassian's standard End User Terms. Accepting them is yours to do.
   - Click **Submit**.
   - Turn on status notifications and watch the ECOHELP ticket. Answer reviewer questions the same day.

9. **Devpost wording** (about 2 min)
   - Write "Marketplace listing submitted <date>, in review" only if step 8 is done. Never write "published".

Total of your own time: about 3–4 h. Atlassian's review: 5–15 business days after verification. An approved listing before the Codegeist deadline (22 Dec 12:00 PT) is very unlikely; see `docs/research/marketplace-feasibility.md`.

## Before you submit: fixes the assistant can make once you approve

These are code changes in `forge/src`. They were not made in this pass.

1. **Personal data:** stop storing display names and team names in `reviewer_picks`. Optionally add weekly personal data reporting with the scope `report:personal-data`. See SECURITY-ANSWERS.md §7. This is the likeliest rejection reason.
2. **Confused deputy:** check `TRANSITION_ISSUES` as the user before "See what Jira does" moves the item as the app (SECURITY-ANSWERS.md §9).
3. **Logging:** stop logging Jira error bodies in `index.js` line 70. Log the status and `errorMessages` only.
4. **Scopes:** test whether `manage:jira-project` and `storage:app` are needed, and drop any that are not.
5. **Retention:** add a scheduled prune of audit rows older than 180 days, and an optional "Delete all Ouch data" button for admins.

## What the assistant can do after your approval

- Prepare the listing copy directory, deploy it, and run `forge eligibility` (after your `forge login` and `forge register`).
- Make code fixes 1–5 above, with tests, and update PRIVACY.md and SECURITY-ANSWERS.md to match.
- Push `docs/marketplace/` and enable GitHub Pages (needs your yes, because it publishes content).
- Capture the screenshots on the test site in the browser, once you are signed in.
- Draft answers to reviewer questions on the ECOHELP ticket, for you to send.
