"""Negative / worst-case Playwright suite for the Ouch panel and agent activity page (independent tester).

Runs against the same harness as test_panel.py (node test/ui/build.mjs; python -m http.server 5191 --bind 127.0.0.1 -d test/ui/out).
No product or harness file is changed: the served bundles are rewritten in flight (page.route) so that the fake
bridge's invoke() first calls window.__negInvoke(name, payload, orig) when a test defines it. A hook returns a value
(or throws) to replace the fake answer, or window.__NEG_PASS to let the fake answer.

Usage: python test/ui/test_negative.py [screenshot-dir]
Exit code: number of failed checks.
"""
import json, os, re, sys, time
try:
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
except Exception:
    pass
from playwright.sync_api import sync_playwright

ROOT = os.environ.get('OUCH_UI_ROOT', 'http://127.0.0.1:5191/')
PANEL = ROOT + 'index.html'
ACT = ROOT + 'activity.html'
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'shots-negative')
os.makedirs(OUT, exist_ok=True)
results = []


def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))
    print(('PASS' if ok else 'FAIL'), name, ('' if ok else str(detail)[:600]), flush=True)


MARK = 'async function invoke(name, payload = {}) {'
HOOKED = ('async function invoke(name, payload = {}) { (window.__negCalls ||= []).push({ name, ...payload });'
          ' if (window.__negInvoke) { const __r = await window.__negInvoke(name, payload, () => __negOrig(name, payload)); if (__r !== window.__NEG_PASS) return __r; }'
          ' return __negOrig(name, payload); }\nasync function __negOrig(name, payload = {}) {')
PRELUDE = r'''
window.__NEG_PASS = '__NEG_PASS__';
window.__long = [];
try { new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push(Math.round(e.duration)))).observe({ type: 'longtask', buffered: true }); } catch (e) {}
window.__rejections = [];
addEventListener('unhandledrejection', (e) => window.__rejections.push(String(e.reason && e.reason.message || e.reason)));
window.HX = '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>"><svg onload="window.__xss=3">javascript:window.__xss=4';
window.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
'''


def rewrite(route):
    resp = route.fetch()
    body = resp.text()
    if MARK not in body:
        print('WARN: invoke marker not found in', route.request.url)
    route.fulfill(response=resp, body=body.replace(MARK, HOOKED, 1), headers={**resp.headers, 'cache-control': 'no-store'})


def newpage(b, w=560, h=900, hook='', reduced=False):
    ctx = b.new_context(viewport={'width': w, 'height': h}, reduced_motion='reduce' if reduced else 'no-preference')
    ctx.route(re.compile(r'.*/(harness|activity)\.js(\?.*)?$'), rewrite)
    ctx.add_init_script(PRELUDE + ('\nwindow.__negInvoke = ' + hook if hook else ''))
    p = ctx.new_page()
    errs = []
    p.on('console', lambda m: m.type == 'error' and errs.append('console: ' + m.text))
    p.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    return p, errs


def shot(p, name):
    path = os.path.join(OUT, name + '.png')
    try:
        p.screenshot(path=path, full_page=True)
    except Exception as e:  # noqa
        return f'(screenshot failed: {e})'
    return path


XSS_JS = r'''() => ({ xss: window.__xss ?? null,
  injected: [...document.querySelectorAll('*')].filter((e) => [...e.attributes].some((a) => (/^on/i.test(a.name) || (/^(href|src|action|formaction|xlink:href)$/i.test(a.name) && /^\s*javascript:/i.test(a.value))) && /__xss/.test(a.value)) || (e.tagName === 'SCRIPT' && /__xss/.test(e.textContent))).map((e) => e.tagName + ':' + [...e.attributes].map((a) => a.name).join(',')),
  imgs: document.querySelectorAll('img').length,
  literal: document.body.innerText.includes('<img src=x') })'''

OVERFLOW_JS = r'''() => { const vw = document.documentElement.clientWidth; const bad = [];
 if (document.documentElement.scrollWidth > vw) bad.push('document scrollWidth ' + document.documentElement.scrollWidth + ' > ' + vw);
 for (const el of document.querySelectorAll('body *')) { if (el.closest('svg') && el.tagName !== 'svg') continue; if (el.closest('#labels')) continue; const r = el.getBoundingClientRect(); if (!r.width) continue;
   if (r.right > vw + 0.5) bad.push(el.tagName + '#' + el.id + '.' + el.className + ' right=' + Math.round(r.right)); }
 return bad.slice(0, 10); }'''

CONTRAST_JS = r'''(sel) => {
  const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; };
  const over = (top, bot) => [0, 1, 2].map((i) => top[i] * top[3] + bot[i] * (1 - top[3])).concat(1);
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const out = [];
  for (const el of document.querySelectorAll(sel)) {
    if (!el.getClientRects().length || !el.textContent.trim()) continue;
    const stack = []; let n = el;
    while (n && n.nodeType === 1) { const bg = parse(getComputedStyle(n).backgroundColor); if (bg && bg[3] > 0) stack.push(bg); if (bg && bg[3] >= 1) break; n = n.parentElement; }
    let bg = [255, 255, 255, 1]; if (!stack.length || stack[stack.length - 1][3] < 1) bg = parse(getComputedStyle(document.documentElement).backgroundColor) || bg; if (bg[3] < 1) bg = [255,255,255,1];
    for (const s of stack.reverse()) bg = over(s, bg);
    let fg = parse(getComputedStyle(el).color); const op = Number(getComputedStyle(el).opacity); if (op < 1) fg = [fg[0], fg[1], fg[2], fg[3] * op];
    fg = over(fg, bg);
    const L1 = lum(fg), L2 = lum(bg); const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    const st = getComputedStyle(el); const size = parseFloat(st.fontSize); const bold = Number(st.fontWeight) >= 700;
    const need = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;
    out.push({ sel, text: el.textContent.trim().slice(0, 40), ratio: Math.round(ratio * 100) / 100, need, fg: fg.slice(0, 3).map(Math.round), bg: bg.slice(0, 3).map(Math.round) });
  }
  return out; }'''

BAD_COPY = re.compile(r'\bNaN\b|\bundefined\b|\bnull\b|Infinity|∞|\[object Object\]|is not a function|Cannot read properties|is not iterable')


def opendet(p): p.evaluate("() => { document.getElementById('details').open = true; }")


def view(p, kind):
    """The Person / AI agent preview switch lives inside Details: open it, then click."""
    opendet(p); p.click('#' + kind)


def wait_verdict(p, timeout=10000):
    p.wait_for_selector('#verdict .vt, #verdict .err', timeout=timeout)


def calls(p, name, **match):
    return p.evaluate('(a) => (window.__negCalls || []).filter((c) => c.name === a[0] && Object.entries(a[1]).every(([k, v]) => c[k] === v)).length', [name, match])


