# Ouch for Jira: one-page pitch

**AI agents can do ordinary work on their own. Ouch stops them when a change touches something your team protects, and shows exactly why.**

Video https://youtu.be/7HfCtNiPPtY · Install [install link](https://developer.atlassian.com/console/install/66484f8c-7ce8-42ad-945a-13ac07de1eed?signature=AYABeJG1BWb6zQ6lijKAnrb3rNoAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBZKtG%2FCJK8trXBYcpyvcONgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDOQe89SFd2J4OYdrcwIBEIA7zBpL52Vpt%2FY%2FOp%2BQ0jBvNtoY0iBHvJ5raCR5jJQCcC1h%2BrnzSUAJe88luadOhrBiXrdL2XszK%2FapRGEAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgEwWCVaDMiTzA4BTExzP2dCAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMIEn61o6hGU6b%2BV72AgEQgDugyetk9vv0Kcp6jPD%2FzlzmpjVPg6iis1VjA5l0hFIdn89hpfJYeWMucOiWDkkVScj%2FXazOSrCSl4OZqQAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAdZELzKlCuPUzaHU5Jy2UXcAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAwdMg1rTragh0IIM3YCARCAOyCIAwIBhMoDajV2bX%2Bejqvxwa5JxHRqzX5nenwMsrkB48nTmZ3k0V0YQe44JtGxHN6zRxUx7ahbyK%2FzAgAAAAAMAAAQAAAAAAAAAAAAAAAAANdAjRtrs0vc2Uy%2BDnc82bL%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLKuNDd%2FAJg1NAGmw1crPrlFxZvlLRUY6zQGLrAvvV7Ezfy8HIwFWsaejImBMUkOD%2B%2FhRcL5D0yP9NI0T%2FQpS0SKKE%3D&product=jira) · Code https://github.com/Gary029/ouch · Devpost fields: [DEVPOST.md](DEVPOST.md)

## The problem

On 12 June 2025 a Google Cloud service hit policy data with blank fields and crashed; its tasks restarted together and piled onto one Spanner table. Google's report says it "did not have the appropriate randomized exponential backoff" ([report](https://status.cloud.google.com/incidents/ow5i3PPK96RduMcb1SsW)). Teams write decisions after outages like that into Jira ("retries max 3"). An AI agent picking up a ticket at 2 a.m. can't see them, and 53% of organisations say agents have exceeded their intended permissions ([CSA for Zenity, Apr 2026](https://cloudsecurityalliance.org/articles/more-than-half-of-organizations-experience-ai-agent-scope-violations-cloud-security-alliance-study-finds)).

Today's choices are no guard, or a person approving every agent move until nobody reads the requests.

## What Ouch does

- An agent picks up PAY-12 "Raise payment retries to 10". It is linked to the team decision PAY-11 "retries max 3".
- The same agent's typo fix (PAY-15) just goes. Nothing important is linked.
- Its PAY-12 move is held by Jira itself: "Ouch held this move: PAY-12 is linked to a team decision (PAY-11) that's outside the agent's work."
- Ouch names who should review, picked from Teamwork Graph (Gary M in the film). He clicks *Approve for &lt;agent&gt;*; the move goes through with their name on it. People are never blocked.
- The Ouch Rovo agent and Claude Code over MCP get the same answer. Leads filter with `ouchAgentVerdict = "stop"`; admins see every hold on **Ouch: agents**, can pause an agent, and can start in observe-only mode.

## Why it's different

Ouch decides from the links your team already made in Jira, not from a model and not from the code. It holds an agent only when its change is linked to a team decision, past incident, customers or goal near its work, and it names that link by key. One deterministic check runs in five places: panel, workflow rule, assignment trigger, Rovo agent, MCP server.

| | Agent approvals per 100 in-task changes | Says why |
|---|---|---|
| No guard | 0 | No |
| Approve every move | 100 | No |
| **Ouch** | **41** (replay), **47** (real Jira, MariaDB) | **Yes** |

## Honest numbers

- Ouch held every one of them: 120 of 120 agent changes outside their task (replay, tuning seeds and 40 new seeds).
- About half of in-task changes still need a person. It's a policy, not a predictor: the risk score's AUC is 0.553 (coin flip 0.500).
- 368 unit tests, 591 panel UI checks, 204 negative UI checks. Version 6.7.0, eligible for Runs on Atlassian.

## The question every security judge asks

*"Claude Code uses my login. Does Ouch stop it?"* Not at the workflow: Jira sees a person, and people are never blocked. Ouch enforces for agents on their own account. On a person's login it checks every MCP call as an agent and the skill tells the agent to stop; that is advice, and we say so.

## Built on

Forge: workflow validator, issue panel (three.js; the agent view plays a 3D shockwave that stops at the team decision with a red ripple), entity property with JQL, issue badge, two admin pages, Rovo agent, skill and actions, `rovo:mcp`, trigger and queue, Forge SQL, Realtime, Teamwork Graph. No egress.

## Next

Bitbucket merge check (a second app verifying a signed Ouch ticket; blocking needs Bitbucket Premium), observe-only pilots with real teams, Teamwork Graph development artifacts.

Ouch is an independent app, not made or endorsed by Atlassian. Jira and Rovo are trademarks of Atlassian.
