import { invoke, view, router, requestJira } from '@forge/bridge';
import { toCsv, displayWhat } from '../../../src/activityView.js';
import { SCOPE_PRESETS, scopeOf } from '../../../src/settings.js';

// Let the --ds tokens follow the user's Jira theme (light or dark).
view.theme?.enable?.().catch?.(() => {});

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  for (const k of kids) if (k != null) n.append(k);
  return n;
};
const fmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const hm = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
const dayFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const when = (ms) => (Number.isFinite(ms) ? el('time', { dateTime: new Date(ms).toISOString(), textContent: fmt.format(ms) }) : '');
/** Only the time in a log row; the full date is in its tooltip and the day header above it. */
const whenTime = (ms) => (Number.isFinite(ms) ? el('time', { dateTime: new Date(ms).toISOString(), textContent: hm.format(ms), title: fmt.format(ms) }) : '');
const dayKey = (ms) => (Number.isFinite(ms) ? new Date(ms).toDateString() : '');
function dayLabel(ms) {
  if (!Number.isFinite(ms)) return 'Unknown date';
  const d = new Date(ms).toDateString();
  const now = new Date();
  if (d === now.toDateString()) return 'Today';
  if (d === new Date(now.getTime() - 864e5).toDateString()) return 'Yesterday';
  return dayFmt.format(ms);
}
const say = (node, text, kind = '') => { node.className = `msg ${kind}`; node.textContent = text; };
const profile = (id, label) => (id
  ? el('button', { type: 'button', className: 'link profile', textContent: label, title: `Open ${label}’s profile`, onclick: () => router.open(`/jira/people/${encodeURIComponent(id)}`) })
  : document.createTextNode(label));
// People's display names (approvers, admins, testers), read as the admin from Jira; "a person" when unknown.
const peopleNames = new Map();
async function namesFor(ids) {
  const want = [...new Set(ids.filter((id) => id && ACCOUNT_OK.test(id) && !peopleNames.has(id)))].slice(0, 20);
  await Promise.all(want.map(async (id) => {
    try {
      const res = await requestJira(`/rest/api/3/user?accountId=${encodeURIComponent(id)}`, { headers: { Accept: 'application/json' } });
      const u = res?.ok ? await res.json() : null;
      peopleNames.set(id, u?.accountId === id && typeof u.displayName === 'string' && u.displayName.trim() ? u.displayName.trim().slice(0, 80) : null);
    } catch {
      peopleNames.set(id, null);
    }
  }));
}
const personName = (id) => (id && peopleNames.get(id)) || 'a person';
/** "Rina S" as a link to their profile, or plain "a person". */
const personLink = (id) => (id && peopleNames.get(id) ? profile(id, peopleNames.get(id)) : document.createTextNode('a person'));
// A work item key opens the work item (its Ouch panel is where a person approves); anything else stays text.
const KEY_RE = /^[A-Z][A-Z0-9_]{0,9}-\d{1,9}$/;
const openItem = (key) => router.navigate?.(`/browse/${encodeURIComponent(key)}`)?.catch?.(() => {});
const itemLink = (key, label = key) => (KEY_RE.test(key)
  ? el('button', { type: 'button', className: 'link key', textContent: label, title: `Open ${key}`, onclick: () => openItem(key) })
  : document.createTextNode(label));
// An agent's (or person's) name sets the Agent filter of the log.
const ACCOUNT_OK = /^[A-Za-z0-9:_-]{1,128}$/;
const whoButton = (id, label) => (id && ACCOUNT_OK.test(id)
  ? el('button', { type: 'button', className: 'link who', textContent: label, title: `Show only ${label} in the log`, onclick: () => showAgent(id, label) })
  : document.createTextNode(label));

const state = { page: 1, settings: null, apps: null, loadSeq: 0, pausing: false, savingApp: false, savingSettings: false };

// Forge's consent error is rethrown by call(), so the bridge can show its consent prompt; the page says so plainly.
const CONSENT = 'Ouch needs your permission. Allow access when Jira asks, then try again.';
const isConsent = (e) => e?.name === 'NEEDS_AUTHENTICATION_ERR' || e?.message === 'NEEDS_AUTHENTICATION_ERR';
async function call(name, payload) {
  try {
    return await invoke(name, payload);
  } catch (e) {
    if (isConsent(e)) e.consent = true;
    throw e;
  }
}
/** A failed call as { ok: false, error } with a plain message. */
const failed = (e, fallback) => ({ ok: false, error: e?.consent || isConsent(e) ? CONSENT : fallback });
const errOf = (r, fallback) => (typeof r?.error === 'string' && r.error.trim() ? r.error : fallback);
const arr = (v) => (Array.isArray(v) ? v : null);
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
const strOr = (v, d = '') => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : d);
const finOr = (v, d = null) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
/** The refusal for someone who is not a Jira admin: the editing forms go away too. */
const notAdmin = (r) => r?.ok === false && /admin/i.test(String(r.error || ''));
class BadReply extends Error {}
const query = (extra = {}) => ({ days: Number($('days').value), agent: $('agent').value, blockedOnly: $('blockedOnly').checked, page: state.page, ...extra });

