# Ouch: demo video script

Length: 2:45 at most. Narration: about 300 words. Every number on screen comes from the engine run on the demo project (PAY-12 human 43 warn, agent 55 stop; breach path PAY-12 -> PAY-11) or from [replay-results.md](replay-results.md). No industry statistics are used.

Before recording: load the demo project (Jira settings > Apps > Manage apps > Ouch > Get started > Load demo data), leave PAY-12 unassigned, confirm the coding agent (app account) is assignable in PAY, confirm a site admin has enabled external MCP exposure for Ouch, open the Ouch panel once so the first load is warm, and set up Claude Code with the Ouch MCP server and the `ouch-mcp` skill.

| Time | On screen | Narration |
|---|---|---|
| 0:00-0:15 | PAY-12 issue view. Cursor opens the Assignee field and hovers the coding agent (app account). Freeze before the click. | A coding agent is about to pick up PAY-12, a small change to retry backoff. It looks harmless. One link away is a decision the team agreed on. Three links away is last March's outage. |
| 0:15-0:25 | Title card: "Ouch". Under it: "What a change hits, and the path to each thing." | Ouch is a Forge app for Jira. Before a change, it walks the work graph and shows what the change reaches, and how. |
| 0:25-0:55 | PAY-12 issue view, Ouch panel, Human selected. Shockwave expands shell by shell. Verdict box: "Check before you ship, Risk 43/100". Zoom on reasons: decision at 1 hop, INC-212 at 3 hops, 14 open customer tickets at 4 hops. Footer shows the score split. | As a human change, it's a warn. Risk 43. Every reason has a hop count. The decision on retries is one hop out. The March outage started in the same file, so it shows as evidence. Customer tickets sit four hops away, through Payments API and Checkout. |
| 0:55-1:25 | Click Agent. The wave goes out again, hits PAY-11, freezes. The clearance shell turns red, the path PAY-12 to PAY-11 glows. Verdict: "Stopped, Risk 55/100", first reason "Outside clearance". Slow camera orbit. | Now the same change, made by an agent. In the app, an agent may change the item and what sits one hop around it, with nothing within two hops of a decision, customer, incident or goal. The wave hits the decision and stops. Risk 55. Stopped. The breach is a fixed rule, not a guess. |
| 1:25-1:45 | Assign PAY-12 to the agent (app account). Cut to the comment "Ouch stopped this change" appearing; the open panel shows "Updated live". | You don't have to open the panel. Assign the work to an agent, and Ouch checks it in the background, comments on the issue, and any open panel updates itself. |
| 1:45-2:05 | Rovo chat with the Ouch agent. Typed: "Is it safe to change PAY-12?" Answer: warn, 43, the reasons, who to hand it to. | The same check is in Rovo. Ask whether it's safe to change PAY-12. The agent calls Ouch, gives the verdict first, and cites only what Ouch returned. |
| 2:05-2:20 | Claude Code terminal. Task mentions PAY-12. Tool call `check-change` with actorKind agent, result stop 55 with the breach path. Claude Code declines to edit and names who to hand it to. | And over MCP. A coding agent outside Jira checks before it edits, gets a stop, and hands the change to a person. |
| 2:20-2:38 | Plain slide, two columns. Left: "False stops 31.6 to 6.8 of 32 vs v1. Replay engine (knows the assignment): out-of-scope agent changes stopped 3 of 3 on each named seed." Right: "Not a predictor: AUC 0.553 vs coin flip 0.500, 40 fresh seeds. Synthetic data." | In a blind replay on synthetic orgs, false stops fell from 31.6 to 6.8 of 32 safe changes against our first version. In the replay engine, every agent change outside its assignment was stopped. But Ouch does not predict incidents. Its ranking is close to a coin flip, so we don't claim it. |
| 2:38-2:45 | PAY-12 panel in agent mode, 3D view still turning. Text: "Ouch. github.com/Gary029/ouch" | Ouch. See what a change hits before you make it. |

## Narration word count

About 300 words across the nine rows. Read at a steady pace it fits in 2:40.

## Source for every claim

| Claim in the video | Source |
|---|---|
| PAY-12 human: risk 43, warn | Engine on the seeded demo (fake Jira round trip, same code path as the app); pinned by the test "seeded demo pins the numbers" in [test/forge.test.js](../test/forge.test.js) |
| PAY-12 agent: risk 55, stop, breach PAY-12 -> PAY-11 decision in 1 hop | Same run; default clearance in [forge/src/graphSource.js](../forge/src/graphSource.js) |
| Reasons: decision at 1 hop, INC-212 at 3 hops, customer tickets at 4 hops via Payments API and Checkout | Same run, hit paths |
| INC-212 started in the same file (retry.ts) | Incident path PAY-2 -> PAY-3 -> PAY-7 in [data/demo-workspace.json](../data/demo-workspace.json) |
| Comment "Ouch stopped this change", panel updates | `walker` and `verdictComment` in [forge/src/index.js](../forge/src/index.js), realtime subscription in [forge/static/panel/src/main.js](../forge/static/panel/src/main.js) |
| False stops 31.6 to 6.8 of 32, AUC 0.553 vs 0.500, 40 fresh seeds | [docs/replay-results.md](replay-results.md) |
| Out-of-scope agent changes stopped 3 of 3 on each named seed (replay engine, clearance anchored on the agent's real assignment; the app anchors on the item being checked) | [docs/replay-results.md](replay-results.md), `scripts/replay-eval.mjs` |
