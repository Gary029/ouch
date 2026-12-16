import { invoke, view, router } from '@forge/bridge';
import { toCsv } from '../../../src/activityView.js';

// Let the --ds tokens follow the user's Jira theme (light or dark).
view.theme?.enable?.().catch?.(() => {});

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  for (const k of kids) if (k != null) n.append(k);
  return n;
};
const fmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const when = (ms) => (Number.isFinite(ms) ? el('time', { dateTime: new Date(ms).toISOString(), textContent: fmt.format(ms) }) : '');
const say = (node, text, kind = '') => { node.className = `msg ${kind}`; node.textContent = text; };
const profile = (id, label) => (id
  ? el('button', { type: 'button', className: 'link', textContent: label, title: `Open the Atlassian profile of ${id}`, onclick: () => router.open(`/jira/people/${encodeURIComponent(id)}`) })
  : document.createTextNode(label));

const state = { page: 1, settings: null };
const query = (extra = {}) => ({ days: Number($('days').value), agent: $('agent').value, blockedOnly: $('blockedOnly').checked, page: state.page, ...extra });

// ---------- activity ----------

function outcomeClass(r) {
  if (r.kind === 'lane') return r.outcome === 'collision' ? 'collision' : 'ev';
  return ['stop', 'warn', 'pass', 'blocked', 'allowed', 'overridden', 'paused'].includes(r.outcome) ? r.outcome : '';
}

// A check made for another agent: the delegation chain on its own line ("PAY-13 Coding agent acting for PAY-2 …").
function splitChain(r) {
  const what = String(r.what ?? '');
  if (!r.chain) return { what, chain: '' };
  const i = what.lastIndexOf(' (');
  return i > 0 && what.endsWith(')') ? { what: what.slice(0, i), chain: what.slice(i + 2, -1) } : { what, chain: '' };
}

// "in 1 hop(s)" -> "in 1 hop" (the engine's text is kept as stored; this is display only).
const tidy = (s) => String(s ?? '').replace(/(\d+) hop\(s\)/g, (_, n) => `${n} ${n === '1' ? 'hop' : 'hops'}`);

function rowFor(r) {
  const parts = splitChain(r);
  const what = el('td', { className: 'what' }, el('span', { className: outcomeClass(r), textContent: parts.what }));
  if (parts.chain) what.append(el('span', { className: 'chain', textContent: `Delegated: ${parts.chain}` }));
  if (r.approvedBy) what.append(document.createTextNode(' '), profile(r.approvedBy, '(approver profile)'));
  if (r.by && r.kind === 'pause') what.append(document.createTextNode(' '), profile(r.by, '(admin profile)'));
  if (r.by && r.kind === 'validator' && / tried by /.test(parts.what)) what.append(document.createTextNode(' '), profile(r.by, '(tester profile)'));
  return el('tr', {},
    el('td', { className: 'when' }, when(r.atMs)),
    el('td', { className: 'mono' }, r.issueKey || ''),
    el('td', { className: 'actor' }, profile(r.actorId, r.actor)),
    what,
    el('td', { className: 'num', textContent: r.score ?? '' }),
    el('td', { className: 'reason', textContent: tidy(r.reason) }));
}

function fillAgents(agents, chosen) {
  const sel = $('agent');
  sel.replaceChildren(el('option', { value: '', textContent: 'All agents and people' }));
  for (const a of agents) sel.append(el('option', { value: a.accountId, textContent: a.name ? `${a.name}${a.paused ? ' (paused)' : ''}` : `AI agent ${a.accountId.slice(-6)}${a.paused ? ' (paused)' : ''}` }));
  if (chosen && !agents.some((a) => a.accountId === chosen)) sel.append(el('option', { value: chosen, textContent: `Account ${chosen.slice(-6)}` }));
  sel.value = chosen || '';

  const body = $('agentRows');
  body.replaceChildren(...agents.map((a) => el('tr', {},
    el('td', {}, a.name || 'AI agent'),
    el('td', { className: 'mono', textContent: a.accountId }),
    el('td', {}, el('span', { className: a.paused ? 'paused' : '', textContent: a.paused ? 'Paused' : 'Active' })),
    el('td', {}, el('button', { type: 'button', textContent: a.paused ? 'Resume' : 'Pause', onclick: () => pause(a.accountId, !a.paused, a.name) })))));
  $('agentsTable').hidden = agents.length === 0;
}

async function load() {
  say($('listMsg'), '');
  $('export').disabled = true;
  let r;
  try { r = await invoke('activity', query()); } catch { r = { ok: false, error: 'Could not load the activity.' }; }
  if (!r?.ok) {
    say($('listMsg'), r?.error || 'Could not load the activity.', 'err');
    $('summary').textContent = '';
    $('table').hidden = true;
    $('pager').hidden = true;
    return;
  }
  state.page = r.page;
  $('summary').textContent = r.summary;
  $('rows').replaceChildren(...r.rows.map(rowFor));
  $('table').hidden = r.rows.length === 0;
  $('empty').hidden = r.rows.length !== 0;
  $('caption').textContent = `Ouch decisions, newest first. ${r.total} in all${r.pages > 1 ? `, page ${r.page} of ${r.pages}` : ''}.${r.truncated ? ' Only the most recent records of this period are read; choose a shorter period to see all.' : ''}`;
  $('pager').hidden = r.pages <= 1;
  $('pageText').textContent = `Page ${r.page} of ${r.pages}`;
  $('prev').disabled = r.page <= 1;
  $('next').disabled = r.page >= r.pages;
  $('export').disabled = r.total === 0;
  fillAgents(r.agents, r.agent);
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
    const r = await invoke('activity', query({ all: true, page: 1 }));
    if (!r?.ok) throw new Error(r?.error);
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
    say($('listMsg'), e?.message || 'Could not export the activity.', 'err');
  } finally {
    b.disabled = false;
  }
});

