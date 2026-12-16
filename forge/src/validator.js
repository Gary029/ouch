// Ouch's Jira workflow validator: an AI agent's work item cannot move through a guarded transition while
// Ouch's verdict for it is "stop". No Forge imports: the Jira client and the Forge SQL stores are injected,
// so tests run it on test/fakeJira.js. index.js wires it to the jira:workflowValidator module.
//
// Who is moving the item decides whether it is checked (payload.user.accountId, "the accountId of the user
// performing the transition" in the jira:workflowValidator manifest reference):
//   - A person (accountType 'atlassian') is never blocked, on any item, even one a paused agent holds. Logged.
//   - An app account that is an AI agent is checked as the agent doing the work, whoever the assignee is:
//     reassigning the item to a person first does not get an agent's move through. An app is an AI agent if an
//     admin listed it as one, it is the item's assignee, or it has open assigned work, an open lane or a recorded
//     agent verdict. Any other app (Jira Automation, an integration) or an app an admin listed as not an AI agent
//     falls back to the assignee rule below, so an automation rule is never judged against an empty clearance.
//     Every decision records how the mover was judged (mover: 'mover:<rule>', validator_decisions.mover).
//   - Ouch's own app account (selfAccountId) is the panel's "Try as an AI agent" move (panelActions.tryAgentMove):
//     checked as an AI agent whose task is this item (the panel's agent what-if), read-only (no lane, no budget
//     row). The panel resolver records it with the person who clicked; here only an actorless marker (GUARD_SEEN).
//   - Not an app (a customer account, or no source shows it as an app): allowed, as people are. Only when the type
//     lookup failed, or the payload names no user, does the assignee decide: an item assigned to an app account is
//     checked as that agent's, anything else passes.
//   - An app that held the item before or made its last assignee change, or that an admin paused, is an AI agent.
//   - The deadline holds the move as soon as the item read shows an AI agent holds it (before the mover is known).
// The transitioner's account type comes from GET /rest/api/3/user?accountId= (read:jira-user, as the app), asked in
// parallel with the item read. If that call fails, the fallback chain: the item's assignee, reporter and creator,
// its changelog authors, accounts Ouch knows as agents (knownAgent: lanes, agent verdicts, pause events; not the
// pause of a person seen through Rovo or MCP, knownAgentFrom), then a
// JQL search for an item the account is assigned or reported. A mover no source shows as an app is allowed
// (mover:unknown-allowed); only when the lookup itself failed does the assignee rule decide (mover:unknown-fallback).
//
// Rules for an agent's move
//   - Kill switch: the agent moving the item and the app account assigned to it (if any) are checked; a paused one
//     is blocked on every guarded transition, before anything else. If the pause state cannot be read, the move is
//     held too (every target status). An approval does not lift a pause.
//   - Approval: a person's approval recorded by the Ouch panel (approvals table; panelActions.approval) lets the
//     move through if it is not revoked, is for this agent (or for any agent: '*'), is newer than the item's last
//     assignee change (changelog) and than the agent's assignment snapshot, and no link or label was removed after
//     it (approvalInForce: the one rule the validator, Rovo/MCP, the panel and the verdict property share). The
//     ouch-approved label is only its visible mirror: on its own it does not approve anything.
//   - Refused on a stop verdict or on any clearance breach, even one scored only as a warn (fail closed = blocked).
//   - Verdict: a fresh verdict recorded for this item and agent is reused if it is younger than FRESH_MS, the item
//     has not been updated since, and it was computed from the same inputs (verdictInputs: resolved settings,
//     clearance anchors, delegation). Otherwise Ouch walks the graph with tight caps (GRAPH_LIMITS) under
//     TIMEOUT_MS. If the check fails or times out, the agent's item is blocked (fail closed).
//   - Lanes (lanes.js): another app agent's open lane that shares a service, code or high-risk item and was there
//     first blocks the move. A move into In Progress opens the agent's lane first, re-reads the open lanes, then
//     decides (insert, re-read, decide), so two agents moving at once cannot both get through; the one that loses
//     drops the lane it opened. Lanes opened on a person's token (MCP/Rovo) never block here. A move into Done
//     releases the item's lanes. Moves back to To Do are never held by lanes or budget.
//   - Daily budget (budget.js reserveBudget): reserve, re-read, decide; a change over the budget is refused and its
//     row removed.
//   - Tampering (source 'tamper'): cutting the edge that put a decision in reach must not clear the way.
//     Snapshot rule: the assignment walk records the protected items (decision, customer, incident, goal) the item
//     reached when the agent was assigned (agent_verdicts.reach, via 'assign'; assessment.protectedReach). At move
//     time one of them no longer in reach holds the move, however it left (a link, a 2-hop link, a parent or
//     subtask, a builtOn property, a label), unless a person approved after the snapshot.
//     Without a snapshot (the walk failed, or the item was assigned before snapshots existed): the changelog
//     fallback (tamperingSince): a link, parent or ouch-type-* label removed from the item or from an item linked to
//     it since the agent was last assigned holds the move. A history Ouch cannot read in full (a failed read, a
//     changelog longer than the window it reads, more than MAX_LINKED_LOGS linked items) holds it too.
//   - Observe-only (settings enforce: false for the project): every hold above except the kill switch is recorded as
//     decision 'would-block' with the message it would have shown, and the move goes through (no lane opened, no
//     budget counted).
//   - Messages carry work item keys only: no summaries and no display names (they are shown to whoever moves the
//     item and stored in validator_decisions.message).
//   - The panel's simulated move leaves one marker row (source GUARD_SEEN, no actor, so the activity page leaves it
//     out): the panel resolver reads it to tell whether the guard is on the transition at all.
//   - Overall deadline (DEADLINE_MS): past it, an agent's move is held and any other item is let through; the
//     Jira client is cut off so the abandoned walk stops issuing requests.
import { createHash } from 'node:crypto';
import { validKey, validAccountId } from './graphSource.js';
import { resolveActor, clearanceFor, runAssessment, stillReached } from './assessment.js';
import { PAUSED_MESSAGE } from './activity.js';
import { collisionFor, collisionMessage, blocksAgents } from './lanes.js';
import { reserveBudget, usageRow, utcDay } from './budget.js';
import { handoffSentence } from './handoff.js';
import { projectOf, builtInFor, enforces } from './settings.js';

export const OVERRIDE_LABEL = 'ouch-approved';
/** Any AI agent: an approval given while no app account held the item (until it is reassigned). */
export const ANY_AGENT = '*';
/** A recorded verdict younger than this is reused instead of walking the graph again. */
export const FRESH_MS = 2 * 60 * 1000;
/** Most time the graph walk may take before the agent's item is blocked as "could not check". */
export const TIMEOUT_MS = 9000;
/**
 * Most time one validator decision may take. Jira does not document a time limit for Forge workflow validators
 * (jira:workflowValidator manifest reference; Forge "Invocation limits" lists 25 s for UI modules and 55 s for
 * actions and web triggers, nothing for validators), and the person moving the item waits for it in the
 * transition request, so Ouch decides within 15 s. Past it an agent's move is held (unsureMessage) and any
 * other item passes.
 */
export const DEADLINE_MS = 15000;
/** Tighter than the panel's walk (maxDepth 6, maxIssues 80): breadth-first, so the items nearest the change load first. */
export const GRAPH_LIMITS = { maxDepth: 4, maxIssues: 40 };
const MAX_MESSAGE = 400;
const CHANGELOG_PAGE = 100;
/** Most directly linked items whose changelogs the no-snapshot fallback reads; more holds the move (fail closed). */
export const MAX_LINKED_LOGS = 10;
/**
 * validator_decisions.source of the marker the panel's simulated move leaves (no actor id): proof that the guard ran
 * on that transition (panelActions.tryAgentMove reads it to say whether the guard is installed).
 */
export const GUARD_SEEN = 'guard-check';
/** The decision recorded in observe-only mode for a move the guard would have held. */
export const WOULD_BLOCK = 'would-block';
/** Holds that observe-only mode does not lift: an admin's kill switch. */
const ALWAYS_HOLD = new Set(['paused', 'pause-unreadable']);
const TYPE_LABEL_RE = /^ouch-type-/;
/** Changelog fields that hold an item's parent (or epic). */
const PARENT_FIELDS = new Set(['parent', 'issueparentassociation', 'parent link', 'epic link']);

