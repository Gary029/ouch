# Ouch for Jira: support

Ouch for Jira is a free Forge app maintained by a small independent team. Support is best effort. The targets below are what we aim for. They are not a contractual SLA.

## How to get help

- **Email:** SUPPORT_EMAIL_TODO (a shared support inbox, not a personal address)
- **Bugs and feature requests:** https://github.com/Gary029/ouch/issues. Do not post security problems or customer data there.
- **Documentation:** https://github.com/Gary029/ouch#readme

Include the following in your report:

1. Your Jira Cloud site URL (`your-site.atlassian.net`).
2. What you did, what you expected and what happened. Add the work item key if one is involved, for example PAY-12.
3. The exact text of any error, such as the workflow rule's refusal message.
4. The time it happened and your time zone.

Do not send passwords, API tokens or exports of customer data.

## Response targets

Support hours: Monday to Friday, 09:00 to 17:00, Western Indonesia Time (WIB, UTC+7). Public holidays in Indonesia are excluded. <!-- TODO: confirm hours and time zone with the account owner. -->

| Severity | Example | First response | Updates |
|---|---|---|---|
| Critical | The workflow rule blocks people's own transitions, or blocks every transition. A security issue. | 1 business day | Daily until fixed or a workaround is given |
| High | The panel, the Rovo agent or the agents page does not load for everyone on the site | 2 business days | Every 2 business days |
| Normal | One feature misbehaves, a wrong verdict, a documentation error | 3 business days | When there is news |
| Question | How do I…? | 3 business days | — |

**Quick fix if the rule blocks work you need to move:** a Jira admin can remove the rule **Ouch: stop unsafe agent changes** from the workflow transition. People's own transitions are never blocked by Ouch. An AI agent's held change can be let through with **Approve for this agent** in the Ouch panel.

## Reporting a security issue

Email SUPPORT_EMAIL_TODO with the subject line starting "SECURITY". <!-- Optional: use a separate SECURITY_EMAIL_TODO. -->

- We acknowledge it within 1 business day.
- We give a first assessment within 3 business days.
- We aim to fix critical and high issues within the timeframes in Atlassian's Marketplace security bug fix policy. We tell affected customers when a fix ships.
- Please do not disclose the issue publicly until we have released a fix, or until 90 days have passed, whichever comes first.
- Security issues can also be reported through Atlassian's Marketplace security program. Atlassian forwards reports about Marketplace apps to the partner.

Test only on your own Jira site. Do not access other customers' data, and do not run denial-of-service tests.

## What we support

- Jira Cloud (company-managed and team-managed projects), current version of Ouch only.
- Ouch does not support Jira Data Center or Server.
- Rovo and the MCP server depend on your Atlassian plan and on admin settings. Teamwork Graph is an Atlassian Preview feature.

## Data and privacy

See the privacy policy: PRIVACY_URL_TODO (source: `docs/marketplace/PRIVACY.md`).