# ---------------------------------------------------------------- hooks
XSS_PANEL = r'''async (n, p, orig) => {
  const HX = window.HX;
  if (n === 'assess') {
    const d = await orig();
    d.graph.nodes.forEach((x, i) => { if (i % 2) x.label = HX + ' ' + (x.label ?? ''); });
    d.verdict = 'stop';
    d.reasons = [HX, 'Reaches ' + HX + ' in 2 hop(s)', 'Same path as ' + HX + ' (80% of its path)', 'Outside clearance: ' + HX, ...d.reasons, 'r6', 'r7', 'r8'];
    d.handTo = HX;
    d.hitCounts = { ...d.hitCounts, [HX]: 3 };
    d.lanes = { holding: null, overlapping: [{ agent: { name: HX, accountId: HX }, itemKey: HX, shared: [HX, d.graph.nodes[1].id], heldSince: 0, holdsFirst: true }] };
    d.collision = { with: { agentAccountId: HX, itemKey: 'javascript:window.__xss=7' }, shared: [HX], heldSince: 0, severity: 'stop', approved: false };
    d.delegation = { chain: [], text: 'PAY-1 (' + HX + ') acting for PAY-2 (' + HX + ')', rejected: p.actorKind === 'agent' ? null : HX };
    d.actor = { kind: p.actorKind, reason: 'x: ' + HX };
    d.clearance = p.actorKind === 'agent' ? { anchors: [HX, 'PAY-2'], basis: HX, note: HX } : null;
    d.handoff = { person: { label: HX }, agent: { name: HX, itemKey: 'javascript:window.__xss=5', via: 'lane' } };
    d.incidents = [{ id: 'x', label: HX }];
    d.stale = [1, 2];
    d.breakdown = { base: HX, incidents: 1, breach: 2 };
    return d;
  }
  if (n === 'askReview') return { ok: true, reviewer: HX };
  if (n === 'tryAgentMove') return { ok: true, refused: true, message: 'Ouch stopped this: PAY-12 → ' + HX + ' PAY-1"><img src=x onerror=window.__xss=6>' };
  if (n === 'approval' && p.action === 'status') return { ok: true, approved: false, assignedToAgent: true };
  if (n === 'approval') return { ok: false, error: HX };
  return window.__NEG_PASS;
}'''

XSS_ERROR = r'''async (n, p, orig) => { if (n === 'assess') throw new Error(window.HX); return window.__NEG_PASS; }'''

LONG = 'https://bitbucket.example.com/projects/PAYMENTS/repos/settlement-reconciliation-service/browse/src/main/java/com/example/payments/settlement/reconciliation/jobs/ReconciliationJobSchedulerConfigurationFactoryBean.java'
WORST_PANEL = r'''async (n, p, orig) => {
  const LONG = %s;
  const RTL = 'تحويل نظام الدفع إلى الخدمة الجديدة עדכון מערכת התשלומים';
  const EMOJI = '👩‍👩‍👧‍👦🏳️‍🌈 Payments 🇮🇩 squad';
  if (n === 'assess') {
    const d = await orig();
    const nodes = d.graph.nodes;
    nodes.forEach((x, i) => { x.label = [LONG, RTL, EMOJI, null, undefined, '', 12345, x.label][i %% 8]; });
    d.verdict = 'stop';
    d.reasons = ['Reaches ' + LONG + ' in 3 hop(s)', RTL, EMOJI, '', null, 42, ...d.reasons];
    d.handTo = 'Aleksandra Wiśniewska-Kowalczyk ' + LONG;
    d.hitCounts = { customer: '3', work: NaN, code: Infinity, incident: -2, service: null, goal: 1e9 };
    d.lanes = { holding: null, overlapping: [{ agent: { name: EMOJI + LONG }, itemKey: 'PAY-5', shared: [nodes[1].id, nodes[2].id, nodes[3].id, nodes[4].id, nodes[5].id], heldSince: NaN, holdsFirst: true }] };
    d.delegation = { text: LONG + ' acting for ' + RTL + ' acting for ' + EMOJI };
    d.actor = { kind: p.actorKind, reason: 'x: ' + LONG };
    d.clearance = p.actorKind === 'agent' ? { anchors: Array.from({ length: 40 }, (_, i) => 'PAYMENTSPLATFORM-' + (100000 + i)), basis: 'assignee' } : null;
    d.stale = new Array(1284);
    return d;
  }
  if (n === 'approval' && p.action === 'status') return { ok: true, approved: false, assignedToAgent: true };
  if (n === 'tryAgentMove') return { ok: true, refused: true, message: 'Ouch stopped this: ' + LONG + ' ' + RTL };
  return window.__NEG_PASS;
}''' % json.dumps(LONG)

SCORE_HOOK = r'''async (n, p, orig) => { if (n === 'assess') { const d = await orig(); d.score = %s; return d; } return window.__NEG_PASS; }'''

MALFORMED = {
    'reasons as a string': "d.reasons = 'Reaches X in 2 hop(s)'",
    'reasons as an object': "d.reasons = { a: 1 }",
    'graph.nodes as an object': "d.graph.nodes = { a: { id: 'a' } }",
    'graph.edges missing': "delete d.graph.edges",
    'node with null id and type': "d.graph.nodes.push({ id: null, type: null, label: null, hops: 1 })",
    'lanes.overlapping shared as a string': "d.lanes = { holding: null, overlapping: [{ agent: null, itemKey: null, shared: 'PAY-1' }] }",
    'lanes.holding with no agent': "d.lanes = { holding: {}, overlapping: null }",
    'delegation.text as a number': "d.delegation = { text: 42 }",
    'actor as a number, clearance anchors a string': "d.actor = 7; d.clearance = { anchors: 'PAY-1', basis: 3 }",
    'hitCounts as an array': "d.hitCounts = [1, 2, 3]",
    'breach.path as a string': "d.breach = { path: 'PAY-1' }",
    'incidents with nulls': "d.incidents = [null, 1]; d.reasons = ['Same path as X (50% of its path)']",
    'verdict as an object': "d.verdict = { toString() { return 'stop'; } }",
    'handoff agent without itemKey': "d.verdict = 'stop'; d.handoff = { agent: {} }",
}


def panel_xss(b):
    for gl in ('&nogl=1', ''):
        tag = '2D' if gl else '3D'
        p, errs = newpage(b, hook=XSS_PANEL)
        p.goto(PANEL + '?case=demo' + gl)
        wait_verdict(p)
        p.wait_for_timeout(1500)
        if p.locator('#more').count():
            p.click('#more')
        if p.locator('#ask').count():
            p.click('#ask'); p.wait_for_timeout(300)
        if p.locator('#approve').count():
            p.click('#approve'); p.wait_for_timeout(300)
        view(p, 'agent'); wait_verdict(p); p.wait_for_timeout(1200)
        p.click('#trybtn'); p.wait_for_timeout(500)
        opendet(p)
        keys = p.evaluate("() => [...document.querySelectorAll('.keylink')].map((k) => k.dataset.key)")
        for i in range(p.locator('.keylink').count()):
            p.locator('.keylink').nth(i).click()
        nav = p.evaluate('() => window.__ouchNavigated ?? null')
        r = p.evaluate(XSS_JS)
        check(f'panel XSS {tag}: no script ran from hostile strings', r['xss'] is None, r)
        check(f'panel XSS {tag}: no element carries an injected handler', not r['injected'] and r['imgs'] == 0, r)
        check(f'panel XSS {tag}: hostile text is shown escaped, not dropped', r['literal'], r)
        check(f'panel XSS {tag}: key links only for real keys, navigation stays on /browse/', all(re.fullmatch(r'[A-Z][A-Z0-9_]{1,9}-\d+', k) for k in keys) and (nav is None or nav.startswith('/browse/')), (keys, nav))
        check(f'panel XSS {tag}: no javascript: hand-to-agent link', p.locator('#handagent').count() == 0)
        check(f'panel XSS {tag}: no page errors', not [e for e in errs if 'pageerror' in e], errs)
        p.context.close()
    p, errs = newpage(b, hook=XSS_ERROR)
    p.goto(PANEL + '?nogl=1'); wait_verdict(p); p.wait_for_timeout(300); opendet(p)
    r = p.evaluate(XSS_JS)
    check('panel XSS: an error message from the backend is escaped', r['xss'] is None and not r['injected'] and r['literal'], r)
    p.context.close()