const statusOf = (e) => Number(/\((\d{3})\)/.exec(e?.message || '')?.[1]) || null;
const KEY_RE = /^[A-Z][A-Z0-9_]{0,9}-\d{1,9}$/;
const a = (word) => `${/^[aeiou]/i.test(word) ? 'an' : 'a'} ${word}`;
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Jira timestamps look like 2026-12-16T10:00:00.000+0700; Date.parse wants +07:00. */
export function parseJiraTime(s) {
  if (!s) return NaN;
  return Date.parse(String(s).replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
}

/** How a person lets a held agent change through, naming the work item (activity.js HINT_RE and budget.js match it). */
export const approveHint = (key) => `Ask a person to approve it in the Ouch panel on ${KEY_RE.test(String(key ?? '')) ? key : 'this work item'}.`;
/** The hint without a key. */
export const APPROVE_HINT = approveHint(null);
// handoff.js handoffSentence({ names: false }) for a person only: the approve hint already says to ask a person, so
// the sentence would only repeat it. An AI agent that could take the change is folded into the hint instead.
const GENERIC_HANDOFF = /^Hand it to the person the Ouch panel names on this work item\.?$/;
const AGENT_HANDOFF = /^Hand it to (?:the person the Ouch panel names on this work item, or )?(the AI agent working on [A-Z][A-Z0-9_]{0,9}-\d{1,9})\.?$/;
/**
 * The workflow validator's refusal: "Ouch held this move: <why>. Ask a person to approve it in the Ouch panel on KEY."
 * Two sentences at most. extra: the handoff sentence; a person-only handoff repeats the hint and is dropped, an AI
 * agent that could take it becomes ", or hand it to the AI agent working on PAY-1" on the hint. Any other extra is
 * added as is. The hint is never cut for the reason. key: the work item.
 */
export const stopMessage = (why, extra = '', key = null) => {
  const ex = String(extra ?? '').trim();
  const agent = AGENT_HANDOFF.exec(ex);
  const hint = agent ? approveHint(key).replace(/\.$/, `, or hand it to ${agent[1]}.`) : approveHint(key);
  const rest = ex && !agent && !GENERIC_HANDOFF.test(ex) ? ` ${ex}` : '';
  const head = cut(`Ouch held this move: ${why}.`, MAX_MESSAGE - hint.length - 1);
  return cut(`${head} ${hint}${rest}`, MAX_MESSAGE);
};
export const pausedMessage = () => `${PAUSED_MESSAGE}. A Jira admin can turn it back on from Jira settings, Apps, Ouch: agents.`;
export const pauseUnreadableMessage = () => 'Ouch couldn\'t tell whether an admin paused this AI agent, so it held the move. Try again in a minute, or ask a Jira admin to check Ouch: agents.';
export const unsureMessage = (why, key = null) => cut(`Ouch couldn't check this change (${why}), so it held the AI agent's move. ${approveHint(key)}`, MAX_MESSAGE);
/** Protected item keys in a message: at most 5, then "and N more". */
export const cutKeysText = (keys) => (keys.length > 5 ? `${keys.slice(0, 5).join(', ')} and ${keys.length - 5} more` : keys.join(', '));
/** The snapshot rule's hold: protected items the item reached at assignment that are no longer in reach (keys only). */
export const CUT_REASON = 'Something this item reached when the agent was assigned is no longer linked';
export const cutMessage = (keys, key = null) => cut(`${CUT_REASON}: ${cutKeysText(keys)}. If someone removed it on purpose, ${approveHint(key).replace(/^A/, 'a')}`, MAX_MESSAGE);
/** The snapshot rule could not decide: the graph read was partial or capped and a missing item could not be re-checked. */
export const graphUnsureMessage = (key = null) => cut(`Ouch couldn't read everything linked to ${KEY_RE.test(String(key ?? '')) ? key : 'this work item'}, so it can't tell whether something was unlinked since the agent was assigned. Try again in a minute, or ${approveHint(key).replace(/^A/, 'a')}`, MAX_MESSAGE);
/** The reason of a tampering hold. what: e.g. "link PAY-12 – PAY-11 removed" (keys only). */
export const TAMPER_REASON = 'someone removed a link or label since the agent was assigned';
export const tamperMessage = (what, key = null) => stopMessage(`${TAMPER_REASON}${what ? ` (${what})` : ''}`, '', key);

const words = (v) => String(v ?? '').split(/\s+/).filter(Boolean);
/**
 * Link and ouch-type-* label removals in changelog entries: [{ kind: 'link' | 'label', item, other?, label?, atMs }].
 * item: the work item the entry belongs to. A Link item with a `from` and no `to` is a removed link (Jira's
 * changelog field 'Link', from: the other item's key); a labels item whose fromString holds an ouch-type-* label its
 * toString lacks is a removed label. links: false counts label removals only.
 */
export function removalsIn(entries, item, { links = true } = {}) {
  const out = [];
  // Own properties only: a changelog item without toString must not read Object.prototype.toString.
  const own = (o, k) => (o && Object.hasOwn(o, k) ? o[k] : undefined);
  for (const h of entries || []) {
    const atMs = parseJiraTime(own(h, 'created'));
    for (const it of own(h, 'items') || []) {
      const field = String(own(it, 'field') ?? '').toLowerCase();
      const [from, fromString, to, toString] = ['from', 'fromString', 'to', 'toString'].map((k) => own(it, k));
      if (links && field === 'link' && (from || fromString) && !to && !toString) {
        const other = KEY_RE.test(String(from ?? '')) ? from : /([A-Z][A-Z0-9_]{0,9}-\d{1,9})\s*$/.exec(String(fromString ?? ''))?.[1] ?? null;
        out.push({ kind: 'link', item, other, atMs });
      } else if (links && PARENT_FIELDS.has(field) && (from || fromString) && String(from ?? '') + String(fromString ?? '') !== String(to ?? '') + String(toString ?? '')) {
        // A parent (or epic) taken away or replaced: the old parent left the item's links.
        const other = KEY_RE.test(String(fromString ?? '')) ? fromString : KEY_RE.test(String(from ?? '')) ? from : /([A-Z][A-Z0-9_]{0,9}-\d{1,9})/.exec(String(fromString ?? ''))?.[1] ?? null;
        out.push({ kind: 'parent', item, other, atMs });
      } else if (field === 'labels') {
        const after = new Set(words(toString ?? to));
        for (const label of words(fromString ?? from)) if (TYPE_LABEL_RE.test(label) && !after.has(label)) out.push({ kind: 'label', item, label: label.slice(0, 40), atMs });
      }
    }
  }
  return out;
}
/** One removal in words, keys and Ouch labels only: "link PAY-12 – PAY-11 removed", "label ouch-type-decision removed from PAY-11". */
export const removalText = (r) => (r.kind === 'link' ? `link ${r.item}${r.other ? ` – ${r.other}` : ''} removed`
  : r.kind === 'parent' ? `parent ${r.other ?? ''}${r.other ? ' ' : ''}removed from ${r.item}` : `label ${r.label} removed from ${r.item}`);

/**
 * Why an agent's move is refused (a stop verdict, or any clearance breach), in one line, using only what is on the
 * blocking path: the work item keys along it and the type of the node it ends at. No summaries, nothing about other
 * hits, anchors or people. clearance (optional): says whether a rejected delegation emptied the clearance.
 */
export function stopReason(graph, result, { clearance = null } = {}) {
  const name = (id) => (KEY_RE.test(id) ? id : graph.node(id)?.type === 'agent' ? 'an agent' : graph.node(id)?.type === 'team' ? 'a team' : 'a person');
  // "PAY-12 is linked to a team decision (PAY-11)", "PAY-7 is linked through PAY-3 to a customer (PAY-1)": keys only.
  const linked = (path, type) => {
    if (!path?.length) return null;
    const [from, ...rest] = path.map(name);
    const to = rest.pop();
    if (to == null) return null;
    // A decision work item is the team's decision; "rule" is kept for the Ouch rule on the workflow.
    const word = type === 'decision' ? 'team decision' : type || 'protected item';
    return `${from} is linked${rest.length ? ` through ${rest.join(', ')}` : ''} to ${a(word)} (${to})`;
  };
  const b = result.breach;
  if (b) {
    if (b.kind === 'denied-type') return `${linked(b.path, graph.node(b.node)?.type) ?? 'this work item is linked to a protected item'} that's outside the agent's work`;
    const item = KEY_RE.test(b.node) ? b.node : 'this work item';
    const why = clearance?.delegation?.error ? 'Ouch couldn\'t confirm who it works for'
      : /^no assignment/.test(String(b.reason)) || !(clearance?.anchors?.length ?? 1) ? 'no open work is assigned to it'
        : 'it\'s too far from the work it was given';
    return `${item} isn't part of the AI agent's work (${why})`;
  }
  const top = (result.hits || []).filter((h) => ['customer', 'incident', 'decision', 'goal'].includes(h.type)).sort((x, y) => x.hops - y.hops || y.contribution - x.contribution)[0];
  const path = top ? linked(top.path, top.type) : null;
  return path ? `it's high risk (${result.score}/100): ${path}` : `it's high risk (${result.score}/100)`;
}

/**
 * A hash of what an agent verdict was computed from: the resolved clearance settings (reach, guard, protected
 * types, hub cap), the clearance anchors and the delegation chain with its parts. A cached verdict is reused only
 * when this matches, so a settings change, a new assignment or a new delegation is never hidden by the cache.
 */
export function verdictInputs(clearance) {
  const c = clearance || {};
  const sorted = (xs) => [...(xs || [])].map(String).sort();
  const d = c.delegation;
  const data = {
    reach: c.reach ?? null, guardHops: c.guardHops ?? null, denyTypes: sorted(c.denyTypes), hubCap: c.settings?.hubCap === true,
    anchors: sorted(c.anchors),
    delegation: d ? {
      links: (d.links || []).map((l) => [l.itemKey ?? null, l.accountId ?? null]),
      error: d.error?.code ?? null,
      parts: (d.parts || []).map((p) => [sorted(p.anchors), p.reach, p.guardHops, sorted(p.denyTypes)]),
    } : null,
  };
  return createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0, 32);
}

