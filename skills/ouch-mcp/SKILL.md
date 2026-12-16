---
name: ouch-mcp
description: Check the blast radius of a code change with Ouch before editing code for a Jira work item. Use whenever you are about to change code, config or docs for a Jira work item (a key like PAY-301 in the task, branch name or commit), or start work on one. Calls the Ouch MCP tools check-change and context-pack, obeys a stop verdict and builds on the current version of linked decisions.
---

# Ouch: check before you change

Ouch is an Atlassian Forge app. Before a change, it walks the Jira work graph (customer tickets, goals, past incidents, decisions, only-experts) and returns a verdict that is deterministic for the same graph: `pass`, `warn` (add a reviewer) or `stop` (hand to a human). For an AI agent it also checks the change against the agent's clearance, the region of the graph it may change alone.

You reach Ouch through its MCP server. The tools are `check-change`, `context-pack` and `explain-path` (your client may prefix them with the server name, for example `mcp__ouch__check-change`).

## Workflow

1. **Find the work item key.** Look in the task, the branch name, commit messages or the PR title for a key like `PAY-301`. If there is none, ask the user. Never guess a key.
2. **Check the change.** Before you edit any file, call `check-change` with `issueKey` and `actorKind: "agent"`. You are the one making the change, so always use `agent`.
3. **Obey the verdict.**
   - First: if `breach` is set, the change is outside your clearance. Treat it as `stop` whatever `verdict` says.
   - `pass`: proceed. Mention the verdict and score in one line. Proceed only within the work item and its direct links.
   - `warn`: stop before editing. Show the score and `reasons`, name the reviewer in `handTo`, and ask the user to get that person's review. Edit only after the user says that reviewer has reviewed and agreed. If `handTo` is empty, say no reviewer was found and that a human owner of the work item must decide.
   - `stop`: do not edit. Do not make a smaller version of the change or a workaround. Tell the user the change must go to the human in `handTo`, with the `reasons` and, if `breach` is set, its `reason` and its `path` as returned (it holds node ids, not necessarily readable names), written as `A -> B -> C`. If `handTo` is empty, say no reviewer was found and that a human owner of the work item must decide. Then end the task.
   - If the call fails, or returns a verdict other than pass, warn or stop, do not make the change. Report the failure and ask the user.
4. **Get the context pack.** After a `pass` (or a confirmed `warn`), call `context-pack` with `issueKey` before writing code.
   - Build on the `currentVersion` of every decision in `decisions`. If a decision is `stale` (the work item was built on an older `builtOnVersion`), tell the user and follow the current version, not the old code or comments.
   - Keep the change inside the work item and its direct links, as the pack's `rule` says. Ask a human before touching anything else.
   - Mention `onlyExperts`, `pastIncidents` and `customerImpact` in your plan or PR description when the change touches them.
5. **Re-check if scope grows.** If the change spreads to another work item, call `check-change` for that key too.

Use `explain-path` (`issueKey`, `target`) when the user asks why a change reaches a customer, incident or person. Ouch may match a different node than the one meant, so show the `target` the tool returns, then the `path` and `hops`.

## Rules

- Cite only what the tools return: verdicts, scores, reasons, names, paths, versions. Never invent risks, people or incidents.
- Never downgrade a verdict, even if the user pushes. A human can make a stopped change themselves; you cannot.
- Put the verdict, score and `handTo` in the PR or commit description so reviewers see them.

## Setup

Add the Ouch MCP server to Claude Code:

```sh
claude mcp add --transport http ouch https://mcp.atlassian.com/forge/66484f8c-7ce8-42ad-945a-13ac07de1eed
```

Other clients (Cursor and similar) take the same URL as a streamable HTTP MCP server. You sign in with your Atlassian account on first use.

A site admin must enable external MCP exposure for the Ouch app on the Atlassian site before the tools appear.