def panel_worst(b):
    for w, gl in ((560, '&nogl=1'), (320, '&nogl=1'), (300, '&nogl=1'), (300, ''), (1440, ''), (1440, '&nogl=1')):
        tag = f'{w}px {"2D" if gl else "3D"}'
        p, errs = newpage(b, w=w, hook=WORST_PANEL)
        p.goto(PANEL + '?case=demo' + gl); wait_verdict(p); p.wait_for_timeout(1500); opendet(p)
        txt = p.locator('body').inner_text()
        bad = sorted(set(BAD_COPY.findall(txt)))
        check(f'panel worst {tag}: no NaN/undefined/null/Infinity in copy', not bad, (bad, shot(p, f'panel-worst-copy-{w}{"-2d" if gl else "-3d"}') if bad else ''))
        ov = p.evaluate(OVERFLOW_JS)
        check(f'panel worst {tag}: no horizontal overflow', not ov, (ov, shot(p, f'panel-worst-overflow-{w}{"-2d" if gl else "-3d"}') if ov else ''))
        view(p, 'agent'); wait_verdict(p); p.wait_for_timeout(800)
        p.click('#trybtn'); p.wait_for_timeout(400)
        ov = p.evaluate(OVERFLOW_JS)
        check(f'panel worst {tag} agent view: no horizontal overflow', not ov, (ov, shot(p, f'panel-worst-agent-overflow-{w}{"-2d" if gl else "-3d"}') if ov else ''))
        check(f'panel worst {tag}: no page errors', not [e for e in errs if 'pageerror' in e], errs)
        if w == 300:
            shot(p, f'panel-worst-300{"-2d" if gl else "-3d"}')
        p.context.close()


def panel_scores(b):
    # The header lozenge follows the verdict; the number is in Details ("Risk score N of 100"), clamped and rounded.
    for expr, ok_re in (('NaN', r'^$'), ('Infinity', r'^$'), ('-5', r'^$|^Risk score 0 of'), ('250', r'^$|^Risk score 100 of'), ("'55'", r'^Risk score 55 of|^$'), ('null', r'^$'), ('1e21', r'^$|^Risk score 100 of'), ('55.55555', r'^Risk score 56 of')):
        p, errs = newpage(b, hook=SCORE_HOOK % expr)
        p.goto(PANEL + '?nogl=1'); wait_verdict(p)
        s = p.evaluate("() => document.getElementById('foot')?.textContent ?? ''")
        check(f'panel score {expr}: shown sanely ("{s}")', re.search(ok_re, s) is not None, s)
        p.context.close()


def panel_malformed(b):
    for name, mut in MALFORMED.items():
        hook = r'''async (n, p, orig) => { if (n === 'assess') { const d = await orig(); %s; return d; } return window.__NEG_PASS; }''' % mut
        p, errs = newpage(b, hook=hook)
        p.goto(PANEL + '?nogl=1')
        try:
            wait_verdict(p, 6000)
        except Exception:
            pass
        p.wait_for_timeout(600)
        txt = p.locator('#verdict').inner_text()
        leaked = BAD_COPY.findall(txt)
        pe = [e for e in errs if 'pageerror' in e]
        rej = p.evaluate('() => window.__rejections')
        check(f'panel malformed payload ({name}): no raw JS error shown, no page error', not leaked and not pe and not rej, (txt[:160], pe, rej))
        p.context.close()


FAIL_HOOK = r'''async (n, p, orig) => {
  const mode = %s;
  if (n === %s && (n !== 'approval' || p.action !== 'status' || %s)) {
    if (mode === 'error') throw new Error('Internal server error');
    if (mode === 'auth') { const e = new Error('NEEDS_AUTHENTICATION_ERR'); e.name = 'NEEDS_AUTHENTICATION_ERR'; throw e; }
    if (mode === 'offline') throw new TypeError('Failed to fetch');
    if (mode === 'null') return null;
    if (mode === 'empty') return {};
    if (mode === 'okonly') return { ok: true };
    if (mode === 'wrongtypes') return { ok: 'yes', reviewer: 42, error: { msg: 'x' }, refused: 'no', message: [1], to: {} };
  }
  if (n === 'approval' && p.action === 'status') return { ok: true, approved: false, assignedToAgent: true };
  return window.__NEG_PASS;
}'''


def panel_failures(b):
    modes = ['error', 'auth', 'offline', 'null', 'empty', 'okonly', 'wrongtypes']
    # assess itself
    for m in modes:
        p, errs = newpage(b, hook=FAIL_HOOK % (json.dumps(m), json.dumps('assess'), 'true'))
        p.goto(PANEL + '?nogl=1'); wait_verdict(p); p.wait_for_timeout(300)
        txt = p.locator('#verdict').inner_text()
        live = p.locator('#live').inner_text()
        ok = bool(txt.strip()) and not BAD_COPY.search(txt) and 'Checking linked work' not in live and not [e for e in errs if 'pageerror' in e]
        check(f'panel assess {m}: an error is shown, nothing stuck', ok, (txt[:120], live, errs))
        p.context.close()
    # status read failing must not break the verdict
    for m in ('error', 'auth', 'null', 'wrongtypes'):
        p, errs = newpage(b, hook=FAIL_HOOK % (json.dumps(m), json.dumps('approval'), 'true'))
        p.goto(PANEL + '?nogl=1'); wait_verdict(p)
        check(f'panel approval status {m}: the verdict still renders', p.locator('#verdict .vt').count() == 1, p.locator('#verdict').inner_text()[:100])
        p.context.close()
    for m in ('error', 'auth', 'null', 'wrongtypes'):
        p, errs = newpage(b, hook=FAIL_HOOK % (json.dumps(m), json.dumps('agentPause'), 'true'))
        p.goto(PANEL + '?nogl=1&case=admin'); wait_verdict(p); p.wait_for_timeout(300)
        check(f'panel agentPause status {m}: the verdict renders, no admin-only controls (fail closed)', p.locator('#verdict .vt').count() == 1 and p.locator('#pause').count() == 0 and p.locator('#footer').is_hidden() and not [e for e in errs if 'pageerror' in e], (p.locator('#actions').inner_text()[:100], errs))
        p.context.close()
    # actions
    for action, btn, kind in (('askReview', '#ask', 'human'), ('approval', '#approve', 'human'), ('tryAgentMove', '#trybtn', 'agent')):
        for m in modes:
            p, errs = newpage(b, hook=FAIL_HOOK % (json.dumps(m), json.dumps(action), 'false'))
            p.goto(PANEL + '?nogl=1&case=demo'); wait_verdict(p)
            if kind == 'agent':
                view(p, 'agent'); wait_verdict(p); p.wait_for_timeout(300)
            if not p.locator(btn).count():
                check(f'panel {action} {m}: button present', False, p.locator('body').inner_text()[:200])
                p.context.close(); continue
            p.click(btn); p.wait_for_timeout(500)
            msg = p.evaluate("() => (document.querySelector('#actmsg')?.textContent || '') + ' | ' + (document.querySelector('#tryresult')?.textContent || '')")
            bad = BAD_COPY.findall(msg)
            enabled = p.evaluate("() => [...document.querySelectorAll('#actions button, #trybtn')].filter((b) => b.offsetParent).every((b) => !b.disabled || b.textContent === 'Review requested' || b.textContent.startsWith('Asked '))")
            ok_text = (m in ('okonly', 'wrongtypes')) or re.search(r'did not work|didn.t work|Could not|couldn.t|Try again|error|refused|held', msg, re.I)
            check(f'panel {action} {m}: a sane message, buttons usable again', not bad and enabled and ok_text and not [e for e in errs if 'pageerror' in e], (msg[:200], enabled, errs))
            if m == 'auth':
                check(f'panel {action} NEEDS_AUTHENTICATION_ERR: not reported as a generic failure', not re.search(r'did not work|didn.t work|Could not try|couldn.t try', msg), msg[:160])
            p.context.close()