/** The latest page of an item's changelog (oldest first): { entries, complete } (complete: it is the whole log). */
export async function changelogTail(jira, key) {
  const base = `/rest/api/3/issue/${encodeURIComponent(key)}/changelog`;
  const first = await jira(`${base}?startAt=0&maxResults=${CHANGELOG_PAGE}`);
  const total = Number(first.total) || 0;
  const got = (first.values || []).length;
  if (total <= got) return { entries: first.values || [], complete: true };
  const last = await jira(`${base}?startAt=${Math.max(0, total - CHANGELOG_PAGE)}&maxResults=${CHANGELOG_PAGE}`);
  return { entries: last.values || [], complete: false };
}

/**
 * When the item's assignee last changed (epoch ms), from the changelog tail; 0 if it never changed. If the tail
 * holds no assignee change but is not the whole log, the oldest time in the tail is returned (an approval must be
 * newer than everything Ouch can see, to stay strict).
 */
export function lastAssigneeChangeMs({ entries = [], complete = true } = {}) {
  let last = null;
  for (const h of entries) if ((h.items || []).some((it) => it.field === 'assignee')) last = Math.max(last ?? 0, parseJiraTime(h.created) || 0);
  if (last != null) return last;
  if (complete) return 0;
  const times = entries.map((h) => parseJiraTime(h.created)).filter(Number.isFinite);
  return times.length ? Math.min(...times) : Infinity;
}

/**
 * The approval that lets an agent's move through, or null: not revoked, for one of agentIds or ANY_AGENT, and
 * newer than the item's last assignee change. approvals: [{ agentId, approvedBy, atMs, revokedAtMs }].
 */
export function honouredApproval(approvals, { agentIds, lastChangeMs }) {
  const ids = new Set([...agentIds.filter(Boolean), ANY_AGENT]);
  return (approvals || [])
    .filter((x) => !x.revokedAtMs && ids.has(x.agentId) && Number(x.atMs) > lastChangeMs)
    .sort((x, y) => y.atMs - x.atMs)[0] ?? null;
}

// ---------- tampering and approvals: one rule for the validator, Rovo/MCP, the panel and the verdict property ----------

/** A history Ouch cannot read in full: whoever checks an agent's move holds it (fail closed). */
const unsure = (why) => Object.assign(new Error(why), { unsure: true });
const latestOf = (list) => [...list].sort((x, y) => (Number.isFinite(y.atMs) ? y.atMs : Infinity) - (Number.isFinite(x.atMs) ? x.atMs : Infinity))[0] ?? null;
/** Counts a removal after sinceMs; one without a time always counts. */
const after = (sinceMs) => (r) => sinceMs === -Infinity || !Number.isFinite(r.atMs) || r.atMs > sinceMs;
/** Whether a changelog tail ({ entries, complete }) holds everything after sinceMs. */
export function tailCovers({ entries = [], complete = true } = {}, sinceMs) {
  if (complete) return true;
  if (!Number.isFinite(sinceMs)) return false;
  return entries.some((h) => { const t = parseJiraTime(h.created); return Number.isFinite(t) && t <= sinceMs; });
}
/** The work items linked to the item now (links, parent, subtasks), keys only. */
export function linkedKeysOf(fields, key) {
  const f = fields || {};
  const keys = [
    ...(f.issuelinks || []).map((l) => l?.outwardIssue?.key ?? l?.inwardIssue?.key),
    f.parent?.key,
    ...(f.subtasks || []).map((x) => x?.key),
  ];
  return [...new Set(keys.filter((k) => KEY_RE.test(String(k ?? '')) && k !== key))];
}

/** An ouch-type label of a protected type (settings.js PROTECTABLE_TYPES). */
const PROTECTED_LABEL_RE = /^ouch-type-(decision|customer|incident|goal)$/;
/** Most items whose labels the fallback reads to tell whether they are protected; more: unsure. */
const MAX_TYPE_READS = 40;
/**
 * Whether each key is a protected item now (its labels, read as given: the app): Map key -> true | false. An item
 * that cannot be read counts as protected (fail closed).
 */
async function protectedNow(jira, keys) {
  const list = [...new Set(keys.filter((k) => KEY_RE.test(String(k ?? ''))))];
  if (list.length > MAX_TYPE_READS) throw unsure(`more than ${MAX_TYPE_READS} linked work items would need checking`);
  const out = new Map();
  await Promise.all(list.map(async (k) => {
    try {
      const i = await jira(`/rest/api/3/issue/${encodeURIComponent(k)}?fields=labels`);
      out.set(k, (i?.fields?.labels || []).some((l) => PROTECTED_LABEL_RE.test(l)));
    } catch (e) { if (e?.aborted) throw e; out.set(k, true); }
  }));
  return out;
}

/**
 * The latest link, parent or ouch-type-* label removal after sinceMs: from ownEntries (this item's changelog; every
 * removal counts) and, with linked, from the changelogs of the first MAX_LINKED_LOGS items linked to it now. On a
 * linked item only a removal that touches a protected item (decision, customer, incident, goal: the linked item or
 * the other end of the link, by its labels now; a protected ouch-type label) or this item counts. Items linked
 * beyond MAX_LINKED_LOGS are not read; if one of them is protected, Ouch cannot tell: unsure. Throws (unsure) when
 * the history after sinceMs cannot be read in full: a tail that does not reach back to sinceMs, a linked item's
 * failed read.
 */
