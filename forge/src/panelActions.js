// Actions on the Jira issue panel: ask the next expert to review, a person's approval for an AI agent's work item
// (an approvals row the workflow validator honours, mirrored by the ouch-approved label), and a simulated AI agent
// move (tryAgentMove) so anyone can see the workflow guard refuse an agent. No Forge imports: index.js passes a
// Jira request function that runs as the signed-in user, so Jira's own permission checks apply and the comment or
// label change shows as the person who clicked.
//
// The work item is always the one the panel is open on (context), never a key from the browser. The payload
// only says which action to run. The reviewer is worked out again here from the graph, so the browser cannot
// choose whom Ouch mentions.
import { validKey } from './graphSource.js';
import { resolveActor, clearanceFor, runAssessment } from './assessment.js';
import { OVERRIDE_LABEL, ANY_AGENT, WOULD_BLOCK, approvalInForce, changelogTail, snapshotInForce } from './validator.js';
import { guardSteps } from './seed.js';
import { reviewerOf } from './handoff.js';
import { projectOf } from './settings.js';
import { isJiraAdmin, pauseState } from './activity.js';

export const PANEL_MODULE = 'ouch-panel';
export { OVERRIDE_LABEL };
// Thrown by @forge/api when the user has not yet granted the app access; Forge turns it into a consent prompt.
const NEEDS_AUTH = 'NEEDS_AUTHENTICATION_ERR';
const VERDICT_WORD = { stop: 'Ouch flagged this as risky', warn: 'Ouch suggests a second pair of eyes', pass: 'Ouch found nothing risky' };

const statusOf = (e) => Number(/\((\d{3})\)/.exec(e?.message || '')?.[1]) || null;
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
// An engine reason in everyday words for a comment people read: no "Outside clearance:" label, no hop counts, and a
// node's type said once ("the decision "retries max 3" (PAY-11)", not "decision "PAY-11 Decision: retries max 3"").
const away = (n) => `${n === '1' ? '1 link' : `${n} links`} away`;
const tidy = (s) => {
  const t = String(s);
  const m = /^Outside clearance: reaches (\w+) "(?:([A-Z][A-Z0-9_]{0,9}-\d+) )?([^"]*)" in (\d+) hops?(?:\(s\))?$/.exec(t);
  if (m) {
    const name = m[3].replace(new RegExp(`^${m[1]}:\\s*`, 'i'), '');
    return `It's linked to the ${m[1] === 'decision' ? 'team decision' : m[1]} "${name}"${m[2] ? ` (${m[2]})` : ''}, ${away(m[4])}, which is outside the AI agent's work`;
  }
  return t
    .replace(/^Outside clearance:\s*/, 'Outside the AI agent\'s work: ')
    .replace(/^Reaches (.+) in (\d+) hops?(?:\(s\))?$/, (_, what, n) => `It can affect ${what} (${away(n)})`)
    .replace(/\s+in (\d+) hops?(?:\(s\))?/g, (_, n) => ` (${away(n)})`)
    .replace(/^Same path as (.+?) \(\d+% of its path([^)]*)\)/, (_, inc, rest) => `It follows the same route as ${inc}${rest ? ` (${rest.replace(/^,\s*/, '')})` : ''}`);
};

// The graph read skips items it cannot fetch, which would hide a consent error; remember one and rethrow it.
function watchConsent(jira) {
  const seen = { error: null };
  const wrapped = async (...args) => {
    try {
      return await jira(...args);
    } catch (e) {
      if (e?.name === NEEDS_AUTH) seen.error = e;
      throw e;
    }
  };
  return { wrapped, seen };
}

function panelKey(context) {
  if (context?.moduleKey !== PANEL_MODULE) return null;
  try {
    return validKey(context.extension?.issue?.key);
  } catch {
    return null;
  }
}

// The reviewer rule (next expert of a single point in the radius, else the closest person) lives in handoff.js,
// shared with the handoff block of a stopped verdict.
export { reviewerOf };

/** One-line ADF comment: "@Name, could you take a look before this goes ahead? Ouch flagged this as risky. <reason>." */
export function reviewComment(reviewer, result) {
  const who = reviewer.accountId
    ? { type: 'mention', attrs: { id: reviewer.accountId, text: `@${reviewer.label}` } }
    : { type: 'text', text: reviewer.label };
  const why = result.reasons?.[0] ? ` ${cut(tidy(result.reasons[0]), 200).replace(/\.?$/, '.')}` : '';
  const text = `, could you take a look before this goes ahead? ${VERDICT_WORD[result.verdict] ?? 'Ouch checked this change'}.${why}`;
  return { version: 1, type: 'doc', content: [{ type: 'paragraph', content: [who, { type: 'text', text }] }] };
}