def panel_double_and_slow(b):
    slow = r'''async (n, p, orig) => { if (n !== 'assess' && !(n === 'approval' && p.action === 'status')) await window.sleep(%d); if (n === 'approval' && p.action === 'status') return { ok: true, approved: false, assignedToAgent: true }; return window.__NEG_PASS; }'''
    for delay in (600, 5000):
        p, errs = newpage(b, hook=slow % delay)
        p.goto(PANEL + '?nogl=1&case=demo'); wait_verdict(p)
        p.dblclick('#approve'); p.locator('#approve, #undo').first.click(force=True, timeout=1000) if p.locator('#approve, #undo').count() else None
        busy = p.evaluate("() => document.getElementById('actions').getAttribute('aria-busy')")
        p.wait_for_timeout(delay + 700)
        check(f'panel double-click approve ({delay} ms backend): one invoke', calls(p, 'approval', action='approve') == 1, calls(p, 'approval', action='approve'))
        if delay == 5000:
            check('panel slow approve: busy state is announced while waiting', busy == 'true', busy)
        p.context.close()
    p, errs = newpage(b, hook=slow % 600)
    p.goto(PANEL + '?nogl=1&case=demo'); wait_verdict(p)
    p.dblclick('#ask'); p.wait_for_timeout(1300)
    check('panel double-click ask: one invoke', calls(p, 'askReview') == 1, calls(p, 'askReview'))
    view(p, 'agent'); wait_verdict(p)
    p.dblclick('#trybtn'); p.wait_for_timeout(1300)
    check('panel double-click try move: one invoke', calls(p, 'tryAgentMove') == 1, calls(p, 'tryAgentMove'))
    # ask and approve at once (two different actions while one is pending)
    view(p, 'human'); wait_verdict(p); p.wait_for_timeout(200)
    p.context.close()

    # out-of-order: person -> agent (slow) -> person (fast). The last toggle must win, including the approval state.
    ooo = r'''async (n, p, orig) => {
      if (n === 'approval' && p.action === 'status') { const i = (window.__st = (window.__st || 0) + 1); await window.sleep(i === 2 ? 1500 : 30); return { ok: true, approved: i === 2, assignedToAgent: true }; }
      if (n === 'assess') { const i = (window.__as = (window.__as || 0) + 1); const d = await orig(); d.verdict = 'stop'; d.handTo = 'Dewi Lestari'; d.__tag = p.actorKind + i; await window.sleep(i === 2 ? 1500 : 50); return d; }
      return window.__NEG_PASS; }'''
    p, errs = newpage(b, hook=ooo)
    p.goto(PANEL + '?nogl=1'); wait_verdict(p); p.wait_for_timeout(300)
    view(p, 'agent'); p.wait_for_timeout(100); view(p, 'human')
    p.wait_for_timeout(2200)
    tag = p.evaluate('() => window.__ouchLast?.__tag')
    pressed = p.evaluate("() => document.getElementById('human').getAttribute('aria-pressed')")
    tryhidden = p.evaluate("() => !document.getElementById('trybtn')")
    check('panel out-of-order toggles: the last toggle (person) wins', tag == 'human3' and pressed == 'true' and tryhidden, (tag, pressed, tryhidden))
    btns = p.evaluate("() => [...document.querySelectorAll('#actions button')].map((b) => b.textContent)")
    check('panel out-of-order toggles: approval buttons match the last run', 'Approve for AI agents' in btns and 'Undo' not in btns, btns)
    p.click('#ask'); p.wait_for_timeout(400)
    btns = p.evaluate("() => [...document.querySelectorAll('#actions button')].map((b) => b.textContent)")
    check('panel out-of-order toggles: a stale approval status does not leak into the next render', 'Undo' not in btns, (btns, shot(p, 'panel-stale-approval')))
    p.context.close()


def panel_focus_keyboard(b):
    hook = r'''async (n, p, orig) => { if (n === 'approval' && p.action === 'status') return { ok: true, approved: !!window.__appr, assignedToAgent: true };
      if (n === 'approval') { await window.sleep(100); window.__appr = p.action === 'approve'; return { ok: true, approved: window.__appr }; }
      return window.__NEG_PASS; }'''
    p, errs = newpage(b, hook=hook)
    p.goto(PANEL + '?nogl=1&case=demo'); wait_verdict(p); p.wait_for_timeout(300)
    # keyboard only: Tab to Approve (assigned to an agent, so the panel opens in the AI agent view)
    p.locator('body').focus()
    seen = []
    for _ in range(25):
        p.keyboard.press('Tab')
        cur = p.evaluate('() => document.activeElement.id || document.activeElement.tagName')
        seen.append(cur)
        if cur == 'approve':
            break
    check('keyboard: Tab reaches Approve', 'approve' in seen, seen)
    p.keyboard.press('Enter'); p.wait_for_timeout(900)
    a = p.evaluate('() => document.activeElement.id || document.activeElement.tagName')
    check('focus after approve (async, then re-run) lands on Undo approval, not body', a == 'undo', (a, shot(p, 'panel-focus-after-approve')))
    if p.locator('#undo').count():
        p.locator('#undo').focus(); p.keyboard.press('Enter'); p.wait_for_timeout(900)
        a = p.evaluate('() => document.activeElement.id || document.activeElement.tagName')
        check('focus after undo lands on Approve, not body', a == 'approve', a)
    p.locator('#ask').focus(); p.keyboard.press('Enter'); p.wait_for_timeout(500)
    a = p.evaluate('() => document.activeElement.id || document.activeElement.tagName')
    check('focus after ask for review is not lost to body', a != 'BODY', (a, p.locator('#actmsg').inner_text()))
    msg_role = p.evaluate("() => document.getElementById('actmsg').getAttribute('role')")
    check('action result is in a live region', msg_role == 'status' and 'Asked' in p.locator('#actmsg').inner_text(), msg_role)
    p.context.close()

    # Agent view by keyboard: switch, try the move, follow a key link, move back.
    p, errs = newpage(b)
    p.goto(PANEL + '?nogl=1&case=agentmoveallowed'); wait_verdict(p)
    opendet(p); p.locator('#human').focus(); p.keyboard.press('Tab'); p.keyboard.press('Enter'); wait_verdict(p); p.wait_for_timeout(300)
    check('keyboard: Enter on the agent toggle switches the view and keeps focus', p.evaluate('() => document.activeElement.id') == 'agent' and p.evaluate("() => document.getElementById('agent').getAttribute('aria-pressed')") == 'true')
    for _ in range(25):
        p.keyboard.press('Shift+Tab')  # "Try it as an agent" sits in the action row, above Details
        if p.evaluate('() => document.activeElement.id') == 'trybtn':
            break
    p.keyboard.press('Enter'); p.wait_for_timeout(1200)
    a = p.evaluate('() => document.activeElement.id || document.activeElement.tagName')
    check('focus after an allowed try move (and the re-run) is on Move back', a == 'moveback', a)
    p.keyboard.press('Enter'); p.wait_for_timeout(1200)
    a = p.evaluate('() => document.activeElement.id || document.activeElement.tagName')
    check('focus after Move back is not lost to body', a != 'BODY', (a, p.locator('#tryresult').inner_text()))
    live = p.evaluate("() => [document.getElementById('tryresult').getAttribute('aria-live'), document.getElementById('live').getAttribute('role')]")
    check('try result and live status are live regions', live == ['polite', 'status'], live)
    p.context.close()

    # Move back when Ouch did not move it.
    p, errs = newpage(b, hook=r'''async (n, p) => { if (n === 'tryAgentMove' && p.action === 'move') return { ok: true, refused: false, moved: true, to: 'In Progress' }; if (n === 'tryAgentMove') return { ok: false, error: 'Ouch can only move it back if Ouch moved it.' }; return window.__NEG_PASS; }''')
    p.goto(PANEL + '?nogl=1&case=demo'); wait_verdict(p); view(p, 'agent'); wait_verdict(p)
    p.click('#trybtn'); p.wait_for_timeout(800); p.click('#moveback'); p.wait_for_timeout(600)
    check('move back refused when someone else moved it: error shown', 'only move it back' in p.locator('#tryresult').inner_text(), p.locator('#tryresult').inner_text())
    p.context.close()

    # Reduced motion: the stamp and the 2D transitions do not animate.
    p, errs = newpage(b, reduced=True)
    p.goto(PANEL + '?nogl=1&case=demo'); wait_verdict(p); p.wait_for_timeout(400)
    anim = p.evaluate("() => { const s = document.querySelector('.stamp'); return s ? getComputedStyle(s).animationName : 'no stamp'; }")
    tr = p.evaluate("() => { const c = document.querySelector('svg .n circle'); return c ? getComputedStyle(c).transitionDuration : '0s'; }")
    check('reduced motion: stamp not animated and SVG transitions off', anim in ('none', 'no stamp') and tr.startswith('0s'), (anim, tr))
    p.context.close()