// ---------- activity ----------

// The outcome of a row as a sentence-case lozenge; only the exceptions get colour (ADS: removed, moved, success).
// Go, Check and Stop stay the verdict words; a workflow move is Stopped, Went through, Approved or Would stop.
const OUTCOME = {
  validator: { blocked: ['Stopped', 'removed'], overridden: ['Approved', 'success'], allowed: ['Went through', ''], 'would-block': ['Would stop', 'moved'] },
  check: { stop: ['Stop', 'removed'], warn: ['Check', 'moved'], pass: ['Go', ''] },
  lane: { collision: ['Overlap', 'moved'] },
  pause: { paused: ['Paused', 'removed'], resumed: ['Resumed', ''] },
};
const outcomeOf = (r) => OUTCOME[r.kind]?.[r.outcome] ?? null;
const lozenge = ([text, tone]) => el('span', { className: `loz${tone ? ` ${tone}` : ''}`, textContent: text });

// A check made for another agent: the delegation chain on its own line ("PAY-13 Coding agent acting for PAY-2 …").
function splitChain(r) {
  const what = String(r.what ?? '');
  if (!r.chain) return { what, chain: '' };
  const i = what.lastIndexOf(' (');
  return i > 0 && what.endsWith(')') ? { what: what.slice(0, i), chain: what.slice(i + 2, -1) } : { what, chain: '' };
}

