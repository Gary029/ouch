# Ouch build status

Deadline: 23 Dec 2026 03:00 GMT+7 (22 Dec 12:00 PT). Concept brief: https://claude.ai/artifact/AEtGrzf1Rmr3gujGRW2THg

## Day 1 (15 Dec)
- [x] Engine: bounded walk, risk score, incident path coverage, agent clearance, decision drift,
      sole ownership, next expert, truck factor, articulation points. 9 tests pass (`npm test`).
- [x] Demo workspace fixture: `data/demo-workspace.json` (fictional, labelled).
- [ ] Forge CLI installed, `forge login` (user), `forge site provision`.
- [ ] Capability probe app: Teamwork Graph API, graph:connector, rovo:mcp, rovo:skill, mergeCheck, Realtime, SQL.
- [ ] Public GitHub repo (ask before creating).
- [ ] Seed demo data on the dev site.

## Gotchas
- Incident matching uses path coverage (share of the incident path inside the blast radius), not Jaccard; update the brief.