def panel_state(b):
    # approve, then the item is reassigned (realtime push): the approval is void in the UI
    hook = r'''async (n, p, orig) => { if (n === 'approval' && p.action === 'status') return { ok: true, approved: !!window.__appr && !window.__reassigned, assignedToAgent: true };
      if (n === 'approval') { window.__appr = p.action === 'approve'; return { ok: true, approved: window.__appr }; } return window.__NEG_PASS; }'''
    p, errs = newpage(b, hook=hook)
    p.goto(PANEL + '?nogl=1&case=demo'); wait_verdict(p)
    p.click('#approve'); p.wait_for_timeout(600)
    p.evaluate("() => { window.__reassigned = true; window.__ouchRealtime({ phase: 'verdict' }); }"); p.wait_for_timeout(600)
    btns = p.evaluate("() => [...document.querySelectorAll('#actions button')].map((b) => b.textContent)")
    check('approve, then reassignment pushed live: Approve is offered again', 'Approve for AI agents' in btns, btns)
    msg = p.locator('#actmsg').inner_text()
    check('approve, then reassignment: the old "Approved" message does not linger', 'Approved' not in msg, msg)
    p.context.close()
    # one node, no edges; empty strings
    one = r'''async (n, p, orig) => { if (n === 'assess') { const d = await orig(); d.graph = { nodes: [{ id: d.issueKey, type: 'work', label: 'Only me', hops: 0 }], edges: [] }; d.reasons = []; d.hitCounts = {}; d.verdict = 'pass'; d.score = 0; d.breach = null; return d; } return window.__NEG_PASS; }'''
    for gl in ('&nogl=1', ''):
        p, errs = newpage(b, hook=one)
        p.goto(PANEL + '?case=demo' + gl); wait_verdict(p); p.wait_for_timeout(1200)
        txt = p.locator('#verdict').inner_text()
        check(f'graph with 1 node ({"2D" if gl else "3D"}): renders, no errors, the empty message', not errs and p.locator('#live').inner_text() == 'Checked just now' and txt.strip().splitlines()[0] == 'Nothing guarded is linked to this work item', (errs, p.locator('#live').inner_text()))
        p.context.close()
    # paused agent
    paused = r'''async (n, p, orig) => { if (n === 'assess') { const d = await orig(); if (p.actorKind === 'agent') { d.verdict = 'stop'; d.reasons = ['Ouch: this agent is paused by an admin', ...d.reasons]; } return d; } return window.__NEG_PASS; }'''
    p, errs = newpage(b, hook=paused)
    p.goto(PANEL + '?nogl=1'); wait_verdict(p); view(p, 'agent'); wait_verdict(p); p.wait_for_timeout(300)
    check('paused agent: the pause is the first thing said', p.locator('#verdict').inner_text().strip().splitlines()[0] == 'This agent is paused' and 'admin paused' in p.locator('#verdict').inner_text(), p.locator('#verdict').inner_text()[:200])
    p.context.close()
    # empty / zero
    p, errs = newpage(b)
    p.goto(PANEL + '?nogl=1&case=zero'); wait_verdict(p)
    check('0 hits: no actions, no stuck message', p.evaluate("() => document.getElementById('actions').hidden") and not errs, errs)
    p.context.close()


def panel_perf(b):
    for n in (250, 1000):
        hook = r'''async (name, p, orig) => { if (name !== 'assess') return window.__NEG_PASS; const d = await orig(); const N = %d;
          const T = ['work', 'code', 'service', 'customer', 'incident', 'decision', 'goal', 'person']; const nodes = [{ id: d.issueKey, type: 'work', label: 'Epicentre', hops: 0 }]; const edges = [];
          for (let i = 1; i < N; i++) { nodes.push({ id: 'N' + i, type: T[i %% 8], label: T[i %% 8] + ' ' + i + ' Settlement reconciliation', hops: 1 + (i %% 4) }); edges.push({ from: i < 6 ? d.issueKey : 'N' + (i - 5), to: 'N' + i, type: 'rel' }); }
          d.graph = { nodes, edges }; d.verdict = 'stop'; d.breach = { path: [d.issueKey, 'N1', 'N6'] }; return d; }''' % n
        for gl in ('&nogl=1', ''):
            tag = f'{n} nodes {"2D" if gl else "3D"}'
            p, errs = newpage(b, hook=hook)
            t = time.time()
            p.goto(PANEL + '?case=demo' + gl); wait_verdict(p, 20000)
            took = time.time() - t
            p.wait_for_timeout(2500)
            longest = max(p.evaluate('() => window.__long') or [0])
            limit = 3.0 if n == 250 else 6.0
            check(f'perf {tag}: verdict rendered in < {limit:.0f} s ({took:.2f} s)', took < limit, took)
            check(f'perf {tag}: no main-thread task > 1 s (longest {longest} ms)', longest <= 1000, longest)
            if n == 250:
                view(p, 'agent'); t = time.time(); wait_verdict(p); p.wait_for_function("() => document.getElementById('agent').getAttribute('aria-pressed') === 'true' && !/Checking linked work/.test(document.getElementById('live').textContent)", timeout=15000)
                check(f'perf {tag}: re-render on toggle < 3 s', time.time() - t < 3, time.time() - t)
            p.context.close()


