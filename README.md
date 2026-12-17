![Ouch](docs/img/banner.png)

# Ouch for Jira

**AI agents can do ordinary work on their own. Ouch stops them when a change touches something your team protects, and shows exactly why.**

[![Watch the video (3:27)](https://img.youtube.com/vi/7HfCtNiPPtY/maxresdefault.jpg)](https://youtu.be/7HfCtNiPPtY)

- Video (3:27): https://youtu.be/7HfCtNiPPtY
- Install on your Jira Cloud site: [the install link](https://developer.atlassian.com/console/install/66484f8c-7ce8-42ad-945a-13ac07de1eed?signature=AYABeJG1BWb6zQ6lijKAnrb3rNoAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBZKtG%2FCJK8trXBYcpyvcONgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDOQe89SFd2J4OYdrcwIBEIA7zBpL52Vpt%2FY%2FOp%2BQ0jBvNtoY0iBHvJ5raCR5jJQCcC1h%2BrnzSUAJe88luadOhrBiXrdL2XszK%2FapRGEAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgEwWCVaDMiTzA4BTExzP2dCAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMIEn61o6hGU6b%2BV72AgEQgDugyetk9vv0Kcp6jPD%2FzlzmpjVPg6iis1VjA5l0hFIdn89hpfJYeWMucOiWDkkVScj%2FXazOSrCSl4OZqQAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAdZELzKlCuPUzaHU5Jy2UXcAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAwdMg1rTragh0IIM3YCARCAOyCIAwIBhMoDajV2bX%2Bejqvxwa5JxHRqzX5nenwMsrkB48nTmZ3k0V0YQe44JtGxHN6zRxUx7ahbyK%2FzAgAAAAAMAAAQAAAAAAAAAAAAAAAAANdAjRtrs0vc2Uy%2BDnc82bL%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLKuNDd%2FAJg1NAGmw1crPrlFxZvlLRUY6zQGLrAvvV7Ezfy8HIwFWsaejImBMUkOD%2B%2FhRcL5D0yP9NI0T%2FQpS0SKKE%3D&product=jira)
- Atlassian Marketplace: submitted for listing on 17 Dec 2026, in review: https://marketplace.atlassian.com/apps/782500415 (the page goes live once Atlassian approves it).
- Codegeist 2026, Apps for Software Teams. Forge app with a Rovo agent, an MCP server and Teamwork Graph. Runs on Atlassian.
- Technical detail and judge FAQ: [docs/DEVPOST.md](docs/DEVPOST.md)

## Why

On 12 June 2025 a Google Cloud service hit policy data with blank fields and crashed. Its tasks restarted together and piled onto one Spanner table. Service Control "did not have the appropriate randomized exponential backoff" ([incident report](https://status.cloud.google.com/incidents/ow5i3PPK96RduMcb1SsW)).

Teams write decisions after outages like this into Jira: "retries max 3". An AI agent at 2 a.m. can't see them. 53% of organisations say AI agents have exceeded their intended permissions ([Cloud Security Alliance for Zenity, Apr 2026](https://cloudsecurityalliance.org/articles/more-than-half-of-organizations-experience-ai-agent-scope-violations-cloud-security-alliance-study-finds)). In Feb 2026 an agent's `terraform destroy` removed DataTalks.Club's production database.

## Impact

- Downtime costs the Global 2000 an estimated $600B a year ([Splunk / Oxford Economics, 2026](https://newsroom.cisco.com/content/r/newsroom/en/us/a/y2026/m05/the-600-billion-wake-up-call-new-splunk-research-reveals-downtime-is-a-systemic-business-crisis.html)), and 9 in 10 mid-size and large companies put one hour at over $300,000 ([ITIC, 2024](https://itic-corp.com/?p=3152)).
- 87% of operators say their last serious outage could have been avoided with better management, processes or configuration ([Uptime Institute, 2026](https://intelligence.uptimeinstitute.com/resource/annual-outage-analysis-2026)).
- Ouch isn't a predictor and doesn't claim to prevent outages: it adds a person's check, for a few minutes, to the agent changes linked to what a team protects.

## Try it in 5 minutes

Use a **Forge demo site** (Rovo included) as a Jira admin. Free developer sites often lack Rovo; only step 8 needs it.

1. Install Ouch from [the install link](https://developer.atlassian.com/console/install/66484f8c-7ce8-42ad-945a-13ac07de1eed?signature=AYABeJG1BWb6zQ6lijKAnrb3rNoAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBZKtG%2FCJK8trXBYcpyvcONgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDOQe89SFd2J4OYdrcwIBEIA7zBpL52Vpt%2FY%2FOp%2BQ0jBvNtoY0iBHvJ5raCR5jJQCcC1h%2BrnzSUAJe88luadOhrBiXrdL2XszK%2FapRGEAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgEwWCVaDMiTzA4BTExzP2dCAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMIEn61o6hGU6b%2BV72AgEQgDugyetk9vv0Kcp6jPD%2FzlzmpjVPg6iis1VjA5l0hFIdn89hpfJYeWMucOiWDkkVScj%2FXazOSrCSl4OZqQAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAdZELzKlCuPUzaHU5Jy2UXcAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAwdMg1rTragh0IIM3YCARCAOyCIAwIBhMoDajV2bX%2Bejqvxwa5JxHRqzX5nenwMsrkB48nTmZ3k0V0YQe44JtGxHN6zRxUx7ahbyK%2FzAgAAAAAMAAAQAAAAAAAAAAAAAAAAANdAjRtrs0vc2Uy%2BDnc82bL%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLKuNDd%2FAJg1NAGmw1crPrlFxZvlLRUY6zQGLrAvvV7Ezfy8HIwFWsaejImBMUkOD%2B%2FhRcL5D0yP9NI0T%2FQpS0SKKE%3D&product=jira) and allow access when Jira asks.
2. Jira settings > **Apps** > **Ouch: get started** > **Load demo data**. Ouch creates the project PAY (15 made-up work items) and adds the Ouch rule to its workflow (or shows three manual steps).
3. Open **PAY-12** "Raise payment retries to 10". It links to the team decision **PAY-11** "retries max 3", written after the March outage INC-212.
4. Ouch panel, **View as: Person**: *Worth a second look*. **AI agent**: *Needs a person's OK first*. The agent view plays a 3D shockwave across what the change touches; it stops at the team decision with a red ripple.
5. Click **Try it as an agent**. Ouch's own app account moves PAY-12 to In Progress and Jira holds it: *Ouch held this move: PAY-12 is linked to a team decision (PAY-11) that's outside the agent's work.* Your own drag goes through: people are never blocked.
6. Click **Approve for AI agents** (*Approve for &lt;agent name&gt;* when an agent is assigned). Try again: *Moved to In Progress. Ouch let the AI agent through.* The panel also names who should review, picked from Teamwork Graph (Gary M in the film).
7. **PAY-15** "Fix typo in receipt email": try it as an agent. Nothing important is linked, so it just goes.
8. Rovo chat > Agents > **Ouch**: "Can an AI agent safely change PAY-12?" Same answer as the panel, approval included.
9. JQL: `ouchAgentVerdict = "stop"` lists what agents can't move alone; also `ouchVerdict = "check"`, `ouchScore > 40`.
10. Jira settings > Apps > **Ouch: agents**: every hold and approver, a per-agent pause, observe-only mode.

Every configuration step: [testing instructions](docs/DEVPOST.md#testing-instructions).

## Why not just Jira, Rovo or GitHub?

| Option | What it holds | Agent approvals per 100 in-task changes | Says why |
|---|---|---|---|
| No guard | Nothing | 0, and you find out from the outage | No |
| Approval step or validator on every agent move | Everything | 100 | No |
| Permission schemes ("app accounts can't move to Done") | Whole transitions, by who moves | 100 on that transition | No |
| Atlassian's governed agent loops | Which agents work where; code at merge | Not based on what a change touches | Partly |
| AgentGate-type apps, MCP gateways, GitHub agent controls | Every write, or operation types | 100, or by type | No |
| **Ouch** | Changes linked to a team decision, incident, customers or goal | **41** (replay), **47** (real Jira) | **Yes, by key** |

## Honest numbers

Sources: [stop-rate](docs/stop-rate.md), [replay](docs/replay-results.md), [real Jira](docs/realworld-results.md).

- **Approvals:** 41 of 100 agent changes inside their task need a person in our synthetic replay, and 47 of 100 on a real Jira (MariaDB, 332 changes), against 100 for approve-every-move. That is about half, not "only the bad ones".
- **Outside the task:** Ouch held every one of them: 120 of 120 agent changes outside their assigned work, on the tuning seeds and on 40 new seeds.
- **Not a predictor:** the risk score's AUC is 0.553 over 40 fresh seeds (a coin flip is 0.500). The guard is a policy, not a forecast.
- **Tests:** 368 unit tests (`npm test`), 591 panel UI checks and 204 negative UI checks ([test/ui/README.md](test/ui/README.md)).

## "Claude Code uses my login. Does Ouch stop it?"

Not at the workflow. Jira sees a person, and Ouch never blocks people. Ouch enforces for agents on their own account: an app account (as *Try it as an agent* uses), or a Rovo agent set to its own account, which is where Atlassian is taking agents. On a person's login, Ouch's MCP tools still check every call as an agent and return `decision.mayProceed`; the [skill file](skills/ouch-mcp/SKILL.md) tells Claude Code to stop when it is false. That is advice an agent could ignore, and every check is logged.

## How it works

1. **Read the links.** Jira links, parents and subtasks (up to 80 items); labels such as `ouch-type-decision` mark team decisions, incidents, customers and goals.
2. **Anchor the agent** on the work Jira assigned it: alone within one link of it, with no protected item within two links of the change.
3. **Decide without AI.** One deterministic check in the panel, workflow rule, assignment trigger, Rovo agent and MCP server.
4. **Hold at Jira's door.** The Ouch rule (a workflow validator) refuses the agent's move and names the link; a failed or slow check holds too.
5. **A person decides.** Approvals record who, when and for which agent; a hand-added label approves nothing.

Modules and security model: [technological implementation](docs/DEVPOST.md#technological-implementation).

## Governance mapping

- **OWASP ASI03 / NIST agent identity:** reach comes from work assigned to the agent; delegation only narrows.
- **ASI02 least agency:** an agent acts alone only near its own work.
- **ASI08 cascading failures:** fail closed; daily limits per service and per agent.
- **ASI10 rogue agents:** per-agent pause on every guarded move.
- **NIST non-repudiation:** every check, hold, approval and pause logged with the person.

## What's next

- **Bitbucket merge check.** Bitbucket-side Forge code can't read Jira and one app can't hold both scopes, so a second app would verify a signed Ouch ticket. Blocking needs Bitbucket Premium; elsewhere it only warns ([feasibility](docs/research/merge-check-feasibility.md)).
- **Observe-only pilots:** does the guard hold under 10% of agent changes on a real team's Jira and catch one that mattered?
- **Teamwork Graph development artifacts** (pull requests, deployments) inside the check, not only for the reviewer.
- **Learned weights:** fit the score's weights to each team's own incident history during observe-only pilots (today they are reasoned and tuned on one replay seed; the score ranks and explains, it doesn't predict).
- **Per-team cut-offs:** calibrate Go / Check / Stop from what people actually approve.

## Limits

- Agents on a person's login get advice, not a block (above).
- Field edits, new unlinked items and deletions aren't gated: Forge has no pre-edit hook.
- Only as good as the links: with nothing linked it says *Good to go*.
- Evidence is synthetic plus one real project; no field study yet.

## Build from source

```sh
npm test                     # 368 unit tests, no Atlassian account needed
node scripts/stop-rate.mjs   # rewrites docs/stop-rate.md
cd forge && npm ci && npm run build && forge deploy -e development
```

Forge CLI 14.2.0, full steps and CI: [docs/CICD.md](docs/CICD.md). Build status: [docs/STATUS.md](docs/STATUS.md).

---

Ouch is an independent app, not made or endorsed by Atlassian. Jira and Rovo are trademarks of Atlassian.

Licence: MIT. See [LICENSE](LICENSE).
