// Daily blast budget for AI agents (OWASP ASI08: "quotas, progress caps"). Each change is checked alone; this adds
// up what agents changed today, so many small changes around one service, or one agent reaching many high-risk
// items, hit a cap that no single check sees. No Forge imports: usage rows are injected (Forge SQL in index.js).
//
// What counts: agent transitions the workflow validator allowed or that a person overrode with ouch-approved.
// Blocked transitions do not count. One work item counts once per day however many statuses it moves through.
// Two caps, from the project settings (settings.js; 0 turns a cap off):
//   maxServiceChanges  most agent changes (distinct work items, any agent) whose radius touches one service per day
//   maxHighRisk        most high-risk items (customer, incident, decision, goal) one agent's changes reach per day
//                      (summed over its distinct work items)
// The day is the UTC day (00:00 to 24:00 UTC). Jira's site time zone needs another API read per transition and is
// not the same for every user; UTC is one clock for every agent and every replica, and the message says "today (UTC)".
import { HIGH_RISK } from './lanes.js';
import { budgetFields } from './settings.js';
// The label the workflow validator honours (validator.OVERRIDE_LABEL; not imported, the validator imports this module).
const OVERRIDE_LABEL = 'ouch-approved';

const HIGH = new Set(HIGH_RISK);

/** The UTC day of an epoch ms, as YYYY-MM-DD. */
export const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);

/** A usage row for one allowed agent change: the services and the number of high-risk items its radius reaches. */
export function usageRow({ issueKey, agentId, nodes = [], atMs }) {
  return {
    issueKey, agentId, day: utcDay(atMs), atMs,
    services: [...new Set(nodes.filter((n) => n.type === 'service').map((n) => n.id))].sort(),
    highRisk: nodes.filter((n) => HIGH.has(n.type) && n.id !== issueKey).length,
  };
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Whether one more agent change goes over today's budget. rows: today's usage rows (any agent).
 * Returns null (within budget, or the item already counted today) or { kind, service?, used, limit, message }.
 * label(id) names a service in the message (its key and summary when known).
 */
export function overBudget({ rows = [], issueKey, agentId, nodes = [], settings, label = (id) => id }) {
  const { maxServiceChanges, maxHighRisk } = budgetFields(settings);
  const mine = usageRow({ issueKey, agentId, nodes, atMs: 0 });
  // Already counted today for this agent: moving the same item on is not a new change.
  if (rows.some((r) => r.issueKey === issueKey && r.agentId === agentId)) return null;
  if (maxServiceChanges > 0) {
    for (const s of mine.services) {
      const items = new Set(rows.filter((r) => r.issueKey !== issueKey && (r.services || []).includes(s)).map((r) => r.issueKey));
      if (items.size >= maxServiceChanges) {
        return {
          kind: 'service', service: s, used: items.size, limit: maxServiceChanges,
          message: `Ouch: daily budget for ${label(s)} reached (${plural(items.size, 'agent change')} today, UTC). A person can approve with ${OVERRIDE_LABEL}.`,
        };
      }
    }
  }
  if (maxHighRisk > 0) {
    const perItem = new Map();
    for (const r of rows) {
      if (r.agentId !== agentId || r.issueKey === issueKey) continue;
      perItem.set(r.issueKey, Math.max(perItem.get(r.issueKey) || 0, Number(r.highRisk) || 0));
    }
    const used = [...perItem.values()].reduce((a, b) => a + b, 0);
    if (used + mine.highRisk > maxHighRisk) {
      return {
        kind: 'agent', used, adding: mine.highRisk, limit: maxHighRisk,
        message: `Ouch: daily budget for this AI agent reached (${plural(used, 'high-risk item')} reached today, UTC, and this change adds ${mine.highRisk}; the cap is ${maxHighRisk}). A person can approve with ${OVERRIDE_LABEL}.`,
      };
    }
  }
  return null;
}