def panel_contrast(b):
    hook = r'''async (n, p, orig) => {
      if (n === 'assess') { const d = await orig(); d.verdict = window.__V || 'stop'; d.delegation = { rejected: 'the chain loops back' }; d.handTo = 'Dewi'; d.lanes = { holding: null, overlapping: [{ agent: { name: 'Triage' }, itemKey: 'PAY-5', shared: [], heldSince: 0 }] }; return d; }
      if (n === 'approval' && p.action === 'status') return { ok: true, approved: false, assignedToAgent: true };
      if (n === 'approval') return { ok: false, error: 'You need permission to edit this work item to approve it.' };
      if (n === 'tryAgentMove') return window.__T === 'err' ? { ok: false, error: 'Ouch is not allowed to move this work item.' } : window.__T === 'ok' ? { ok: true, moved: true, to: 'In Progress' } : { ok: true, refused: true, message: 'Ouch stopped this: PAY-12 → PAY-11.' };
      return window.__NEG_PASS; }'''
    sels = ['.verdict .vt b', '.verdict .score', '.verdict .muted', '.verdict .lead', '.verdict li', '.dele.bad', '.lane', '.details .muted', '.details summary', '.actmsg.bad', '.refused b', '.tryerr', '.moved', '#live', '.head .name', '.actions button', '.actions .state', 'button.link', '.keylink']
    for theme in ('', '&theme=dark'):
        for v in ('stop', 'warn', 'pass'):
            for t in ('ref', 'err', 'ok'):
                if v != 'stop' and t != 'ref':
                    continue
                p, errs = newpage(b, hook=hook)
                p.add_init_script(f"window.__V = '{v}'; window.__T = '{t}';")
                p.goto(PANEL + '?nogl=1&case=demo' + theme); wait_verdict(p)
                if p.locator('#approve').count():
                    p.click('#approve'); p.wait_for_timeout(200)
                view(p, 'agent'); wait_verdict(p); p.wait_for_timeout(200)
                if p.locator('#approve').count():
                    p.click('#approve'); p.wait_for_timeout(200)
                if p.locator('#trybtn').count():
                    p.click('#trybtn'); p.wait_for_timeout(300)
                opendet(p)
                found = []
                for s in sels:
                    found += p.evaluate(CONTRAST_JS, s)
                low = [f"{x['sel']} '{x['text']}' {x['ratio']} < {x['need']} fg{x['fg']} bg{x['bg']}" for x in found if x['ratio'] < x['need']]
                name = f'contrast {"dark" if theme else "light"} {v}/{t}'
                check(f'{name}: text meets WCAG AA', not low, (sorted(set(low)), shot(p, 'contrast-' + name.replace(' ', '-').replace('/', '-')) if low else ''))
                p.context.close()


# ---------------------------------------------------------------- activity page
XSS_ACT = r'''async (n, p, orig) => {
  const HX = window.HX;
  const r = await orig();
  if (n === 'activity' && r.ok) {
    r.summary = HX;
    r.rows = r.rows.map((x, i) => ({ ...x, actor: HX, what: HX + (x.chain ? ' (' + HX + ')' : ''), reason: HX, issueKey: HX, actorId: i === 0 ? 'javascript:window.__xss=9' : HX, approvedBy: HX, by: HX, chain: x.chain }));
    r.agents = [...r.agents, { accountId: HX, name: HX, paused: true }];
  }
  if (n === 'getAppAccounts' && r.ok) r.agents = [...r.agents, { accountId: HX, updatedBy: HX, updatedAtMs: 0 }];
  if (n === 'getSettings' && r.ok) r.projects = [{ scope: HX, reach: HX, guardHops: HX, denyTypes: [HX], hubCap: true, maxServiceChanges: HX, maxHighRisk: HX, updatedAtMs: 1 }];
  if (n === 'setPause' || n === 'setAppAccount' || n === 'saveSettings') return { ok: false, error: HX };
  return r;
}'''


ADV = "() => { const d = document.getElementById('advanced'); if (d) d.open = true; }"


