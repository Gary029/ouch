// Actions on the Jira issue panel: ask the next expert to review, and a person's approval for an AI agent's
// work item (the ouch-approved label the workflow validator honours). No Forge imports: index.js passes a Jira
// request function that runs as the signed-in user, so Jira's own permission checks apply and the comment or
// label change shows as the person who clicked.
//
// The work item is always the one the panel is open on (context), never a key from the browser. The payload
// only says which action to run. The reviewer is worked out again here from the graph, so the browser cannot
// choose whom Ouch mentions.
import { validKey } from './graphSource.js';
import { resolveActor, clearanceFor, runAssessment } from './assessment.js';
import { OVERRIDE_LABEL } from './validator.js';

export const PANEL_MODULE = 'ouch-panel';
export { OVERRIDE_LABEL };
// Thrown by @forge/api when the user has not yet granted the app access; Forge turns it into a consent prompt.
const NEEDS_AUTH = 'NEEDS_AUTHENTICATION_ERR';
const VERDICT_WORD = { stop: 'stopped', warn: 'check before you ship', pass: 'safe to go' };

const statusOf = (e) => Number(/\((\d{3})\)/.exec(e?.message || '')?.[1]) || null;
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const tidy = (s) => String(s).replace(/(\d+) hop\(s\)/g, (_, n) => `${n} ${n === '1' ? 'hop' : 'hops'}`);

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

/**
 * The person who knows the riskiest hit best, as { id, label, accountId }: the next expert of a single point
 * inside the radius, otherwise the closest person in the radius. Same rule as the panel's "Hand to" line.
 * accountId is set only for real Jira users (graph ids "user:<accountId>"); demo people have none.
 */
export function reviewerOf({ graph, result, extras }) {
  const inRadius = new Set(result.hits.map((h) => h.id));
  const sp = (extras.singlePoints || []).find((s) => s.sole.some((x) => inRadius.has(x.id)) && s.next);
  const pick = sp ? sp.next : result.hits.filter((h) => h.type === 'person').sort((a, b) => a.hops - b.hops)[0];
  if (!pick) return null;
  const id = String(pick.id);
  if (graph.node(id)?.type === 'agent') return null;
  return { id, label: pick.label || graph.node(id)?.label || 'a teammate', accountId: id.startsWith('user:') ? id.slice(5) : null };
}

/** One-line ADF comment: "@Name, could you review this before it ships? Ouch: stopped, risk 55/100. <reason>." */
export function reviewComment(reviewer, result) {
  const who = reviewer.accountId
    ? { type: 'mention', attrs: { id: reviewer.accountId, text: `@${reviewer.label}` } }
    : { type: 'text', text: reviewer.label };
  const why = result.reasons?.[0] ? ` ${cut(tidy(result.reasons[0]), 200).replace(/\.?$/, '.')}` : '';
  const text = `, could you review this before it ships? Ouch: ${VERDICT_WORD[result.verdict] ?? result.verdict}, risk ${result.score}/100.${why}`;
  return { version: 1, type: 'doc', content: [{ type: 'paragraph', content: [who, { type: 'text', text }] }] };
}

/** Resolver "askReview": payload { actorKind? } picks which view's reasons go into the comment. */
export async function askReview({ payload, context } = {}, jira, { settingsFor, pausedFor } = {}) {
  const key = panelKey(context);
  if (!key) return { ok: false, error: 'Ouch can only ask for a review from the work item panel.' };
  const { wrapped, seen } = watchConsent(jira);
  jira = wrapped;
  try {
    const actor = resolveActor({ via: 'panel', actorKind: payload?.actorKind === 'agent' ? 'agent' : 'human' });
    const clearance = actor.kind === 'agent' ? await clearanceFor(jira, 'panel', { issueKey: key, settingsFor }) : null;
    const out = await runAssessment(jira, key, { actor, clearance, pausedFor });
    if (seen.error) throw seen.error;
    if (out.result.verdict === 'pass') return { ok: false, error: 'This change is safe to go, so there is nothing to review.' };
    const reviewer = reviewerOf(out);
    if (!reviewer) return { ok: false, error: 'Ouch found no one nearby to ask. Pick a reviewer in Jira.' };
    await jira(`/rest/api/3/issue/${encodeURIComponent(key)}/comment`, { method: 'POST', body: { body: reviewComment(reviewer, out.result) } });
    return { ok: true, reviewer: reviewer.label, mentioned: !!reviewer.accountId };
  } catch (e) {
    if (seen.error) throw seen.error;
    if (e?.name === NEEDS_AUTH) throw e;
    console.error('askReview failed', key, e?.message);
    const s = statusOf(e);
    return {
      ok: false,
      error: s === 401 || s === 403 ? 'You need permission to comment on this work item to ask for a review.'
        : s === 404 ? 'Ouch cannot open this work item, or you cannot see it.'
          : 'Could not ask for a review. Try again.',
    };
  }
}

/**
 * Resolver "approval": payload { action: 'status' | 'approve' | 'undo' }.
 *   status   { approved, assignedToAgent }
 *   approve  adds ouch-approved as the signed-in person; refused for app accounts, so an agent cannot approve itself
 *   undo     removes it again (people only, too)
 */
export async function approval({ payload, context } = {}, jira) {
  const key = panelKey(context);
  if (!key) return { ok: false, error: 'Ouch can only change approval from the work item panel.' };
  const action = payload?.action;
  if (!['status', 'approve', 'undo'].includes(action)) return { ok: false, error: 'Unknown action.' };
  const path = `/rest/api/3/issue/${encodeURIComponent(key)}`;
  try {
    if (action === 'status') {
      const issue = await jira(`${path}?fields=labels,assignee`);
      const f = issue?.fields || {};
      return { ok: true, approved: (f.labels || []).includes(OVERRIDE_LABEL), assignedToAgent: f.assignee?.accountType === 'app' };
    }
    const me = await jira('/rest/api/3/myself');
    if (!me || me.accountType !== 'atlassian') {
      return { ok: false, error: me?.accountType === 'app' ? 'An AI agent cannot approve its own changes. A person has to approve this work item.' : 'Only a signed-in person can approve this work item.' };
    }
    const op = action === 'approve' ? 'add' : 'remove';
    await jira(path, { method: 'PUT', body: { update: { labels: [{ [op]: OVERRIDE_LABEL }] } } });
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