/** Resolver "askReview": payload { actorKind? } picks which view's reasons go into the comment. */
export async function askReview({ payload, context } = {}, jira, { settingsFor, pausedFor, reviewerFor } = {}) {
  const key = panelKey(context);
  if (!key) return { ok: false, error: 'Ouch can only ask for a review from the work item panel.' };
  const { wrapped, seen } = watchConsent(jira);
  jira = wrapped;
  try {
    const actor = resolveActor({ via: 'panel', actorKind: payload?.actorKind === 'agent' ? 'agent' : 'human' });
    const clearance = actor.kind === 'agent' ? await clearanceFor(jira, 'panel', { issueKey: key, settingsFor }) : null;
    const settings = actor.kind === 'human' && settingsFor ? await settingsFor(projectOf(key)) : null;
    const out = await runAssessment(jira, key, { actor, clearance, settings, pausedFor });
    if (seen.error) throw seen.error;
    if (out.result.verdict === 'pass') return { ok: false, error: 'Ouch found nothing risky here, so there\'s nothing to review.' };
    // The same resolution as the panel's button (teamwork.js resolveReviewer: cache, Teamwork Graph, Jira), so the
    // comment mentions exactly the person the button names.
    const pick = reviewerFor ? await reviewerFor({ graph: out.graph, result: out.result, extras: out.extras, issueKey: key }) : null;
    const reviewer = pick?.person ? { id: pick.person.id, label: pick.person.label, accountId: pick.person.accountId ?? null } : reviewerOf(out);
    if (!reviewer) return { ok: false, error: 'Ouch couldn\'t find anyone who knows this area. Pick a reviewer in Jira.' };
    await jira(`/rest/api/3/issue/${encodeURIComponent(key)}/comment`, { method: 'POST', body: { body: reviewComment(reviewer, out.result) } });
    return { ok: true, reviewer: reviewer.label, mentioned: !!reviewer.accountId, source: pick?.source ?? 'jira' };
  } catch (e) {
    if (seen.error) throw seen.error;
    if (e?.name === NEEDS_AUTH) throw e;
    console.error('askReview failed', key, e?.message);
    const s = statusOf(e);
    return {
      ok: false,
      error: s === 401 || s === 403 ? 'You can\'t comment on this work item, so Ouch can\'t ask for a review for you.'
        : s === 404 ? 'Ouch cannot open this work item, or you cannot see it.'
          : 'Ouch couldn\'t ask for a review just now. Try again.',
    };
  }
}

/** The signed-in person, or an error result: only accountType 'atlassian' is a person (not an app or a customer). */
async function signedInPerson(jira, context) {
  const me = await jira('/rest/api/3/myself');
  if (!me || me.accountType !== 'atlassian' || (context?.accountId && me.accountId !== context.accountId)) {
    return { error: me?.accountType === 'app' ? 'An AI agent cannot approve its own changes. A person has to approve this work item.' : 'Only a signed-in person can approve this work item.' };
  }
  return { me };
}

/**
 * Resolver "approval": payload { action: 'status' | 'approve' | 'undo' }.
 *   status   { approved, assignedToAgent }: approved means an approval the validator would honour now (the shared
 *            rule, validator.approvalInForce: not revoked, for the assigned agent or any agent, newer than the last
 *            reassignment and the agent's assignment snapshot, no link or label removed after it)
 *   approve  as a signed-in person (accountType atlassian, the panel's own account): adds the ouch-approved label as
 *            that person (so Jira checks they may edit the item), then records the approval: { issueKey, agentId: the
 *            assigned app account or '*' when no AI agent holds it, approvedBy, atMs }
 *   undo     removes the label and revokes every open approval on the item (people only, too)
 * deps.approvals: { list(issueKey) -> [{ agentId, approvedBy, atMs, revokedAtMs }], add(row), revoke({ issueKey, by, atMs }) };
 * deps.snapshotFor({ issueKey, accountId }) -> { atMs, reach } | null: the agent's assignment snapshot (optional).
 * The label alone approves nothing: only the recorded approval does.
 */