def activity(b):
    p, errs = newpage(b, w=1000, hook=XSS_ACT)
    p.goto(ACT); p.wait_for_selector('#rows tr', timeout=8000); p.wait_for_timeout(500)
    p.evaluate(ADV)
    for i in range(min(4, p.locator('#rows button.link.profile').count())):
        p.locator('#rows button.link.profile').nth(i).click()
    opened = p.evaluate('() => window.__ouchOpened ?? null')
    navigated = p.evaluate('() => window.__ouchNavigated ?? null')
    check('activity XSS: hostile work item keys and account ids are plain text, not buttons', p.locator('#rows button.key, #rows button.who').count() == 0 and navigated is None, (p.locator('#rows button.key, #rows button.who').count(), navigated))
    if p.locator('#agentRows button').count():
        p.locator('#agentRows button').last.click(); p.wait_for_timeout(200)
    p.fill('#appId', '557058:abc'); p.click('#appForm button[type=submit]'); p.wait_for_timeout(200)
    p.click('#settingsForm button[type=submit]'); p.wait_for_timeout(200)
    r = p.evaluate(XSS_JS)
    check('activity XSS: no script ran', r['xss'] is None and not r['injected'] and r['imgs'] == 0, r)
    check('activity XSS: hostile text shown escaped', r['literal'], r)
    check('activity XSS: profile links stay on /jira/people/', opened is None or opened.startswith('/jira/people/'), opened)
    check('activity XSS: no page errors', not [e for e in errs if 'pageerror' in e], errs)
    p.context.close()

    # Malformed payloads
    for name, mut in {'ok without rows': "return { ok: true }", 'rows null': "return { ...r, rows: null }",
                      'agent with null accountId': "return { ...r, agents: [{ accountId: null, name: null }] }",
                      'settings default without denyTypes': None, 'apps without lists': None}.items():
        if name == 'settings default without denyTypes':
            hook = r'''async (n, p, orig) => { const r = await orig(); if (n === 'getSettings') return { ...r, default: { reach: 1, guardHops: 2 }, projects: [{ scope: 'PAY' }] }; return r; }'''
        elif name == 'apps without lists':
            hook = r'''async (n, p, orig) => { const r = await orig(); if (n === 'getAppAccounts') return { ok: true }; return r; }'''
        else:
            hook = r'''async (n, p, orig) => { const r = await orig(); if (n === 'activity') { %s; } return r; }''' % mut
        p, errs = newpage(b, w=1000, hook=hook)
        p.goto(ACT); p.wait_for_timeout(1500)
        rej = p.evaluate('() => window.__rejections')
        msgs = p.evaluate("() => ['listMsg', 'appMsg', 'settingsMsg'].map((id) => document.getElementById(id).textContent).join(' | ')")
        txt = p.locator('body').inner_text()
        check(f'activity malformed ({name}): handled (no unhandled rejection, no raw error, user told)', not rej and not [e for e in errs if 'pageerror' in e] and not BAD_COPY.search(txt), (rej, errs[:2], msgs[:200]))
        p.context.close()

    # Failures of every invoke
    for m in ('error', 'auth', 'null', 'okonly'):
        hook = r'''async (n, p, orig) => { const m = %s;
          if (m === 'error') throw new Error('Internal server error');
          if (m === 'auth') { const e = new Error('NEEDS_AUTHENTICATION_ERR'); e.name = 'NEEDS_AUTHENTICATION_ERR'; throw e; }
          if (m === 'null') return null; return { ok: true }; }''' % json.dumps(m)
        p, errs = newpage(b, w=1000, hook=hook)
        p.goto(ACT); p.wait_for_timeout(1200)
        rej = p.evaluate('() => window.__rejections')
        msgs = p.evaluate("() => ['listMsg', 'appMsg', 'settingsMsg'].map((id) => document.getElementById(id).textContent)")
        check(f'activity every invoke {m}: each section says it failed, no crash', all(msgs) and not rej and not [e for e in errs if 'pageerror' in e], (msgs, rej, errs[:2]))
        p.context.close()

    # Not an admin
    p, errs = newpage(b, w=1000)
    p.goto(ACT + '?case=notadmin'); p.wait_for_timeout(1200)
    msgs = p.evaluate("() => ['listMsg', 'appMsg', 'settingsMsg'].map((id) => document.getElementById(id).textContent)")
    check('activity non-admin: every section refuses', all('admin' in x for x in msgs), msgs)
    forms = p.evaluate("() => ['pauseForm', 'appForm', 'settingsForm'].filter((id) => { const f = document.getElementById(id); return f && !f.hidden && f.offsetParent; })")
    check('activity non-admin: no editable forms left on the page', not forms, (forms, shot(p, 'activity-notadmin')))
    p.context.close()

    # Empty
    p, errs = newpage(b, w=1000)
    p.goto(ACT + '?case=empty'); p.wait_for_timeout(1200)
    check('activity empty log: empty state, export disabled, no errors', p.evaluate("() => !document.getElementById('empty').hidden && document.getElementById('export').disabled") and not errs, errs)
    p.context.close()

    # Client-side settings validation
    p, errs = newpage(b, w=1000)
    p.goto(ACT); p.wait_for_selector('#sScope option', state='attached', timeout=8000); p.wait_for_timeout(300)
    p.evaluate(ADV)
    for val in ('-1', '1.5', '1e308', '', '101', '  ', '0x10', '1,000'):
        p.evaluate("(v) => { const i = document.getElementById('sService'); i.type = 'text'; i.value = v; }", val)
        before = calls(p, 'saveSettings')
        p.click('#settingsForm button[type=submit]'); p.wait_for_timeout(150)
        st = p.evaluate("() => [document.getElementById('sService').getAttribute('aria-invalid'), document.activeElement.id, document.getElementById('settingsMsg').textContent]")
        check(f'activity settings budget "{val}": refused on the page, field marked and focused', calls(p, 'saveSettings') == before and st[0] == 'true' and st[1] == 'sService', st)
    p.evaluate("() => { const i = document.getElementById('sService'); i.value = '5'; }")
    p.evaluate("() => { const s = document.getElementById('sScope'); s.append(new Option('9:2', '9:2')); s.value = '9:2'; }")
    p.click('#settingsForm button[type=submit]'); p.wait_for_timeout(300)
    msg = p.locator('#settingsMsg').inner_text()
    check('activity settings reach 9 (tampered Scope select): the server refusal is shown', 'Reach' in msg and 'err' in p.evaluate("() => document.getElementById('settingsMsg').className"), msg)
    p.evaluate("() => { document.getElementById('sScope').value = '1:2'; }")
    p.fill('#sProject', 'pay; drop table')
    p.click('#settingsForm button[type=submit]'); p.wait_for_timeout(300)
    check('activity settings hostile project key refused', 'project key' in p.locator('#settingsMsg').inner_text(), p.locator('#settingsMsg').inner_text())
    # pause form: hostile id
    p.fill('#pauseId', 'a"b OR 1=1'); p.click('#pauseForm button[type=submit]'); p.wait_for_timeout(300)
    check('activity pause hostile id refused', 'account id' in p.locator('#pauseMsg').inner_text(), p.locator('#pauseMsg').inner_text())
    p.fill('#pauseId', ''); p.click('#pauseForm button[type=submit]'); p.wait_for_timeout(100)
    check('activity pause empty id refused without a call', 'Enter the account ID' in p.locator('#pauseMsg').inner_text())
    p.fill('#appId', 'x' * 129); p.click('#appForm button[type=submit]'); p.wait_for_timeout(100)
    check('activity app id 129 chars refused on the page', p.evaluate("() => document.getElementById('appId').getAttribute('aria-invalid')") == 'true')
    p.context.close()

    # Full list
    p, errs = newpage(b, w=1000)
    p.goto(ACT + '?case=fullapps'); p.wait_for_timeout(1200)
    p.evaluate(ADV)
    p.fill('#appId', '557058:new-app'); p.select_option('#appKind', 'agent'); p.click('#appForm button[type=submit]'); p.wait_for_timeout(200)
    check('activity full AI-agents list: refused on the page, no call', 'full' in p.locator('#appMsg').inner_text() and calls(p, 'setAppAccount') == 0, p.locator('#appMsg').inner_text())
    p.context.close()

    # Double clicks
    slow = r'''async (n, p) => { if (['setPause', 'saveSettings', 'setAppAccount'].includes(n)) await window.sleep(500); return window.__NEG_PASS; }'''
    p, errs = newpage(b, w=1000, hook=slow)
    p.goto(ACT); p.wait_for_selector('#agentRows button', timeout=8000); p.wait_for_timeout(300)
    p.evaluate(ADV)
    p.locator('#agentRows button[data-account]').first.dblclick(); p.wait_for_timeout(1500)
    check('activity double-click Pause/Resume: one invoke', calls(p, 'setPause') == 1, calls(p, 'setPause'))
    p.locator('#settingsForm button[type=submit]').dblclick(); p.wait_for_timeout(1500)
    check('activity double-click Save settings: one invoke', calls(p, 'saveSettings') == 1, calls(p, 'saveSettings'))
    p.fill('#appId', '557058:dbl'); p.locator('#appForm button[type=submit]').dblclick(); p.wait_for_timeout(1500)
    check('activity double-click Add app: one invoke', calls(p, 'setAppAccount') == 1, calls(p, 'setAppAccount'))
    p.context.close()

    # Out-of-order filter responses: 30 days slow, then 90 days fast; the page must show 90.
    ooo = r'''async (n, p, orig) => { const r = await orig(); if (n === 'activity') { r.summary = 'DAYS=' + p.days; if (p.days === 30) await window.sleep(1500); } return r; }'''
    p, errs = newpage(b, w=1000, hook=ooo)
    p.goto(ACT); p.wait_for_selector('#rows tr', timeout=8000)
    p.select_option('#days', '30'); p.wait_for_timeout(50); p.select_option('#days', '90')
    p.wait_for_timeout(2200)
    s = p.locator('#summary').inner_text()
    check('activity out-of-order filters: the last choice (90 days) wins', s == 'DAYS=90' and p.locator('#days').input_value() == '90', (s, p.locator('#days').input_value()))
    p.context.close()

    # Keyboard: every control reachable by Tab; focus kept after an action
    p, errs = newpage(b, w=1000)
    p.goto(ACT); p.wait_for_selector('#agentRows button', timeout=8000)
    # Everything in view; the closed Advanced settings counts as its summary (opened, its controls are reached too).
    p.evaluate(ADV)
    total = p.evaluate("() => { const l = [...document.querySelectorAll('button, select, input, a[href], summary')].filter((e) => !e.disabled && e.offsetParent && !e.parentElement.closest('details:not([open])')); l.forEach((e, i) => e.dataset.negi = i); return l.length; }")
    seen = set()
    for _ in range(total + 30):
        p.keyboard.press('Tab')
        seen.add(p.evaluate("() => { const e = document.activeElement; return e === document.body ? 'BODY' : (e.dataset.negi ?? 'x') + e.outerHTML.slice(0, 40); }"))
    seen.discard('BODY')
    check(f'activity keyboard: Tab reaches every control ({len(seen)}/{total})', len(seen) >= total, (len(seen), total))
    p.locator('#agentRows button[data-account]').first.focus(); p.keyboard.press('Enter'); p.wait_for_timeout(800)
    a = p.evaluate("() => document.activeElement === document.body ? 'BODY' : document.activeElement.outerHTML.slice(0, 60)")
    check('activity keyboard: focus after Pause/Resume is not lost to body', a != 'BODY', a)
    p.context.close()

    # Layout
    for w in (300, 1440):
        for theme in ('', '?theme=dark'):
            # Realistic limits: display names are cut to 80 characters and reasons to 200 by activity.js.
            real = XSS_ACT.replace('const HX = window.HX;', "const HX = 'Aleksandra Wiśniewska-Kowalczyk (bartholomew.fitzgerald@northwind-holdings.example)'.slice(0, 80); const URL = %s.slice(0, 200);" % json.dumps(LONG)).replace('reason: HX', 'reason: URL').replace('issueKey: HX', "issueKey: 'PAYMENTSPL-123456789'").replace("r.projects = [{ scope: HX, reach: HX, guardHops: HX, denyTypes: [HX], hubCap: true, maxServiceChanges: HX, maxHighRisk: HX, updatedAtMs: 1 }]", "r.projects = [{ scope: 'PAYMENTSPL', reach: 3, guardHops: 4, denyTypes: ['decision', 'customer', 'incident', 'goal'], hubCap: true, maxServiceChanges: 100, maxHighRisk: 500, updatedAtMs: 1 }]")
            p, errs = newpage(b, w=w, hook=real)
            p.goto(ACT + theme); p.wait_for_timeout(1500)
            p.evaluate(ADV); p.wait_for_timeout(100)
            ov = p.evaluate(OVERFLOW_JS)
            nm = f'activity-{w}{"-dark" if theme else ""}'
            check(f'activity layout {w}px{" dark" if theme else ""} worst data: no horizontal scroll', not ov, (ov, shot(p, nm + '-overflow') if ov else ''))
            if w == 300:
                shot(p, nm)
            p.context.close()

    # Contrast of messages
    hook = r'''async (n, p, orig) => { if (n === 'setPause') return { ok: false, error: 'Only Jira admins can use this page.' }; if (n === 'setAppAccount') return { ok: true }; return window.__NEG_PASS; }'''
    for theme in ('', '?theme=dark'):
        p, errs = newpage(b, w=1000, hook=hook)
        p.goto(ACT + theme); p.wait_for_selector('#agentRows button', timeout=8000)
        p.evaluate(ADV)
        p.fill('#pauseId', '557058:x'); p.click('#pauseForm button[type=submit]')
        p.fill('#appId', '557058:x'); p.click('#appForm button[type=submit]'); p.wait_for_timeout(400)
        found = []
        for s in ('.msg.err', '.msg.ok', '.blocked', '.stop', '.collision', '.paused', '.warn', 'td', 'th', 'caption', '.sub', 'button.link'):
            found += p.evaluate(CONTRAST_JS, s)
        low = sorted(set(f"{x['sel']} '{x['text']}' {x['ratio']} < {x['need']}" for x in found if x['ratio'] < x['need']))
        check(f'activity contrast {"dark" if theme else "light"}: text meets WCAG AA', not low, (low[:12], shot(p, 'activity-contrast' + ('-dark' if theme else '')) if low else ''))
        p.context.close()


