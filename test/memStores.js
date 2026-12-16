// In-memory stand-ins for the Forge SQL tables behind the lane registry (lanes, lane_events), the daily budget
// (agent_changes) and the realtime publisher, shaped like the stores index.js builds on Forge SQL.
export function memLaneStore() {
  const lanes = [];
  const events = [];
  let seq = 0;
  return {
    lanes, events,
    async listOpen(nowMs) { return lanes.filter((l) => !l.releasedAtMs && l.expiresAtMs > nowMs).map((l) => structuredClone(l)); },
    async insert(l) { const id = ++seq; lanes.push(structuredClone({ ...l, id })); return id; },
    async update(id, v) { Object.assign(lanes.find((l) => l.id === id), structuredClone(v)); },
    async release(ids, { atMs, why }) { for (const l of lanes) if (ids.includes(l.id) && !l.releasedAtMs) Object.assign(l, { releasedAtMs: atMs, releasedWhy: why }); },
    async event(e) { events.push(structuredClone({ id: events.length + 1, ...e })); },
  };
}

export function memBudget() {
  const rows = [];
  let seq = 0;
  return {
    rows,
    async usage(day) { return rows.filter((r) => r.day === day).map((r) => structuredClone(r)); },
    async record(r) { const id = ++seq; rows.push(structuredClone({ ...r, id })); return id; },
    async remove(id) { const i = rows.findIndex((r) => r.id === id); if (i >= 0) rows.splice(i, 1); },
  };
}

/** The approvals table (written by the panel's approval resolver only). */
export function memApprovals() {
  const rows = [];
  return {
    rows,
    async list(issueKey) { return rows.filter((r) => r.issueKey === issueKey).map((r) => structuredClone(r)).sort((a, b) => b.atMs - a.atMs); },
    async add(r) { rows.push(structuredClone({ ...r, revokedAtMs: null })); },
    async revoke({ issueKey, by, atMs }) { for (const r of rows) if (r.issueKey === issueKey && !r.revokedAtMs) Object.assign(r, { revokedAtMs: atMs, revokedBy: by }); },
  };
}

export function recorder() {
  const sent = [];
  return { sent, publish: async (channel, payload) => { sent.push({ channel, payload }); } };
}