export async function approval({ payload, context } = {}, jira, { approvals, snapshotFor = null, now = Date.now } = {}) {
  const key = panelKey(context);
  if (!key) return { ok: false, error: 'Ouch can only change approval from the work item panel.' };
  const action = payload?.action;
  if (!['status', 'approve', 'undo'].includes(action)) return { ok: false, error: 'Unknown action.' };
  if (!approvals) return { ok: false, error: 'Approvals are not available right now. Try again.' };
  const path = `/rest/api/3/issue/${encodeURIComponent(key)}`;
  try {
    const issue = await jira(`${path}?fields=labels,assignee,issuelinks,parent,subtasks`);
    const f = issue?.fields || {};
    const agentId = f.assignee?.accountType === 'app' ? f.assignee.accountId : null;
    if (action === 'status') {
      const list = await approvals.list(key);
      let tail;
      const readChangelog = () => (tail ??= changelogTail(jira, key));
      const snapshot = async () => {
        const row = agentId && snapshotFor ? await snapshotFor({ issueKey: key, accountId: agentId }) : null;
        return row ? snapshotInForce(row, await readChangelog().catch(() => null), agentId) : null;
      };
      const a = await approvalInForce(jira, key, { list, agentIds: [agentId], snapshot, readChangelog, fields: f });
      // The assigned agent's name, for the panel's "Approve for <name>" button (Jira's display name for the app user).
      const agentName = agentId && typeof f.assignee?.displayName === 'string' && f.assignee.displayName.trim() ? f.assignee.displayName.trim().slice(0, 80) : null;
      // Who approved it, for the panel's "Approved by Gary M" (or "by you"): a best-effort name read as the user.
      const by = a.approval && typeof a.approval.approvedBy === 'string' ? a.approval.approvedBy : null;
      const approvedByYou = !!by && !!context?.accountId && by === context.accountId;
      let approverName = null;
      if (by && !approvedByYou) {
        try {
          const u = await jira(`/rest/api/3/user?accountId=${encodeURIComponent(by)}`);
          if (u?.accountId === by && typeof u.displayName === 'string' && u.displayName.trim()) approverName = u.displayName.trim().slice(0, 80);
        } catch (e) {
          if (e?.name === NEEDS_AUTH) throw e;
        }
      }
      return {
        ok: true, approved: !!a.approval, assignedToAgent: !!agentId, ...(agentName ? { agentName } : {}),
        ...(by ? { approvedByYou, ...(approverName ? { approverName } : {}) } : {}),
      };
    }
    const who = await signedInPerson(jira, context);
    if (who.error) return { ok: false, error: who.error };
    const op = action === 'approve' ? 'add' : 'remove';
    await jira(path, { method: 'PUT', body: { update: { labels: [{ [op]: OVERRIDE_LABEL }] } } });
    if (action === 'approve') {
      try {
        await approvals.add({ issueKey: key, agentId: agentId ?? ANY_AGENT, approvedBy: who.me.accountId, atMs: now() });
      } catch (e) {
        // The label must not stay without the approval it mirrors: take it off again (best effort).
        console.error('approval not recorded', key, e?.message);
        const removed = await jira(path, { method: 'PUT', body: { update: { labels: [{ remove: OVERRIDE_LABEL }] } } }).then(() => true, () => false);
        return { ok: false, error: removed ? 'Could not save the approval, so the ouch-approved label was removed again. Try again.' : 'Could not save the approval. Try again, or remove the ouch-approved label: on its own it approves nothing.' };
      }
    } else await approvals.revoke({ issueKey: key, by: who.me.accountId, atMs: now() });
    return { ok: true, approved: action === 'approve' };
  } catch (e) {
    if (e?.name === NEEDS_AUTH) throw e;
    console.error('approval failed', key, action, e?.message);
    const s = statusOf(e);
    return {
      ok: false,
      error: s === 401 || s === 403 ? `You need permission to edit this work item to ${action === 'undo' ? 'undo the approval' : action === 'status' ? 'see its approval' : 'approve it'}.`
        : s === 404 ? 'Ouch cannot open this work item, or you cannot see it.'
          : action === 'status' ? 'Could not read the approval.' : 'Could not save the approval. Try again.',
    };
  }
}

/** How far back the validator's guard marker (validator.GUARD_SEEN) may be to count for this simulated move. */
export const GUARD_WINDOW_MS = 30 * 1000;
export const NO_TRANSITION_PERMISSION = 'You can\'t move this work item, so you can\'t try an AI agent move here.';

