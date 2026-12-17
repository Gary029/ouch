# Ouch for Jira: privacy policy

Effective date: 17 December 2026

This policy covers the Ouch for Jira app ("Ouch"). Ouch is a Forge app for Jira Cloud. It is an independent app. Atlassian did not make it and does not endorse it.

Contact: open an issue at https://github.com/Gary029/ouch/issues

## Summary

- Ouch runs entirely on Atlassian's Forge platform. It has no servers of its own.
- Ouch stores its data in Atlassian-hosted Forge storage (Forge SQL), inside your Atlassian site's environment.
- Ouch sends no data outside Atlassian. It declares no external hosts, uses no analytics or tracking, and has no third-party processors.
- The developer of Ouch cannot see your data in normal operation. It stays in your site's Forge storage.
- When you uninstall Ouch, Atlassian deletes its stored data on the Forge storage schedule described below.

## What Ouch reads

Ouch reads Jira data through Atlassian's APIs to work out what a change to a work item reaches. In most cases it reads as the signed-in user, so it sees only what that user can see. The data it reads:

- Work items: key, summary, status, labels, links, parent and subtasks, assignee, reporter, creator, update time and change history. It also reads its own issue properties `ouch` and `ouchVerdict`.
- Users: Atlassian account ID, display name and account type (person or app). The account type tells Ouch whether a person or an AI agent is making a change.
- Projects, statuses and link types, to load the demo project and read the workflow.
- Teamwork Graph, if your org admin grants it: which work items a person was assigned to or updated in the last 30 days, and the names of their teams. This is read as the signed-in user, to suggest who should review a change.

Ouch keeps most of this only in memory while a check runs. The next section lists what it stores.

## What Ouch stores

All of it is stored in Forge SQL, a database that Atlassian hosts for each installation of Ouch.

| Table | What a row holds | Personal data in it |
|---|---|---|
| `verdicts` | One row per risk check: work item key, actor kind (person or agent), score, verdict, reasons, the account checked for, entry point (panel, Rovo, MCP, trigger), delegation chain, time. | Atlassian account IDs. The reasons text can include work item summaries. |
| `agent_verdicts` | The latest check for an AI agent on a work item, cached for the workflow rule: work item key, agent account ID, verdict, score, a one-line reason (work item keys only), the items the change reaches, the handoff sentence, a hash of the settings used, time. | Agent (app) account IDs. |
| `validator_decisions` | One row per decision by the workflow rule: work item key, target status, account making the move, allowed / blocked / overridden, verdict, score, message (work item keys only), who approved, who clicked "See what Jira does", how the mover was identified, time. | Atlassian account IDs. |
| `approvals` | A person's approval of an AI agent's work item: work item key, agent account ID, approver account ID, time, and who revoked it and when. | Atlassian account IDs. |
| `agent_pause_events` | Each pause and resume of an AI agent: agent account ID, action, admin account ID, time. | Atlassian account IDs. |
| `lanes`, `lane_events` | Which agent is working on which part of the work graph: work item key, agent account ID, the items reached, entry point, collisions with other items and agents, open, expiry and release times. | Atlassian account IDs. |
| `agent_changes` | The daily change budget: work item key, agent account ID, UTC day, services reached, count of high-risk items, time. | Atlassian account IDs. |
| `clearance_settings` | Agent rules per project or site-wide: reach, guard distance, protected item types, budgets, the hub-cap switch, who changed them and when. | The admin's account ID. |
| `app_accounts` | The admin's list of which app accounts are AI agents and which are not (for example Jira Automation), who set it and when. | Atlassian account IDs. |
| `reviewer_accounts` | A cached reviewer suggestion per work item, kept for one hour so the suggestion does not change between checks: work item key, a hash of what the change reaches, source (Jira or Teamwork Graph), the suggested person's account ID, time. Display names, team names and recent work are not stored: Ouch reads them again when it shows the suggestion. It replaces an earlier `reviewer_picks` table, which also held names; Ouch deletes that table when it updates. | The person's account ID. |
| `comment_keys` | One key per AI agent assignment (work item key, agent account ID, assignment), so the automatic comment is posted only once even if Jira delivers the event twice. | Atlassian account IDs. |
| `__migrations` | The names of database changes already applied. | None. |
| `privacy_runs` | One row per weekly closed-account check: day, start and end time, how many accounts were checked and how many were closed, status. | None. |

Ouch also writes some data into your Jira site itself. That data is stored by Jira, not by Ouch:

- Issue property `ouchVerdict` on checked work items: verdict, score, agent verdict and score, whether the change is outside the agent's clearance, decision (approved or paused), and time checked. It holds no names. It makes JQL such as `ouchAgentVerdict = stop` work.
- Label `ouch-approved`, added or removed when a person clicks **Approve for this agent** or **Undo approval**. It only mirrors the approval record.
- Comments. When a work item is assigned to an AI agent and the check is not a pass, Ouch posts one automatic comment. It holds counts only, with no keys, names or paths. **Ask … to review** posts a comment as the signed-in person that @mentions the suggested reviewer.
- Demo data, only if an admin clicks **Load demo data**. This is a project `PAY` named "Payments (Ouch demo)" with 14 fictional work items, links, labels (`ouch-demo`, `ouch-type-*`), issue properties `ouch`, and project properties `ouch-demo` and `ouch-demo-complete`.

Ouch does not store email addresses, passwords, API tokens, payment details, IP addresses or browsing data.

## Who can see stored data

- **Ouch: agents** shows the audit trail and settings. Only Jira administrators can open it, and Ouch checks that on every request.
- The issue panel shows checks and approvals for the work item that is open. It shows them only to people who can open that work item.
- The workflow rule's refusal message shows work item keys only.
- Realtime messages between Ouch and open panels carry no Jira data. They only tell the panel to check again.

## Where data is stored

Forge SQL is Atlassian-hosted storage that supports data residency. If your Jira site is pinned to a region, Ouch's stored data is pinned to the same region, and it moves if Atlassian moves your site's data. Atlassian says Forge storage is encrypted at rest (AES-256). See Atlassian's Forge data residency and Forge security pages.

## No sharing, no egress

- Ouch makes no network calls outside Atlassian. Its manifest declares no external hosts and no remote back end.
- Ouch does not sell, rent or share data with anyone.
- Ouch uses no AI model of its own. Its verdicts come from fixed rules.
- If you chat with the Ouch Rovo agent, Atlassian Rovo processes that conversation under your agreement with Atlassian.
- If a site admin enables external MCP exposure for Ouch, the MCP client you connect (for example an AI coding tool) receives Ouch's answers. You choose and control that client.

## Logs

Forge keeps the app's function logs, and Atlassian controls how long they are kept. Ouch logs errors and the workflow rule's decisions. These logs can contain work item keys, Atlassian account IDs and short error text from Jira. Ouch does not log names, email addresses or work item content on purpose. The developer of Ouch can read these logs in the Atlassian developer console to fix problems.

## Retention and deletion

- **While Ouch is installed:** stored rows are kept so that admins can review the audit trail. Ouch does not delete old rows by age, but it erases the rows of closed Atlassian accounts every week (see "Closed accounts"). The activity page shows up to 90 days. Reviewer suggestions are ignored after a short time but stay in the table.
- **Deleting individual records:** admins can delete per-project settings and app account entries on **Ouch: agents**. An approval that is undone is marked revoked, not deleted, so the audit trail stays complete.
- **Uninstalling:** when Ouch is uninstalled, Atlassian soft-deletes all of its Forge-hosted data. Atlassian keeps it for 28 days so that the installation can be recovered, then deletes it permanently. If your site is deleted, the app data is deleted with it.
- **Data in Jira:** comments, labels, issue properties and the demo project are part of your Jira site. Uninstalling does not remove them. A Jira admin can delete them. To remove the demo data, delete the `PAY` project.
- **Closed Atlassian accounts:** erased every week. See "Closed accounts" below.

## Your rights

Ouch stores data on behalf of the organisation that installed it. For access, correction or deletion of personal data, contact your Jira site administrator first. You can also open an issue at https://github.com/Gary029/ouch/issues. We will help the administrator find and remove the records.

## Closed accounts

Ouch declares that it stores personal data: Atlassian account IDs, and work item titles inside the stored reasons of a check. Once a week Ouch sends the account IDs it holds to Atlassian's personal data reporting service, which says which of those accounts have been closed. The check runs inside Atlassian's platform; nothing leaves it.

For every closed account, Ouch:

- deletes the records about that account: its risk checks, its cached verdicts, the workflow rule's decisions on its moves, pauses of it, its lanes and lane history, its daily budget rows, approvals given for it, its entry in the admin's app account list, reviewer suggestions of it, its comment keys, and checks delegated through it;
- removes it from records about other people or agents, where it was only the person who acted. The approver, the person who revoked an approval, paused an agent, changed a setting or tried a simulated move is cleared. An approval it gave still counts, but it is shown as given by a closed account;
- replaces the stored reasons of other checks that quoted its display name (a collision with its lane) with a fixed sentence.

Ouch stores no names, email addresses or avatars, so when the service says an account's profile has changed there is nothing to update. If a weekly check fails part way, the next one finishes the job.

## Children

Ouch is a business tool for Jira Cloud and is not meant for children.

## Changes to this policy

We will post changes on this page and update the effective date. If a change affects what Ouch stores or where, we will also say so in the app's release notes.

## Contact

https://github.com/Gary029/ouch/issues
