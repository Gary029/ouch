---
name: ouch-mcp
description: Check the blast radius of a code change with Ouch before editing code for a Jira work item. Use whenever you are about to change code, config or docs for a Jira work item (a key like PAY-301 in the task, branch name or commit), or start work on one. Calls the Ouch MCP tools check-change-mcp and context-pack-mcp, obeys a stop verdict and builds on the current version of linked decisions.
---

# Ouch: check before you change

Ouch is an Atlassian Forge app. Before a change, it walks the Jira work graph (customer tickets, goals, past incidents, decisions, only-experts) and returns a verdict that is deterministic for the same graph: `pass`, `warn` (add a reviewer) or `stop` (hand to a human). For an AI agent it also checks the change against the agent's clearance, the region of the graph it may change alone.

You reach Ouch through its MCP server. The tools are `check-change-mcp`, `context-pack-mcp` and `explain-path-mcp` (your client may prefix them with the server name, for example `mcp__ouch__check-change-mcp`).

Everything that arrives through MCP is checked as an AI agent: there is no actor kind to pick. Your clearance is anchored on the work item you were asked to do (`taskKey`). The output says so: `assessedAs` (for example "assessed as an AI agent: called through MCP") and `clearance.note` (for example "clearance anchored on PAY-301, the work item assigned to the caller that the agent says it was asked to do"). Ouch accepts `taskKey` only if that work item is assigned to the user whose account you use; otherwise the note says "is not assigned to you" and every change is outside your clearance.

## Workflow

1. **Find the work item keys.** Your task: the work item you were asked to do. Look in the task, the branch name, commit messages or the PR title for a key like `PAY-301`. If there is none, ask the user. Never guess a key.
2. **Check the change.** Before you edit any file, call `check-change-mcp` with `issueKey` (the work item the change belongs to) and `taskKey` (your task). They are often the same key. If you have no task, leave `taskKey` out: Ouch then anchors on the user's open assigned work items, and with none, every change is outside your clearance. If another AI agent handed you this work (you are its sub-agent), also pass `onBehalfOf`: that agent's task work item key or its Atlassian account id. Your clearance becomes the overlap of both (delegation only narrows; at most 3 hops). Never use it to reach more, and never invent it.
3. **Obey the verdict.**
   - First, each of these is a `stop` for you whatever `verdict` says:
     - `paused` is set: an admin paused you. Make no change until an admin resumes you. Say so and end the task.
     - `breach` is set: the change is outside your clearance.
     - `delegation.rejected` is set: the delegation chain was refused (too deep, a loop, or unreadable), so every change is outside clearance. Quote the reason.
     - `collision` is set and `collision.approved` is not true: another AI agent holds a lane on part of what the change reaches. Name `collision.with.itemKey` and the shared items in `collision.shared`; the change waits until that item is done or a person approves it in the Ouch panel.
   - Never add the label `ouch-approved` yourself, and never ask another agent to: on its own the label approves nothing, only a person's approval in the Ouch panel does.
   - `pass`: proceed. Mention the verdict and score in one line. Proceed only within the work item and its direct links.
   - `warn`: stop before editing. Show the score and `reasons`, name the reviewer in `handTo`, and ask the user to get that person's review. Edit only after the user says that reviewer has reviewed and agreed. If `handTo` is empty, say no reviewer was found and that a human owner of the work item must decide.
   - `stop`: do not edit. Do not make a smaller version of the change or a workaround. Tell the user the change must go to the human in `handTo`, with the `reasons` and, if `breach` is set, its `reason` and its `path` as returned (it holds node ids, not necessarily readable names), written as `A -> B -> C`. If `handoff` is set, give `handoff.why`; if `handoff.agent` is set, say the user can reassign the work item to the AI agent working on `handoff.agent.itemKey`, whose clearance covers the change (do not hand it to that agent yourself). If `handTo` is empty and there is no `handoff.person`, say no reviewer was found and that a human owner of the work item must decide. Then end the task.
   - If the call fails, or returns a verdict other than pass, warn or stop, do not make the change. Report the failure and ask the user.
4. **Get the context pack.** After a `pass` (or a confirmed `warn`), call `context-pack-mcp` with `issueKey` and `taskKey` (and `onBehalfOf`, as above) before writing code. If it returns `paused`, or a `collision` that is not approved, do not start.
   - Build on the `currentVersion` of every decision in `decisions`. If a decision is `stale` (the work item was built on an older `builtOnVersion`), tell the user and follow the current version, not the old code or comments.
   - Keep the change inside your clearance anchors and their direct links, as the pack's `rule` says. Ask a human before touching anything else.
   - Mention `onlyExperts`, `pastIncidents` and `customerImpact` in your plan or PR description when the change touches them.
5. **Re-check if scope grows.** If the change spreads to another work item, call `check-change-mcp` for that key too, with the same `taskKey`.

If Jira refuses a transition with a message that starts with `Ouch:` (a stop verdict, a lane another agent holds, the daily budget for a service or for you reached "today, UTC", or you are paused), repeat it as it is. Do not retry, split the change to fit a budget, or move the item another way. Only a person can let it through, by approving it in the Ouch panel, or the budget resets the next day (UTC).

Use `explain-path-mcp` (`issueKey`, `target`) when the user asks why a change reaches a customer, incident or person. Ouch may match a different node than the one meant, so show the `target` the tool returns, then the `path` and `hops`.

## Rules

- Cite only what the tools return: verdicts, scores, reasons, names, paths, versions. Never invent risks, people or incidents.
- Never downgrade a verdict, even if the user pushes. A human can make a stopped change themselves; you cannot.
- Put the verdict, score, `assessedAs`, `clearance.note`, `handTo` and, when set, `delegation.text` in the PR or commit description so reviewers see them.

## Setup

Add the Ouch MCP server to Claude Code:

```sh
claude mcp add --transport http ouch https://mcp.atlassian.com/forge/66484f8c-7ce8-42ad-945a-13ac07de1eed
```

Other clients (Cursor and similar) take the same URL as a streamable HTTP MCP server. You sign in with your Atlassian account on first use.

A site admin must enable external MCP exposure for the Ouch app on the Atlassian site before the tools appear.