/**
 * Whether the signed-in person may transition the item: GET /rest/api/3/mypermissions as the user. Checked before
 * Ouch's app account moves anything for them (no confused deputy). Anything but an explicit yes is a no; a failed
 * read throws (the caller answers with an error and moves nothing).
 */
export async function mayTransition(jira, key) {
  const r = await jira(`/rest/api/3/mypermissions?issueKey=${encodeURIComponent(key)}&permissions=TRANSITION_ISSUES`);
  return r?.permissions?.TRANSITION_ISSUES?.havePermission === true;
}

/** The message of a refused transition: Jira puts a validator's errorMessage in errorMessages (or errors). */
export function transitionError(body) {
  const list = [...(Array.isArray(body?.errorMessages) ? body.errorMessages : []), ...Object.values(body?.errors || {})].map(String).filter(Boolean);
  return list.join(' ').slice(0, 600);
}

/**
 * Resolver "tryAgentMove": lets a person see what Ouch's workflow guard does with an AI agent's move, without
 * owning an AI agent. payload { action: 'move' | 'back' }.
 * First, as the person: they can open the item, are a signed-in person, and hold TRANSITION_ISSUES on it
 * (mypermissions). Otherwise nothing is done as the app.
 *   move  as Ouch's own app account (asApp), POST /rest/api/3/issue/{key}/transitions with the first transition
 *         available from the current status into a status of category In Progress. The validator sees Ouch's app
 *         account as the transitioner and checks it as an AI agent whose task is this item (the panel's agent view).
 *         -> { ok: true, refused: true, message }   Jira refused it (message: the validator's errorMessage)
 *         -> { ok: true, refused: false, moved: true, to, message }   it moved (verdict not stop, or approved)
 *         -> { ok: true, refused: false, moved: true, to, observed: true, message, wouldStop }   it moved because the
 *            project is observe-only (settings enforce: false); wouldStop: what the guard would have said
 *         -> { ok: true, refused: false, moved: true, to, guardMissing: true, movedBack, backTo?, backError?, message,
 *              steps: [3 strings] }   it moved and the guard did not run on that transition (no validator marker,
 *            validator.GUARD_SEEN, for this item and status in the last GUARD_WINDOW_MS): the workflow lacks the
 *            Ouch guard. Ouch moves the item straight back (movedBack, backTo) and gives the steps to add the guard.
 *            Only when the marker read answered that there is none: guard absence is certain. Only when deps.guardSeen
 *            is given; without it a move that went through reads as the plain case.
 *         -> { ok: true, refused: false, moved: true, to, guardUnknown: true, movedBack: false, message }   it moved and
 *            the marker could not be read: Ouch says it cannot tell and moves nothing back.
 *   back  only if Ouch's app account made the item's last status change: moves it back to the status it came from
 *         (else to the first To Do category status). -> { ok: true, movedBack: true, to } | { ok: false, error }
 * Errors: { ok: false, error } (not a person, no permission, no In Progress transition, Jira failure). Only from the
 * panel context (moduleKey ouch-panel, key from the context, never the payload).
 * deps: asApp(path, opts) -> { status, body } (raw: refused transitions are data here), selfAccountId(),
 *   recordSimulated({ issueKey, transitionTo, actorId, decision, message, simulatedBy }) (activity log),
 *   guardSeen({ issueKey, transitionTo, sinceMs }) -> { decision, message } | null (the validator's marker row),
 *   now().
 */