async function removalsSince(jira, key, sinceMs, { tail, ownEntries = tail.entries, fields, linked = true }) {
  if (!tailCovers(tail, sinceMs)) throw unsure('the work item history is longer than Ouch can read');
  const own = removalsIn(ownEntries, key).filter(after(sinceMs));
  if (!linked) return latestOf(own);
  const keys = linkedKeysOf(fields, key);
  const first = keys.slice(0, MAX_LINKED_LOGS);
  const rest = keys.slice(MAX_LINKED_LOGS);
  const found = (await Promise.all(first.map(async (k) => {
    let t;
    try { t = await changelogTail(jira, k); } catch (e) { if (e?.aborted) throw e; throw unsure(`the history of ${k} could not be read`); }
    if (!tailCovers(t, sinceMs)) throw unsure(`the history of ${k} is longer than Ouch can read`);
    return removalsIn(t.entries, k).filter(after(sinceMs));
  }))).flat();
  const involved = found.flatMap((r) => [r.item, r.other]).filter((k) => k && k !== key);
  const prot = involved.length ? await protectedNow(jira, involved) : new Map();
  const isProt = (k) => !!k && prot.get(k) !== false;
  const relevant = found.filter((r) => (r.kind === 'label' ? PROTECTED_LABEL_RE.test(r.label) || isProt(r.item) : r.other === key || isProt(r.item) || isProt(r.other)));
  const latest = latestOf([...own, ...relevant]);
  if (latest) return latest;
  if (rest.length) {
    const restProt = await protectedNow(jira, rest);
    if (rest.some((k) => restProt.get(k))) throw unsure(`it is linked to more than ${MAX_LINKED_LOGS} work items, and one Ouch did not check is protected`);
  }
  return null;
}

const assigneeItems = (h) => (h.items || []).filter((it) => it.field === 'assignee');

/**
 * The no-snapshot fallback: the latest removal (removalsSince) since the item was last assigned to `agent`, or null.
 *   - the last assignee change to the agent in the tail is the start;
 *   - an agent that holds the item, or that was the `from` of an assignee change (it held it and handed it on or
 *     unassigned itself), with no change to it in the tail: held since creation (whole log), if the log is complete;
 *   - an agent that never held it (no change to or from it, not the assignee): nothing to check.
 * A tail that is not the whole log and does not show the assignment is not clean: throws (unsure).
 */
export async function tamperingSince(jira, key, { fields, agent, readChangelog }) {
  if (!agent) return null;
  const tail = await readChangelog();
  const { entries, complete } = tail;
  let idx = -1;
  entries.forEach((h, i) => { if (assigneeItems(h).some((it) => it.to === agent)) idx = i; });
  if (idx >= 0) {
    const t = parseJiraTime(entries[idx].created);
    return removalsSince(jira, key, Number.isFinite(t) ? t : -Infinity, { tail: { entries, complete: true }, ownEntries: entries.slice(idx + 1), fields });
  }
  const held = fields?.assignee?.accountId === agent || entries.some((h) => assigneeItems(h).some((it) => it.from === agent));
  if (!held) return null; // the agent never held it: nothing to compare with (its clearance decides)
  if (!complete) throw unsure('the work item history is longer than Ouch can read, and the agent’s assignment is not in what it can');
  return removalsSince(jira, key, -Infinity, { tail, fields });
}

/**
 * The assignment snapshot that applies, or null (then the changelog fallback): a row with a reach list, not older
 * than the agent's latest assignment in the changelog tail (an older one is a previous assignment's: that walk
 * failed). tail: changelogTail of the item, or null when it could not be read (the snapshot then stands).
 */
export function snapshotInForce(snapshot, tail, agent) {
  if (!snapshot || !Array.isArray(snapshot.reach) || !Number.isFinite(Number(snapshot.atMs))) return null;
  const lastTo = (tail?.entries || []).filter((h) => assigneeItems(h).some((it) => it.to === agent)).map((h) => parseJiraTime(h.created)).filter(Number.isFinite);
  if (lastTo.length && Math.max(...lastTo) > Number(snapshot.atMs)) return null;
  return { atMs: Number(snapshot.atMs), reach: snapshot.reach.map(String) };
}

/** Protected items in the assignment snapshot that are not in currentReach (both lists of keys). */
export function reachCut(snapshot, currentReach) {
  if (!snapshot || !Array.isArray(snapshot.reach) || !Array.isArray(currentReach)) return [];
  const now = new Set(currentReach);
  return snapshot.reach.filter((id) => !now.has(id));
}

/** Most missing snapshot items re-checked one by one after a partial or capped graph read. */
export const MAX_RECHECKS = 5;

/**
 * Whether what the agent's item reached was cut since the agent was assigned (the tamper rule), one rule for the
 * validator and Rovo/MCP. All reads go through jira (the app: the snapshot was taken as the app).
 *   snapshot { atMs, reach }, currentReach and load ({ partial, truncated } of the move-time graph read):
 *     - protected items in the snapshot no longer in reach: if the read was whole, they are cut: { cut: [keys] }.
 *       After a partial or capped read each (up to MAX_RECHECKS) is re-checked from its own side (stillReached):
 *       cut ones { cut }, none confirmed but some undecided (or more than MAX_RECHECKS): { graphUnsure: true }.
 *     - a removal on the item between its assignment and the snapshot (the walk ran after a cut): { removal }.
 *   no snapshot: the changelog fallback, { removal } (tamperingSince).
 *   -> null when nothing was cut. Throws when the history cannot be read (the caller holds: fail closed).
 * stillReached(missingKey) -> 'reached' | 'cut' | 'unknown' (assessment.stillReached).
 */
export async function tamperFor(jira, key, { snapshot = null, currentReach = null, load = null, stillReached = null, fields, agent, readChangelog }) {
  if (snapshot) {
    if (!Array.isArray(currentReach)) throw unsure('the reach now is not known');
    const missing = reachCut(snapshot, currentReach);
    if (missing.length) {
      if (!load?.partial && !load?.truncated) return { cut: missing };
      if (typeof stillReached !== 'function') return { graphUnsure: true };
      const checked = missing.slice(0, MAX_RECHECKS);
      const answers = await Promise.all(checked.map((k) => stillReached(k).catch((e) => { if (e?.aborted) throw e; return 'unknown'; })));
      const cut = checked.filter((k, i) => answers[i] === 'cut');
      if (cut.length) return { cut };
      if (answers.some((x) => x !== 'reached') || missing.length > checked.length) return { graphUnsure: true };
    }
    // The gap between the assignment and the snapshot: a removal on the item there is already in the snapshot.
    const tail = await readChangelog();
    const entries = tail.entries || [];
    const lastTo = entries.filter((h) => assigneeItems(h).some((it) => it.to === agent)).map((h) => parseJiraTime(h.created)).filter(Number.isFinite);
    const startMs = lastTo.length ? Math.max(...lastTo) : -Infinity;
    const gap = removalsIn(entries, key).filter((r) => after(startMs)(r) && (!Number.isFinite(r.atMs) || r.atMs <= snapshot.atMs));
    const removal = latestOf(gap);
    return removal ? { removal } : null;
  }
  const removal = await tamperingSince(jira, key, { fields, agent, readChangelog });
  return removal ? { removal } : null;
}

/** Why an approval does not count, after the hold's reason (validator messages). */
export const APPROVAL_NOTES = Object.freeze({
  reassigned: ' (its approval was given before the work item was last reassigned, so it no longer counts)',
  unread: ' (its approval was not accepted: the work item history could not be read)',
  removed: ' (a link or label was removed after it was approved, so the approval no longer counts)',
});

/**
 * The person's approval that lets an agent's move through now: { approval, note, unsure? }. One rule for the
 * workflow validator, Rovo/MCP (assessment.approvalFor), the panel's approval status and the verdict property:
 *   - not revoked, for one of agentIds or for any agent (ANY_AGENT);
 *   - newer than the item's last assignee change (changelog) and than the agent's assignment snapshot (snapshot.atMs);
 *   - no link, parent or ouch-type-* label removed after it: from this item's changelog with a snapshot (the
 *     snapshot rule covers the rest), and from the items linked to it too without one (the fallback).
 * list: the approvals rows; snapshot: the agent's assignment snapshot or null; readChangelog() -> changelogTail of the item;
 * fields: the item's issuelinks, parent, subtasks (snapshot and fields may be async functions, read only if needed). A changelog that cannot be read: no approval (note unread). A
 * removal check that cannot finish: no approval and unsure (the validator holds the move).
 */