def panel_story(b):
    """Empty state, guard-missing notice and permission refusal under hostile or malformed replies."""
    # Empty state: demoKey hostile, not a key, the current item, or a number -> no demo link, nothing injected.
    for label, val in (('xss', 'window.HX'), ('not a key', "'javascript:alert(1)'"), ('same item', "'PAY-301'"), ('number', '12'), ('object', "{ key: window.HX }")):
        hook = r"""async (n, p, orig) => { if (n === 'assess') { const d = await orig(); d.graph = { nodes: [{ id: 'PAY-301', type: 'work', label: 'Only me', hops: 0 }], edges: [] }; d.issueKey = 'PAY-301'; d.reasons = []; d.hitCounts = {}; d.verdict = 'pass'; d.score = 0; d.breach = null; d.demoKey = %s; return d; } return window.__NEG_PASS; }""" % val
        for gl in ('', '&nogl=1'):
            p, errs = newpage(b, w=340, hook=hook)
            p.goto(PANEL + '?case=demo' + gl); wait_verdict(p); p.wait_for_timeout(500)
            x = p.evaluate(XSS_JS)
            ok = p.locator('#demolink').count() == 0 and not p.locator('#empty').is_hidden() and x['xss'] is None and not x['injected'] and not [e for e in errs if 'pageerror' in e]
            check(f'empty state, demoKey {label} ({"2D" if gl else "3D"}): no demo link, nothing injected, no error', ok, (p.locator('#empty').inner_text()[:160], x, errs))
            p.context.close()
    # Guard missing with odd steps: hostile text, non-strings, a string instead of a list, too many.
    for label, steps in (('xss steps', '[window.HX, { text: window.HX }, null, 42, "", "  "]'), ('steps as a string', '"Add the validator"'), ('80 steps', 'Array.from({ length: 80 }, (_, i) => "Step " + i)'), ('no steps', 'undefined')):
        hook = r"""async (n, p, orig) => { if (n === 'approval' && p.action === 'status') return { ok: true, approved: false, assignedToAgent: true };
          if (n === 'tryAgentMove') return { ok: true, moved: true, refused: false, guardMissing: true, movedBack: true, backTo: window.HX, steps: %s }; return window.__NEG_PASS; }""" % steps
        p, errs = newpage(b, w=320, hook=hook)
        p.goto(PANEL + '?nogl=1&case=demo'); wait_verdict(p); p.wait_for_timeout(300)
        p.click('#trybtn'); p.wait_for_timeout(500)
        x = p.evaluate(XSS_JS)
        txt = p.locator('#tryresult').inner_text()
        n_li = p.locator('#tryresult .guardmiss li').count()
        ok = 'Ouch rule isn' in txt and n_li <= 8 and x['xss'] is None and not x['injected'] and not BAD_COPY.search(txt) and not p.evaluate(OVERFLOW_JS) and not [e for e in errs if 'pageerror' in e]
        check(f'guard missing, {label}: notice shown, at most 8 steps, escaped, fits 320', ok, (txt[:200], n_li, x, p.evaluate(OVERFLOW_JS), errs))
        p.context.close()
    # Permission refusal: hostile message, no message, and 403 with only a status.
    for label, reply in (('xss message', '{ ok: false, permission: true, error: window.HX }'), ('no message', "{ ok: false, code: 'permission' }"), ('status 403 only', '{ ok: false, status: 403 }'), ('backend text', "{ ok: false, error: 'You can\\'t move this work item, so you can\\'t try an AI agent move here.' }")):
        hook = r"""async (n, p, orig) => { if (n === 'approval' && p.action === 'status') return { ok: true, approved: false, assignedToAgent: true };
          if (n === 'tryAgentMove') return %s; return window.__NEG_PASS; }""" % reply
        p, errs = newpage(b, w=340, hook=hook)
        p.goto(PANEL + '?nogl=1&case=demo'); wait_verdict(p); p.wait_for_timeout(300)
        p.click('#trybtn'); p.wait_for_timeout(500)
        x = p.evaluate(XSS_JS)
        txt = p.locator('#tryresult').inner_text()
        ok = p.locator('#tryresult .tryerr.perm').count() == 1 and txt.strip() and 'Try again' not in txt and x['xss'] is None and not x['injected'] and not p.is_disabled('#trybtn')
        if label != 'xss message': ok = ok and re.search("You can.t move this work item", txt) is not None
        check(f'permission refusal, {label}: plain message, button usable', ok, (txt[:200], x))
        p.context.close()


with sync_playwright() as pw:
    b = pw.chromium.launch(headless=True, args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    only = os.environ.get('OUCH_NEG_ONLY')
    for fn in (panel_xss, panel_worst, panel_scores, panel_malformed, panel_failures, panel_double_and_slow, panel_focus_keyboard, panel_state, panel_story, panel_perf, panel_contrast, activity):
        if only and fn.__name__ not in only.split(','):
            continue
        try:
            fn(b)
        except Exception as e:  # a crash in one group must not hide the others
            check(f'{fn.__name__}: group ran to the end', False, repr(e)[:400])
    b.close()

failed = [r for r in results if not r[1]]
print(f'\n{len(results) - len(failed)}/{len(results)} checks passed; {len(failed)} failed')
for n, _, d in failed:
    print('  FAIL', n)
sys.exit(len(failed))