export async function tryAgentMove({ payload, context } = {}, jira, { asApp, selfAccountId, recordSimulated = async () => {}, guardSeen = null, now = Date.now } = {}) {
  const key = panelKey(context);
  if (!key) return { ok: false, error: 'Ouch can only try an agent move from the work item panel.' };
  const action = payload?.action ?? 'move';
  if (!['move', 'back'].includes(action)) return { ok: false, error: 'Unknown action.' };
  if (!asApp) return { ok: false, error: 'Trying an agent move is not available right now.' };
  const path = `/rest/api/3/issue/${encodeURIComponent(key)}`;
  const startedMs = now();
  try {
    // As the person first: they must be able to open the item, be a person, and be allowed to transition it.
    const before = await jira(`${path}?fields=status`);
    const me = await jira('/rest/api/3/myself');
    if (!me || me.accountType !== 'atlassian' || (context?.accountId && me.accountId !== context.accountId)) {
      return { ok: false, error: 'Only a signed-in person can try an AI agent move.' };
    }
    if (!(await mayTransition(jira, key))) return { ok: false, error: NO_TRANSITION_PERMISSION };
    const list = await asApp(`${path}/transitions`);
    if (list.status >= 300) return { ok: false, error: 'Ouch could not read the transitions of this work item. Try again.' };
    const transitions = list.body?.transitions || [];
    /** Moves the item back to status fromId (else the first To Do category status): { ok, to } | { ok: false, error }. */
    const moveBack = async (fromId, choices = null) => {
      const options = choices ?? ((await asApp(`${path}/transitions`)).body?.transitions || []);
      const t = (fromId ? options.find((x) => String(x?.to?.id) === fromId) : null) ?? options.find((x) => x?.to?.statusCategory?.key === 'new');
      if (!t) return { ok: false, error: 'This work item has no transition back to where it was.' };
      const res = await asApp(`${path}/transitions`, { method: 'POST', body: { transition: { id: String(t.id) } } });
      if (res.status === 204 || res.status === 200) return { ok: true, to: t.to?.name ?? 'To Do' };
      return { ok: false, error: transitionError(res.body) || 'Could not move it back. Try again.' };
    };
    if (action === 'move') {
      const t = transitions.find((x) => x?.to?.statusCategory?.key === 'indeterminate' && x.isAvailable !== false);
      if (!t) return { ok: false, error: 'This work item has no transition into an In Progress status from where it is now.' };
      const toId = String(t.to?.id ?? '');
      const res = await asApp(`${path}/transitions`, { method: 'POST', body: { transition: { id: String(t.id) } } });
      let selfId = null;
      try { selfId = selfAccountId ? await selfAccountId() : null; } catch { selfId = null; }
      const toName = t.to?.name ?? 'In Progress';
      const record = (decision, message) => recordSimulated({ issueKey: key, transitionTo: toId, actorId: selfId, decision, message, simulatedBy: me.accountId })
        .catch((e) => console.warn('simulated move not recorded', e?.message));
      if (res.status === 204 || res.status === 200) {
        // Did the guard run? The validator leaves a marker on every simulated move it sees.
        let seen;
        if (guardSeen) {
          try { seen = await guardSeen({ issueKey: key, transitionTo: toId, sinceMs: startedMs - GUARD_WINDOW_MS }); } catch (e) { console.warn('guard marker not read', key, e?.message); seen = undefined; }
        }
        if (guardSeen && seen === undefined) {
          // The marker could not be read: Ouch cannot tell whether the guard ran, so it says so and moves nothing back.
          await record('allowed', 'Ouch could not tell whether its guard ran on this transition.');
          return {
            ok: true, refused: false, moved: true, to: toName, guardUnknown: true, movedBack: false,
            message: `The move to ${toName} went through, and Ouch couldn't tell whether its rule ran, so it left ${key} in ${toName}. Try again in a minute, or move it back yourself.`,
          };
        }
        if (guardSeen && seen === null) {
          await record('allowed', 'The Ouch guard is not on this transition.');
          const back = await moveBack(before?.fields?.status?.id != null ? String(before.fields.status.id) : null)
            .catch((e) => { console.warn('move back failed', key, e?.message); return { ok: false, error: 'Could not move it back. Try again.' }; });
          return {
            ok: true, refused: false, moved: true, to: toName, guardMissing: true, movedBack: back.ok, ...(back.ok ? { backTo: back.to } : { backError: back.error }),
            message: `The Ouch rule isn't on this workflow's move to ${toName} yet, so Jira let the AI agent through. ${back.ok ? `Ouch moved ${key} back to ${back.to}.` : `Ouch couldn't move ${key} back, so move it back yourself.`}`,
            steps: guardSteps(projectOf(key)),
          };
        }
        if (seen?.decision === WOULD_BLOCK) {
          const wouldStop = String(seen.message ?? '').slice(0, 600);
          await record('allowed', wouldStop || null);
          return { ok: true, refused: false, moved: true, to: toName, observed: true, wouldStop, message: `Observe-only: Ouch would have stopped this move to ${toName}, but only noted it. A Jira admin can turn stopping on in Ouch: agents.` };
        }
        const message = `Moved to ${toName}. Ouch let the AI agent through.`;
        await record('allowed', null);
        return { ok: true, refused: false, moved: true, to: toName, message };
      }
      if (res.status === 400 || res.status === 409) {
        const message = transitionError(res.body) || 'Jira refused the move.';
        await record('blocked', message);
        return { ok: true, refused: true, message };
      }
      console.error('tryAgentMove failed', key, res.status);
      return { ok: false, error: res.status === 403 ? 'Ouch is not allowed to move this work item.' : 'Could not try the move. Try again.' };
    }
    // back: only an item Ouch moved last.
    const selfId = selfAccountId ? await selfAccountId() : null;
    const log = await asApp(`${path}/changelog?startAt=0&maxResults=100`);
    let entries = log.body?.values || [];
    const total = Number(log.body?.total) || 0;
    if (total > entries.length) entries = (await asApp(`${path}/changelog?startAt=${Math.max(0, total - 100)}&maxResults=100`)).body?.values || [];
    const lastMove = [...entries].reverse().find((h) => (h.items || []).some((it) => it.field === 'status'));
    if (!selfId || lastMove?.author?.accountId !== selfId) return { ok: false, error: 'Ouch can only move it back if Ouch moved it.' };
    const from = String(lastMove.items.find((it) => it.field === 'status').from ?? '');
    const back = await moveBack(from || null, transitions);
    return back.ok ? { ok: true, movedBack: true, to: back.to } : { ok: false, error: back.error };
  } catch (e) {
    if (e?.name === NEEDS_AUTH) throw e;
    console.error('tryAgentMove failed', key, action, e?.message);
    const s = statusOf(e);
    return { ok: false, error: s === 404 ? 'Ouch cannot open this work item, or you cannot see it.' : 'Could not try the move. Try again.' };
  }
}

