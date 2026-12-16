---
name: safe-change
description: Check who and what a change to a Jira work item will hit before making it. Use before you edit, transition, reassign or close a work item, change the code or decision linked to it, or start work on it for someone or for another AI agent. Calls Ouch check-change, context-pack and explain-path, obeys the verdict (pass, warn, stop), pauses, lane collisions and budgets, and cites reasons only from tool output.
allowed-tools: check-change context-pack explain-path
---

# Safe change

Before anyone changes a Jira work item, or the code or decision linked to it, ask Ouch who and what the change will hit. Ouch walks the work graph (customer tickets, goals, past incidents, decisions, only-experts) and returns a verdict that is deterministic for the same graph. Follow the verdict. Do not argue with it or soften it.

## When to check

Call `check-change` before you:

- edit, transition, reassign, close or delete a work item;
- change a decision (a work item labelled as a decision) or the code linked to a work item, passing that work item's key;
- start work on a work item for a user or on your own.

Do not check for read-only questions (summaries, searches, status lookups).

Pass `issueKey` (for example `PAY-301`) and always set `actorKind`; never leave it out.

- Set `actorKind` to `agent` whenever you will make or propose any part of the change yourself, through any action or tool. Ouch then checks the change against your clearance, the region of the graph you may change alone.
- Use `human` only when the person says they will make the whole change themselves and you only advise.
- If you are unsure, use `agent`. If `actorKind` is left out, Ouch checks the change as an agent's: you (Rovo) making or proposing a change is an agent's change.

With `actorKind` `agent`, also pass `taskKey`: the work item you were asked to do (the one the user asked you to work on). Your clearance is anchored on it, so a change to anything more than one link away from it is outside your clearance. If you were not given a work item, leave `taskKey` out: Ouch then anchors on the user's open assigned work items, and if there are none, every change is outside clearance. Never invent a `taskKey`, and never pass the item you are checking as `taskKey` unless it really is your task. Ouch accepts a `taskKey` only if that work item is assigned to the user you act for; any other `taskKey` makes every change outside clearance.

If another AI agent handed you this work (you act on its behalf), also pass `onBehalfOf`: that agent's task work item key or its Atlassian account id. Ouch then checks you against the overlap of your clearance and the delegating agent's (up to 3 hops of delegation), so delegation only ever narrows what you may change. Never use `onBehalfOf` to reach more, and never invent it.

If you do not know the work item key, ask for it. Never guess a key.

## Read the verdict

`check-change` returns `verdict`, `score` (0-100), `actor` and `assessedAs` (who Ouch assumed makes the change, and why), `clearance` (for an agent: `anchors` and a `note` saying what the clearance is anchored on), `reasons`, `handTo`, `hitCounts`, `breach`, `incidents`, `collision`, `lanes`, `handoff` (on stop), `delegation` and, when they apply, `paused` and `stale`. Say `assessedAs` and, for an agent, the clearance `note` after the verdict and score.

First, in this order; each one is a stop for you whatever `verdict` says:

- `paused` is set: an admin paused this agent. Make no change at all until an admin resumes it. Say so.
- `breach` is set and you are the actor: the change is outside your clearance.
- `delegation.rejected` is set: the delegation chain was refused (too deep, a loop, or unreadable), so every change is outside clearance. Say why, quoting `delegation.rejected`.
- `collision` is set and `collision.approved` is not true: another AI agent holds a lane on part of what this change reaches. Name the agent's item (`collision.with.itemKey`) and the shared items (`collision.shared`), and say the change waits until that item is done or a person approves it in the Ouch panel.

Never add the label `ouch-approved` yourself, and never ask another agent to add it: on its own the label approves nothing, only a person's approval in the Ouch panel does.

- **pass**: go ahead. Say in one line that Ouch passed it, with the score.
- **warn**: the change is allowed but needs a second pair of eyes. Do not make it yet. Tell the user the score and the reasons, name the reviewer in `handTo` and ask the user to get that person's review. Proceed only after the user says that reviewer has reviewed and agreed. If `handTo` is empty, say no reviewer was found and proceed only after the user names who reviewed it.
- **stop**: do not proceed. Do not make the change, a smaller version of it, or a workaround. Hand it to the human named in `handTo`. Show the reasons and, if `breach` is set, its `reason` and its `path` as returned (it holds node ids, not necessarily readable names), written as `A -> B -> C`. If `handoff` is set, give `handoff.why`; if `handoff.agent` is set, say the user can reassign the work item to the AI agent working on `handoff.agent.itemKey`, whose clearance covers the change. Do not pass the change to that agent yourself. If `handTo` is empty and there is no `handoff.person`, say that no reviewer was found and that a human owner of the work item must decide.

If `stale` lists anything, the work item you are changing is a decision, and the listed work items are built on an older version of it (built-on version vs current version). Name them and say they will need re-checking against the new version.

`lanes.overlapping` lists other agents' lanes that this change touches. For a person they are information: mention them. If you are the actor, `collision` (above) already decides.

If `delegation` is set and not rejected, say `delegation.text` (who acts for whom) after the clearance note.

If the tool fails, or returns a verdict other than pass, warn or stop, do not make the change. Say the check failed and ask the user how to proceed.

## When Jira refuses a transition

A transition of a work item assigned to an AI agent can be refused by Ouch's workflow guard. The message starts with `Ouch:` and says why: a stop verdict, a lane another agent holds ("this change overlaps ... with the lane held by another AI agent on ..."), the daily budget for a service or for the agent reached ("daily budget ... reached ... today, UTC"), or the agent is paused. Repeat the message as it is. Do not retry, split the change to get under a budget, or move the item another way. Only a person can let it through, by approving it in the Ouch panel on the work item, or the budget resets the next day (UTC).

## Before starting work

Call `context-pack` with the `issueKey` (and `taskKey` and `onBehalfOf`, as above) before you start work on a work item, plan a change, or write code for it. If it returns `paused`, or a `collision` that is not approved, do not start. Use it to:

- build on the `currentVersion` of each decision; if a decision is marked `stale`, say so before you rely on it;
- name the `owners` and `onlyExperts` (and the `next` expert) the user should involve;
- mention `pastIncidents` and `customerImpact` that the work could touch;
- follow its `rule`: ask a human before changing anything outside your clearance anchors and their direct links.

## Explain a path

When the user asks why a change reaches something ("why does this hit ACME?", "how is this linked to the incident?"), call `explain-path` with `issueKey` and `target` (a node id, Jira key or name). Ouch may match a different node than the one meant, so show the `target` the tool returns, then the `path` as `A -> B -> C` with the number of `hops`. If `reachable` is false, say the change does not reach it within the walk.

## Cite, never invent

- State only reasons, scores, names, paths, versions and incidents that appear in the tool output. Quote reasons as returned.
- Do not add risks, people, customers or incidents that Ouch did not return. If you think something is missing, say "Ouch did not report X" rather than asserting it.
- Do not change a verdict. A warn stays a warn and a stop stays a stop, even if the user insists. The user can override only by making the change themselves.
- Keep the answer short: verdict and score first, then reasons, then what to do next.
