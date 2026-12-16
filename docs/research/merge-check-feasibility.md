# Bitbucket merge check: feasibility (17 Dec 2026)

Confidence: **H** = docs or schema checked directly, **M** = community post or indirect evidence, **L** = inference.

## Verdict

**Go, with one pattern change.** A Bitbucket check cannot read Ouch's Jira data. Bitbucket-side Forge code cannot call Jira, and a single app cannot be installed on both a Jira site and a Bitbucket workspace. Instead, the Jira app hands the agent a **signed Ouch ticket**, and a **second Forge app (`ouch-bitbucket`)** checks that ticket. It also counts a person's Bitbucket approval as sign-off. This takes about 12–14 hours. On a Free or Standard workspace the check warns but cannot block. Blocking needs Premium.

## 1. The module

- **Name:** `bitbucket:mergeCheck`. Generally available since about April 2024 (blog post "Custom merge checks are now generally available"). **H**
- **Manifest fields:** `key`, `name`, `function` (or `endpoint`), `triggers` (at least one), `description` optional. I read these from the schema bundled with CLI 14.2.0 (`@forge/manifest` 13.7.0, `out/schema/manifest-schema.json`). Allowed triggers are `on-merge`, `on-code-pushed` and `on-reviewer-status-changed`. **So CLI 14.2.0 supports the module.** **H**
- **Payload:** `workspace.uuid`, `repository.uuid`, `pullrequest.id`, `trigger.type`, and `mergeProperties` (on-merge only). There is **no author field**, so the function has to fetch the PR. **H**
- **Return value:** `{ success: boolean, message?: string }`. If the function throws, the check counts as failed. A failed on-merge check aborts the merge, and the user can rerun it. **H** ([module reference](https://developer.atlassian.com/platform/forge/manifest-reference/modules/bitbucket-merge-check/))
- **Scope:** `read:pullrequest:bitbucket`. To post a PR comment, also add `write:pullrequest:bitbucket`. **H/M**
- **Fetching the PR:** `asApp().requestBitbucket(route\`/2.0/repositories/${ws}/${repo}/pullrequests/${id}\`)` returns the title, description, `source.branch.name`, `author` and `participants[].approved`. Commit messages come from `/pullrequests/{id}/commits`. Calls go to `api.bitbucket.org` as a product API, not egress, so the app stays Runs-on-Atlassian eligible. **H** for `asApp`, **M** for eligibility. ([requestBitbucket](https://developer.atlassian.com/platform/forge/apis-reference/fetch-api-product.requestbitbucket/))

## 2. The key question: can the Bitbucket side read Jira?

**No.** Each route was checked:

| Route | Result | Conf. |
|---|---|---|
| `asApp().requestJira` from a Bitbucket function | Fails with "Request jira is not allowed from bitbucket context". The feature request ECO-223 was closed in Aug 2025 as "Tracked Elsewhere", with no fix shipped. | H ([thread](https://community.developer.atlassian.com/t/error-when-calling-requestjira-from-bitbucket-app/78832), [ECO-223](https://jira.atlassian.com/browse/ECO-223)) |
| One manifest with Jira and Bitbucket scopes | Deploy fails with "Workspace scopes can not be used with site scopes" (2024 post, no evidence it has changed). | M ([thread](https://community.developer.atlassian.com/t/access-jira-and-bitbucket-scopes-in-the-same-forge-app/79065)) |
| Multi-app compatibility (`app.compatibility`) | "Only Confluence and Jira Atlassian apps are supported". | H ([docs](https://developer.atlassian.com/platform/forge/app-compatibility/)) |
| Global Apps EAP (Bitbucket connections promised) | EAP only, sign-up required (CHANGE-3523, Oct 2026). Can't be in place within 2 days. | M |
| Teamwork Graph (`jira_work_item_links_external_pull_request`) | "Calls always run as the current user; Forge apps can't call the Teamwork Graph API as the app". A merge check has no interactive user, and the API is still Preview. | H ([docs](https://developer.atlassian.com/platform/forge/apis-reference/ui-api-bridge/requestTeamworkGraph/)) |
| Shared Forge storage between two apps | Storage is per app and per installation. | H |
| Jira app writes into Bitbucket | The same cross-product block applies in the other direction. | L/M |

**Workable pattern without egress: a signed ticket.**
1. Ouch's `check-change` action (Jira app) adds `ticket` to its response: base64 `{key, agentId, verdict, approved, exp}` plus an HMAC-SHA256 signature (`node:crypto`). The key comes from `forge variables set --encrypt OUCH_TICKET_KEY`.
2. The agent puts `Ouch-Ticket: …` in the PR description. The action description and the Rovo agent prompt tell it to do this.
3. `ouch-bitbucket`, which holds the same secret, finds the Jira key in the title, branch or commits. It then checks the signature, that the ticket's `key` matches, and that `exp` has not passed.
4. A forged or edited ticket fails the signature check. A missing ticket on an agent's PR fails closed. A replayed ticket is limited by the key match and `exp` (for example 24 h).

## 3. Telling an agent's PR from a person's

- PRs made with Bitbucket repository, project or workspace access tokens are authored by a **bot account** for that token. The API returns it as the `app_user` account subtype (announced Feb 2023). **M**: the announcement shows the schema but not a sample `author.type` value. Confirm with one test PR.
- The robust fallback is an **agent list** in `ouch-bitbucket` storage: account UUIDs set on a `bitbucket:workspaceSettingsMenuPage`. If the author is `app_user` or on the list, it is treated as an agent. Everyone else passes with `success: true` and an informational message. **H** (plain logic)
- **Rovo Dev:** nothing found showing whether Rovo Dev PRs come from a distinct identity. Its credits are charged to the PR author, which suggests it acts as the person. **L.** Use the agent list for it.
- **Person approval:** `participants[]` with `approved: true` whose account is not the author and not an agent. Add `on-reviewer-status-changed` so the check re-runs when someone approves. **H**

## 4. Installation

- You need a separate **team Bitbucket workspace**. "Forge apps aren't supported on personal workspaces". **H** ([support doc](https://support.atlassian.com/bitbucket-cloud/docs/set-up-and-use-custom-merge-checks/))
- **Plan:** "Workspace and project level settings, and `required` custom merge checks are only available on premium plans." On Free or Standard the check "will be executed, but will not prevent a merge". **So blocking needs Premium (or a Premium trial, if Atlassian offers one for the workspace: L).** **H**
- **Install:** `cd forge-bitbucket && forge deploy && forge install`, then pick Bitbucket and the workspace at the prompt (the `--product bitbucket` flag is **M**). After that, go to Workspace settings → enable "Custom merge checks" → Repository settings → Merge checks → add "Ouch", branch `main`, Required. For judges, a Developer Console distribution link works for Bitbucket apps. **M** ([thread](https://community.developer.atlassian.com/t/codegeist-2026-two-installation-links-and-which-bitbucket-plan-do-judges-test-on/103715))
- **Jira app version:** with the separate-app design the Jira manifest gains **no new scopes**. It only gets a new response field and a new encrypted variable, so this is a minor version with **no re-consent**. **H** (scopes unchanged)

## 5. Build plan (about 12–14 h)

| # | Step | h |
|---|---|---|
| 1 | Jira side: `ticket.js` (sign/verify, unit tests), add `ticket` to the `check-change` and MCP responses and update the action description, and show the ticket in the panel for manual use | 3 |
| 2 | Register `forge-bitbucket/` with `forge register`. Manifest: `bitbucket:mergeCheck` (all 3 triggers) + settings page, `read:pullrequest:bitbucket` | 1 |
| 3 | Check function: fetch PR and commits → extract key (`/[A-Z][A-Z0-9]+-\d+/`) → classify author → verify ticket → decide. Messages in plain words, for example "PAY-12: Ouch says Stop for this agent. A person needs to approve this PR before it can merge." | 4 |
| 4 | Agent-list settings page (UI Kit) | 1.5 |
| 5 | Team workspace, Premium trial, test repo, access-token bot PR, and an end-to-end run with Stop → block → approve → merge | 2 |
| 6 | README, judge steps, 15 s video clip | 1.5 |

**Risks:**
- **(a) No Premium means no blocking.** Fallback: show it as a warning, which is still a visible signal.
- **(b) The `app_user` type is unconfirmed.** The agent list covers this.
- **(c) The ticket depends on the agent copying it.** A missing ticket fails closed, so the risk is safe but noisy.
- **(d) The ticket is a snapshot.** A later approval in Jira isn't seen. A Bitbucket approval or a fresh ticket covers it.
- **(e) Two apps mean two install links.** The rules are unclear (thread above).

**Cheapest fallback (about 3 h):** do only step 1, and let the agent post the ticket and verdict in its own PR description. This adds no Bitbucket app and is honest about the limits, but nothing checks the ticket or blocks the merge.