export async function approvalInForce(jira, key, { list, agentIds = [], snapshot: snap = null, readChangelog, fields: getFields }) {
  const ids = agentIds.filter(Boolean);
  if (!honouredApproval(list, { agentIds: ids, lastChangeMs: -Infinity })) return { approval: null, note: '' };
  // snapshot and fields may be given as functions (read only when an approval is there to check). A throw: none.
  const snapshot = typeof snap === 'function' ? await snap() : snap;
  let tail;
  try { tail = await readChangelog(); } catch (e) { if (e?.aborted) throw e; return { approval: null, note: APPROVAL_NOTES.unread }; }
  const snapMs = Number(snapshot?.atMs);
  const a = honouredApproval(list, { agentIds: ids, lastChangeMs: Math.max(lastAssigneeChangeMs(tail), Number.isFinite(snapMs) ? snapMs : -Infinity) });
  if (!a) return { approval: null, note: APPROVAL_NOTES.reassigned };
  let removal;
  try {
    const fields = typeof getFields === 'function' ? await getFields() : getFields;
    removal = await removalsSince(jira, key, Number(a.atMs), { tail, fields, linked: !snapshot });
  } catch (e) {
    if (e?.aborted) throw e;
    return { approval: null, note: APPROVAL_NOTES.unread, unsure: true, why: e.message };
  }
  if (removal) return { approval: null, note: APPROVAL_NOTES.removed };
  return { approval: a, note: '' };
}

function withTimeout(promise, ms, onTimeout = () => {}) {
  let timer;
  const guard = new Promise((_, reject) => { timer = setTimeout(() => { onTimeout(); reject(Object.assign(new Error(`timed out after ${ms} ms`), { timeout: true })); }, ms); });
  return Promise.race([promise, guard]).finally(() => clearTimeout(timer));
}

/** Observe-only: the move goes through; what the guard would have said is kept (recorded as the message). */
const observed = (source, message) => ({ result: true, decision: WOULD_BLOCK, source, wouldBlock: message });

const abortError = () => Object.assign(new Error('the validator gave up on this check'), { aborted: true });
const DEADLINE = Symbol('deadline');

/**
 * Whether what Ouch stored shows an account as an AI agent (index.js knownAgent reads the evidence from Forge SQL):
 *   agentLane      a lane it holds that was not opened on a person's token (not through MCP or Rovo)
 *   agentVerdict   a cached agent verdict for it (the assignment walk or this validator)
 *   pauseEvent     an admin paused or resumed it on the activity page
 *   rovoMcpCaller  a Rovo or MCP check (or lane) recorded for it: those run as the signed-in person, so the account
 *                  is a person's
 * A pause event alone does not make a Rovo/MCP caller an agent: pausing "Dewi (through Rovo)" only stops Ouch's
 * Rovo/MCP checks for that login and never blocks Dewi's own Jira moves.
 */
export function knownAgentFrom({ agentLane = false, agentVerdict = false, pauseEvent = false, rovoMcpCaller = false } = {}) {
  const on = (v) => v === true || Number(v) === 1;
  return on(agentLane) || on(agentVerdict) || (on(pauseEvent) && !on(rovoMcpCaller));
}

/**
 * Decides one transition. Payload from Jira: { issue: { key, id }, transition: { from, to }, user: { accountId },
 * configuration, modifiedFields }. jira(path, opts) reads as the app (index.js gives it at most one retry, with
 * Retry-After capped at 1 s). deps:
 *   cachedVerdict({ issueKey, accountId }) -> { verdict, score, reason, atMs, nodes?, handoff?, inputsHash?, breach?, reach? } | null
 *   saveVerdict({ issueKey, accountId, verdict, score, reason, atMs, nodes, handoff, inputsHash, breach, reach, via })
 *     reach: the protected items in reach (assessment.protectedReach); via 'validator' (the walker saves 'assign')
 *   assignmentSnapshot({ issueKey, accountId }) -> { atMs, reach: [keys] } | null   the newest assignment walk's
 *     reach for that agent (agent_verdicts via 'assign'); a throw holds the move; without the dep: the fallback
 *     breach: the verdict had a clearance breach (refused even on warn); a cached row without it is not reused
 *   recordDecision({ issueKey, transitionTo, accountId, decision, verdict, source, message, score?, approvedBy? })
 *     decision: 'allowed' | 'blocked' | 'overridden' | 'would-block' (observe-only; message: what it would have said).
 *     The panel's simulated move: one row with accountId null and source GUARD_SEEN.
 *   pausedFor(accountId) -> { paused } | null                     (the kill switch; a throw holds the move)
 *   approvalsFor(issueKey) -> [{ agentId, approvedBy, atMs, revokedAtMs }]  (the approvals table)
 *   selfAccountId() -> Ouch's own app account id                 (the panel's simulated agent move)
 *   knownAgent(accountId) -> boolean                              (an account Ouch has seen as an agent)
 *   appAccounts() -> { agents: [accountId], notAgents: [accountId] }  (the admin's lists, activity page)
 *   settingsFor(projectKey) -> resolved settings                  (settings.js settingsReader)
 *   lanes   a lanes.laneDesk; without it lanes are not checked
 *   budget  { usage(day), record(row) -> id, remove(id) }; without it the budget is not checked
 *   now() -> ms, log(msg), timeoutMs, deadlineMs, freshMs, graphLimits
 * Returns { result, errorMessage? } as Jira expects, plus `decision` and `source` for logs and tests (and
 * `wouldBlock`, the message, on an observe-only would-block).
 */
export async function validateTransition(payload = {}, jira, deps = {}) {
  const { deadlineMs = DEADLINE_MS, log = () => {}, recordDecision = async () => {} } = deps;
  const ctl = { aborted: false, agent: false, simulated: false, selfUnknown: false, rec: { issueKey: null, accountId: null } };
  const transitionTo = String(payload.transition?.to?.id ?? payload.transition?.to?.name ?? payload.transition?.to ?? '').slice(0, 64) || null;
  // Every Jira read goes through here: once the deadline has passed nothing more is sent.
  const guarded = async (path, opts) => {
    if (ctl.aborted) throw abortError();
    return jira(path, opts);
  };
  const marker = async (out, rec) => {
    try { await recordDecision({ transitionTo, issueKey: rec.issueKey, accountId: null, decision: out.decision, source: GUARD_SEEN, message: out.errorMessage ?? out.wouldBlock ?? null, mover: 'mover:self' }); } catch (e) { log(`guard marker not recorded: ${e.message}`); }
  };
  const record = async (out, rec) => {
    if (ctl.simulated) {
      // The panel resolver records the simulated move with the person who clicked. Here only a marker without an
      // actor (the activity page leaves it out): the guard ran on this transition.
      log(`validator: simulated agent move on ${rec.issueKey}: ${out.decision} (${out.source})`);
      await marker(out, rec);
      return;
    }
    try { await recordDecision({ transitionTo, ...rec, decision: out.decision, source: out.source, message: out.errorMessage ?? out.wouldBlock ?? null }); } catch (e) { log(`decision not recorded: ${e.message}`); }
    // Ouch's own account could not be read: this may be the panel's simulated move, so the marker is left too (the
    // panel must never read a missing marker as a missing guard).
    if (ctl.selfUnknown) await marker(out, rec);
  };
  let timer;
  const deadline = new Promise((resolve) => { timer = setTimeout(() => resolve(DEADLINE), deadlineMs); });
  const work = decide(payload, guarded, { ...deps, log }, ctl, record).catch((e) => {
    if (e?.aborted) return DEADLINE;
    log(`validator: unexpected failure: ${e?.message}`);
    return { unexpected: true };
  });
  const first = await Promise.race([work, deadline]);
  clearTimeout(timer);
  if (first !== DEADLINE && !first?.unexpected) return first;
  ctl.aborted = true;
  const why = first === DEADLINE ? `the check took longer than ${Math.round(deadlineMs / 1000)} s` : 'the check failed';
  const source = first === DEADLINE ? 'deadline' : 'error';
  const out = !ctl.agent ? { result: true, decision: 'allowed', source }
    : ctl.observe ? observed(source, unsureMessage(why, ctl.rec.issueKey))
      : { result: false, errorMessage: unsureMessage(why, ctl.rec.issueKey), decision: 'blocked', source };
  log(`validator: ${ctl.rec.issueKey ?? 'a work item'}: ${why}; ${out.result ? 'allowed (not known to be an agent’s move)' : 'held (an agent’s move)'}`);
  await record(out, ctl.rec);
  return out;
}