// A stored reason in everyday words (display only; the stored text and the CSV keep it as it is).
const tidy = (s) => String(s ?? '')
  .replace(/^Ouch (?:stopped this|held this move): /, '')
  .replace(/^Outside clearance: reaches (\w+) "(?:([A-Z][A-Z0-9_]{0,9}-\d+) )?([^"]*)"/, (_, type, key, name) => `Linked to the ${type === 'decision' ? 'team decision' : type} “${name.replace(new RegExp(`^${type}:\\s*`, 'i'), '')}”${key ? ` (${key})` : ''}`)
  .replace(/^Outside clearance: /, 'Outside the agent’s work: ')
  .replace(/ in (\d+) hops?(?:\(s\))?/g, (_, n) => `, ${n === '1' ? '1 link' : `${n} links`} away`)
  .replace(/^Released: /, '')
  .replace(/outside the agent's clearance/g, 'outside the agent’s work')
  .replace(/\blane\b/g, 'work');

/** What happened, in a short plain phrase next to the lozenge. */
function plainWhat(r, what) {
  if (r.kind === 'check') return what.replace(/: (pass|warn|stop|Go|Check|Stop)$/, '').replace(/^Checked through /, 'Checked via ');
  if (r.kind === 'validator') {
    if (r.simulated) return [document.createTextNode('Test move by '), personLink(r.by)];
    if (r.outcome === 'overridden') return [document.createTextNode('by '), personLink(r.approvedBy)];
    return r.outcome === 'would-block' ? 'Agent move (observe only)' : 'Agent move';
  }
  if (r.kind === 'lane') return r.outcome === 'collision' ? what.replace(/^Collision with /, 'With ') : r.outcome === 'lane opened' ? 'Agent started on this item' : 'Agent finished with this item';
  if (r.kind === 'pause') return [document.createTextNode('by '), personLink(r.by)];
  return what;
}

function rowFor(r) {
  const parts = splitChain({ ...r, what: displayWhat(r) });
  const out = outcomeOf(r);
  const text = plainWhat(r, parts.what);
  const what = el('td', { className: 'what' }, out ? lozenge(out) : null, el('span', { className: `wtext${r.kind === 'lane' && r.outcome !== 'collision' ? ' ev' : ''}` }, ...[].concat(text)));
  if (parts.chain) what.append(el('span', { className: 'chain', textContent: `Working for: ${parts.chain.replace(/ acting for /g, ', working for ')}` }));
  return el('tr', { className: 'logrow' },
    el('td', { className: 'when' }, whenTime(r.atMs)),
    el('td', { className: 'key' }, itemLink(r.issueKey || '')),
    el('td', { className: 'actor' }, whoButton(r.actorId, r.actor)),
    what,
    el('td', { className: 'num', textContent: r.score ?? '' }),
    el('td', { className: 'reason', textContent: tidy(r.reason) }));
}
/** The rows with a day header ("Today", "Yesterday", "16 Dec") before each new day. */
function rowsByDay(rows) {
  const out = [];
  let day = null;
  for (const r of rows) {
    const k = dayKey(r.atMs);
    if (k !== day) {
      day = k;
      out.push(el('tr', { className: 'day' }, el('th', { scope: 'colgroup', colSpan: 6, textContent: dayLabel(r.atMs) })));
    }
    out.push(rowFor(r));
  }
  return out;
}

// A person's login seen through Rovo or MCP (activity.js rovoMcpPeople): not an AI agent. Its pause only makes
// Ouch's Rovo/MCP checks for that login return stop; the person's own Jira moves are never blocked.
const PERSON_PAUSE = 'Pause checks';
const PERSON_RESUME = 'Resume checks';
const PERSON_TIP = 'Only Rovo and MCP checks for this login: until you resume them, Ouch tells an AI client using this login to make no changes. The person\u2019s own Jira moves are never blocked.';
const agentLabel = (a) => (a.person ? a.label || (a.name ? `${a.name} (through Rovo or MCP)` : 'A person through Rovo or MCP') : a.name || 'AI agent');

function fillAgents(agents, chosen) {
  const sel = $('agent');
  sel.replaceChildren(el('option', { value: '', textContent: 'All agents and people' }));
  for (const a of agents) sel.append(el('option', { value: a.accountId, textContent: `${a.person || a.name ? agentLabel(a) : `AI agent ${a.accountId.slice(-6)}`}${a.paused ? ' (paused)' : ''}` }));
  if (chosen && !agents.some((a) => a.accountId === chosen)) sel.append(el('option', { value: chosen, textContent: `Account ${String(chosen).slice(-6)}` }));
  sel.value = chosen || '';

  const body = $('agentRows');
  body.replaceChildren(...agents.map((a) => el('tr', {},
    el('td', { title: a.accountId }, whoButton(a.accountId, agentLabel(a))),
    el('td', {}, el('span', { className: `chip loz ${a.paused ? 'paused removed' : 'active'}`, textContent: a.paused ? 'Paused' : 'Active' })),
    el('td', {}, (() => {
      const text = a.person ? (a.paused ? PERSON_RESUME : PERSON_PAUSE) : a.paused ? 'Resume' : 'Pause';
      const b = el('button', { type: 'button', textContent: text, disabled: state.pausing, onclick: () => pause(a.accountId, !a.paused, a.person ? a.name || 'this person' : a.name, a.person) });
      if (a.person) b.title = PERSON_TIP;
      else if (!a.paused) b.title = 'Ouch stops this agent on every guarded move until you resume it.';
      b.dataset.account = a.accountId;
      return b;
    })()))));
  $('agentsTable').hidden = agents.length === 0;
  $('personHint').hidden = !agents.some((a) => a.person);
}

/** Clicking a name: the log shows only that account, from the first page. */
function showAgent(id, label) {
  const sel = $('agent');
  if (![...sel.options].some((o) => o.value === id)) sel.append(el('option', { value: id, textContent: label }));
  sel.value = id;
  reloadFromFirst();
  $('logTitle').scrollIntoView?.({ block: 'start' });
  sel.focus();
}

// ---------- needs attention ----------

function attentionItem(r) {
  const key = KEY_RE.test(r.issueKey) ? r.issueKey : '';
  return el('li', {},
    el('div', { className: 'main' },
      el('span', { className: 'line' },
        key ? itemLink(key) : document.createTextNode(r.issueKey || 'A work item'),
        lozenge([r.simulated ? 'Stopped (test move)' : 'Stopped', 'removed']),
        whoButton(r.actorId, r.actor),
        el('span', { className: 'sub' }, when(r.atMs))),
      r.reason ? el('span', { className: 'why', textContent: tidy(r.reason) }) : null),
    key ? el('button', { type: 'button', textContent: `Approve on ${key}`, title: `Open ${key}: you approve it in its Ouch panel`, onclick: () => openItem(key) }) : null);
}

function fillAttention(list) {
  $('attention').replaceChildren(...list.map(attentionItem));
  $('attention').hidden = list.length === 0;
  $('attnEmpty').hidden = list.length !== 0;
}

/** The activity reply, checked: rows and agents with the fields the page reads, or a BadReply. */
function activityReply(r) {
  const rows = arr(r?.rows);
  if (!rows) throw new BadReply('activity reply has no rows array');
  const out = rows.filter(obj).map((x) => ({
    ...x, what: strOr(x.what), actor: strOr(x.actor, 'Unknown'), reason: strOr(x.reason), issueKey: strOr(x.issueKey),
    actorId: strOr(x.actorId) || null, approvedBy: strOr(x.approvedBy) || null, by: strOr(x.by) || null, score: finOr(x.score), atMs: finOr(x.atMs),
  }));
  const agents = (arr(r.agents) || []).filter((a) => obj(a) && typeof a.accountId === 'string' && a.accountId).map((a) => ({
    accountId: a.accountId, name: typeof a.name === 'string' ? a.name : null, paused: a.paused === true,
    person: a.person === true, label: typeof a.label === 'string' && a.label ? a.label : null,
  }));
  const attention = (arr(r.attention) || []).filter(obj).map((x) => ({
    issueKey: strOr(x.issueKey), actor: strOr(x.actor, 'AI agent'), actorId: strOr(x.actorId) || null, reason: strOr(x.reason), atMs: finOr(x.atMs), simulated: x.simulated === true,
  }));
  const page = Math.max(1, Math.trunc(finOr(r.page, 1)));
  const pages = Math.max(page, Math.trunc(finOr(r.pages, 1)));
  return { rows: out, agents, attention, page, pages, total: Math.max(out.length, Math.trunc(finOr(r.total, out.length))), summary: strOr(r.summary), truncated: r.truncated === true, agent: typeof r.agent === 'string' ? r.agent : '' };
}

async function load() {
  const mine = ++state.loadSeq;
  say($('listMsg'), '');
  $('export').disabled = true;
  let r;
  try { r = await call('activity', query()); } catch (e) { r = failed(e, 'Could not load the activity.'); }
  // Only the latest filter choice may render: a slow earlier answer is dropped.
  if (mine !== state.loadSeq) return;
  const keep = document.activeElement?.dataset?.account ? { account: document.activeElement.dataset.account } : null;
  try {
    if (r?.ok !== true) {
      if (notAdmin(r)) $('pauseForm').hidden = true;
      throw Object.assign(new Error(errOf(r, 'Could not load the activity.')), { shown: true });
    }
    const v = activityReply(r);
    state.page = v.page;
    // Names for the people in these rows (who approved, paused or tried a move); unknown ones read "a person".
    await namesFor(v.rows.flatMap((x) => [x.approvedBy, x.by]));
    if (mine !== state.loadSeq) return;
    $('summary').textContent = v.summary.replace(/agent checks?/, (m) => m.replace('agent ', '')).replace(/(\d+) lane collisions?/, (_, n) => `${n} ${n === '1' ? 'overlap' : 'overlaps'} between agents`).replace(/approved by a person/, 'approved');
    $('rows').replaceChildren(...rowsByDay(v.rows));
    $('table').hidden = v.rows.length === 0;
    $('rows').setAttribute('aria-live', 'off');
    $('empty').hidden = v.rows.length !== 0;
    $('caption').textContent = `Newest first, ${v.total} in all${v.pages > 1 ? `, page ${v.page} of ${v.pages}` : ''}.${v.truncated ? ' Only the most recent ones are shown: pick a shorter period to see them all.' : ''}`;
    $('pager').hidden = v.pages <= 1;
    $('pageText').textContent = `Page ${v.page} of ${v.pages}`;
    $('prev').disabled = v.page <= 1;
    $('next').disabled = v.page >= v.pages;
    $('export').disabled = v.total === 0;
    fillAgents(v.agents, v.agent);
    fillAttention(v.attention);
  } catch (e) {
    if (!e.shown) console.error('Ouch activity page: could not use the activity reply', e);
    say($('listMsg'), e.shown ? e.message : 'Could not read the activity. Try again.', 'err');
    $('summary').textContent = '';
    $('table').hidden = true;
    $('pager').hidden = true;
    $('attention').hidden = true;
    $('attnEmpty').hidden = true;
  }
  // After Pause/Resume the agent rows are rebuilt: keep focus on the same agent's button.
  if (keep || state.focusAccount) {
    const id = keep?.account || state.focusAccount;
    state.focusAccount = null;
    const btn = [...$('agentRows').querySelectorAll('button')].find((b) => b.dataset.account === id);
    (btn || $('pauseMsg')).focus();
  }
}

function reloadFromFirst() { state.page = 1; load(); }
$('days').addEventListener('change', reloadFromFirst);
$('agent').addEventListener('change', reloadFromFirst);
$('blockedOnly').addEventListener('change', reloadFromFirst);
$('prev').addEventListener('click', () => { state.page -= 1; load(); });
$('next').addEventListener('click', () => { state.page += 1; load(); });

$('export').addEventListener('click', async () => {
  const b = $('export');
  b.disabled = true;
  try {
    const r = await call('activity', query({ all: true, page: 1 }));
    if (r?.ok !== true || !Array.isArray(r.rows)) throw new Error(errOf(r, 'Could not export the activity.'));
    // Byte order mark, so spreadsheet apps read the file as UTF-8.
    const blob = new Blob(['﻿', toCsv(r.rows)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: `ouch-agent-activity-${new Date().toISOString().slice(0, 10)}.csv` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    say($('listMsg'), `Exported ${r.rows.length} rows.`, 'ok');
  } catch (e) {
    say($('listMsg'), e?.consent || isConsent(e) ? CONSENT : e?.message || 'Could not export the activity.', 'err');
  } finally {
    b.disabled = false;
  }
});

// ---------- kill switch ----------

function setPausing(on) {
  state.pausing = on;
  for (const b of [...$('agentRows').querySelectorAll('button'), $('pauseForm').querySelector('button')]) b.disabled = on;
}

async function pause(accountId, paused, name, person = false) {
  if (state.pausing) return { ok: false };
  const msg = $('pauseMsg');
  const who = person ? `Rovo/MCP checks for ${name || 'this person'}` : name || 'the agent';
  // Focus returns to this agent's button once the rows are rebuilt (or to the message if the row is gone).
  if (document.activeElement?.dataset?.account) state.focusAccount = accountId;
  setPausing(true);
  say(msg, paused ? `Pausing ${who}.` : `Resuming ${who}.`);
  let r;
  try { r = await call('setPause', { accountId, paused }); } catch (e) { r = failed(e, 'Could not change the agent.'); }
  try {
    if (r?.ok !== true) {
      say(msg, errOf(r, 'Could not change the agent.'), 'err');
      return r;
    }
    say(msg, r.changed ? `${paused ? 'Paused' : 'Resumed'} ${who}.` : `${who[0].toUpperCase()}${who.slice(1)} ${person ? 'were' : 'was'} already ${paused ? 'paused' : 'on'}.`, 'ok');
  } finally {
    setPausing(false);
  }
  await load();
  return r;
}

$('pauseForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const id = $('pauseId').value.trim();
  if (!id) return say($('pauseMsg'), 'Enter the account ID of the agent to pause.', 'err');
  pause(id, true).then((r) => { if (r?.ok === true) $('pauseId').value = ''; });
});

// ---------- apps and AI agents ----------

// The same check the server makes on an Atlassian account id; the server checks again.
const ACCOUNT_RE = /^[A-Za-z0-9:_-]{1,128}$/;
const KIND_TEXT = { agent: 'AI agents', 'not-agent': 'Not AI agents' };

function removeButton(accountId) {
  const btn = el('button', { type: 'button', className: 'link', textContent: 'Remove', onclick: () => setApp(accountId, null) });
  btn.setAttribute('aria-label', `Remove ${accountId}`);
  return btn;
}

function appRows(id, list, max) {
  const table = $(id);
  $(`${id}Cap`).textContent = `${KIND_TEXT[id === 'appAgents' ? 'agent' : 'not-agent']}: ${list.length} of ${max}`;
  const body = table.querySelector('tbody');
  if (!list.length) {
    body.replaceChildren(el('tr', {}, el('td', { className: 'empty', colSpan: 4, textContent: 'None listed.' })));
    return;
  }
  body.replaceChildren(...list.map((a) => el('tr', {},
    el('td', { className: 'mono', textContent: a.accountId }),
    el('td', {}, a.updatedBy ? profile(a.updatedBy, 'Admin profile') : 'Unknown'),
    el('td', { className: 'when' }, when(a.updatedAtMs)),
    el('td', {}, removeButton(a.accountId)))));
}

const appList = (v) => arr(v)?.filter((a) => obj(a) && typeof a.accountId === 'string' && a.accountId).map((a) => ({ accountId: a.accountId, updatedBy: typeof a.updatedBy === 'string' ? a.updatedBy : null, updatedAtMs: finOr(a.updatedAtMs) })) ?? null;

async function loadApps() {
  let r;
  try { r = await call('getAppAccounts'); } catch (e) { r = failed(e, 'Could not load the app lists.'); }
  const agents = r?.ok === true ? appList(r.agents) : null;
  const notAgents = r?.ok === true ? appList(r.notAgents) : null;
  if (!agents || !notAgents) {
    if (r?.ok === true) console.error('Ouch activity page: could not use the app lists reply', r);
    $('appAgents').hidden = true;
    $('appNotAgents').hidden = true;
    $('appForm').hidden = true;
    return say($('appMsg'), r?.ok === true ? 'Could not read the app lists. Try again.' : errOf(r, 'Could not load the app lists.'), 'err');
  }
  const max = Math.max(1, Math.trunc(finOr(r.max, 50)));
  state.apps = { agents, notAgents, max };
  $('appAgents').hidden = false;
  $('appNotAgents').hidden = false;
  $('appForm').hidden = false;
  appRows('appAgents', agents, max);
  appRows('appNotAgents', notAgents, max);
}

async function setApp(accountId, kind) {
  if (state.savingApp) return null;
  state.savingApp = true;
  const submit = $('appForm').querySelector('button[type=submit]');
  submit.disabled = true;
  const msg = $('appMsg');
  let r;
  try { r = await call('setAppAccount', { accountId, kind }); } catch (e) { r = failed(e, 'Could not change the list.'); }
  state.savingApp = false;
  submit.disabled = false;
  if (r?.ok !== true) {
    say(msg, errOf(r, 'Could not change the list.'), 'err');
    return r;
  }
  say(msg, kind ? `${accountId} is now listed as ${kind === 'agent' ? 'an AI agent' : 'not an AI agent'}.` : `Removed ${accountId}. Ouch decides from the assignment again.`, 'ok');
  await loadApps();
  return r;
}

$('appForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('appId');
  const id = input.value.trim();
  if (!ACCOUNT_RE.test(id)) {
    input.setAttribute('aria-invalid', 'true');
    input.focus();
    return say($('appMsg'), id ? 'That is not an Atlassian account id: use letters, digits, colons, dashes and underscores only.' : 'Enter the account id of an app.', 'err');
  }
  input.removeAttribute('aria-invalid');
  const kind = $('appKind').value;
  const list = state.apps ? (kind === 'agent' ? state.apps.agents : state.apps.notAgents) : [];
  if (state.apps && list.length >= state.apps.max && !list.some((a) => a.accountId === id)) {
    return say($('appMsg'), `The ${KIND_TEXT[kind]} list is full (${state.apps.max}). Remove one first.`, 'err');
  }
  if (state.savingApp) return;
  const r = await setApp(id, kind);
  if (r?.ok === true) input.value = '';
});

// ---------- clearance settings ----------

// The column name, for the stacked layout on a narrow page (CSS shows it only there).
const labelled = (td, label) => { td.dataset.label = label; return td; };
const typesText = (types) => (types.length ? types.join(', ') : 'nothing');
const budgetText = (s) => {
  const a = s.maxServiceChanges ? `${s.maxServiceChanges} per service` : null;
  const b = s.maxHighRisk ? `${s.maxHighRisk} high-risk per agent` : null;
  return a || b ? [a, b].filter(Boolean).join(', ') : 'Off';
};

// Scope: reach and guard distance as one choice (settings.js SCOPE_PRESETS; Standard is the built-in clearance).
const SCOPE_TEXT = { tight: 'Tight', standard: 'Standard', wide: 'Wide' };
const SCOPE_HINT = {
  tight: 'Only the work items an agent was given. A protected item up to 3 links away stops the change.',
  standard: 'Its work items and their direct links. A protected item up to 2 links away stops the change.',
  wide: 'Up to 2 links from its work items. Only a directly linked protected item stops the change.',
  custom: 'Saved with values that match no preset. Pick a scope to replace them.',
};
const scopeValue = (reach, guardHops) => `${reach}:${guardHops}`;
const scopeName = (s) => {
  const k = scopeOf(s);
  return k === 'custom' ? `Custom (reach ${s.reach ?? '?'}, guard ${s.guardHops ?? '?'})` : SCOPE_TEXT[k];
};
/** Fills a Scope select with the presets, plus the saved custom values (kept as they are) if s has them. */
function scopeOptions(select, s) {
  const opts = Object.entries(SCOPE_PRESETS).map(([k, p]) => el('option', { value: scopeValue(p.reach, p.guardHops), textContent: SCOPE_TEXT[k] }));
  if (s && scopeOf(s) === 'custom' && s.reach != null && s.guardHops != null) opts.push(el('option', { value: scopeValue(s.reach, s.guardHops), textContent: scopeName(s) }));
  select.replaceChildren(...opts);
  select.value = s && s.reach != null && s.guardHops != null ? scopeValue(s.reach, s.guardHops) : scopeValue(SCOPE_PRESETS.standard.reach, SCOPE_PRESETS.standard.guardHops);
}
/** { reach, guardHops } from a Scope select's value ("reach:guard"); the server checks the ranges. */
const scopeFrom = (select) => {
  const [reach, guardHops] = String(select.value).split(':').map(Number);
  return { reach, guardHops };
};

function settingsRow(label, s, scope, removable) {
  return el('tr', {},
    el('th', { scope: 'row', textContent: label }),
    labelled(el('td', { textContent: s.enforce === false ? `${scopeName(s)}, observe only` : scopeName(s) }), 'Scope'),
    labelled(el('td', { textContent: typesText(s.denyTypes) }), 'Protects'),
    labelled(el('td', { textContent: budgetText(s) }), 'Daily budget'),
    labelled(el('td', { className: 'when' }, s.updatedAtMs ? when(s.updatedAtMs) : 'Built in'), 'Last changed'),
    el('td', {},
      el('button', { type: 'button', className: 'link', textContent: 'Edit', onclick: () => edit(scope, s) }),
      removable ? el('button', { type: 'button', className: 'link', textContent: 'Remove', onclick: () => removeScope(scope) }) : null));
}

function edit(scope, s) {
  $('sProject').value = scope === '*' ? '' : scope;
  scopeOptions($('sScope'), s);
  for (const box of $('sTypes').querySelectorAll('input')) box.checked = s.denyTypes.includes(box.value);
  $('sService').value = String(s.maxServiceChanges ?? 0);
  $('sHighRisk').value = String(s.maxHighRisk ?? 0);
  $('sProject').focus();
}

/** One saved settings object with the fields the page reads, or null. */
function settingsOf(s) {
  if (!obj(s)) return null;
  return {
    scope: typeof s.scope === 'string' ? s.scope : null,
    reach: finOr(s.reach, null), guardHops: finOr(s.guardHops, null),
    denyTypes: (arr(s.denyTypes) || []).filter((t) => typeof t === 'string'),
    hubCap: s.hubCap === true, enforce: s.enforce !== false, maxServiceChanges: finOr(s.maxServiceChanges, 0), maxHighRisk: finOr(s.maxHighRisk, 0), updatedAtMs: finOr(s.updatedAtMs),
  };
}
/** The getSettings reply, checked, or a BadReply. */
function settingsReply(r) {
  const builtIn = settingsOf(r?.builtIn);
  const types = (arr(r?.types) || []).filter((t) => typeof t === 'string');
  const range = (v) => (arr(v) && v.length === 2 && v.every((x) => Number.isInteger(x)) && v[0] <= v[1] ? v : null);
  if (!builtIn || !types.length || !range(r.reachRange) || !range(r.guardRange)) throw new BadReply('settings reply is missing the built-in settings, types or ranges');
  return {
    builtIn, types, reachRange: r.reachRange, guardRange: r.guardRange,
    serviceBudgetRange: range(r.serviceBudgetRange), highRiskBudgetRange: range(r.highRiskBudgetRange),
    default: settingsOf(r.default),
    projects: (arr(r.projects) || []).map(settingsOf).filter((p) => p && p.scope),
  };
}

function renderSettings(r) {
  state.settings = r;
  // The quick Scope control edits the default for all projects (else the built-in one).
  const all = r.default || r.builtIn;
  scopeOptions($('scopeQuick'), all);
  $('observeOnly').checked = all.enforce === false;
  showScopeHint();
  const rows = [];
  if (r.default) rows.push(settingsRow('All projects (default)', r.default, '*', true));
  else rows.push(settingsRow('All projects (built in)', r.builtIn, '*', false));
  for (const p of r.projects) rows.push(settingsRow(`Project ${p.scope}`, p, p.scope, true));
  $('settingsRows').replaceChildren(...rows);
}

function showScopeHint() {
  const { reach, guardHops } = scopeFrom($('scopeQuick'));
  $('scopeHint').textContent = SCOPE_HINT[scopeOf({ reach, guardHops })];
}
$('scopeQuick').addEventListener('change', showScopeHint);

function buildForm(r) {
  const range = (input, rr) => { if (Array.isArray(rr)) { input.min = String(rr[0]); input.max = String(rr[1]); } };
  range($('sService'), r.serviceBudgetRange);
  range($('sHighRisk'), r.highRiskBudgetRange);
  const legend = $('sTypes').querySelector('legend');
  $('sTypes').replaceChildren(legend, ...r.types.map((t) => el('label', { className: 'check' }, el('input', { type: 'checkbox', value: t, name: 'types' }), ` ${t}`)));
  edit('*', r.default || r.builtIn);
  $('sProject').blur();
}

async function loadSettings(first = false) {
  let r;
  try { r = await call('getSettings'); } catch (e) { r = failed(e, 'Could not load the settings.'); }
  let v = null;
  try {
    if (r?.ok === true) v = settingsReply(r);
  } catch (e) {
    console.error('Ouch activity page: could not use the settings reply', e);
  }
  if (!v) {
    // Without the saved settings there is nothing to edit safely (and a non-admin may not edit at all).
    if (first) {
      $('settingsForm').hidden = true;
      $('settingsTable').hidden = true;
      $('scopeForm').hidden = true;
      $('scopeHint').hidden = true;
    }
    return say($('settingsMsg'), r?.ok === true ? 'Could not read the settings. Try again.' : errOf(r, 'Could not load the settings.'), 'err');
  }
  if (first) buildForm(v);
  renderSettings(v);
}

async function removeScope(scope) {
  let r;
  try { r = await call('removeSettings', { scope }); } catch (e) { r = failed(e, 'Could not remove the settings.'); }
  if (r?.ok !== true) return say($('settingsMsg'), errOf(r, 'Could not remove the settings.'), 'err');
  say($('settingsMsg'), scope === '*' ? 'Removed the default. Projects without their own settings use the built-in settings.' : `Removed the settings of ${scope}. It uses the default again.`, 'ok');
  loadSettings();
}

$('settingsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (state.savingSettings) return;
  const project = $('sProject').value.trim();
  // No hub cap here: the server keeps the saved value (else the built-in one, off).
  const payload = {
    scope: project || '*',
    ...scopeFrom($('sScope')),
    denyTypes: [...$('sTypes').querySelectorAll('input:checked')].map((b) => b.value),
  };
  // Whole numbers inside the range only; say which field is wrong instead of letting the server guess.
  for (const [id, field, label] of [['sService', 'maxServiceChanges', 'Agent changes per service per day'], ['sHighRisk', 'maxHighRisk', 'High-risk items per agent per day']]) {
    const input = $(id);
    const v = input.value.trim();
    const n = Number(v);
    if (!/^\d+$/.test(v) || n < Number(input.min || 0) || (input.max && n > Number(input.max))) {
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      return say($('settingsMsg'), `${label} must be a whole number from ${input.min || 0} to ${input.max || 'any'} (0 = off).`, 'err');
    }
    input.removeAttribute('aria-invalid');
    payload[field] = n;
  }
  const submit = $('settingsForm').querySelector('button[type=submit]');
  state.savingSettings = true;
  submit.disabled = true;
  let r;
  try { r = await call('saveSettings', payload); } catch (err) { r = failed(err, 'Could not save the settings.'); }
  state.savingSettings = false;
  submit.disabled = false;
  if (r?.ok !== true) return say($('settingsMsg'), errOf(r, 'Could not save the settings.'), 'err');
  say($('settingsMsg'), typeof r.text === 'string' ? `Saved: ${r.text}.` : 'Saved.', 'ok');
  loadSettings();
});

// The quick Scope: the default for all projects, with its protected types and budgets as they are.
$('scopeForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (state.savingSettings || !state.settings) return;
  const all = state.settings.default || state.settings.builtIn;
  const submit = $('scopeForm').querySelector('button[type=submit]');
  state.savingSettings = true;
  submit.disabled = true;
  let r;
  try { r = await call('saveSettings', { scope: '*', ...scopeFrom($('scopeQuick')), denyTypes: all.denyTypes, enforce: !$('observeOnly').checked }); } catch (err) { r = failed(err, 'Could not save the scope.'); }
  state.savingSettings = false;
  submit.disabled = false;
  if (r?.ok !== true) return say($('scopeMsg'), errOf(r, 'Could not save the scope.'), 'err');
  say($('scopeMsg'), `Saved: ${scopeName(r)} scope${r.enforce === false ? ', observe only (agent moves are recorded, not stopped)' : ''} for all projects without settings of their own.`, 'ok');
  loadSettings();
});

load();
loadApps();
loadSettings(true);