/**
 * Resolver "agentPause": the panel's kill switch for the AI agent assigned the work item, the same pause the
 * agent activity page sets (activity.js setPause: an agent_pause_events row with who and when). payload
 * { action: 'status' | 'pause' | 'resume' }.
 *   status  -> { ok, admin, assignedToAgent, paused }   admin: the signed-in user holds Jira's ADMINISTER permission
 *   pause / resume  Jira admins only (the same isJiraAdmin check as the activity page, fail closed); the agent is
 *           the item's assignee when it is an app account, never an account id from the browser.
 *           -> { ok: true, paused, changed } | { ok: false, error }
 * deps: readPauseEvents(accountId) -> events, recordPause({ accountId, action, by, atMs }), now().
 */
export async function agentPause({ payload, context } = {}, jira, { readPauseEvents, recordPause, now = Date.now } = {}) {
  const key = panelKey(context);
  if (!key) return { ok: false, error: 'Ouch can only pause an agent from the work item panel.' };
  const action = payload?.action ?? 'status';
  if (!['status', 'pause', 'resume'].includes(action)) return { ok: false, error: 'Unknown action.' };
  if (!readPauseEvents || !recordPause) return { ok: false, error: 'Pausing an agent is not available right now.' };
  try {
    const issue = await jira(`/rest/api/3/issue/${encodeURIComponent(key)}?fields=assignee`);
    const a = issue?.fields?.assignee;
    const agentId = a?.accountType === 'app' && a.accountId ? String(a.accountId) : null;
    const admin = await isJiraAdmin(jira);
    const state = async () => (agentId ? pauseState(await readPauseEvents(agentId)).get(agentId)?.paused === true : false);
    if (action === 'status') return { ok: true, admin, assignedToAgent: !!agentId, paused: await state() };
    if (!admin || !context?.accountId) return { ok: false, error: 'Only Jira admins can pause or resume an AI agent.' };
    if (!agentId) return { ok: false, error: 'No AI agent is assigned to this work item.' };
    const want = action === 'pause';
    if ((await state()) === want) return { ok: true, paused: want, changed: false };
    await recordPause({ accountId: agentId, action: want ? 'pause' : 'resume', by: context.accountId, atMs: now() });
    return { ok: true, paused: want, changed: true };
  } catch (e) {
    if (e?.name === NEEDS_AUTH) throw e;
    console.error('agentPause failed', key, action, e?.message);
    const s = statusOf(e);
    return { ok: false, error: s === 404 ? 'Ouch cannot open this work item, or you cannot see it.' : action === 'status' ? 'Could not read whether the agent is paused.' : 'Could not change the agent. Try again.' };
  }
}
