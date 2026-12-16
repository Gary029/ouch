# Panel UI tests

Browser tests for the Jira issue panel (`forge/static/panel`). The harness serves the real panel page and the real
`main.js` + `view3d.js`, with a fake `@forge/bridge` (`bridge.js`) that runs the real engine on the demo workspace.

Needs Node 20+, `npm install` in `forge/`, and Python with Playwright and Pillow
(`pip install playwright pillow && python -m playwright install chromium`).

From the repo root:

```sh
node test/ui/build.mjs                                      # build the harness into test/ui/out
python -m http.server 5191 --bind 127.0.0.1 -d test/ui/out  # serve it (leave running)
python test/ui/test_panel.py                                # run the suite; screenshots go to test/ui/shots
```

The suite covers 3D (WebGL through SwiftShader) and the 2D fallback at 320, 340 (Jira's issue view with its sidebar), 400, 560 and 720 px, light and dark tokens,
reduced motion, keyboard, live regions, the 3D story (camera framing, the thick red/amber story path and ring, label and leader-line placement, no contact shadows; read through `window.__ouch3d.probe()`), the empty state, the guard-missing notice and the permission refusal of "See what Jira does", ADS type and space tokens, realtime updates, merged reasons (no node named twice), the optional actor and clearance line (`anchored`) and the stress cases. The exit code is the number of failed
checks. Set `OUCH_UI_URL` to use another port, or pass a folder as the first argument to save screenshots elsewhere.

To look at a case by hand, open `http://127.0.0.1:5191/index.html` with:

- `?case=demo|worst|zero|eighty|missing|warnbreach|stopnobreach|unknown|error|anchored|anchoredsrc|noanchor|assigned|appcaller|noperm|noreviewer|slow|collision|collisionapproved|lanehold|delegated|delegationrejected|handoffagent|agentmoverefused|agentmoveallowed|agentmoveerror|agentmovenotransition|agentmovenoperm|guardmissing|guardmissingstuck|zeronodemo|twg` (default `demo`)
- `&nogl=1` for the 2D fallback
- `&theme=dark` for Atlassian dark-theme tokens

The agent activity admin page is built into the same folder: `http://127.0.0.1:5191/activity.html` runs the real
`forge/static/activity` page against the real `forge/src/activity.js` handlers over in-memory tables
(`test/ui/activity-bridge.js`), as a Jira admin. Add `?theme=dark`, `?case=empty`, `?case=notadmin` or `?case=fullapps` (the AI agents app list at its maximum of 50).