async function decide(payload, jira, deps, ctl, record) {
  const {
    cachedVerdict = async () => null, saveVerdict = async () => {}, pausedFor = async () => null, approvalsFor = null, assignmentSnapshot = null,
    selfAccountId = null, knownAgent = null, appAccounts = null, settingsFor, lanes = null, budget = null,
    now = Date.now, log, timeoutMs = TIMEOUT_MS, freshMs = FRESH_MS, graphLimits = GRAPH_LIMITS,
  } = deps;
  const done = async (out, rec) => {
    if (ctl.aborted) return out; // the deadline already answered and recorded
    // Observe-only (enforce: false): a hold is recorded as what it would have been, and the move goes through.
    if (ctl.observe && !out.result && !ALWAYS_HOLD.has(out.source)) out = observed(out.source, out.errorMessage);
    await record(out, rec);
    return out;
  };
  const allow = (source, extra = {}) => ({ result: true, decision: source === 'override' ? 'overridden' : 'allowed', source, ...extra });
  const block = (source, errorMessage) => ({ result: false, errorMessage, decision: 'blocked', source });
  // Writes stop once the deadline has answered: a held move leaves no lane, budget row or cached verdict behind.
  // A write already in flight when the deadline comes is undone (a lane it opened is dropped, a row removed).
  const live = () => { if (ctl.aborted) throw abortError(); };
  const w = {
    lanes: lanes && {
      start: async (args) => {
        live();
        const st = await lanes.start(args);
        if (ctl.aborted) { if (st?.created) await lanes.drop(st.lane, 'deadline').catch(() => {}); throw abortError(); }
        return st;
      },
      release: async (args) => { live(); return lanes.release(args); },
      dedupe: async (args) => { live(); return lanes.dedupe ? lanes.dedupe(args) : null; },
    },
    budget: budget && {
      usage: (day) => budget.usage(day),
      record: async (row) => {
        live();
        const id = await budget.record(row);
        if (ctl.aborted) { if (id != null && budget.remove) await budget.remove(id).catch(() => {}); throw abortError(); }
        return id;
      },
      remove: budget.remove ? (id) => budget.remove(id) : undefined,
    },
    saveVerdict: async (v) => { live(); return saveVerdict(v); },
  };

  // Who is moving the item, first: Ouch's own app account (the panel's simulated move) is known before anything
  // else is read, so every path below leaves the guard marker the panel looks for.
  let userId = null;
  try { userId = payload.user?.accountId ? validAccountId(payload.user.accountId) : null; } catch { userId = null; }
  let selfId = null;
  let selfFailed = false;
  if (userId && selfAccountId) {
    try { selfId = await selfAccountId(); } catch (e) { selfFailed = true; log(`validator: Ouch's own account not read (${e.message}); an app mover is judged as an AI agent`); }
  }
  const simulated = !!(userId && selfId && userId === selfId);
  ctl.simulated = simulated;
  ctl.selfUnknown = selfFailed;

  let key;
  try { key = validKey(payload.issue?.key); } catch {
    // The create transition can run before the item has a key. Ouch only guards existing agent work.
    log(`validator: no usable work item key (${String(payload.issue?.key ?? 'none').slice(0, 20)}), allowed`);
    return done(allow('no-key'), { issueKey: null, accountId: null });
  }
  ctl.rec = { issueKey: key, accountId: null };

  // The mover's account type is asked of Jira directly (GET /rest/api/3/user, read:jira-user), in parallel with
  // the item read, so a slow site still knows a person's move before the deadline.
  const direct = userId
    ? jira(`/rest/api/3/user?accountId=${encodeURIComponent(userId)}`).then((u) => ({ type: u?.accountType ?? null, error: false }), (e) => {
      if (e?.aborted) return { type: null, error: true };
      if (statusOf(e) === 404) return { type: null, error: false };
      log(`validator: account type of the mover not read (${e.message}); using what Jira data shows`);
      return { type: null, error: true };
    })
    : Promise.resolve({ type: null, error: true });

  let issue;
  try {
    issue = await jira(`/rest/api/3/issue/${encodeURIComponent(key)}?fields=assignee,reporter,creator,labels,updated,issuelinks,parent,subtasks`);
  } catch (e) {
    if (e?.aborted) throw e;
    // Without the item Ouch cannot tell whether an agent holds it, and it never blocks people, so it lets
    // the transition through and logs why. (Jira itself refuses transitions on items that do not exist.)
    log(`validator: ${key} could not be read (${statusOf(e) === 404 ? 'not found' : e.message}), allowed`);
    return done(allow(statusOf(e) === 404 ? 'not-found' : 'unreadable'), { issueKey: key, accountId: null });
  }
  const fields = issue.fields || {};
  const assignee = fields.assignee;
  const assigneeApp = assignee?.accountType === 'app' && assignee.accountId ? assignee.accountId : null;
  // An item an AI agent holds: if the deadline comes before Ouch knows who is moving it, the move is held.
  if (assigneeApp) { ctl.agent = true; ctl.rec = { issueKey: key, accountId: assigneeApp }; }

  // The changelog is read at most once (account types of its authors, the assignee history).
  let changelog;
  const readChangelog = () => (changelog ??= changelogTail(jira, key));

  // The category of the status the transition goes to: 'new', 'indeterminate', 'done' or null (unknown).
  const toId = payload.transition?.to?.id ?? null;
  let category;
  const targetCategory = async () => {
    if (category === undefined) {
      category = null;
      if (toId != null && /^\d{1,12}$/.test(String(toId))) {
        try { category = (await jira(`/rest/api/3/status/${encodeURIComponent(String(toId))}`))?.statusCategory?.key ?? null; } catch (e) { if (e?.aborted) throw e; log(`validator: status ${toId} not read (${e.message})`); }
      }
    }
    return category;
  };

  // Fallback chain when the direct lookup fails or finds nothing: the item's people, its changelog authors, accounts
  // Ouch knows as agents, then a JQL search for an item the account is assigned or reported.
  const typeOf = async (id) => {
    const onIssue = [fields.assignee, fields.reporter, fields.creator].find((u) => u?.accountId === id)?.accountType;
    if (onIssue) return onIssue;
    try {
      const { entries } = await readChangelog();
      const author = [...entries].reverse().find((h) => h.author?.accountId === id)?.author;
      if (author?.accountType) return author.accountType;
    } catch (e) { if (e?.aborted) throw e; log(`validator: changelog of ${key} not read (${e.message})`); }
    if (knownAgent) { try { if (await knownAgent(id)) return 'app'; } catch (e) { log(`validator: known agents not read (${e.message})`); } }
    try {
      const res = await jira('/rest/api/3/search/jql', { method: 'POST', body: { jql: `assignee = "${id}" OR reporter = "${id}" ORDER BY updated DESC`, fields: ['assignee', 'reporter'], maxResults: 1 } });
      const f = res.issues?.[0]?.fields || {};
      return [f.assignee, f.reporter].find((u) => u?.accountId === id)?.accountType ?? null;
    } catch (e) { if (e?.aborted) throw e; return null; }
  };
  const looked = await direct;
  const userType = simulated ? 'app' : looked.type ?? (userId ? await typeOf(userId) : null);

  // Admin lists (activity page): apps that are AI agents, and apps that are not (Jira Automation, integrations).
  let listed = { agents: new Set(), notAgents: new Set() };
  if (appAccounts) {
    try { const l = await appAccounts(); listed = { agents: new Set(l?.agents || []), notAgents: new Set(l?.notAgents || []) }; } catch (e) { log(`validator: app account lists not read (${e.message}); judged without them`); }
  }
  const holder = assigneeApp && !listed.notAgents.has(assigneeApp) ? assigneeApp : null;
  /** An app account with open assigned work (an AI agent's work queue), or one Ouch has already seen as an agent. */
  const isKnownAgent = async (id) => {
    if (knownAgent) { try { if (await knownAgent(id)) return true; } catch (e) { log(`validator: known agents not read (${e.message})`); } }
    try {
      const res = await jira('/rest/api/3/search/jql', { method: 'POST', body: { jql: `assignee = "${id}" AND statusCategory != Done ORDER BY updated DESC`, fields: ['summary'], maxResults: 1 } });
      return (res.issues || []).length > 0;
    } catch (e) { if (e?.aborted) throw e; return false; }
  };
  /** The app held this item before, or made its last assignee change (reassign or unassign, then move). */
  const heldBefore = async (id) => {
    try {
      const { entries } = await readChangelog();
      const changes = entries.filter((h) => (h.items || []).some((it) => it.field === 'assignee'));
      if (changes.at(-1)?.author?.accountId === id) return true;
      return changes.some((h) => h.items.some((it) => it.field === 'assignee' && (it.from === id || it.to === id)));
    } catch (e) { if (e?.aborted) throw e; log(`validator: changelog of ${key} not read (${e.message})`); return false; }
  };
  /** A pause recorded for the app: an admin treated it as an AI agent. A failed read says nothing here. */
  const isPaused = async (id) => { try { return !!(await pausedFor(id))?.paused; } catch { return false; } };

  // A move that is not an AI agent's. People are never blocked. Finishing an item releases its lanes.
  const notAgentMove = async (source, why, mover) => {
    ctl.agent = false;
    if (source === 'person') ctl.selfUnknown = false; // a person (or non-app) account is never Ouch's own
    ctl.rec = { issueKey: key, accountId: null, mover: `mover:${mover}` };
    log(`validator: ${key} moved by ${why}, allowed`);
    if (lanes) {
      try {
        if ((await lanes.open()).some((l) => l.issueKey === key) && (await targetCategory()) === 'done') await w.lanes.release({ issueKey: key, why: 'done' });
      } catch (e) { if (e?.aborted) throw e; log(`validator: lanes on ${key} not released (${e.message})`); }
    }
    return done(allow(source), { issueKey: key, accountId: null, mover: `mover:${mover}` });
  };
  if (userType === 'atlassian' && !simulated) return notAgentMove('person', 'a person', 'person');

  // Who the move is judged as:
  //   self              Ouch's own app account: the panel's simulated agent move
  //   admin-agent       an app an admin listed as an AI agent (even with nothing assigned: then it fails closed)
  //   assignee          the app account the item is assigned to
  //   known-agent       an app with open assigned work, an open lane, a recorded agent verdict or a pause event
  //   former-assignee   an app that held this item before or made its last assignee change (reassign/unassign, move)
  //   paused-agent      an app an admin paused
  //   *-fallback        an app not known as an agent (Jira Automation, an integration), an app an admin listed as
  //                     not an AI agent, or a mover whose type could not be looked up: the assignee rule decides
  //                     (an item an AI agent holds is judged as that agent's move, anything else passes)
  //   non-app-allowed   a mover Jira says is not an app (a customer account): allowed, as people are
  //   unknown-allowed   no source says the mover is an app and the lookup did not fail: allowed
  let agent = null;
  let mover;
  if (simulated) { agent = selfId; mover = 'self'; }
  else if (userId && listed.notAgents.has(userId)) mover = 'admin-not-agent-fallback';
  else if (userId && listed.agents.has(userId)) { agent = userId; mover = 'admin-agent'; }
  else if (userType === 'app') {
    if (userId === assigneeApp) { agent = userId; mover = 'assignee'; }
    else if (await isKnownAgent(userId)) { agent = userId; mover = 'known-agent'; }
    else if (await heldBefore(userId)) { agent = userId; mover = 'former-assignee'; }
    else if (await isPaused(userId)) { agent = userId; mover = 'paused-agent'; }
    // Ouch's own account could not be read: this app may be Ouch (the panel's simulated move). It is not known as
    // an agent, so the assignee rule decides as for any other app (Jira Automation); the guard marker is left too.
    else if (selfFailed) { mover = 'self-unknown-fallback'; log(`validator: ${key} moved by an app while Ouch's own account is unknown; the assignee rule decides`); }
    else mover = 'automation-fallback';
  } else if (userType) return notAgentMove('person', `an account that is not an app (${String(userType).slice(0, 16)})`, 'non-app-allowed');
  else if (userId && !looked.error) return notAgentMove('person', 'an account no source shows as an app', 'unknown-allowed');
  else mover = 'unknown-fallback';
  if (!agent) {
    if (!holder) return notAgentMove(mover === 'unknown-fallback' ? 'human' : 'app', mover === 'unknown-fallback' ? 'an account of unknown type, on an item no AI agent holds' : 'an app that is not an AI agent, on an item no AI agent holds', mover);
    agent = holder;
    log(`validator: ${key} moved by ${userId ? (mover === 'unknown-fallback' ? 'an account whose type could not be looked up' : 'an app that is not known as an AI agent') : 'an account not given'}; judged as the assigned AI agent's move`);
  }

  ctl.agent = true;
  const rec = { issueKey: key, accountId: agent, mover: `mover:${mover}` };
  ctl.rec = rec;
  const settings = async () => (settingsFor ? settingsFor(projectOf(key)) : builtInFor(projectOf(key)));
  // Observe-only for this project? Settings that cannot be read resolve to the strictest, which enforce.
  try { ctl.observe = !enforces(await settings()); } catch (e) { log(`validator: settings of ${key} not read (${e.message}); enforcing`); ctl.observe = false; }

  // Kill switch: the agent moving it and the app account holding it. Unreadable: held.
  const pauseIds = [...new Set([simulated ? null : agent, holder].filter(Boolean))];
  try {
    const states = await Promise.all(pauseIds.map((id) => pausedFor(id)));
    if (states.some((s) => s?.paused)) return done(block('paused', pausedMessage()), rec);
  } catch (e) {
    log(`validator: pause state for ${key} not read (${e.message}); held`);
    return done(block('pause-unreadable', pauseUnreadableMessage()), rec);
  }

  const needNodes = !!(lanes || budget);
  // After an allowed or approved move: count it in the daily budget (if not reserved already), open the lane
  // (In Progress) or release it (Done). Bookkeeping never turns an allowed move into a blocked one.
  const afterAllow = async (out, nodes, { shared = false, laneOpened = false, counted = false } = {}) => {
    if (!out.result || simulated) return out;
    const cat = needNodes ? await targetCategory() : null;
    if (budget && !counted && cat !== 'new') {
      if (nodes) {
        try {
          const rows = await budget.usage(utcDay(now()));
          if (!rows.some((r) => r.issueKey === key && r.agentId === agent)) await w.budget.record(usageRow({ issueKey: key, agentId: agent, nodes, atMs: now() }));
        } catch (e) { log(`validator: budget use of ${key} not recorded (${e.message})`); }
      } else log(`validator: no radius recorded for ${key}, so this move is not counted in the daily budget`);
    }
    if (lanes) {
      try {
        if (cat === 'indeterminate' && !laneOpened) await w.lanes.start({ issueKey: key, agentId: agent, nodes: nodes ?? [{ id: key, type: 'work' }], via: 'validator', shared });
        else if (cat === 'done') await w.lanes.release({ issueKey: key, why: 'done' });
      } catch (e) { log(`validator: lane of ${key} not updated (${e.message})`); }
    }
    return out;
  };

  // The agent's assignment snapshot (the protected items its item reached when it was assigned; the assignment
  // walk records it). The panel's simulated move uses the snapshot of the agent holding the item. Unreadable: held.
  const snapAgent = simulated ? holder : agent;
  let snapshot = null;
  if (snapAgent && assignmentSnapshot) {
    try { snapshot = await assignmentSnapshot({ issueKey: key, accountId: snapAgent }); } catch (e) {
      log(`validator: assignment snapshot of ${key} not read (${e.message}); held`);
      return done(block('error', unsureMessage('the agent’s assignment record could not be read', key)), rec);
    }
    if (snapshot) {
      // A row from before snapshots, or one older than the agent's latest assignment (that walk failed): fallback.
      let tail = null;
      try { tail = await readChangelog(); } catch (e) { if (e?.aborted) throw e; /* the snapshot stands */ }
      snapshot = snapshotInForce(snapshot, tail, snapAgent);
      if (!snapshot) log(`validator: no current assignment snapshot for ${key}; changelog fallback`);
    }
  }

  // Tampering after the verdict: the snapshot rule, or without a snapshot the changelog fallback. { tamper } or
  // { unreadable, why } (the history could not be read in full: the move is held).
  const tamperCheck = (currentReach, load, guardHops) => tamperFor(jira, key, {
    snapshot, currentReach, load, fields, agent: snapAgent, readChangelog,
    stillReached: (missing) => stillReached(jira, key, missing, { guardHops }), // its own walk, on GRAPH_LIMITS
  })
    .then((tamper) => ({ tamper }), (e) => {
      if (e?.aborted) throw e;
      log(`validator: history of ${key} not read in full (${e.message}); held`);
      return { unreadable: true, why: e.unsure ? e.message : null };
    });
  const historyUnreadable = (why = null) => block('error', unsureMessage(why ? `the work item history could not be read in full: ${why}` : 'the work item history could not be read', key));

  // A person's approval (approvals table): the shared rule (approvalInForce).
  let note = '';
  if (approvalsFor) {
    let list = [];
    try { list = await approvalsFor(key); } catch (e) { log(`validator: approvals of ${key} not read (${e.message})`); }
    const matchIds = simulated ? [selfId, holder] : [agent];
    const a = await approvalInForce(jira, key, { list, agentIds: matchIds, snapshot, readChangelog, fields });
    if (a.unsure) return done(historyUnreadable(a.why), rec);
    if (a.approval) {
      const known = needNodes ? await cachedVerdict({ issueKey: key, accountId: agent }).catch(() => null) : null;
      const out = await afterAllow(allow('override'), known?.nodes ?? null, { shared: true });
      return done(out, { ...rec, approvedBy: a.approval.approvedBy });
    }
    note = a.note;
  }
  if (!note && (fields.labels || []).includes(OVERRIDE_LABEL)) note = ` (the ${OVERRIDE_LABEL} label alone does not approve it)`;

  // The verdict: clearance first (its inputs decide whether a cached verdict still applies), then a fresh
  // recorded verdict for the same inputs, else a walk.
  let v;
  let inner = false;
  const signal = { get aborted() { return ctl.aborted || inner; } };
  try {
    v = await withTimeout((async () => {
      const clearance = simulated
        ? await clearanceFor(jira, 'panel', { issueKey: key, settingsFor })
        : await clearanceFor(jira, 'trigger', { issueKey: key, agentAccountId: agent, settingsFor, includeIssue: agent === assignee?.accountId });
      const inputsHash = verdictInputs(clearance);
      // With a snapshot the reach must come from this move's own walk: the newest cached row is often the
      // assignment snapshot itself, and comparing it with itself would let a cut through.
      if (!snapshot) try {
        const c = await cachedVerdict({ issueKey: key, accountId: agent });
        const updated = parseJiraTime(fields.updated);
        if (c && now() - c.atMs <= freshMs && Number.isFinite(updated) && updated <= c.atMs && c.inputsHash === inputsHash && typeof c.breach === 'boolean'
          && ['pass', 'warn', 'stop'].includes(c.verdict) && (!needNodes || Array.isArray(c.nodes))) {
          return { verdict: c.verdict, score: c.score, reason: c.reason || `risk ${c.score}/100`, handoff: c.handoff || '', breach: c.breach, nodes: c.nodes ?? null, source: 'cache' };
        }
      } catch (e) { log(`validator: cached verdict for ${key} not read (${e.message}); walking the graph`); }
      let laneList = null;
      if (lanes) { try { laneList = await lanes.open(); } catch { laneList = null; } }
      const actor = { ...resolveActor(simulated ? { via: 'panel', actorKind: 'agent' } : { via: 'trigger', actorKind: 'agent' }), accountId: agent };
      const { graph, rawResult: result, extras, clearance: effective } = await runAssessment(jira, key, { actor, clearance, graphLimits, signal, ...(laneList ? { lanes: { open: laneList, nowMs: now() } } : {}) });
      const breach = !!result.breach;
      const refused = result.verdict === 'stop' || breach;
      const reason = refused ? stopReason(graph, result, { clearance }) : null;
      const handoff = refused ? handoffSentence(extras.handoff, { names: false }) : '';
      try { await w.saveVerdict({ ...rec, verdict: result.verdict, score: result.score, reason, nodes: extras.laneNodes, handoff, inputsHash, breach, reach: extras.reach, via: 'validator', atMs: now() }); } catch (e) { log(`verdict not cached: ${e.message}`); }
      return { verdict: result.verdict, score: result.score, reason, handoff, breach, nodes: extras.laneNodes, reach: extras.reach, load: extras.load, guardHops: effective?.guardHops ?? 2, source: 'computed' };
    })(), timeoutMs, () => { inner = true; });
  } catch (e) {
    if (e?.aborted && ctl.aborted) throw e;
    log(`validator: assessment of ${key} failed: ${e.message}`);
    const why = e.timeout ? `the check took longer than ${Math.round(timeoutMs / 1000)} s` : 'the check failed';
    return done(block(e.timeout ? 'timeout' : 'error', unsureMessage(why, key)), rec);
  }
  const rv = { ...rec, verdict: v.verdict, score: v.score };
  // Fail closed means refused: a stop, or any clearance breach (outside reach, no assigned work, a rejected
  // delegation, a protected item), even one the engine scored only as a warn.
  if (v.verdict === 'stop' || v.breach) return done(block(v.source, stopMessage(`${v.reason}${note}`, v.handoff, key)), rv);
  // The verdict lets it through: unless what the item reached at assignment was cut since (snapshot rule), or
  // without a snapshot a link, parent or label was removed since the agent was assigned (changelog fallback).
  const t = await tamperCheck(v.reach, v.load, v.guardHops);
  if (t.unreadable) return done(historyUnreadable(t.why), rv);
  if (t.tamper?.cut) return done(block('tamper', cutMessage(t.tamper.cut, key)), rv);
  if (t.tamper?.graphUnsure) return done(block('error', graphUnsureMessage(key)), rv);
  if (t.tamper?.removal) return done(block('tamper', tamperMessage(removalText(t.tamper.removal), key)), rv);

  const cat = needNodes ? await targetCategory() : null;
  let opened = null;
  let laneOpened = false;
  const dropOpened = async () => {
    if (opened) await lanes.drop(opened).catch((e) => log(`validator: lane of ${key} not dropped (${e.message})`));
  };
  // Lane lock: another app agent's lane that was there first and shares a service, code or high-risk item.
  if (lanes && cat !== 'new') {
    let open;
    try {
      if (cat === 'indeterminate' && !simulated) {
        // Insert, re-read, decide: this agent's lane is in the registry before the order is decided.
        const st = await w.lanes.start({ issueKey: key, agentId: agent, nodes: v.nodes || [], via: 'validator' });
        laneOpened = true;
        if (st?.created) { opened = st.lane; await w.lanes.dedupe({ issueKey: key, agentId: agent }); }
        open = lanes.refresh ? await lanes.refresh() : await lanes.open();
      } else open = await lanes.open();
    } catch (e) {
      log(`validator: lanes not read (${e.message})`);
      await dropOpened();
      return done(block('error', unsureMessage('the lane registry could not be read', key)), rv);
    }
    const holding = open.filter((l) => l.agentId === agent || blocksAgents(l));
    const { own, collision } = collisionFor({ nodes: v.nodes || [], lanes: holding, nowMs: now(), agentIds: [agent], laneItem: key, issueKey: key });
    if (collision && !collision.approved) {
      if (opened) await dropOpened();
      // Recorded on the agent's own lane (activity row, realtime ping to both items) the first time it is seen.
      else if (own && !laneOpened && !simulated) await w.lanes.start({ issueKey: key, agentId: agent, nodes: v.nodes || [], via: 'validator' }).catch((e) => log(`validator: collision not recorded (${e.message})`));
      return done(block('collision', cut(collisionMessage(collision, key, note), MAX_MESSAGE)), rv);
    }
  }
  // Daily blast budget: reserve, re-read, decide.
  let counted = false;
  if (budget && cat !== 'new' && !simulated) {
    let r;
    try {
      r = await reserveBudget(w.budget, { issueKey: key, agentId: agent, nodes: v.nodes || [], settings: await settings(), nowMs: now() });
    } catch (e) {
      log(`validator: budget not read or reserved (${e.message})`);
      await dropOpened();
      return done(block('error', unsureMessage('the daily budget could not be read', key)), rv);
    }
    if (r.over) {
      await dropOpened();
      return done(block('budget', cut(r.over.message, MAX_MESSAGE)), rv);
    }
    counted = true;
  }
  if (ctl.aborted) {
    // The deadline answered "held" while this ran: undo what this move wrote.
    await dropOpened();
    throw abortError();
  }
  const out = await afterAllow(allow(v.source, { verdict: v.verdict }), v.nodes, { laneOpened, counted });
  return done(out, rv);
}
