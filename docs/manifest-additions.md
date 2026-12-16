# Manifest additions: verdict property, JQL index, issue badge, trigger filter

Merge these into `forge/manifest.yml`. Nothing here adds egress, a web trigger, a remote or a scope
(`read:jira-work` / `write:jira-work` already cover the property read and write), so Runs on Atlassian
eligibility and the `test/admin.test.js` guards are unchanged.

## 1. JQL index for the `ouchVerdict` issue property

Under `modules:`

```yaml
  jira:entityProperty:
    - key: ouch-verdict-index
      entityType: issue
      propertyKey: ouchVerdict
      values:
        - path: verdict
          type: string
          searchAlias: ouchVerdict
        - path: score
          type: number
          searchAlias: ouchScore
        - path: agentVerdict
          type: string
          searchAlias: ouchAgentVerdict
        - path: agentScore
          type: number
          searchAlias: ouchAgentScore
        - path: breach
          type: string
          searchAlias: ouchBreach
        - path: decision
          type: string
          searchAlias: ouchDecision
        - path: updatedAt
          type: date
          searchAlias: ouchCheckedAt
```

JQL (either form):

```
issue.property[ouchVerdict].verdict = stop          ouchVerdict = stop
issue.property[ouchVerdict].score > 50              ouchScore > 50
issue.property[ouchVerdict].agentVerdict = stop     ouchAgentVerdict = stop
issue.property[ouchVerdict].decision = approved     ouchDecision = approved
```

The property is advisory: a mirror for search and the badge. No Ouch check reads it (the workflow guard, the panel
and Rovo/MCP decide from the graph, the approvals table and the assignment snapshot), so editing it changes what
the badge shows, never what Ouch allows. (The graph conventions are in the separate `ouch` property.)

Values: `verdict`/`agentVerdict` are `go | check | stop`; `decision` is `approved | paused | null`;
`updatedAt` is an ISO date-time (`2026-12-17T10:00:00.000Z`). Items written before the module is deployed
are indexed only on their next write (next walk with a changed verdict).

## 2. Issue badge (jira:issueContext)

Under `modules:`

```yaml
  jira:issueContext:
    - key: ouch-badge
      resource: badge
      title: Ouch
      label: Ouch
      icon: resource:badge;icon.svg
      status:
        type: lozenge
        value:
          label: Not checked
          type: default
      dynamicProperties:
        function: badge-status
```

Under `function:`

```yaml
    - key: badge-status
      handler: badge.status
```

Under `resources:`

```yaml
  - key: badge
    path: static/badge/build
```

Collapsed, the badge reads `Ouch [STOP 55]` (red lozenge), `Ouch [CHECK 43]` (yellow), `Ouch [GO]` (green),
or `Not checked`. Expanded, it shows a short summary (person's and agent's verdict, breach, approval, when
checked) read from the property with the user's own token (`@forge/bridge` `requestJira`, no resolver), and
tells the person to open the Ouch panel for the reasons and the blast radius.

Build: add to `forge/package.json` scripts and to `build`:

```json
"build:badge": "esbuild static/badge/src/main.js --bundle --minify --format=iife --target=es2020 --outfile=static/badge/build/main.js"
```

(`static/badge/build/main.js` is already built once.)

## 3. Trigger: ignore Ouch's own writes, walk items created already assigned to an agent

Replace the `trigger` entry:

```yaml
  trigger:
    - key: ouch-on-issue-change
      function: on-change
      events:
        - avi:jira:created:issue
        - avi:jira:assigned:issue
        - avi:jira:updated:issue
      filter:
        ignoreSelf: true
```

- `ignoreSelf: true` drops events Ouch caused itself (the walker's verdict comment, the property write if it
  emits an update at all, the panel's "try an AI agent move" transition, which runs as the app). The approval
  label is added as the signed-in person, so it still re-walks and updates `decision`.
- `avi:jira:created:issue`: an item created already assigned to an AI agent gets no assigned event (Jira's
  assigned event is for a change of assignee), so without it the agent's first walk, comment, lane and cached
  validator verdict only happen on the item's next update. `onChange` now walks a created item as a person and,
  if its assignee is an app account, also as that agent.
- No `expression`: filtering on `event.changelog.items` is reported unreliable/too complex on the community forum,
  and the property write is already change-detected, so loops are bounded either way.