// ---------- kill switch ----------

async function pause(accountId, paused, name) {
  const msg = $('pauseMsg');
  const who = name || 'the agent';
  say(msg, paused ? `Pausing ${who}.` : `Resuming ${who}.`);
  let r;
  try { r = await invoke('setPause', { accountId, paused }); } catch { r = { ok: false, error: 'Could not change the agent.' }; }
  if (!r?.ok) return say(msg, r?.error || 'Could not change the agent.', 'err');
  say(msg, r.changed ? `${paused ? 'Paused' : 'Resumed'} ${who}.` : `${who[0].toUpperCase()}${who.slice(1)} was already ${paused ? 'paused' : 'active'}.`, 'ok');
  await load();
}

$('pauseForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const id = $('pauseId').value.trim();
  if (!id) return say($('pauseMsg'), 'Enter the account ID of the agent to pause.', 'err');
  pause(id, true).then(() => { $('pauseId').value = ''; });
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

async function loadApps() {
  let r;
  try { r = await invoke('getAppAccounts'); } catch { r = { ok: false, error: 'Could not load the app lists.' }; }
  if (!r?.ok) {
    $('appAgents').hidden = true;
    $('appNotAgents').hidden = true;
    $('appForm').hidden = true;
    return say($('appMsg'), r?.error || 'Could not load the app lists.', 'err');
  }
  state.apps = r;
  appRows('appAgents', r.agents || [], r.max);
  appRows('appNotAgents', r.notAgents || [], r.max);
}

async function setApp(accountId, kind) {
  const msg = $('appMsg');
  let r;
  try { r = await invoke('setAppAccount', { accountId, kind }); } catch { r = { ok: false, error: 'Could not change the list.' }; }
  if (!r?.ok) return say(msg, r?.error || 'Could not change the list.', 'err');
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
  const r = await setApp(id, kind);
  if (r?.ok) input.value = '';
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

function settingsRow(label, s, scope, removable) {
  return el('tr', {},
    el('th', { scope: 'row', textContent: label }),
    labelled(el('td', { className: 'num', textContent: s.reach }), 'Reach'),
    labelled(el('td', { className: 'num', textContent: s.guardHops }), 'Guard distance'),
    labelled(el('td', { textContent: typesText(s.denyTypes) }), 'Protects'),
    labelled(el('td', { textContent: budgetText(s) }), 'Daily budget'),
    labelled(el('td', { textContent: s.hubCap ? 'Count less' : 'Off' }), 'Big components'),
    labelled(el('td', { className: 'when' }, s.updatedAtMs ? when(s.updatedAtMs) : 'Built in'), 'Last changed'),
    el('td', {},
      el('button', { type: 'button', className: 'link', textContent: 'Edit', onclick: () => edit(scope, s) }),
      removable ? el('button', { type: 'button', className: 'link', textContent: 'Remove', onclick: () => removeScope(scope) }) : null));
}

function edit(scope, s) {
  $('sProject').value = scope === '*' ? '' : scope;
  $('sReach').value = String(s.reach);
  $('sGuard').value = String(s.guardHops);
  for (const box of $('sTypes').querySelectorAll('input')) box.checked = s.denyTypes.includes(box.value);
  $('sService').value = String(s.maxServiceChanges ?? 0);
  $('sHighRisk').value = String(s.maxHighRisk ?? 0);
  $('sHubCap').checked = s.hubCap === true;
  $('sProject').focus();
}

function renderSettings(r) {
  state.settings = r;
  const rows = [];
  if (r.default) rows.push(settingsRow('All projects (default)', r.default, '*', true));
  else rows.push(settingsRow('All projects (built in)', r.builtIn, '*', false));
  for (const p of r.projects) rows.push(settingsRow(`Project ${p.scope}`, p, p.scope, true));
  $('settingsRows').replaceChildren(...rows);
}

function buildForm(r) {
  const opts = ([lo, hi]) => Array.from({ length: hi - lo + 1 }, (_, i) => el('option', { value: String(lo + i), textContent: String(lo + i) }));
  $('sReach').replaceChildren(...opts(r.reachRange));
  $('sGuard').replaceChildren(...opts(r.guardRange));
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
  try { r = await invoke('getSettings'); } catch { r = { ok: false, error: 'Could not load the settings.' }; }
  if (!r?.ok) return say($('settingsMsg'), r?.error || 'Could not load the settings.', 'err');
  if (first) buildForm(r);
  renderSettings(r);
}

async function removeScope(scope) {
  let r;
  try { r = await invoke('removeSettings', { scope }); } catch { r = { ok: false }; }
  if (!r?.ok) return say($('settingsMsg'), r?.error || 'Could not remove the settings.', 'err');
  say($('settingsMsg'), scope === '*' ? 'Removed the default. Projects without their own settings use the built-in settings.' : `Removed the settings of ${scope}. It uses the default again.`, 'ok');
  loadSettings();
}

$('settingsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const project = $('sProject').value.trim();
  const payload = {
    scope: project || '*',
    reach: Number($('sReach').value),
    guardHops: Number($('sGuard').value),
    denyTypes: [...$('sTypes').querySelectorAll('input:checked')].map((b) => b.value),
    hubCap: $('sHubCap').checked,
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
  let r;
  try { r = await invoke('saveSettings', payload); } catch { r = { ok: false }; }
  if (!r?.ok) return say($('settingsMsg'), r?.error || 'Could not save the settings.', 'err');
  say($('settingsMsg'), `Saved: ${r.text}.`, 'ok');
  loadSettings();
});

load();
loadApps();
loadSettings(true);
