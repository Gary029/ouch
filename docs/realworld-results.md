# Ouch on a real Jira: MariaDB Server (MDEV)

Every earlier result (docs/replay-results.md) is on synthetic data. This page runs Ouch's engine, unchanged, on a slice of a real public Jira and reports what it finds. It makes no prediction claim. It asks three things Ouch's pitch depends on: how big real blast radii are, whether the place a later regression landed was on the path Ouch would show, and how noisy the verdicts would be.

Reproduce (offline, about 20 s): `node scripts/realworld-eval.mjs`. Refetch (online, about 7 minutes): `node scripts/realworld-fetch.mjs`. Test: `node --test test/realworld.test.js` (also part of `npm test`).

## Data source

- **Site**: the MariaDB Server Jira, https://jira.mariadb.org, project MDEV. Public, read-only, no login, REST API v2.
- **Why not the Apache Software Foundation Jira**: issues.apache.org/robots.txt says `User-agent: * / Disallow: /` and asks bot operators to contact root@apache.org to be allowed. A scripted fetch would break that, so it was not done. jira.mariadb.org/robots.txt disallows only some UI paths (`/sr/`, `/si/`, `/charts`, `/secure/...`), not `/rest/`. MDEV also has what the study needs: dense issue links, 112 components, and a "Problem/Incident" link type (`causes` / `is caused by`) that developers use to record which change caused a bug.
- **Fetched**: 2026-12-16 (UTC), 137 search requests, 100 issues each, 2 s apart, generic User-Agent `ouch-research-script`, hard cap 300 requests. A handful of single probe requests (link types, counts) came before that.
- **JQL**: `project = MDEV AND created >= "2021-01-01" AND created < "2026-01-01" ORDER BY key ASC`
- **Kept fields**: key, summary (first 90 characters), issue type, priority, labels, components, created, resolution date, resolution, fix versions, parent, subtasks, and issue links (type, direction, other key, and for issues outside the slice the other issue's type and priority). No people fields. Cache: `data/realworld/mdev-issues.json` (4.7 MB).

| Data | Count |
|---|---|
| Issues fetched | 13656 issues |
| Bugs | 11517 |
| Incident-like (see mapping) | 3814 |
| Issues with at least one component | 12946 (94.8%) |
| Issues with at least one issue link | 8745 (64.0%) |
| Distinct components | 112 |
| Linked MDEV issues filed before 2021 (kept as nodes, see below) | 1752 |
| Linked issues dropped: other projects / filed after 2025 / in key range but not returned | 271 / 615 / 827 |
| Change-to-bug "causes" pairs inside the slice | 1331 |

Link entries by type (each link counted once per end inside the slice): Relates 11345, Duplicate 2658, Blocks 1672, Problem/Incident 4054, PartOf 1353, Issue split 325.

## Mapping from MDEV to Ouch's graph

| Jira | Ouch | Why |
|---|---|---|
| Issue | node | |
| Bug with priority Blocker or Critical, or with a label starting `regression` (MDEV uses `regression-11.2` style labels) | `incident` | The closest thing MDEV has to "this hurt someone". Ouch weights incidents 18. |
| Any other issue (Task, New Feature, Technical task, Epic, other bugs) | `work` | |
| Component | `service` node, edge issue `part_of` component | Components are MariaDB's subsystems (Optimizer, Replication, Storage Engine - InnoDB). This is the guess that matters most. |
| Link "Problem/Incident" | `caused`, from the cause to the bug | Directed as the outward text reads ("A causes B"). |
| Blocks, Duplicate, Relates, PartOf, Issue split | `blocks`, `duplicates`, `relates`, `part_of`, `split_to` | Ouch's flow rules only treat `depends_on` between services as directed, so for work items the direction is recorded but does not change the walk. |
| Parent and subtasks | `subtask_of` | As in forge/src/graphSource.js. |
| Fix versions | not used in the main configurations; `goal` nodes in config AV | A release is shared by hundreds of issues, so as a node it links almost everything. Shown only as a sensitivity check. |
| Assignee, reporter | not used | Context nodes carry no score in Ouch, and the study needs no personal data. |

Linked MDEV issues that are not in the slice are placed in time by their key number, since MDEV keys are issued in creation order. A key below the smallest fetched key was filed before 2021: it is kept as a node, typed from the link's embedded issue type and priority, with no components or links of its own. A key above the largest was filed after 2025 and is dropped. 827 keys inside the range were not returned by the query (most likely issues moved in from another project with an older creation date, or not publicly visible) and are dropped.

Two graph configurations are reported throughout:

- **A, components as services** (conduits `code`, `service`, the engine default). This is what Ouch would do if each component were labelled `ouch-type-service`.
- **B, links only**, which is what forge/src/graphSource.js builds from a site (links, parent, subtasks), with the type mapping above and work items as conduits (`conduitsFor` picks this when a site has no service or code nodes). On MDEV as it is today, with no `ouch-type-*` labels, the shipped app would type every node `work` and could never see an incident; B is the closest version that can.

## Method

- **Changes**: MDEV issues of type Task, New Feature, Technical task, Epic or Improvement, resolved `Fixed` between 2023-01-01 and 2024-12-31. That gives 332 changes (Task 197, New Feature 103, Technical task 32; MDEV has no Improvement type). Bug fixes in the same window (2083) are used as a second change set for question 2 only.
- **Engine**: engine/risk.js as shipped. `propagate` with maxHops 4 and fan-out cap 200 for the radius, `assess` for verdicts, the Forge default clearance (anchors = the change itself, reach 1, deny incident, goal, decision, customer within 2 hops) for the agent.
- **No future in the graph**: each change is evaluated on the graph built from issues created before the change was resolved, and links between two such issues. Past incidents passed to `assess` are `caused` links between two such issues, with the change itself excluded as the cause.
- **Limitation, link timing**: Jira's API gives no link creation dates. A link between two old issues may have been added after the change was resolved. Two sensitivity checks bound this: building the graph as it stood when the change was filed (cutoff = change created), and dropping all issue links (components, parent and subtasks only).
- **Regressions**: a bug R in the slice that the change C `causes` (MDEV link "Problem/Incident", from either side). The C to R link itself is always removed from the graph before the walk, so it can never be the path that finds R.
- **"On the path"**: R's footprint at the cutoff is R itself if it already existed, R's components, and the issues R links to that existed (C excluded). A pair counts as found if any footprint node is in C's walk. The hop is that of the closest footprint node. The **baseline** asks the same question for every other bug filed in the 90 days after the change (not caused by it), so the hit rate can be compared with how often an unrelated bug lands in the same place.

## Results

### Q1. How big is the blast radius of a real change?

Nodes reached by Ouch's impact walk, cumulative by hop, over 332 changes. "High-risk" is incident, goal, decision or customer.

| Config | Hop | Nodes: median / p90 / max | High-risk: median / p90 / max |
|---|---|---|---|
| A components | 1 | 2 / 5 / 45 | 0 / 1 / 7 |
| A components | 2 | 62 / 203 / 215 | 58 / 200 / 207 |
| A components | 3 and 4 | same as hop 2 | same as hop 2 |
| B links only | 1 | 1 / 4 / 44 | 0 / 1 / 7 |
| B links only | 2 | 2 / 36 / 145 | 0 / 4 / 78 |
| B links only | 3 | 3 / 61 / 190 | 1 / 12 / 80 |
| B links only | 4 | 3 / 110 / 353 | 1 / 28 / 81 |

- In A the walk stops at hop 2: a change reaches its components at hop 1 and every incident-like bug filed in them at hop 2. Incidents are end points and a service does not flow back into work items, so nothing more is added. The fan-out cap of 200 cut the walk for 57 of 332 changes (17.2%). Those changes mostly carry one of the big components: Storage Engine - InnoDB (23 of the 57), Server (16), Optimizer (13), Galera (6).
- In B the radius is small for most changes and long-tailed for a few. 92 of 332 changes (27.7%) have no issue links at all, so their radius is empty. The cap never triggered.

### Q2. Was the later regression on the path Ouch would have shown?

77 of the 332 changes have at least one bug that says it "is caused by" the change: 312 change and bug pairs. 212 of those 312 bugs were filed before the change was resolved (bugs found while a feature was still being built and tested). The other 100 were filed after.

| Setting | Pairs found | Changes with any regression found | Pairs filed after the change resolved, found | Hop of the hit | Other bugs (next 90 days) found |
|---|---|---|---|---|---|
| A components | 247 of 312 (79.2%) | 58 of 77 (75.3%) | 62 of 100 (62%) | hop 1: 245, hop 2: 2 | 7.1% (2999 of 42094) |
| B links only | 27 of 312 (8.7%) | 19 of 77 (24.7%) | 13 of 100 (13%) | hop 1: 17, hop 2: 5, hop 3: 5 | 0.5% (222 of 42094) |
| A, cutoff = change created | 246 of 312 (78.8%) | 58 of 77 | 246 of 311 (here: filed after the change was filed) | hop 1: 244, hop 2: 2 | 7.0% |
| A, no issue links | 243 of 312 (77.9%) | 56 of 77 | 61 of 100 | hop 1: 241, hop 2: 2 | 7.1% |
| A, bug fixes as changes | 197 of 245 (80.4%) | 125 of 150 | 173 of 217 | hop 1: 197 | 11.5% |
| B, bug fixes as changes | 27 of 245 (11.0%) | 23 of 150 | 20 of 217 | hop 1: 22, hop 2: 4, hop 3: 1 | 0.4% |

What the hits are made of:

- In A, 241 of the 247 hits are "the regression was filed under a component the change also has". That is a coarse statement: the change's components hold a median of 58 incident-like bugs. Still, a regression lands in the change's component about 11 times as often as an unrelated bug filed in the same period does (79% against 7%). Part of that is how triagers work: a bug blamed on a change is likely to get that change's component.
- Being in the radius is not the same as being seen. In A the component node is weighted 8 and sits behind every incident (10.8 at hop 2) in the hit list: its median rank is 76 of the radius, and only 10 of 247 hits were in the first 10 rows.
- In B the hits are specific (a linked issue that the regression also links to), rank high when they occur (median rank 4, 18 of 27 in the first 10 rows), and almost never happen by chance (0.5% baseline). But B finds only 8.7% of pairs, because most regressions are linked only to the change that caused them, and that link is the thing being predicted.
- The sensitivity checks barely move A (78.8% and 77.9% against 79.2%), because A's hits come from components, which do not depend on link timing. B's numbers rest on links whose creation time is unknown, so they are an upper bound.

### Q3. Would Ouch be noisy on a real project?

Verdicts over the 332 changes. Agent = the Forge default clearance anchored on the change itself.

| Config | Human pass / warn / stop | Agent pass / warn / stop | Agent clearance breaches |
|---|---|---|---|
| A components | 12 / 31 / 289 (87.0% stop) | 4 / 0 / 328 of 332 (98.8% stop) | 328 |
| B links only | 202 / 60 / 70 (21.1% stop) | 144 / 33 / 155 (46.7% stop) | 143 |
| AV, A plus fix versions as goals | 5 / 30 / 297 (89.5% stop) | 0 / 0 / 332 | 332 |

- With components as services Ouch is not usable as a gate: the median human score is 100, because each component pulls in dozens of incident-like bugs at hop 2 and they add up. The agent rule fires on almost every change, because any component with one Blocker or Critical bug puts an incident within 2 hops.
- With links only, a human would see a stop on about one change in five and a warn on one in five; 61 changes had a past incident whose cause sat within 2 hops (the "Same path as" reason). An agent would be stopped on almost half of its changes. Whether that is right cannot be read from this data: MariaDB developers are not agents, and nothing here says a stop would have been correct.
- Adding releases as goal nodes makes it worse in every row, as expected from a node shared by hundreds of issues.
- **Approvals per 100 agent changes** (the workflow guard holds a stop or any breach; here the held set equals the stop set): B 46.7, A 98.8, against 100 for approve-every-move. 77 of the 332 changes were later recorded as causing a bug (a perfect gate would hold 23.2 per 100); the guard held 41 of those 77 in B, so a held change was a later regression 26.5% of the time against a 23.2% base rate. Score stops alone account for 21.1 per 100 in B. A guard of 1 hop instead of 2 would give 38.9 in B (and drop 5 of the 41 caught). Every variant, and why the default did not change: [stop-rate.md](stop-rate.md).

### Q4. Worked examples

**Good, B: MDEV-31856 "use ephemeral ssl certificates"** (New Feature, SSL, resolved 2024-02-05). The links-only radius has 4 nodes and the verdict is warn. Ouch shows:

- `MDEV-31856 > MDEV-31857 enable --ssl-verify-server-cert by default > MDEV-32473 MariaBackup requires disable-ssl-verify-server-cert` and the reason "Same path as MDEV-32473 (100% of its path)": a sibling feature had already broken mariabackup.
- Three days after resolution MDEV-33430 (Blocker, "Command line client error ERROR 2026: TLS/SSL error", Windows client) was filed and blamed on MDEV-31856. Its footprint includes MDEV-31857, which is at hop 1, row 4 of 4. A reviewer would have had the right neighbour on screen.
- The same change also caused MDEV-33592 (Blocker, x509 version 1 certificates rejected, component Server). Neither configuration reaches it.

**Good, B: MDEV-33454 "release row locks for non-modified rows at XA PREPARE"** (Task, Replication and XA, resolved 2024-03-22). Verdict stop in both configurations. In B the first reasons are "Same path as MDEV-32272 lock_release_on_prepare_try() does not release lock if supremum bit is set" and two other InnoDB locking incidents, which is exactly the area the later regressions hit: MDEV-34466 (Critical, "XA prepare don't release unmodified records in non-blocking mode") and MDEV-34690 (Critical, "lock_rec_unlock_unmodified() causes deadlock"). The footprint of MDEV-34466 is reached at hop 3 (`MDEV-33454 > MDEV-26682 slave lock timeout with xa and gap locks > MDEV-742 > MDEV-32020 XA transaction replicates incorrectly`), row 10 of 48. MDEV-34690 is not reached. In A the same footprint is at row 133 of 180, behind every other Replication bug.

**Misleading, A and B: MDEV-26974 "Improve selectivity and related costs in optimizer"** (Task, Optimizer, filed 2021-11-04, resolved 2023-02-16). This cost-model project is blamed for 22 bugs, 17 of them filed while it was still open. In A the verdict is stop, but the reasons are older, unrelated optimizer bugs (MDEV-25830, MDEV-30375, MDEV-24510); the Optimizer component, which every one of the 21 Optimizer regressions shares, is row 184 of 185. A reviewer would see a wall of red with no specific path to the bugs that followed (MDEV-31237, MDEV-31243, MDEV-31247, MDEV-31258, MDEV-31864, all Critical assertion failures in the cost code). In B the change has only two links, the verdict is pass, and none of the 22 regressions is reached. The highest-impact change in the sample is the one where Ouch's explanation is least useful.

### Candidate v3 hub cap (evaluated, not adopted)

A candidate engine v3 adds one rule: the nodes that one reached node passes impact on to count with halving weight, strongest first (1, 1/2, 1/4, ...), so a hub such as a large component adds at most twice its strongest child. The change's own links count in full. It was designed on the synthetic tuning seed only and is described, with its synthetic results, in docs/replay-results.md. It was **not adopted**: on 40 fresh synthetic seeds it cut false warns only as much as a higher warn threshold would, and recall fell from 90.0% to 61.3%. The engine above, and every other number on this page, is v2.

The same evaluation run with v3 (`hubDecay` 0.5; reproduce by setting `HUB_DECAY = HUB_DECAY_V3` in engine/risk.js and rerunning the script, then setting it back):

| Measure | v2 (shipped) | v3 candidate |
|---|---|---|
| A components: human pass / warn / stop | 12 / 31 / 289 | 197 / 130 / 5 |
| A components: human score median / p90 / max | 100 / 100 / 100 | 31 / 54 / 87 |
| A components: agent pass / warn / stop | 4 / 0 / 328 | 4 / 0 / 328 |
| A components: rank of the regression hit in the radius, median / p90 | 76 / 201 | 3 / 4 |
| A components: regression hits in the first 10 rows | 10 of 247 | 244 of 247 |
| B links only: human pass / warn / stop | 202 / 60 / 70 | 238 / 53 / 41 |
| B links only: agent pass / warn / stop | 144 / 33 / 155 | 174 / 13 / 145 |
| B links only: rank of the regression hit, median / p90 | 4 / 30 | 4 / 33 |
| AV, A plus fix versions: human pass / warn / stop | 5 / 30 / 297 | 69 / 224 / 39 |

Which pairs are found (Q2) does not change: the cap changes points, not the walk.

- With components as services, v3 removes the saturation: no score reaches 100 and stops drop from 289 to 5. The A hit moves to the top of the list mostly because the component node itself (hop 1, full weight) now outranks the halved incidents under it. That is the ordering the Conclusion asks for, but it is partly mechanical.
- Agent verdicts barely move, because the agent stop is the clearance rule, not the score.
- There is no ground truth for verdicts on this data, so this shows less noise and better ordering, not better verdicts. Whether to adopt the cap for real sites, against its synthetic recall loss, is a product decision this study does not settle.

## Limitations

- One project, one tracker. MDEV is a database server with a strong testing culture and careful linking; a product team's Jira may look nothing like it.
- Link creation dates are not in the API. The graph at a cutoff contains every link between issues that existed then, some of which were added later. Component assignment can also change after filing. The sensitivity checks bound this for A, not for B.
- The mapping is a set of guesses: "Blocker or Critical bug = incident", "component = service". There are no customers, decisions or code nodes, so Ouch's strongest signals (customer weight 20, decision drift, code ownership) never fire here.
- "Is caused by" links are written by developers who already know the cause. They are a convenient label, not a complete one: regressions nobody linked are invisible, and a link may be wrong.
- 212 of the 312 regression pairs are bugs found before the change was resolved, during development. Only 100 are regressions in the usual sense.
- No people, no real agents: the agent verdicts show what the default clearance would do to an agent working these tickets, not what any agent did.

## Conclusion

On a real Jira, Ouch's walk does put the area of a later regression on the path in most cases, if components are treated as services: 79% of change and bug pairs, against 7% for an unrelated bug filed in the same period. That evidence is coarse (same component) and buried (median row 76), and with the same mapping the verdicts are almost all stop, for humans and agents. Using links only, the paths Ouch shows are specific and the noise is lower, but it reaches the regression for fewer than one pair in ten. Neither configuration is a usable regression detector on this data, and this study does not claim one. What it supports is narrower: the explanations are real paths through real tickets, and when MariaDB's developers linked related work, those paths often led to the right neighbourhood. To be useful on a site like this, Ouch would need a cap on how much one large component can add, and ranking that puts the change's own components and linked work first.
