"""Playwright suite for the Jira issue panel (3D and 2D), run against the harness in test/ui/out.

Usage: python test/ui/test_panel.py [screenshot-dir]
Env:   OUCH_UI_URL (default http://127.0.0.1:5191/index.html)
Exit code is the number of failed checks (0 = all pass).
"""
import hashlib, io, math, os, re, sys
from playwright.sync_api import sync_playwright
from PIL import Image

BASE = os.environ.get('OUCH_UI_URL', 'http://127.0.0.1:5191/index.html')
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'shots')
os.makedirs(OUT, exist_ok=True)
results = []


def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))
    print(('PASS' if ok else 'FAIL'), name, detail if not ok else '', flush=True)


OVERFLOW_JS = '''() => { const vw = document.documentElement.clientWidth; const bad = [];
 if (document.documentElement.scrollWidth > vw) bad.push('document scrollWidth ' + document.documentElement.scrollWidth + ' > ' + vw);
 for (const el of document.querySelectorAll('body *')) { if (el.closest('svg') && el.tagName !== 'svg') continue; const r = el.getBoundingClientRect(); if (!r.width) continue;
   if (r.right > vw + 0.5) bad.push(el.tagName + '#' + el.id + '.' + el.className + ' right=' + Math.round(r.right));
   if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow === 'visible' && el.children.length === 0) bad.push('text overflows ' + el.tagName + '.' + el.className + ' ' + el.scrollWidth + '>' + el.clientWidth); }
 return bad.slice(0, 12); }'''
SVG_OVER = '''() => { const s = document.getElementById('g'); if (s.hasAttribute('hidden')) return []; const b = s.getBoundingClientRect(); const out=[];
 for (const t of s.querySelectorAll('text')) { const r = t.getBoundingClientRect(); if (r.left < b.left - 1 || r.right > b.right + 1) out.push(t.textContent.slice(0,30)+' ['+Math.round(r.left)+','+Math.round(r.right)+'] vs '+Math.round(b.right)); } return out; }'''
LBL_OVER = '''() => { const s = document.getElementById('stage'); if (s.hidden) return []; const b = s.getBoundingClientRect(); const out=[];
 for (const t of document.querySelectorAll('.lbl')) { if (+t.style.opacity === 0) continue; const r = t.getBoundingClientRect();
   if (r.right > b.right + 1 || r.left < b.left - 1 || r.top < b.top - 1 || r.bottom > b.bottom + 1) out.push(t.textContent.slice(0,30)+' ['+Math.round(r.left)+','+Math.round(r.top)+','+Math.round(r.right)+','+Math.round(r.bottom)+'] stage='+Math.round(b.right)+'x'+Math.round(b.bottom)); } return out; }'''
LBL_COLLIDE = '''() => { const ls = [...document.querySelectorAll('.lbl')].filter(t => +t.style.opacity > 0).map(t => ({ t: t.textContent, r: t.getBoundingClientRect() }));
 const out = []; for (let i = 0; i < ls.length; i++) for (let j = i + 1; j < ls.length; j++) { const a = ls[i].r, b = ls[j].r;
   if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) out.push(ls[i].t.slice(0, 20) + ' x ' + ls[j].t.slice(0, 20)); } return out; }'''
DECISION_READABLE = '''() => { const d = [...document.querySelectorAll('.lbl')].find(t => t.textContent.startsWith('Decision: retries max 3'));
 if (!d) return 'no decision label'; if (+d.style.opacity !== 1) return 'opacity ' + d.style.opacity;
 const r = d.getBoundingClientRect(), s = document.getElementById('stage').getBoundingClientRect();
 if (r.left < s.left - 1 || r.right > s.right + 1 || r.top < s.top - 1 || r.bottom > s.bottom + 1) return 'off stage';
 for (const o of document.querySelectorAll('.lbl, .stamp')) { if (o === d || (o.classList.contains('lbl') && +o.style.opacity === 0)) continue; const q = o.getBoundingClientRect();
   if (r.left < q.right - 1 && q.left < r.right - 1 && r.top < q.bottom - 1 && q.top < r.bottom - 1) return 'covered by ' + o.textContent.slice(0, 30); }
 return ''; }'''
NO_REPEAT = '''() => { const lis = [...document.querySelectorAll('#verdict li, #details li')].map(l => l.textContent);
 const out = []; for (const n of window.__ouchLast.graph.nodes) { const name = String(n.label ?? ''); if (name.length < 4 || !['customer','incident','decision','goal'].includes(n.type)) continue;
   const k = lis.filter(t => t.includes(name)).length; if (k > 1) out.push(name + ' x' + k); } return out; }'''
COPY_BAD = re.compile(r'\(s\)|undefined|null|NaN|No AI decides|(?<![\d,])0 [a-z]')


def newpage(b, w=560, h=900, reduced=False, dark=False):
    ctx = b.new_context(viewport={'width': w, 'height': h}, reduced_motion='reduce' if reduced else 'no-preference', color_scheme='dark' if dark else 'light')
    p = ctx.new_page(); errs = []
    p.on('console', lambda m: m.type in ('error', 'warning') and errs.append(m.type + ': ' + m.text))
    p.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    return p, errs


def verdict_text(p): return p.locator('#verdict').inner_text()


def opendet(p): p.evaluate("() => { document.getElementById('details').open = true; }")


def view(p, kind):
    """The Person / AI agent preview switch lives inside Details: open it, then click."""
    opendet(p); p.click('#' + kind)


def first(vt): return vt.strip().splitlines()[0].strip() if vt.strip() else ''


def rgb(s):
    return tuple(int(x) for x in re.findall(r'\d+', s)[:3])


def canvas_corner(p):
    img = Image.open(io.BytesIO(p.locator('#gl canvas').screenshot())).convert('RGB')
    return img.getpixel((3, 3))


def close(a, b, tol=6): return all(abs(x - y) <= tol for x, y in zip(a, b))


with sync_playwright() as pw:
    b = pw.chromium.launch(headless=True, args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])

    # --- main flow, 3D, light ---
    p, errs = newpage(b)
    p.goto(BASE); p.wait_for_selector('#verdict .vt', timeout=10000); p.wait_for_timeout(3500)
    gl = p.evaluate("() => !document.getElementById('stage').hidden && !!document.querySelector('#gl canvas')")
    check('3D mounted (WebGL available in headless)', gl)
    check('loads with no console errors', not errs, '; '.join(errs))
    vt = verdict_text(p); sc = p.evaluate('window.__ouchLast.score'); check('human default: warn, score shown', first(vt) == 'Check' and f'Risk {sc}/100' in vt, str(vt.splitlines()[0:2]))
    check('no stamp on human/warn', p.locator('.stamp').count() == 0)
    check('copy: no (s), undefined, zero counts or AI disclaimer (human)', not COPY_BAD.search(vt + p.inner_text('#foot')), vt[:300])
    gap = p.evaluate("() => document.getElementById('details').getBoundingClientRect().top - document.getElementById('stage').getBoundingClientRect().bottom")
    check('no empty gap under the 3D stage', gap < 30, f'gap={gap}')
    check('stage background follows --ds-surface-sunken (light)', close(canvas_corner(p), (247, 248, 249)), str(canvas_corner(p)))
    p.screenshot(path=f'{OUT}/01_human_warn_560.png', full_page=True)
    view(p, 'agent'); p.wait_for_function("() => document.querySelector('#verdict').className.includes('stop')", timeout=5000)
    vt = verdict_text(p); sc = p.evaluate('window.__ouchLast.score'); check('agent: stop, score shown', first(vt) == 'Stop' and f'Risk {sc}/100' in vt, str(vt.splitlines()[0:2]))
    check('copy: no (s), undefined, zero counts or AI disclaimer (agent)', not COPY_BAD.search(vt + p.inner_text('#foot')), vt[:300])
    check('aria-pressed swaps', p.get_attribute('#agent', 'aria-pressed') == 'true' and p.get_attribute('#human', 'aria-pressed') == 'false')
    p.wait_for_timeout(4000)
    check('stamp appears on stop', p.locator('.stamp').count() == 1)
    stamp = p.evaluate("""() => { const s = document.querySelector('.stamp'); if (!s) return null; const cs = getComputedStyle(s); const m = new DOMMatrix(cs.transform);
      const probe = document.createElement('span'); probe.style.color = 'var(--ds-text-danger, #ae2e24)'; document.body.appendChild(probe); const want = getComputedStyle(probe).color; probe.remove();
      return { color: cs.color, want, deg: Math.abs(Math.atan2(m.b, m.a) * 180 / Math.PI), shadow: cs.boxShadow + cs.textShadow }; }""")
    check('stamp uses the danger token, rotated at most 3 degrees, no glow', stamp and stamp['color'] == stamp['want'] and stamp['deg'] <= 3.01 and 'rgb' not in stamp['shadow'], str(stamp))
    check('decision label readable in the default agent view', p.evaluate(DECISION_READABLE) == '', p.evaluate(DECISION_READABLE))
    coll = p.evaluate(LBL_COLLIDE); check('3D labels do not overlap each other', not coll, ' | '.join(coll))
    p.screenshot(path=f'{OUT}/02_agent_stop_560.png', full_page=True)
    opendet(p); p.click('#replay'); p.wait_for_timeout(80)
    gone = p.locator('.stamp').count() == 0
    p.wait_for_timeout(4000); back = p.locator('.stamp').count() == 1
    check('replay restarts wave (stamp cleared then returns)', gone and back, f'cleared={gone} returned={back}')
    p.screenshot(path=f'{OUT}/03_agent_after_replay_560.png', full_page=True)
    view(p, 'human'); p.wait_for_function("() => document.querySelector('#verdict').className.includes('warn')"); p.wait_for_timeout(3500)
    check('stamp gone after switching back to human', p.locator('.stamp').count() == 0)
    check('no console errors after interactions', not errs, '; '.join(errs))
    # live update from the walker
    p.evaluate("() => window.__ouchRealtime && window.__ouchRealtime({ phase: 'verdict' })"); p.wait_for_timeout(600)
    live = p.inner_text('#live'); check('realtime rerun ends showing "Updated live"', live.startswith('Updated live') and 'node' in live, live)
    # interaction affordances
    st = p.evaluate("() => { const s = getComputedStyle(document.getElementById('stage')); return { touch: s.touchAction, cursor: s.cursor }; }")
    check('stage lets the page scroll vertically on touch (touch-action: pan-y)', st['touch'] == 'pan-y', str(st))
    box = p.locator('#gl canvas').bounding_box(); p.mouse.move(box['x'] + 100, box['y'] + 100); p.mouse.down(); p.mouse.move(box['x'] + 140, box['y'] + 110)
    cur = p.evaluate("() => getComputedStyle(document.getElementById('stage')).cursor"); p.mouse.up()
    check('cursor is grabbing while dragging', cur == 'grabbing', cur)
    # keyboard
    p.reload(); p.wait_for_selector('#verdict .vt'); p.locator('body').focus()
    order = []
    for _ in range(3):
        p.keyboard.press('Tab'); order.append(p.evaluate('document.activeElement.id || document.activeElement.tagName'))
    check('Tab reaches ask, the 3D view, then Details', order[:3] == ['ask', 'stage', 'SUMMARY'], str(order))
    p.keyboard.press('Enter'); p.wait_for_timeout(100)
    check('Enter on the Details summary opens it (native disclosure)', p.evaluate("() => document.getElementById('details').open"))
    p.keyboard.press('Tab'); nxt = p.evaluate('document.activeElement.id')
    check('Tab inside Details reaches the Preview as switch', nxt == 'human', nxt)
    opendet(p); p.focus('#agent'); p.keyboard.press('Enter'); p.wait_for_function("() => document.querySelector('#verdict').className.includes('stop')", timeout=5000)
    check('Enter on agent toggles', True)
    focus = p.evaluate("() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle + ' ' + s.outlineColor; }")
    check('focus ring uses the focused border token', focus == 'solid rgb(56, 139, 255)', focus)
    pressed = p.evaluate("() => { const s = getComputedStyle(document.getElementById('agent')); return s.backgroundColor + ' / ' + s.color; }")
    check('pressed toggle uses the selected tokens', pressed == 'rgb(233, 242, 255) / rgb(12, 102, 228)', pressed)
    opendet(p); p.focus('#replay'); p.screenshot(path=f'{OUT}/04_replay_focus_ring.png', clip={'x': 0, 'y': 0, 'width': 560, 'height': 700})
    names = p.locator('body').aria_snapshot()
    check('Replay button exposed in accessibility tree', 'button "Replay"' in names, '' if 'button "Replay"' in names else 'stage role=img hides it')
    check('status and verdict are live regions', p.evaluate("() => document.getElementById('live').getAttribute('role') === 'status' && document.getElementById('verdict').getAttribute('aria-live') === 'polite'"))
    label = p.get_attribute('#stage', 'aria-label') or ''
    check('stage is focusable and promises only what works (arrow keys)', p.evaluate("() => document.getElementById('stage').tabIndex === 0") and 'arrow' in label.lower(), label)
    p.context.close()

    # --- arrow-key rotation (reduced motion so the canvas is otherwise still) ---
    p, errs = newpage(b, reduced=True)
    p.goto(BASE); p.wait_for_selector('#verdict .vt'); p.wait_for_timeout(1200)
    c = p.locator('#gl canvas'); h1 = hashlib.md5(c.screenshot()).hexdigest()
    p.focus('#stage'); p.keyboard.press('ArrowRight'); p.keyboard.press('ArrowRight'); p.wait_for_timeout(200)
    h2 = hashlib.md5(c.screenshot()).hexdigest()
    check('arrow keys rotate the 3D view', h1 != h2)
    p.keyboard.press('Enter'); p.wait_for_timeout(150)
    on = p.locator('.lbl.on').all_text_contents()
    check('Enter on the 3D view focuses a key node (its label is marked)', len(on) == 1, str(on))
    p.keyboard.press('Escape'); p.wait_for_timeout(150)
    check('Escape clears the focused node', p.locator('.lbl.on').count() == 0)
    box = p.locator('#gl canvas').bounding_box(); hovered = []
    for dx in range(-20, 21, 4):
        for dy in range(-30, 11, 4):
            p.mouse.move(box['x'] + box['width'] / 2 + dx, box['y'] + box['height'] / 2 + dy); p.wait_for_timeout(30)
            hovered = [t for t in p.locator('.lbl.on').all_text_contents()]
            if hovered: break
        if hovered: break
    check('hovering a node lifts it and shows its label', hovered, 'no node under the pointer near the centre')
    p.context.close()

    # --- lead sentence and actions ---
    def ready(p, case='', agent=False, w=560, dark=False, gl=''):
        p.goto(f'{BASE}?case={case or "demo"}{gl}{"&theme=dark" if dark else ""}'); p.wait_for_selector('#verdict .vt', timeout=10000)
        if agent: view(p, 'agent'); p.wait_for_function("() => document.querySelector('#verdict').className.includes('stop')", timeout=5000)
        p.wait_for_timeout(300)
    vis = lambda p, sel: p.locator(sel).count() == 1 and p.locator(sel).is_visible()
    p, errs = newpage(b)
    ready(p)
    lead = p.locator('#verdict .lead').all_inner_texts()
    check('lead sentence (person warn)', lead == ['This change reaches the path of past incident INC-212 and the decision "retries max 3".'], str(lead))
    check('person view, not assigned to an agent: ask shown, approve hidden', vis(p, '#ask') and p.locator('#approve').count() == 0, p.inner_text('#actions'))
    check('ask button names the next expert', p.inner_text('#ask') == 'Ask Dewi Lestari to review', p.inner_text('#ask'))
    check('hand-to line folded into the ask button', 'Hand to' not in verdict_text(p))
    p.click('#ask'); p.wait_for_function("() => document.getElementById('actmsg').textContent.startsWith('Asked')", timeout=3000)
    check('ask: inline confirmation in a live region', p.inner_text('#actmsg') == 'Asked Dewi Lestari to review.' and p.get_attribute('#actmsg', 'role') == 'status', p.inner_text('#actmsg'))
    check('ask: button settles as "Review requested", disabled', p.inner_text('#ask') == 'Review requested' and p.is_disabled('#ask'))
    sent = p.evaluate("() => window.__ouchCalls.filter(c => c.name === 'askReview')")
    check('ask sends only the view, never a key or account id', sent == [{'name': 'askReview', 'actorKind': 'human'}], str(sent))
    view(p, 'agent'); p.wait_for_function("() => document.querySelector('#verdict').className.includes('stop')", timeout=5000); p.wait_for_timeout(300)
    lead = p.locator('#verdict .lead').all_inner_texts()
    check('lead sentence (agent stop)', lead == ['An AI agent changing this would reach the decision "retries max 3" 1 hop away and the path of past incident INC-212.'], str(lead))
    check('agent what-if: one primary "Approve for this agent", secondary ask, "See what Jira does" link', p.inner_text('#approve') == 'Approve for this agent' and 'primary' in p.get_attribute('#approve', 'class') and p.inner_text('#ask') in ('Ask Dewi Lestari', 'Review requested') and 'primary' not in (p.get_attribute('#ask', 'class') or '') and p.inner_text('#trybtn') == 'See what Jira does' and p.locator('#actions .primary').count() == 1, p.inner_text('#actions'))
    p.focus('#approve'); p.keyboard.press('Enter')
    p.wait_for_function("() => document.getElementById('actmsg').textContent.startsWith('Approved')", timeout=3000)
    check('approve: confirmation', p.inner_text('#actmsg') == 'Approved. An AI agent can now move this item.', p.inner_text('#actmsg'))
    p.wait_for_timeout(600)
    check('approve: re-runs the check and keeps the message', p.evaluate("() => window.__ouchCalls.filter(c => c.name === 'assess').length") >= 3 and p.inner_text('#actmsg').startswith('Approved'))
    check('approve: "Approved by you · Undo", approve gone', vis(p, '#undo') and p.inner_text('#undo') == 'Undo' and p.inner_text('#actions .state') == 'Approved by you ·' and p.locator('#approve').count() == 0, p.inner_text('#actions'))
    p.click('#undo'); p.wait_for_function("() => document.getElementById('actmsg').textContent.startsWith('Approval removed')", timeout=3000); p.wait_for_timeout(400)
    check('undo: approve offered again', vis(p, '#approve') and p.locator('#undo').count() == 0)
    check('actions: console clean', not errs, '; '.join(errs)[:300])
    p.context.close()

    p, errs = newpage(b); ready(p, 'assigned')
    check('assigned to an agent: opens in the AI agent view', p.get_attribute('#agent', 'aria-pressed') == 'true' and 'stop' in p.get_attribute('#verdict', 'class'), p.get_attribute('#verdict', 'class'))
    check('assigned to an agent: one label, "Approve for this agent"', p.locator('#approve').count() == 1 and p.inner_text('#approve') == 'Approve for this agent', p.inner_text('#actions'))
    check('not an admin: no "Pause this agent" and no "All agent activity"', p.locator('#pause').count() == 0 and p.locator('#footer').is_hidden())
    view(p, 'human'); p.wait_for_function("() => document.querySelector('#verdict').className.includes('warn')", timeout=5000); p.wait_for_timeout(300)
    check('assigned, person preview: approve stays the one primary action', p.inner_text('#approve') == 'Approve for this agent' and p.locator('#trybtn').count() == 0, p.inner_text('#actions'))
    p.context.close()
    p, errs = newpage(b); ready(p, 'demo')
    check('not assigned: opens in the person view', p.get_attribute('#human', 'aria-pressed') == 'true')
    check('Check (person): one primary action, "Ask … to review"', p.locator('#actions button').count() == 1 and 'primary' in p.get_attribute('#ask', 'class'), p.inner_text('#actions'))
    check('top 3 reasons only in the verdict box', p.locator('#verdict li').count() <= 3)
    check('Details is a native, closed disclosure', p.evaluate("() => { const d = document.getElementById('details'); return d.tagName === 'DETAILS' && !d.open && d.querySelector('summary').textContent === 'Details'; }"))
    p.context.close()

    # --- kill switch and the activity page link (Jira admins only) ---
    p, errs = newpage(b, w=340); ready(p, 'admin')
    check('admin, Stop with an agent assigned: "Pause this agent" link', vis(p, '#pause') and 'link' in p.get_attribute('#pause', 'class'), p.inner_text('#actions'))
    check('admin: footer "All agent activity"', vis(p, '#allact') and p.inner_text('#allact') == 'All agent activity')
    p.click('#allact'); p.wait_for_timeout(100)
    check('"All agent activity" opens the ouch-activity admin page', p.evaluate('window.__ouchNavigated') == {'target': 'module', 'moduleKey': 'ouch-activity'}, str(p.evaluate('window.__ouchNavigated')))
    p.click('#pause'); p.wait_for_function("() => document.getElementById('actmsg').textContent.startsWith('Agent paused')", timeout=3000); p.wait_for_timeout(500)
    check('pause: "Agent paused" + Resume, focus on Resume', p.inner_text('#actions .state') == 'Agent paused' and vis(p, '#resume') and p.evaluate('document.activeElement.id') == 'resume', p.inner_text('#actions'))
    check('pause: the verdict says the agent is paused', 'paused' in p.locator('#verdict .lead').inner_text(), p.locator('#verdict .lead').inner_text())
    p.click('#resume'); p.wait_for_function("() => document.getElementById('actmsg').textContent.startsWith('Agent resumed')", timeout=3000); p.wait_for_timeout(500)
    check('resume: back to Approve', vis(p, '#approve') and vis(p, '#pause'))
    check('kill switch: console clean', not errs, '; '.join(errs)[:300])
    p.context.close()
    p, errs = newpage(b, w=340); ready(p, 'pausednotadmin')
    check('paused, not an admin: "Agent paused", no Resume, no footer link', p.inner_text('#actions .state') == 'Agent paused' and p.locator('#resume').count() == 0 and p.locator('#footer').is_hidden(), p.inner_text('#actions'))
    p.context.close()
    for w in (340, 700):
        for case in ('paused', 'admin'):
            p, errs = newpage(b, w=w); ready(p, case)
            bad = p.evaluate(OVERFLOW_JS)
            check(f'kill switch fits @ {w} {case}', not bad, ' | '.join(bad)[:300])
            p.context.close()
    p.context.close()
    p, errs = newpage(b); ready(p, 'zero')
    check('pass verdict: no actions, no lead sentence', p.evaluate("() => document.getElementById('actions').hidden") and p.locator('#verdict .lead').count() == 0)
    p.context.close()
    p, errs = newpage(b); ready(p, 'noreviewer', agent=True)
    check('no next expert: ask hidden, approve still offered', p.locator('#ask').count() == 0 and p.locator('#approve').count() == 1, p.inner_text('#actions'))
    p.context.close()
    p, errs = newpage(b); p.goto(f'{BASE}?case=error'); p.wait_for_selector('#verdict .err', timeout=10000)
    check('error state: no actions', p.evaluate("() => document.getElementById('actions').hidden"))
    p.context.close()
    for case, msg in (('appcaller', 'An AI agent cannot approve its own changes. A person has to approve this work item.'), ('noperm', 'You need permission to edit this work item to approve it.')):
        p, errs = newpage(b, w=340); ready(p, case, agent=True)
        p.click('#approve'); p.wait_for_function("() => document.getElementById('actmsg').classList.contains('bad')", timeout=3000)
        check(f'{case}: refusal shown plainly, approve stays', p.inner_text('#actmsg') == msg and vis(p, '#approve') and not p.is_disabled('#approve'), p.inner_text('#actmsg'))
        col = p.evaluate("() => [getComputedStyle(document.getElementById('actmsg')).color, (() => { const s = document.createElement('span'); s.style.color = 'var(--ds-text-danger, #ae2e24)'; document.body.appendChild(s); const c = getComputedStyle(s).color; s.remove(); return c; })()]")
        check(f'{case}: refusal uses the danger token', col[0] == col[1], str(col))
        p.context.close()
    p, errs = newpage(b); ready(p, 'slow', agent=True)
    p.click('#approve'); p.wait_for_timeout(150)
    st = p.evaluate("() => [...document.querySelectorAll('#actions button')].map(b => b.disabled)")
    check('buttons disabled while an action runs', st and all(st) and p.get_attribute('#actions', 'aria-busy') == 'true', str(st))
    p.wait_for_timeout(900)
    check('buttons enabled again afterwards', not any(p.evaluate("() => [...document.querySelectorAll('#actions button')].map(b => b.disabled)")))
    p.context.close()
    for w in (320, 340):
        for dark in (False, True):
            for case in ('assigned', 'worst'):
                p, errs = newpage(b, w=w, dark=dark); ready(p, case, agent=True, dark=dark)
                bad = p.evaluate(OVERFLOW_JS)
                rows = p.evaluate("() => [...document.querySelectorAll('#actions button')].map(b => { const r = b.getBoundingClientRect(); return [r.left, r.right, r.height]; })")
                check(f'actions fit @ {w} {"dark" if dark else "light"} {case}', not bad and rows and all(r[0] >= -0.5 and r[1] <= w + 0.5 and r[2] >= 32 for r in rows), ' | '.join(bad)[:300] + str(rows))
                if case == 'assigned': p.screenshot(path=f'{OUT}/actions_{w}_agent{"_dark" if dark else ""}.png', full_page=True)
                p.context.close()

    # --- lanes: collision radar, handoff to an agent, delegation ---
    AMBER = '''() => { const probe = document.createElement('span'); probe.style.color = 'var(--ds-icon-warning, #e56910)'; document.body.appendChild(probe); const want = getComputedStyle(probe).color; probe.remove();
      const svg = document.getElementById('g'); const sh = [...document.querySelectorAll('#g .n.sh')];
      return { want, svg: !svg.hasAttribute('hidden'), shared: sh.map(g => g.dataset.id), fills: sh.map(g => getComputedStyle(g.querySelector('circle')).fill),
        labels: [...document.querySelectorAll('.lbl, #g text')].map(t => t.textContent), dot: (() => { const m = document.querySelector('.lanemark'); return m ? getComputedStyle(m).backgroundColor : null; })() }; }'''
    def lane_page(case, agent=True, w=560, dark=False, gl='', reduced=False, wait=4500):
        p, errs = newpage(b, w=w, dark=dark, reduced=reduced)
        p.goto(f'{BASE}?case={case}{gl}{"&theme=dark" if dark else ""}'); p.wait_for_selector('#verdict .vt', timeout=10000)
        if agent: view(p, 'agent'); p.wait_for_function("() => window.__ouchLast && document.querySelector('#verdict').className.includes('stop')", timeout=5000)
        p.wait_for_timeout(wait)
        return p, errs
    lane_text = lambda p: p.locator('#info .lane').all_text_contents()

    p, errs = lane_page('collision', gl='&nogl=1')
    a = p.evaluate(AMBER)
    check('collision 2D: shared nodes amber (warning icon token)', sorted(a['shared']) == ['checkout', 'payments-api'] and all(f == a['want'] for f in a['fills']), str(a))
    check('collision: shared nodes labelled', 'Checkout' in a['labels'] and 'Payments API' in a['labels'], str(a['labels']))
    check('collision: lane line with amber marker', lane_text(p) == ['Lane held by Triage agent on PAY-305 since 03:00 UTC. Shared: Payments API and Checkout.'] and a['dot'] == a['want'], f"{lane_text(p)} dot={a['dot']}")
    lis = p.locator('#verdict li, #details li').all_text_contents()
    check('collision: overlap reason not repeated under the lane line', not any(t.startswith('Overlaps') for t in lis), str(lis))
    check('collision: lead sentence names the other lane', p.locator('#verdict .lead').inner_text().startswith("An AI agent changing this would reach another AI agent's lane on PAY-305"), p.locator('#verdict .lead').inner_text())
    check('collision: stop keeps "Ask … to review"', vis(p, '#ask'))
    check('collision 2D console clean', not errs, '; '.join(errs)[:300])
    p.context.close()

    p, errs = lane_page('collision', agent=False, gl='&nogl=1', wait=2500)
    check('person view: lane line from the overlap, "For information" folded into it', lane_text(p) == ['Lane held by Triage agent on PAY-305 since 03:00 UTC. Shared: Payments API and Checkout.'] and not any('For information' in t for t in p.locator('#verdict li, #details li').all_text_contents()), str(lane_text(p)))
    check('person view: the lane is folded into the lead sentence', p.locator('#verdict .lead').inner_text().startswith("This change reaches another AI agent's lane on PAY-305"), p.locator('#verdict .lead').inner_text())
    check('person view: shared nodes amber too', len(p.evaluate(AMBER)['shared']) == 2)
    p.context.close()

    p, errs = lane_page('collision', wait=500)
    pulse = p.evaluate("() => document.getElementById('stage').dataset.pulse2")
    check('3D collision: second pulse from the other lane runs mid-wave', pulse == 'on', f'pulse2={pulse}')
    p.screenshot(path=f'{OUT}/collision_midwave_560.png', full_page=True)
    p.wait_for_timeout(4000)
    pulse = p.evaluate("() => document.getElementById('stage').dataset.pulse2")
    check('3D collision: second pulse ends with the main wave', pulse == 'done', f'pulse2={pulse}')
    lab = p.evaluate("() => [...document.querySelectorAll('.lbl')].filter(l => +l.style.opacity > 0).map(l => l.textContent)")
    check('3D collision: shared nodes labelled', 'Checkout' in lab and 'Payments API' in lab, str(lab))
    check('3D collision console clean', not errs, '; '.join(errs)[:300])
    p.context.close()
    p, errs = lane_page('collision', reduced=True, wait=1200)
    pulse = p.evaluate("() => document.getElementById('stage').dataset.pulse2")
    check('reduced motion: no second pulse animation', pulse == 'still', f'pulse2={pulse}')
    p.context.close()

    p, errs = lane_page('collisionapproved', wait=1500)
    check('collision approved: lane line says a person approved sharing', lane_text(p) and lane_text(p)[0].endswith('A person approved sharing this lane.'), str(lane_text(p)))
    check('collision approved: lead does not call it a collision', "another AI agent's lane" not in p.locator('#verdict .lead').inner_text())
    p.context.close()
    p, errs = lane_page('lanehold', wait=1500)
    check('lane held by this item: says so and names the overlap', lane_text(p) == ['This item holds the lane for Coding agent since 02:00 UTC. Triage agent on PAY-305 overlaps it on Payments API.'], str(lane_text(p)))
    p.context.close()
    p, errs = lane_page('delegated', wait=800)
    dl = p.locator('#info .dele').all_text_contents()
    check('delegation: one muted line', dl == ['Acting for PAY-2 (Triage agent): clearance narrowed to both.'] and 'bad' not in (p.get_attribute('#info .dele', 'class') or ''), str(dl))
    check('no lane line without lanes', p.locator('#info .lane').count() == 0)
    p.context.close()
    p, errs = lane_page('delegationrejected', wait=800)
    dl = p.locator('#info .dele').all_text_contents()
    check('delegation rejected: the refusal, in the danger colour', dl == ['Delegation refused: the chain loops back to PAY-13, so Ouch refuses it and every change is outside clearance.'] and 'bad' in p.get_attribute('#info .dele', 'class'), str(dl))
    p.context.close()
    p, errs = lane_page('handoffagent', wait=800)
    alt = p.locator('#info .alt').all_text_contents()
    check('handoff: ask button stays, the AI agent that could take it is in Details', vis(p, '#ask') and alt == ['An AI agent cleared for this change: PAY-305 (Triage agent)'] and p.locator('#actions .alt').count() == 0, str(alt))
    opendet(p); p.click('#handagent'); p.wait_for_timeout(100)
    check('handoff: the item key opens the work item', p.evaluate('window.__ouchNavigated') == '/browse/PAY-305', str(p.evaluate('window.__ouchNavigated')))
    p.context.close()
    p, errs = lane_page('handoffagent', agent=False, wait=800)
    check('handoff line only on stop', p.locator('#info .alt').count() == 0)
    p.context.close()
    p, errs = lane_page('demo', wait=600)
    check('demo: no lane, delegation or handoff lines (fields absent)', p.locator('#info .lane, #info .dele, #info .alt').count() == 0 and p.evaluate("() => document.getElementById('stage').dataset.pulse2") == 'none')
    p.evaluate("() => window.__ouchRealtime({ phase: 'lanes' })"); p.wait_for_timeout(600)
    check("realtime 'lanes' ping re-runs the check", p.inner_text('#live').startswith('Updated live'), p.inner_text('#live'))
    p.context.close()
    for w in (320, 340, 560):
        for dark in (False, True):
            for gl in ('', '&nogl=1'):
                for case in ('collision', 'lanehold', 'handoffagent', 'delegationrejected'):
                    if case != 'collision' and (gl or w == 560): continue
                    tag = f'{case} {"2D" if gl else "3D"} {"dark" if dark else "light"} @ {w}'
                    p, errs = lane_page(case, w=w, dark=dark, gl=gl, wait=4500 if case == 'collision' else 1500)
                    bad = p.evaluate(OVERFLOW_JS) + p.evaluate(LBL_OVER) + p.evaluate(SVG_OVER)
                    check(f'lanes no overflow {tag}', not bad, ' | '.join(bad)[:500])
                    if not gl and case == 'collision':
                        coll = p.evaluate(LBL_COLLIDE); check(f'lanes 3D labels do not overlap {tag}', not coll, ' | '.join(coll))
                    if case == 'collision' and w != 560: p.screenshot(path=f'{OUT}/collision_{w}{"_2d" if gl else ""}{"_dark" if dark else ""}.png', full_page=True)
                    if errs: check(f'lanes console clean {tag}', False, '; '.join(errs)[:300])
                    p.context.close()

    # --- try an AI agent move (Ouch's app account attempts the move; Jira's validator answers) ---
    REFUSAL = "Ouch stopped this: PAY-12 \u2192 PAY-11 (a decision outside the agent's clearance). A person can approve it in the Ouch panel on this work item."
    HELPER = "Ouch's own app account tries to move this to In Progress, the way an AI agent would. Your own moves are never blocked."
    assess_n = lambda p: p.evaluate("() => window.__ouchCalls.filter(c => c.name === 'assess').length")
    def move_page(case, w=560, dark=False, agent=True):
        p, errs = newpage(b, w=w, dark=dark)
        p.goto(f'{BASE}?case={case}{"&theme=dark" if dark else ""}'); p.wait_for_selector('#verdict .vt', timeout=10000)
        if agent: view(p, 'agent'); p.wait_for_function("() => document.querySelector('#verdict').className.includes('stop')", timeout=5000)
        p.wait_for_timeout(400)
        return p, errs
    p, errs = move_page('agentmoverefused', agent=False)
    check('try move: hidden in the person view', p.locator('#trybtn').count() == 0)
    view(p, 'agent'); p.wait_for_function("() => document.querySelector('#verdict').className.includes('stop')", timeout=5000); p.wait_for_timeout(300)
    check('try move: a text link in the action row, helper as its tooltip', vis(p, '#actions #trybtn') and p.inner_text('#trybtn') == 'See what Jira does' and p.get_attribute('#trybtn', 'title') == HELPER and 'link' in (p.get_attribute('#trybtn', 'class') or ''), p.inner_text('#actions'))
    n0 = assess_n(p)
    p.focus('#trybtn'); p.keyboard.press('Enter')
    p.wait_for_selector('#tryresult .refused', timeout=3000)
    check('refused: result block with the exact validator message', p.inner_text('#tryresult .refused b') == 'Stopped' and p.inner_text('#tryresult .refused p') == REFUSAL, p.inner_text('#tryresult'))
    col = p.evaluate("() => { const pr = document.createElement('span'); pr.style.color = 'var(--ds-text-danger, #ae2e24)'; document.body.appendChild(pr); const want = getComputedStyle(pr).color; pr.remove(); return [getComputedStyle(document.querySelector('.refused b')).color, want, getComputedStyle(document.querySelector('.refused')).borderTopStyle]; }")
    check('refused: danger token title, bordered block', col[0] == col[1] and col[2] == 'solid', str(col))
    check('refused: live region', p.get_attribute('#tryresult', 'role') == 'status')
    keys = p.locator('#tryresult .keylink').all_inner_texts()
    check('refused: work item keys are links', keys == ['PAY-12', 'PAY-11'], str(keys))
    p.locator('#tryresult .keylink', has_text='PAY-11').focus(); p.keyboard.press('Enter'); p.wait_for_timeout(100)
    check('refused: a key opens its work item', p.evaluate('window.__ouchNavigated') == '/browse/PAY-11', str(p.evaluate('window.__ouchNavigated')))
    check('refused: no re-run and no Move back', assess_n(p) == n0 and p.locator('#moveback').count() == 0)
    body = p.inner_text('body')
    check('panel copy never asks people to add the label by hand', not re.search(r'add (the )?(label|ouch-approved)|ouch-approved', body, re.I), body[:200])
    p.click('#approve'); p.wait_for_function("() => document.getElementById('actmsg').textContent.startsWith('Approved')", timeout=3000)
    check('approval copy stays panel-only', not re.search(r'label', p.inner_text('#actmsg'), re.I), p.inner_text('#actmsg'))
    check('try move: console clean', not errs, '; '.join(errs)[:300])
    p.context.close()

    # stale refusal: approving after "Jira refused the move" clears the refusal block
    p, errs = move_page('agentmoverefused')
    p.click('#trybtn'); p.wait_for_selector('#tryresult .refused', timeout=3000)
    p.click('#approve'); p.wait_for_function("() => document.getElementById('actmsg').textContent.startsWith('Approved')", timeout=3000); p.wait_for_timeout(600)
    check('approve after a refusal: the refusal block is gone', p.locator('#tryresult .refused').count() == 0 and p.inner_text('#tryresult').strip() == '', p.inner_text('#tryresult'))
    check('approve after a refusal: "See what Jira does" can be tried again', vis(p, '#trybtn') and not p.is_disabled('#trybtn'))
    p.click('#trybtn'); p.wait_for_selector('#tryresult .refused', timeout=3000)
    p.click('#undo'); p.wait_for_function("() => document.getElementById('actmsg').textContent.startsWith('Approval removed')", timeout=3000); p.wait_for_timeout(600)
    check('undo after a refusal: the refusal block is gone', p.locator('#tryresult .refused').count() == 0, p.inner_text('#tryresult'))
    p.click('#trybtn'); p.wait_for_selector('#tryresult .refused', timeout=3000)
    view(p, 'human'); p.wait_for_function("() => document.querySelector('#verdict').className.includes('warn')", timeout=5000)
    view(p, 'agent'); p.wait_for_function("() => document.querySelector('#verdict').className.includes('stop')", timeout=5000); p.wait_for_timeout(300)
    check('verdict changed and back: no stale refusal', p.locator('#tryresult .refused').count() == 0, p.inner_text('#tryresult'))
    p.click('#trybtn'); p.wait_for_selector('#tryresult .refused', timeout=3000)
    p.evaluate("() => window.__ouchRealtime({ phase: 'verdict' })"); p.wait_for_timeout(700)
    check('live re-run with the same verdict and approval keeps the refusal', p.locator('#tryresult .refused').count() == 1)
    p.context.close()

    # reviewer source line
    for case, want in (('demo', 'Reviewer suggested from linked work in Jira'), ('twg', 'Reviewer suggested from recent work in Teamwork Graph')):
        for agent in (False, True):
            p, errs = move_page(case, agent=agent)
            src = p.locator('#info .src').all_text_contents()
            check(f'reviewer source line in Details ({case}, {"agent" if agent else "person"} view)', src == [want] and p.inner_text('#ask') == ('Ask Dewi Lestari' if agent else 'Ask Dewi Lestari to review'), str(src))
            p.context.close()
    p, errs = move_page('zero', agent=False)
    check('no reviewer source line without a review button', p.locator('#info .src').count() == 0)
    p.context.close()
    for w in (320, 340):
        for dark in (False, True):
            p, errs = move_page('twg', w=w, dark=dark)
            bad = p.evaluate(OVERFLOW_JS)
            check(f'reviewer source line fits @ {w} {"dark" if dark else "light"}', not bad, ' | '.join(bad)[:300])
            if w == 340: p.screenshot(path=f'{OUT}/reviewer_source_340{"_dark" if dark else ""}.png', full_page=True)
            p.context.close()

    p, errs = move_page('agentmoveallowed')
    n0 = assess_n(p)
    p.click('#trybtn'); p.wait_for_selector('#moveback', timeout=3000); p.wait_for_timeout(500)
    check('allowed: success line and Move back', p.inner_text('#tryresult .moved') == "An AI agent's move to In Progress went through: Ouch did not stop it." and vis(p, '#moveback'), p.inner_text('#tryresult'))
    check('allowed: re-runs the assessment', assess_n(p) > n0)
    check('allowed: focus lands on Move back', p.evaluate("document.activeElement.id") == 'moveback', p.evaluate("document.activeElement.id"))
    n1 = assess_n(p)
    p.keyboard.press('Enter'); p.wait_for_function("() => document.querySelector('#tryresult .moved')?.textContent.startsWith('Moved back')", timeout=3000); p.wait_for_timeout(500)
    check('back: confirmation, Move back gone, re-run', p.inner_text('#tryresult .moved') == 'Moved back to To Do.' and p.locator('#moveback').count() == 0 and assess_n(p) > n1, p.inner_text('#tryresult'))
    p.context.close()
    for case, msg in (('agentmoveerror', 'Ouch is not allowed to move this work item.'), ('agentmovenotransition', 'This work item has no transition into an In Progress status from where it is now.')):
        p, errs = move_page(case)
        p.click('#trybtn'); p.wait_for_selector('#tryresult .tryerr', timeout=3000)
        check(f'{case}: plain message, button usable again', p.inner_text('#tryresult .tryerr') == msg and not p.is_disabled('#trybtn') and p.locator('#tryresult .refused').count() == 0, p.inner_text('#tryresult'))
        p.context.close()
    p, errs = move_page('slow')
    p.click('#trybtn'); p.wait_for_timeout(150)
    st = p.evaluate("() => [document.getElementById('trybtn').disabled, ...[...document.querySelectorAll('#actions button')].map(b => b.disabled), document.getElementById('actions').getAttribute('aria-busy')]")
    check('try move: disabled (with the other actions) while running', st[0] is True and all(x is True for x in st[1:-1]) and st[-1] == 'true', str(st))
    p.wait_for_timeout(900)
    check('try move: enabled again afterwards', not p.is_disabled('#trybtn') and p.locator('#tryresult .refused').count() == 1)
    p.context.close()
    for w in (320, 340, 560):
        for dark in (False, True):
            p, errs = move_page('agentmoverefused', w=w, dark=dark)
            p.click('#trybtn'); p.wait_for_selector('#tryresult .refused', timeout=3000); p.wait_for_timeout(300)
            bad = p.evaluate(OVERFLOW_JS)
            box = p.evaluate("() => { const r = document.querySelector('#tryresult .refused').getBoundingClientRect(); return [r.left, r.right]; }")
            check(f'refusal fits @ {w} {"dark" if dark else "light"}', not bad and box[0] >= -0.5 and box[1] <= w + 0.5, ' | '.join(bad)[:300] + str(box))
            if w in (320, 340): p.screenshot(path=f'{OUT}/agentmove_refused_{w}{"_dark" if dark else ""}.png', full_page=True)
            if errs: check(f'refusal console clean @ {w}', False, '; '.join(errs)[:300])
            p.context.close()

    # --- reasons: each node named once, merged with its hop count ---
    for kind in ('human', 'agent'):
        p, errs = newpage(b)
        p.goto(BASE); p.wait_for_selector('#verdict .vt')
        if kind == 'agent': view(p, 'agent'); p.wait_for_function("() => document.querySelector('#verdict').className.includes('stop')", timeout=5000)
        rep = p.evaluate(NO_REPEAT); check(f'no node is named in two reasons ({kind})', not rep, ' | '.join(rep))
        lis = p.locator('#verdict li, #details li').all_text_contents()
        check(f'incident reason carries its hop count ({kind})', 'Same path as INC-212 March outage, 3 hops (100% of its path)' in lis, str(lis))
        if kind == 'agent':
            check('breach reason carries its hop count', 'Outside clearance: reaches decision "Decision: retries max 3" (1 hop)' in lis, str(lis))
        p.context.close()

    # --- no redundant headings: Jira's panel header already says "Ouch" ---
    p, errs = newpage(b, w=340)
    p.goto(BASE); p.wait_for_selector('#verdict .vt')
    hd = p.evaluate("() => [...document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role=heading]')].map(h => h.textContent)")
    vis = p.evaluate("() => document.body.innerText")
    check('panel adds no headings; the header is the colour mark next to "Ouch"', not hd and p.inner_text('.head .name') == 'Ouch' and p.locator('.head svg.logo circle').count() == 2, str(hd))
    logo = p.evaluate("() => { const r = document.querySelector('.head svg.logo').getBoundingClientRect(); const dot = getComputedStyle(document.querySelectorAll('.head svg.logo circle')[1]).fill; return [r.width, r.height, dot]; }")
    check('logo mark 16-20px with the red dot', 16 <= logo[0] <= 20 and 16 <= logo[1] <= 20 and logo[2] == 'rgb(201, 55, 44)', str(logo))
    check('actor/clearance line absent when the fields are absent', p.locator('#info .who').count() == 0)
    p.context.close()

    # --- upcoming actor + clearance fields ---
    for gl in ('', '&nogl=1'):
        p, errs = newpage(b, w=340)
        p.goto(f'{BASE}?case=anchored{gl}'); p.wait_for_selector('#verdict .vt')
        who_h = p.locator('#info .who').all_text_contents()
        check(f'anchored human: no actor line for a person {gl}', who_h == [], str(who_h))
        view(p, 'agent'); p.wait_for_function("() => document.querySelector('#verdict').className.includes('stop')", timeout=5000); p.wait_for_timeout(3500)
        who_a = p.locator('#info .who').all_text_contents()
        check(f'anchored agent: clearance line {gl}', who_a == ['Agent check, clearance anchored on PAY-2 (assigned to the agent)'], str(who_a))
        bad = p.evaluate(OVERFLOW_JS) + p.evaluate(LBL_OVER) + p.evaluate(SVG_OVER)
        check(f'anchored @ 340 no overflow {gl}', not bad, ' | '.join(bad)[:400])
        check(f'anchored console clean {gl}', not errs, '; '.join(errs)[:300])
        p.screenshot(path=f'{OUT}/anchored_agent_340{"_2d" if gl else ""}.png', full_page=True)
        p.context.close()

    for case, want in (('anchoredsrc', 'Agent check, clearance anchored on PAY-2, PAY-7, PAY-9 and 1 more (assigned to the agent)'),
                       ('noanchor', 'Agent check: no assignment found, so every change is outside clearance')):
        p, errs = newpage(b, w=340)
        p.goto(f'{BASE}?case={case}'); p.wait_for_selector('#verdict .vt')
        none_h = p.locator('#info .who').count() == 0
        view(p, 'agent'); p.wait_for_function("() => document.querySelector('#verdict').className.includes('stop')", timeout=5000)
        got = p.locator('#info .who').all_text_contents()
        check(f'{case}: actor line from the resolver shape', none_h and got == [want], f'human-line-absent={none_h} {got}')
        p.context.close()

    # --- narrow panel (Jira issue view with the right sidebar is about 340px) ---
    NARROW_LABELS = '''() => [...document.querySelectorAll('.lbl')].map(l => l.textContent).filter(Boolean)'''
    for w in (320, 340):
        for dark in (False, True):
            for gl in ('', '&nogl=1'):
                tag = f'{"2D" if gl else "3D"} {"dark" if dark else "light"} @ {w}'
                p, errs = newpage(b, w=w, dark=dark)
                p.goto(f'{BASE}?case=demo{gl}{"&theme=dark" if dark else ""}'); p.wait_for_selector('#verdict .vt', timeout=10000)
                view(p, 'agent'); p.wait_for_timeout(4500)
                bad = p.evaluate(OVERFLOW_JS) + p.evaluate(LBL_OVER) + p.evaluate(SVG_OVER)
                check(f'narrow no overflow {tag}', not bad, ' | '.join(bad)[:600])
                bar = p.evaluate("() => { const a = document.getElementById('human').getBoundingClientRect(), b = document.getElementById('agent').getBoundingClientRect(); return [Math.round(a.top), Math.round(b.top), a.height, b.height]; }")
                check(f'narrow toggles on one row {tag}', bar[0] == bar[1] and bar[2] <= 36 and bar[3] <= 36, str(bar))
                vt = p.evaluate("() => { const r = [...document.querySelectorAll('#verdict .vt > *')].map(e => e.getBoundingClientRect()); return r.length === 2 && r[1].top < r[0].bottom && r[1].bottom > r[0].top; }")
                check(f'narrow verdict title and score share a row {tag}', vt)
                st = p.evaluate("() => { const s = document.querySelector('.stamp'); return s ? s.getBoundingClientRect().height : 0; }")
                check(f'narrow stamp present and compact {tag}', 0 < st <= 30, f'h={st}')
                rp = p.evaluate("() => { const r = document.getElementById('replay'); const b = r.getBoundingClientRect(); return !!r.closest('details') && b.right <= document.documentElement.clientWidth + 0.5 && b.height >= 24; }")
                check(f'narrow Replay inside Details {tag}', rp)
                if gl:
                    n = p.evaluate("() => document.querySelectorAll('#g .n text').length")
                    check(f'narrow 2D labels: epicentre, breach path, top 2 only {tag}', 0 < n <= 4, f'{n} labels')
                else:
                    lbls = p.evaluate(NARROW_LABELS)
                    check(f'narrow 3D labels: epicentre, breach path, top 2 only {tag}', 0 < len(lbls) <= 4 and all(len(t) <= 24 for t in lbls), str(lbls))
                    coll = p.evaluate(LBL_COLLIDE); check(f'narrow 3D labels do not overlap {tag}', not coll, ' | '.join(coll))
                    sh = p.evaluate("() => document.getElementById('stage').getBoundingClientRect().height")
                    check(f'narrow 3D stage height 240-300 {tag}', 240 <= sh <= 300, f'h={sh}')
                rep = p.evaluate(NO_REPEAT); check(f'narrow reasons not repeated {tag}', not rep, ' | '.join(rep))
                check(f'narrow console clean {tag}', not errs, '; '.join(errs)[:300])
                p.screenshot(path=f'{OUT}/narrow_{w}_agent{"_2d" if gl else ""}{"_dark" if dark else ""}.png', full_page=True)
                p.context.close()

    # --- widths, 3D ---
    for w in (320, 340, 400, 560, 720):
        for case in ('demo', 'worst', 'eighty'):
            p, errs = newpage(b, w=w)
            p.goto(f'{BASE}?case={case}'); p.wait_for_selector('#verdict .vt', timeout=10000)
            view(p, 'agent'); p.wait_for_timeout(4500)
            bad = p.evaluate(OVERFLOW_JS) + p.evaluate(LBL_OVER)
            check(f'no overflow @ {w}px case={case}', not bad, ' | '.join(bad)[:600])
            if case == 'demo':
                coll = p.evaluate(LBL_COLLIDE); check(f'3D labels do not overlap @ {w}px', not coll, ' | '.join(coll))
            calls = int(p.evaluate("() => document.getElementById('stage').dataset.calls || '0'"))
            check(f'3D draw calls <= 60 @ {w}px case={case}', 0 < calls <= 60, f'calls={calls}')
            if case == 'eighty':
                lis = p.locator('#verdict li').count(); rest = p.locator('#details li').count()
                check(f'long reason list: top 3 in the verdict, the other 9 in Details @ {w}', lis == 3 and rest == 9, f'li={lis} rest={rest}')
                ct = ' '.join(p.locator('#info .counts').all_text_contents())
                check(f'big counts formatted, zero counts hidden @ {w}', '12,840' in ct and '0 incident' not in ct, ct)
            p.screenshot(path=f'{OUT}/w{w}_{case}.png', full_page=True)
            if errs: check(f'console clean @ {w} {case}', False, '; '.join(errs)[:300])
            p.context.close()

    # --- 2D fallback ---
    for w in (320, 340, 400, 560, 720):
        for case in ('demo', 'worst', 'eighty'):
            p, errs = newpage(b, w=w)
            p.goto(f'{BASE}?nogl=1&case={case}'); p.wait_for_selector('#verdict .vt', timeout=10000)
            if case == 'demo' and w == 400:
                check('2D fallback: stage hidden, svg shown', p.evaluate("() => document.getElementById('stage').hidden && !document.getElementById('g').hasAttribute('hidden') && document.querySelectorAll('#g .n').length > 0"))
                ep = p.evaluate("""() => { const s = document.getElementById('g'); const vb = s.viewBox.baseVal; const c = s.querySelector('.n[data-id="pay301"] circle');
                  return [Math.round(+c.getAttribute('cx') - vb.width / 2), Math.round(+c.getAttribute('cy') - vb.height / 2)]; }""")
                check('2D fallback: epicentre at the centre', ep == [0, 0], str(ep))
            view(p, 'agent'); p.wait_for_timeout(3000)
            if case == 'demo' and w == 400:
                check('2D fallback: agent verdict stop', first(verdict_text(p)) == 'Stop')
                check('2D fallback: stamp and breach path on stop', p.locator('.stamp').count() == 1 and p.locator('#g line.breach').count() > 0, f"stamp={p.locator('.stamp').count()} breach={p.locator('#g line.breach').count()}")
                check('2D fallback: replay control reachable', p.locator('#replay').is_visible())
                try: p.click('#replay', timeout=2000)
                except Exception: pass
                p.wait_for_timeout(60); gone = p.locator('.stamp').count() == 0 and p.locator('#g .n.hi').count() == 0
                p.wait_for_timeout(3000); back = p.locator('.stamp').count() == 1
                check('2D fallback: replay redraws the wave', gone and back, f'cleared={gone} returned={back}')
            if case == 'eighty':
                n, t = p.evaluate("() => [document.querySelectorAll('#g .n').length, document.querySelectorAll('#g .n text').length]")
                check(f'2D @80 nodes labels only what matters @ {w}', t < n / 2, f'{t} labels for {n} nodes')
            bad = p.evaluate(OVERFLOW_JS) + p.evaluate(SVG_OVER)
            check(f'2D no overflow @ {w}px case={case}', not bad, ' | '.join(bad)[:600])
            p.screenshot(path=f'{OUT}/2d_w{w}_{case}.png', full_page=True)
            if errs: check(f'2D console clean @ {w} {case}', False, '; '.join(errs)[:300])
            p.context.close()
    p, errs = newpage(b, w=110)
    p.goto(f'{BASE}?nogl=1'); p.wait_for_selector('#verdict .vt'); p.wait_for_timeout(1500)
    check('2D at 110px: no negative radius errors', not errs, '; '.join(errs)[:300])
    p.context.close()

    # --- edge states ---
    for case in ('zero', 'missing', 'warnbreach', 'stopnobreach', 'unknown', 'error'):
        for gl in ('', '&nogl=1'):
            p, errs = newpage(b, w=560)
            p.goto(f'{BASE}?case={case}{gl}'); p.wait_for_timeout(1500)
            if case == 'warnbreach': view(p, 'agent')
            p.wait_for_timeout(4000)
            tag = '2D' if gl else '3D'
            stamp = p.locator('.stamp').count(); vt = verdict_text(p)
            cls = p.get_attribute('#verdict', 'class')
            if case == 'warnbreach': check(f'{tag} stamp only when verdict=stop (warn+breach)', stamp == 0, f'verdict={cls} stamp={stamp}')
            if case == 'stopnobreach': check(f'{tag} stamp shown when verdict=stop without breach', stamp == 1, f'verdict={cls} stamp={stamp}')
            if case == 'missing': check(f'{tag} missing fields render without crash', not errs and 'could not' not in vt and 'undefined' not in vt, '; '.join(errs)[:300] + ' | ' + vt[:200])
            if case == 'zero': check(f'{tag} 0 hits: no crash, sensible copy', not errs and not COPY_BAD.search(vt) and first(vt) == 'Go', vt.replace('\n', ' / ')[:200] + ' ' + '; '.join(errs)[:200])
            if case == 'unknown': check(f'{tag} unknown verdict: no "undefined" title', 'undefined' not in vt and vt.strip() != '', vt[:120])
            if case == 'error':
                hid = p.evaluate("() => document.getElementById('stage').hidden && document.getElementById('g').hasAttribute('hidden') && document.getElementById('replay').hidden")
                check(f'{tag} error state: stage, svg and replay hidden', hid)
                check(f'{tag} error state: message shown once, not doubled', vt.strip() == 'Ouch cannot open PAYMENTS-301: it does not exist or you cannot see it', vt[:200])
            if case == 'zero':
                emp = p.evaluate("() => !document.getElementById('empty').hidden && document.getElementById('stage').hidden && document.getElementById('g').hasAttribute('hidden')")
                check(f'{tag} zero hits: an empty state, never a lone node in an empty box', emp)
            p.screenshot(path=f'{OUT}/edge_{case}{"_2d" if gl else ""}.png', full_page=True)
            p.context.close()

    # --- 3D story: framing, story path, target ring and label, no contact shadows ---
    PROBE = "() => window.__ouch3d && window.__ouch3d.probe()"
    TONE = {'red': lambda c: c[0] > c[1] + 50 and c[0] > c[2] + 50, 'amber': lambda c: c[0] > c[2] + 60 and c[1] > c[2] + 10 and c[0] > c[1]}
    for w in (340, 700):
        for kind, tone, verdict in (('agent', 'red', 'stop'), ('human', 'amber', 'warn')):
            tag = f'{kind} @ {w}'
            p, errs = newpage(b, w=w, reduced=True)
            p.goto(f'{BASE}?case=demo'); p.wait_for_selector('#verdict .vt', timeout=10000)
            if kind == 'agent': view(p, 'agent'); p.wait_for_function("() => document.querySelector('#verdict').className.includes('stop')", timeout=5000); opendet(p); p.evaluate("() => { document.getElementById('details').open = false; }")
            p.wait_for_timeout(1200)
            pr = p.evaluate(PROBE)
            key = p.evaluate('window.__ouchLast.issueKey')
            reached = [n for n in pr['nodes'] if n['reached']]
            out = [n['id'] for n in reached if not (n['sx'] - n['rp'] >= 2 and n['sx'] + n['rp'] <= pr['w'] - 2 and n['sy'] - n['rp'] >= 2 and n['sy'] + n['rp'] <= pr['h'] - 2)]
            check(f'framing: origin, reached nodes and path inside the stage with padding ({tag})', not out, str(out))
            xs = [n['sx'] for n in reached]; ys = [n['sy'] for n in reached]
            spread = max((max(xs) - min(xs)) / pr['w'], (max(ys) - min(ys)) / pr['h'])
            check(f'framing: the story fills the stage (>= 60% of its width or height) ({tag})', spread >= 0.6, f'spread={spread:.2f}')
            idle = [n['rp'] for n in pr['nodes'] if not n['reached']]; lit = [n['rp'] for n in reached if n['id'] not in (key, pr['target'])]
            check(f'unreached nodes drawn smaller than reached ones ({tag})', not idle or max(idle) < min(lit) * 0.9 + 0.01 or sum(idle) / len(idle) < sum(lit) / len(lit) * 0.75, f'idle={idle[:4]} lit={lit[:4]}')
            ds = p.evaluate("() => document.getElementById('stage').dataset.target || ''")
            want_target = 'decision' in str(pr['target']).lower() or p.evaluate("(id) => window.__ouchLast.graph.nodes.find(n => n.id === id)?.type", pr['target']) == 'decision'
            check(f'story path ends at the decision, {tone} for {verdict} ({tag})', want_target and ds.endswith('|' + tone) and pr['path'][0] == key and 'path' in pr['objects'] and 'ring' in pr['objects'], f'{ds} {pr["path"]} {pr["objects"]}')
            tgt = next(n for n in pr['nodes'] if n['id'] == pr['target'])
            check(f'the node that matters is larger than every other reached node but the origin ({tag})', all(tgt['rp'] > n for n in lit), f"{tgt['rp']} vs {max(lit)}")
            check(f'no contact shadows or floor ({tag})', not any('shadow' in str(o).lower() or o == 'InstancedMesh' for o in pr['objects']) and pr['objects'].count('nodes') == 1, str(pr['objects']))
            # The tube between origin and target is drawn in the tone colour: sample the canvas along that segment.
            org = next(n for n in pr['nodes'] if n['id'] == key)
            img = Image.open(io.BytesIO(p.locator('#gl canvas').screenshot())).convert('RGB')
            sx_, sy_ = img.size[0] / pr['w'], img.size[1] / pr['h']
            hit = 0
            for f in (0.45, 0.5, 0.55):
                x = org['sx'] + (tgt['sx'] - org['sx']) * f; y = org['sy'] + (tgt['sy'] - org['sy']) * f
                cols = [img.getpixel((int(x * sx_) + dx, int(y * sy_) + dy)) for dx in (-1, 0, 1) for dy in (-1, 0, 1)]
                hit += any(TONE[tone](c) for c in cols)
            check(f'story path is a thick {tone} line on the canvas ({tag})', hit >= 2, f'{hit}/3 samples')
            # Labels: the target's label is readable, never covered by the origin's label, and no label covers either node.
            rects = p.evaluate("""() => { const s = document.getElementById('stage').getBoundingClientRect();
              return [...document.querySelectorAll('.lbl')].filter(l => +l.style.opacity > 0 && l.dataset.id).map(l => { const r = l.getBoundingClientRect(); return { id: l.dataset.id, x: r.left - s.left, y: r.top - s.top, w: r.width, h: r.height, op: +l.style.opacity }; }); }""")
            tl = next((r for r in rects if r['id'] == pr['target']), None)
            ol = next((r for r in rects if r['id'] == key), None)
            ov = lambda a, b: a['x'] < b['x'] + b['w'] - 1 and b['x'] < a['x'] + a['w'] - 1 and a['y'] < b['y'] + b['h'] - 1 and b['y'] < a['y'] + a['h'] - 1
            disc = lambda n: {'x': n['sx'] - n['rp'], 'y': n['sy'] - n['rp'], 'w': 2 * n['rp'], 'h': 2 * n['rp']}
            check(f'target label shown at full opacity, clear of the origin label ({tag})', tl and ol and tl['op'] == 1 and not ov(tl, ol), f'{tl} {ol}')
            covers = [r['id'] for r in rects for n in (org, tgt) if ov(r, disc(n))]
            check(f'no label covers the origin or the target node ({tag})', not covers, str(covers))
            lead = p.evaluate("() => { const l = document.querySelector('#labels svg.leaders'); return l ? [l.getAttribute('aria-hidden'), l.querySelectorAll('line').length] : null; }")
            check(f'leader lines layer present and hidden from assistive tech ({tag})', lead and lead[0] == 'true' and lead[1] >= 1, str(lead))
            check(f'story view console clean ({tag})', not errs, '; '.join(errs)[:300])
            p.screenshot(path=f'{OUT}/story_{kind}_{w}.png', full_page=True)
            p.context.close()
    # Stacked labels: when two labels want the same spot, one moves and a leader line ties it to its node.
    p, errs = newpage(b, w=340, reduced=True)
    p.goto(f'{BASE}?case=demo'); p.wait_for_selector('#verdict .vt'); view(p, 'agent'); p.wait_for_timeout(1200)
    far = p.evaluate("() => [...document.querySelectorAll('.lbl.far')].filter(l => +l.style.opacity > 0).length")
    lines_on = p.evaluate("() => [...document.querySelectorAll('#labels svg.leaders line')].filter(l => l.style.opacity === '1').length")
    check('a label moved away from its node gets a leader line', far == lines_on, f'far={far} lines={lines_on}')
    p.context.close()

    # --- empty state: nothing linked reaches anything Ouch guards ---
    EMPTY = 'Nothing linked to this work item reaches anything Ouch guards.'
    for gl in ('', '&nogl=1'):
        for w in (340, 700):
            tag = f'{"2D" if gl else "3D"} @ {w}'
            p, errs = newpage(b, w=w)
            p.goto(f'{BASE}?case=zero{gl}'); p.wait_for_selector('#verdict .vt'); p.wait_for_timeout(800)
            st = p.evaluate("() => ({ empty: !document.getElementById('empty').hidden, stage: document.getElementById('stage').hidden, svg: document.getElementById('g').hasAttribute('hidden'), replay: document.getElementById('replay').hidden })")
            check(f'empty state replaces the 3D/2D view ({tag})', st == {'empty': True, 'stage': True, 'svg': True, 'replay': True}, str(st))
            check(f'empty state copy ({tag})', p.inner_text('#empty .emptytitle') == EMPTY and 'load demo data' in p.inner_text('#empty .emptyhint'), p.inner_text('#empty'))
            check(f'empty state: "Nothing else depends" not said twice ({tag})', p.locator('#verdict .none').count() == 0)
            check(f'empty state: link to the demo item ({tag})', p.inner_text('#demolink') == 'See Ouch on the demo item')
            p.click('#demolink'); p.wait_for_timeout(100)
            check(f'empty state: the demo link opens PAY-12 ({tag})', p.evaluate('window.__ouchNavigated') == '/browse/PAY-12', str(p.evaluate('window.__ouchNavigated')))
            bad = p.evaluate(OVERFLOW_JS)
            check(f'empty state fits ({tag})', not bad and not errs, ' | '.join(bad)[:300] + '; '.join(errs)[:200])
            if not gl: p.screenshot(path=f'{OUT}/empty_{w}.png', full_page=True)
            p.context.close()
    p, errs = newpage(b, w=340)
    p.goto(f'{BASE}?case=zeronodemo'); p.wait_for_selector('#verdict .vt'); p.wait_for_timeout(600)
    check('empty state without a demo key: no demo link, copy and hint still shown', p.locator('#demolink').count() == 0 and p.inner_text('#empty .emptytitle') == EMPTY and p.locator('#empty .emptyhint').is_visible())
    p.context.close()
    p, errs = newpage(b, w=340)
    p.goto(f'{BASE}?case=demo'); p.wait_for_selector('#verdict .vt'); p.wait_for_timeout(600)
    check('a reached graph shows no empty state', p.evaluate("() => document.getElementById('empty').hidden && !document.getElementById('stage').hidden"))
    p.context.close()

    # --- the workflow has no Ouch rule: Jira let the simulated move through ---
    GUARD = 'Jira let this move through: the Ouch rule isn’t on this workflow yet.'
    for w in (320, 340, 700):
        for dark in (False, True):
            tag = f'{w} {"dark" if dark else "light"}'
            p, errs = move_page('guardmissing', w=w, dark=dark)
            p.click('#trybtn'); p.wait_for_selector('#tryresult .guardmiss', timeout=3000); p.wait_for_timeout(300)
            steps = p.locator('#tryresult .guardmiss ol li').all_inner_texts()
            check(f'guard missing: notice and the steps ({tag})', p.inner_text('#tryresult .guardmiss b') == GUARD and len(steps) == 3 and 'Ouch: stop unsafe agent changes' in steps[1], p.inner_text('#tryresult'))
            check(f'guard missing: says Ouch moved it back, no Move back button ({tag})', 'Ouch moved it back to To Do.' in p.inner_text('#tryresult') and p.locator('#moveback').count() == 0, p.inner_text('#tryresult'))
            pos = p.evaluate("() => [document.getElementById('actions').getBoundingClientRect().bottom, document.querySelector('#tryresult .guardmiss').getBoundingClientRect().top, document.getElementById('stage').getBoundingClientRect().top]")
            check(f'guard missing: sits under the action row, above the view ({tag})', pos[0] <= pos[1] < pos[2], str(pos))
            check(f'guard missing: not shown as a refusal or an error ({tag})', p.locator('#tryresult .refused, #tryresult .tryerr').count() == 0)
            bad = p.evaluate(OVERFLOW_JS)
            check(f'guard missing fits ({tag})', not bad and not errs, ' | '.join(bad)[:300] + '; '.join(errs)[:200])
            if w in (340, 700) and not dark: p.screenshot(path=f'{OUT}/guardmissing_{w}.png', full_page=True)
            p.context.close()
    p, errs = move_page('guardmissingstuck')
    p.click('#trybtn'); p.wait_for_selector('#tryresult .guardmiss', timeout=3000); p.wait_for_timeout(600)
    check('guard missing, move back failed: says why, Move back offered', 'Ouch could not move it back: This work item has no transition back to where it was.' in p.inner_text('#tryresult') and p.locator('#moveback').is_visible() and p.evaluate('document.activeElement.id') == 'moveback', p.inner_text('#tryresult'))
    p.click('#moveback'); p.wait_for_function("() => document.querySelector('#tryresult .moved')?.textContent.startsWith('Moved back')", timeout=3000)
    check('guard missing, then Move back: confirmation', p.inner_text('#tryresult .moved') == 'Moved back to To Do.')
    p.context.close()

    # --- the person may not move the item ---
    NOPERM = 'You need permission to transition this work item to try an AI agent move.'
    for w in (340, 700):
        p, errs = move_page('agentmovenoperm', w=w)
        p.click('#trybtn'); p.wait_for_selector('#tryresult .tryerr', timeout=3000)
        check(f'no permission to move: said plainly, no "try again" @ {w}', p.inner_text('#tryresult .tryerr.perm') == NOPERM and 'try again' not in p.inner_text('#tryresult').lower() and not p.is_disabled('#trybtn'), p.inner_text('#tryresult'))
        bad = p.evaluate(OVERFLOW_JS)
        check(f'no permission to move fits @ {w}', not bad and not errs, ' | '.join(bad)[:300])
        if w == 340: p.screenshot(path=f'{OUT}/agentmove_noperm_340.png', full_page=True)
        p.context.close()

    # --- Atlassian Design System type and space tokens drive the panel ---
    p, errs = newpage(b, w=560)
    p.goto(f'{BASE}?case=demo'); p.wait_for_selector('#verdict .vt')
    before = p.evaluate("() => { const b = getComputedStyle(document.body), v = getComputedStyle(document.getElementById('verdict')); return [b.fontSize, b.lineHeight, b.fontFamily, v.marginBottom, v.paddingTop]; }")
    check('fallback type and spacing match the ADS token values (14px/20px, space-100 = 8px, space-150 = 12px)', before[0] == '14px' and before[1] == '20px' and 'ui-sans-serif' in before[2] and before[3] == '8px' and before[4] == '12px', str(before))
    p.evaluate("() => { const s = document.documentElement.style; s.setProperty('--ds-font-body', 'normal 400 15px/22px serif'); s.setProperty('--ds-space-100', '10px'); s.setProperty('--ds-space-150', '14px'); s.setProperty('--ds-font-heading-large', 'normal 700 26px/30px serif'); }")
    after = p.evaluate("() => { const b = getComputedStyle(document.body), v = getComputedStyle(document.getElementById('verdict')), t = getComputedStyle(document.querySelector('.vt b')); return [b.fontSize, b.lineHeight, b.fontFamily, v.marginBottom, v.paddingTop, t.fontSize]; }")
    check('body font, heading font and spacing follow --ds-font-* and --ds-space-* tokens', after == ['15px', '22px', 'serif', '10px', '14px', '26px'], str(after))
    p.context.close()

    # --- dark theme ---
    p, errs = newpage(b, w=560, dark=True)
    p.goto(f'{BASE}?theme=dark'); p.wait_for_selector('#verdict .vt'); p.wait_for_timeout(300)
    check('stage background follows --ds-surface-sunken (dark)', close(canvas_corner(p), (22, 26, 29)), str(canvas_corner(p)))
    p.screenshot(path=f'{OUT}/01_human_warn_560_dark.png', full_page=True)
    view(p, 'agent'); p.wait_for_timeout(4500)
    check('dark: stamp on stop', p.locator('.stamp').count() == 1)
    check('dark: decision label readable', p.evaluate(DECISION_READABLE) == '', p.evaluate(DECISION_READABLE))
    check('dark: console clean', not errs, '; '.join(errs)[:300])
    p.screenshot(path=f'{OUT}/02_agent_stop_560_dark.png', full_page=True); p.context.close()
    p, errs = newpage(b, w=560, dark=True)
    p.goto(f'{BASE}?theme=dark&nogl=1'); p.wait_for_selector('#verdict .vt'); view(p, 'agent'); p.wait_for_timeout(3000)
    p.screenshot(path=f'{OUT}/dark_2d_agent_560.png', full_page=True); p.context.close()

    # --- mid-wave frames (the wow moment) ---
    for dark in (False, True):
        p, errs = newpage(b, w=560, dark=dark)
        p.goto(f'{BASE}{"?theme=dark" if dark else ""}'); p.wait_for_selector('#verdict .vt'); p.wait_for_timeout(500)
        view(p, 'agent'); p.wait_for_timeout(1200)
        p.screenshot(path=f'{OUT}/05_agent_midwave_560{"_dark" if dark else ""}.png', full_page=True); p.context.close()

    # --- reduced motion ---
    p, errs = newpage(b, w=560, reduced=True)
    p.goto(BASE); p.wait_for_selector('#verdict .vt'); p.wait_for_timeout(800)
    want = p.evaluate("() => window.__ouchLast.graph.nodes.filter(n => n.hops != null || n.id === window.__ouchLast.issueKey).length")
    lit = p.evaluate("() => +document.getElementById('stage').dataset.lit")
    check('reduced motion: only reached nodes light', lit == want, f'lit={lit} reached={want}')
    view(p, 'agent'); p.wait_for_timeout(1500)
    c = p.locator('#gl canvas')
    h1 = hashlib.md5(c.screenshot()).hexdigest(); p.wait_for_timeout(170); h2 = hashlib.md5(c.screenshot()).hexdigest()
    check('reduced motion: 3D canvas static once settled', h1 == h2, 'canvas keeps changing (fence pulse / pop)' if h1 != h2 else '')
    check('reduced motion: stamp has no animation', p.evaluate("() => { const s=document.querySelector('.stamp'); return !!s && getComputedStyle(s).animationName === 'none'; }"))
    p.screenshot(path=f'{OUT}/reduced_agent_560.png', full_page=True)
    view(p, 'human'); p.wait_for_timeout(1500); p.screenshot(path=f'{OUT}/reduced_human_560.png', full_page=True)
    p.context.close()
    p, errs = newpage(b, w=560)
    p.goto(BASE); p.wait_for_selector('#verdict .vt'); p.wait_for_timeout(5000); p.screenshot(path=f'{OUT}/motion_human_settled_560.png', full_page=True)
    p.context.close()
    # --- agent activity admin page ---
    ABASE = BASE.rsplit('/', 1)[0] + '/activity.html'
    A_OVER = '''() => { const vw = document.documentElement.clientWidth; const bad = [];
     if (document.documentElement.scrollWidth > vw) bad.push('document scrollWidth ' + document.documentElement.scrollWidth + ' > ' + vw);
     for (const el of document.querySelectorAll('body *')) { if (el.closest('.scroll') && !el.classList.contains('scroll')) continue; const r = el.getBoundingClientRect(); if (!r.width) continue;
       if (r.right > vw + 0.5) bad.push(el.tagName + '#' + el.id + '.' + el.className + ' right=' + Math.round(r.right)); } return bad.slice(0, 10); }'''
    def apage(w=1000, dark=False, case='', adv=True):
        p, errs = newpage(b, w=w, dark=dark)
        p.goto(f'{ABASE}?{"theme=dark&" if dark else ""}case={case or "demo"}')
        if case != 'notadmin': p.wait_for_selector('#rows tr', timeout=10000); p.wait_for_selector('#settingsRows tr', state='attached', timeout=10000); p.wait_for_timeout(200)
        else: p.wait_for_timeout(800)
        if adv: p.evaluate("() => { document.getElementById('advanced').open = true; }"); p.wait_for_timeout(100)
        return p, errs
    p, errs = apage(adv=False)
    check('activity: loads clean', not errs, '; '.join(errs)[:300])
    check('activity: heading "Ouch: agents" with the logo mark', p.inner_text('h1') == 'Ouch: agents' and p.locator('.head svg.mark').count() == 1 and p.title() == 'Ouch: agents', p.inner_text('h1'))
    order = p.evaluate("() => [...document.querySelectorAll('h2, details > summary')].map(h => h.textContent)")
    check('activity: Needs attention first, then Agents, Log, Scope and a collapsed Advanced settings', order == ['Needs attention', 'Agents', 'Log', 'Scope', 'Advanced settings'] and not p.evaluate("() => document.getElementById('advanced').open"), str(order))
    check('activity: no hub cap, reach or guard distance controls', p.locator('#sHubCap, #sReach, #sGuard').count() == 0 and 'big components' not in p.inner_text('body').lower() and 'Guard distance' not in p.inner_text('body'))
    check('activity: apps, project settings and budgets are inside Advanced settings', p.evaluate("() => ['appForm', 'settingsForm', 'settingsTable', 'pauseForm', 'sService'].every(id => document.getElementById(id).closest('#advanced'))"))
    att = p.evaluate("() => [...document.querySelectorAll('#attention li')].map(li => li.textContent)")
    check('needs attention: the stopped, unapproved PAY-7 only (PAY-12 was approved)', len(att) == 1 and att[0].startswith('PAY-7Stopped') and 'Triage agent' in att[0] and 'Approve on PAY-7' in att[0] and 'Approve it in the Ouch panel' not in att[0], str(att))
    p.click('#attention button:has-text("Approve on PAY-7")'); p.wait_for_timeout(100)
    check('needs attention: Approve on PAY-7 opens the work item', p.evaluate('window.__ouchNavigated') == '/browse/PAY-7', p.evaluate('window.__ouchNavigated'))
    p.evaluate('window.__ouchNavigated = null'); p.click('#rows button.key >> nth=0'); p.wait_for_timeout(100)
    check('log: a work item key is a button that opens the work item', (p.evaluate('window.__ouchNavigated') or '').startswith('/browse/PAY-'), p.evaluate('window.__ouchNavigated'))
    p.click('#agentRows button.who:has-text("Coding agent")')
    p.wait_for_function("() => document.getElementById('agent').value.startsWith('557058:0c0de')", timeout=3000); p.wait_for_timeout(300)
    actors = set(p.evaluate("() => [...document.querySelectorAll('#rows td.actor')].map(td => td.textContent)"))
    check('agents: clicking an agent name sets the Agent filter', actors == {'Coding agent'} and p.evaluate('document.activeElement.id') == 'agent', str(actors))
    p.select_option('#agent', ''); p.wait_for_timeout(400)
    p.click('#rows tr:has-text("Gary M") button.who'); p.wait_for_timeout(400)
    check('log: clicking an actor name sets the Agent filter', p.evaluate("() => document.getElementById('agent').selectedOptions[0].textContent") == 'Gary M (through MCP)')
    p.select_option('#agent', ''); p.wait_for_timeout(400)
    chips = p.evaluate("() => [...document.querySelectorAll('#agentRows tr')].map(tr => tr.cells[0].textContent + '=' + tr.querySelector('.chip').textContent)")
    check('agents: status chips (paused folded into the agent rows)', 'Triage agent=Paused' in chips and 'Coding agent=Active' in chips and p.locator('h2:has-text("Paused agents")').count() == 0, str(chips))
    check('agents: the person-pause explainer is one line', p.is_visible('#personHint') and len(p.inner_text('#personHint')) < 160, p.inner_text('#personHint'))
    words = p.evaluate("() => [...document.querySelectorAll('#rows td.what span:first-child')].map(s => s.textContent)")
    check('log: page words Stopped / Approved / verdict Go, Check, Stop', 'Stopped' in words and any(w.startswith('Approved by') for w in words) and 'Checked through MCP: Stop' in words and 'Checked through Rovo: Check' in words and not any(w.startswith('Validator:') or w.endswith(': pass') or w.endswith(': stop') for w in words), str(words))
    check('log: Impact column', 'Impact' in p.inner_text('#table thead'))
    q = p.evaluate("() => [scopeQuick.value, [...scopeQuick.options].map(o => o.textContent), scopeHint.textContent]")
    check('scope: Standard (the built-in reach 1, guard 2) is chosen, with Tight and Wide', q[0] == '1:2' and q[1] == ['Tight', 'Standard', 'Wide'] and 'direct links' in q[2], str(q))
    p.select_option('#scopeQuick', label='Tight'); p.click('#scopeForm button[type=submit]')
    p.wait_for_function("() => document.getElementById('scopeMsg').textContent.startsWith('Saved')", timeout=3000); p.wait_for_timeout(300)
    saved = p.evaluate('window.__ouchSaved')
    check('scope: Tight saves reach 0, guard 3 for all projects, keeps protected types, budgets and hub cap', saved and saved['scope'] == '*' and saved['reach'] == 0 and saved['guardHops'] == 3 and len(saved['denyTypes']) == 4 and saved['maxServiceChanges'] == 5 and saved['maxHighRisk'] == 20 and saved['hubCap'] is False, str(saved))
    check('scope: the table and the select show Tight', p.evaluate("() => scopeQuick.selectedOptions[0].textContent") == 'Tight' and 'Tight' in p.evaluate("() => document.getElementById('settingsRows').textContent"), p.inner_text('#scopeMsg'))
    p.screenshot(path=f'{OUT}/activity_scope_saved_1000.png', full_page=True)
    check('scope: "Observe only" is off by default (the guard enforces), saved as enforce: true', not p.is_checked('#observeOnly') and saved and saved.get('enforce') is True, str(saved))
    p.check('#observeOnly'); p.click('#scopeForm button[type=submit]')
    p.wait_for_function("() => document.getElementById('scopeMsg').textContent.includes('observe only')", timeout=3000); p.wait_for_timeout(300)
    saved = p.evaluate('window.__ouchSaved')
    check('scope: "Observe only" sends enforce: false and says so', saved and saved.get('enforce') is False and saved['reach'] == 0, p.inner_text('#scopeMsg'))
    check('scope: observe only stays checked after reload and shows in the settings table', p.is_checked('#observeOnly') and 'observe only' in p.evaluate("() => document.getElementById('settingsRows').textContent"), p.evaluate("() => document.getElementById('settingsRows').textContent"))
    p.uncheck('#observeOnly'); p.click('#scopeForm button[type=submit]')
    p.wait_for_function("() => window.__ouchSaved && window.__ouchSaved.enforce === true", timeout=3000); p.wait_for_timeout(300)
    check('scope: unchecking enforces again', not p.is_checked('#observeOnly') and 'observe only' not in p.evaluate("() => document.getElementById('settingsRows').textContent"), p.evaluate("() => document.getElementById('settingsRows').textContent"))
    p.context.close()
    p, errs = apage()
    check('activity: summary counts lane collisions', 'lane collision' in p.inner_text('#summary'), p.inner_text('#summary'))
    rows = p.evaluate("() => [...document.querySelectorAll('#rows tr')].map(tr => ({ what: tr.querySelector('td.what span').textContent, cls: tr.querySelector('td.what span').className, chain: tr.querySelector('.chain')?.textContent || '', reason: tr.querySelector('td.reason').textContent }))")
    by = {r['what']: r for r in rows}
    check('activity: collision row in the warning colour', by.get('Collision with Triage agent on PAY-5', {}).get('cls') == 'collision', str([r['what'] for r in rows]))
    wb = by.get('Would stop', {})
    check('activity: an observe-only hold reads "Would stop" in its own neutral style, with the reason', wb.get('cls') == 'wouldblock' and 'PAY-1 14 open customer tickets' in wb.get('reason', '') and 'Approve it' not in wb.get('reason', ''), str(wb))
    wc = p.evaluate("() => { const s = document.querySelector('#rows .wouldblock'); const b = document.querySelector('#rows .blocked'); return s && b ? [getComputedStyle(s).color, getComputedStyle(b).color] : null; }")
    check('activity: "Would stop" is not the red of Stopped', wc and wc[0] != wc[1], str(wc))
    check('activity: summary counts observe-only holds', '1 would have been stopped (observe only)' in p.inner_text('#summary'), p.inner_text('#summary'))
    check('activity: the guard marker (no actor) is not a log row', not any('marker' in r['reason'] for r in rows), str(rows)[:300])
    check('activity: lane opened and released rows are quiet', by.get('Lane opened on assignment', {}).get('cls') == 'ev' and by.get('Lane released', {}).get('cls') == 'ev', str(by.get('Lane released')))
    deleg = [r for r in rows if r['chain']]
    check('activity: delegation chain on its own line', len(deleg) == 1 and deleg[0]['what'] == 'Checked through Rovo: Go' and deleg[0]['chain'] == 'Delegated: PAY-13 Coding agent acting for PAY-2 Triage agent', str(deleg))
    check('activity: no "(s)" in reasons', not any('(s)' in r['reason'] for r in rows), str([r['reason'] for r in rows]))
    # A person whose login was used through MCP: named as that person, not as an AI agent; the pause button says what it does.
    ag = p.evaluate("() => [...document.querySelectorAll('#agentRows tr')].map(tr => ({ name: tr.cells[0].textContent, btn: tr.querySelector('button[data-account]').textContent, tip: tr.querySelector('button[data-account]').title }))")
    gary = [a for a in ag if a['name'].startswith('Gary M')]
    check('activity: a person through MCP is listed as "Gary M (through MCP)"', len(gary) == 1 and gary[0]['name'] == 'Gary M (through MCP)', str(ag))
    check('activity: the person\'s button reads "Pause Rovo/MCP checks for this person", with a tooltip', gary and gary[0]['btn'] == 'Pause Rovo/MCP checks for this person' and 'never blocked' in gary[0]['tip'], str(gary))
    check('activity: genuine app agents keep the plain Pause button', any(a['name'] == 'Coding agent' and a['btn'] == 'Pause' and not a['tip'] for a in ag), str(ag))
    actors = p.evaluate("() => [...document.querySelectorAll('#rows tr')].map(tr => tr.querySelector('td.actor').textContent)")
    check('activity: the person\'s check row names them "(through MCP)"', 'Gary M (through MCP)' in actors and 'Gary M' not in actors, str(actors))
    opt = p.evaluate("() => [...document.querySelectorAll('#agent option')].map(o => o.textContent)")
    check('activity: the filter lists the person as "(through MCP)"', 'Gary M (through MCP)' in opt, str(opt))
    p.locator('#agentRows tr:has-text("Gary M") button[data-account]').click()
    p.wait_for_function("() => document.getElementById('pauseMsg').textContent.startsWith('Paused')", timeout=3000); p.wait_for_timeout(300)
    btn = p.locator('#agentRows tr:has-text("Gary M") button[data-account]').inner_text()
    check('activity: pausing the person pauses their Rovo/MCP checks', p.inner_text('#pauseMsg') == 'Paused Rovo/MCP checks for Gary M.' and btn == 'Resume Rovo/MCP checks for this person', (p.inner_text('#pauseMsg'), btn))
    f = p.evaluate("() => ({ svc: [sService.value, sService.min, sService.max], hr: [sHighRisk.value, sHighRisk.min, sHighRisk.max], scope: sScope.value, row: [...document.querySelectorAll('#settingsRows tr')[0].querySelectorAll('td')].map(t => t.textContent) })")
    check('settings form: budgets from built-in values, ranges from the resolver, Standard scope', f['svc'] == ['5', '0', '100'] and f['hr'] == ['20', '0', '500'] and f['scope'] == '1:2', str(f))
    check('settings table: scope and daily budget columns', '5 per service, 20 high-risk per agent' in f['row'] and 'Standard' in f['row'], str(f['row']))
    p.fill('#sProject', 'PAY'); p.select_option('#sScope', label='Wide'); p.fill('#sService', '0'); p.fill('#sHighRisk', '7'); p.click('#settingsForm button[type=submit]')
    p.wait_for_function("() => document.getElementById('settingsMsg').textContent.startsWith('Saved')", timeout=3000); p.wait_for_timeout(200)
    saved = p.evaluate('window.__ouchSaved')
    check('settings save sends the Wide scope (reach 2, guard 1) and both budgets, hub cap left off', saved and saved['scope'] == 'PAY' and saved['reach'] == 2 and saved['guardHops'] == 1 and saved['hubCap'] is False and saved['maxServiceChanges'] == 0 and saved['maxHighRisk'] == 7, str(saved))
    pay = p.evaluate("() => [...document.querySelectorAll('#settingsRows tr')].map(tr => tr.textContent).find(t => t.includes('Project PAY'))")
    check('settings table shows the saved project: Wide, 0 = off', pay and 'Wide' in pay and '7 high-risk per agent' in pay and 'per service' not in pay, str(pay))
    p.click('#settingsRows tr:has-text("Project PAY") button:has-text("Edit")')
    f = p.evaluate("() => [sService.value, sHighRisk.value, sScope.value]")
    check('settings Edit loads the budgets and scope back into the form', f == ['0', '7', '2:1'], str(f))
    p.evaluate("() => { window.__ouchSaved = null; }")
    p.fill('#sService', '101'); p.click('#settingsForm button[type=submit]'); p.wait_for_timeout(300)
    msg = p.inner_text('#settingsMsg')
    check('settings: out-of-range budget refused in the page, field marked', msg.startswith('Agent changes per service per day must be a whole number from 0 to 100') and p.get_attribute('#sService', 'aria-invalid') == 'true' and p.evaluate('window.__ouchSaved') is None, msg)
    p.fill('#sService', '2.5'); p.click('#settingsForm button[type=submit]'); p.wait_for_timeout(200)
    check('settings: fractional budget refused', p.evaluate('window.__ouchSaved') is None and 'whole number' in p.inner_text('#settingsMsg'))
    check('activity: console clean after edits', not errs, '; '.join(errs)[:300])
    p.context.close()
    for w in (340, 1000):
        for dark in (False, True):
            p, errs = apage(w=w, dark=dark, adv=False)
            bad = p.evaluate(A_OVER)
            check(f'activity no overflow @ {w} {"dark" if dark else "light"}', not bad, ' | '.join(bad)[:400])
            p.screenshot(path=f'{OUT}/activity_{w}{"_dark" if dark else ""}.png', full_page=True)
            p.evaluate("() => { document.getElementById('advanced').open = true; }"); p.wait_for_timeout(100)
            bad = p.evaluate(A_OVER)
            check(f'activity advanced settings no overflow @ {w} {"dark" if dark else "light"}', not bad, ' | '.join(bad)[:400])
            p.screenshot(path=f'{OUT}/activity_advanced_{w}{"_dark" if dark else ""}.png', full_page=True)
            p.context.close()
    # apps and AI agents lists
    CODE_ID = '557058:0c0de000-0000-4000-8000-00000000c0de'
    NEW_ID = '557058:9a9a0000-0000-4000-8000-000000009a9a'
    caps = lambda p: [p.inner_text('#appAgentsCap'), p.inner_text('#appNotAgentsCap')]
    ids = lambda p, t: p.evaluate(f"() => [...document.querySelectorAll('#{t} td.mono')].map(td => td.textContent)")
    p, errs = apage(w=340)
    p.wait_for_selector('#appAgents td.mono', timeout=5000)
    check('apps: section title and the plain sentence', p.locator('h3', has_text='Apps and AI agents').count() == 1 and 'Jira Automation and other apps not listed are judged by the work item' in p.inner_text('body'))
    check('apps: two lists with counts of the max', caps(p) == ['AI agents: 1 of 50', 'Not AI agents: 0 of 50'] and ids(p, 'appAgents') == [CODE_ID] and 'None listed.' in p.inner_text('#appNotAgents'), str(caps(p)))
    row = p.inner_text('#appAgents tbody tr')
    check('apps: row shows who set it, when, and Remove', 'Admin profile' in row and '2026' in row and p.get_attribute('#appAgents button.link:has-text("Remove")', 'aria-label') == f'Remove {CODE_ID}', row)
    p.fill('#appId', NEW_ID); p.select_option('#appKind', 'agent'); p.click('#appForm button[type=submit]')
    p.wait_for_function("() => document.getElementById('appAgentsCap').textContent === 'AI agents: 2 of 50'", timeout=3000)
    check('apps: add puts the app on the list and clears the field', NEW_ID in ids(p, 'appAgents') and p.input_value('#appId') == '' and p.inner_text('#appMsg') == f'{NEW_ID} is now listed as an AI agent.', p.inner_text('#appMsg'))
    p.fill('#appId', NEW_ID); p.select_option('#appKind', 'not-agent'); p.click('#appForm button[type=submit]')
    p.wait_for_function("() => document.getElementById('appNotAgentsCap').textContent === 'Not AI agents: 1 of 50'", timeout=3000)
    check('apps: adding to the other list moves it (on one list at most)', ids(p, 'appNotAgents') == [NEW_ID] and NEW_ID not in ids(p, 'appAgents') and caps(p)[0] == 'AI agents: 1 of 50', str(caps(p)))
    p.click(f'#appNotAgents button[aria-label="Remove {NEW_ID}"]')
    p.wait_for_function("() => document.getElementById('appNotAgentsCap').textContent === 'Not AI agents: 0 of 50'", timeout=3000)
    check('apps: Remove takes it off', ids(p, 'appNotAgents') == [] and p.inner_text('#appMsg').startswith(f'Removed {NEW_ID}'), p.inner_text('#appMsg'))
    before = p.evaluate('window.__ouchApps.length')
    p.fill('#appId', 'not an id!'); p.click('#appForm button[type=submit]'); p.wait_for_timeout(200)
    check('apps: invalid id refused in the page, field marked, nothing sent', p.inner_text('#appMsg').startswith('That is not an Atlassian account id') and p.get_attribute('#appId', 'aria-invalid') == 'true' and p.evaluate('window.__ouchApps.length') == before, p.inner_text('#appMsg'))
    p.fill('#appId', ''); p.click('#appForm button[type=submit]'); p.wait_for_timeout(100)
    check('apps: empty id asks for one', p.inner_text('#appMsg') == 'Enter the account id of an app.')
    rows = p.evaluate("() => [...document.querySelectorAll('#rows tr')].map(tr => tr.querySelector('td.what').textContent + ' | ' + tr.querySelector('td.reason').textContent)")
    check('activity: simulated move row reads as a simulated AI agent move with who tried it', any(r.startswith('Stopped (simulated AI agent move, tried by a person) (tester profile)') for r in rows), str(rows)[:400])
    check('activity: lane released reason from a collision', any("Released: another AI agent\u2019s lane was there first, so the move was refused" in r for r in rows), str(rows)[:400])
    bad = p.evaluate(A_OVER); check('apps: no overflow @ 340', not bad, ' | '.join(bad)[:300])
    check('apps: console clean', not errs, '; '.join(errs)[:300])
    p.context.close()
    p, errs = apage(w=340, dark=True, case='fullapps')
    p.wait_for_selector('#appAgents td.mono', timeout=5000)
    check('apps: full list shows 50 of 50', caps(p)[0] == 'AI agents: 50 of 50', caps(p)[0])
    p.fill('#appId', NEW_ID); p.select_option('#appKind', 'agent'); p.click('#appForm button[type=submit]'); p.wait_for_timeout(200)
    check('apps: a full list refuses one more', p.inner_text('#appMsg') == 'The AI agents list is full (50). Remove one first.' and NEW_ID not in ids(p, 'appAgents'), p.inner_text('#appMsg'))
    p.select_option('#appKind', 'not-agent'); p.click('#appForm button[type=submit]')
    p.wait_for_function("() => document.getElementById('appNotAgentsCap').textContent === 'Not AI agents: 1 of 50'", timeout=3000)
    check('apps: the other list still takes it', ids(p, 'appNotAgents') == [NEW_ID])
    bad = p.evaluate(A_OVER); check('apps: no overflow @ 340 dark with 50 apps', not bad, ' | '.join(bad)[:300])
    p.screenshot(path=f'{OUT}/activity_apps_340_dark.png', full_page=True)
    p.context.close()
    p, errs = apage(case='notadmin')
    check('apps: non-admin gets the server refusal, no lists or form', p.inner_text('#appMsg') == 'Only Jira admins can use this page.' and p.locator('#appForm').is_hidden() and p.locator('#appAgents').is_hidden(), p.inner_text('#appMsg'))
    p.context.close()
    p, errs = apage(case='notadmin')
    check('activity: non-admin gets the refusal, no rows', 'Only Jira admins' in p.inner_text('#listMsg') and p.locator('#rows tr').count() == 0, p.inner_text('#listMsg'))
    check('activity: non-admin gets no Scope form', p.locator('#scopeForm').is_hidden() and p.locator('#attention li').count() == 0)
    p.context.close()
    # --- get-started admin page ---
    GBASE = BASE.rsplit('/', 1)[0] + '/admin.html'
    for w in (340, 640):
        for dark in (False, True):
            p, errs = newpage(b, w=w, dark=dark)
            p.goto(f'{GBASE}{"?theme=dark" if dark else ""}'); p.wait_for_selector('#load'); p.wait_for_timeout(200)
            tag = f'{w}{" dark" if dark else ""}'
            if w == 340 and not dark:
                check('get started: heading "Ouch: get started" with the logo mark', p.inner_text('h1') == 'Ouch: get started' and p.locator('.head svg.mark').count() == 1 and p.title() == 'Ouch: get started', p.inner_text('h1'))
                check('get started: no next steps before the demo is loaded', p.locator('#next').is_hidden())
            p.click('#load'); p.wait_for_selector('#next:not([hidden])', timeout=3000); p.wait_for_timeout(100)
            check(f'get started {tag}: after loading, Open PAY-12 and "Guard added to PAY workflow." (no manual steps)', p.inner_text('#open') == 'Open PAY-12' and p.inner_text('#guardDone') == 'Guard added to PAY workflow.' and p.locator('#guardHow').is_hidden() and p.inner_text('#result') == 'Created PAY-1 to PAY-14.', (p.inner_text('#result'), p.inner_text('#guardDone')))
            p.click('#open'); p.wait_for_timeout(100)
            check(f'get started {tag}: Open PAY-12 goes to the work item', p.evaluate('window.__ouchNavigated') == '/browse/PAY-12', p.evaluate('window.__ouchNavigated'))
            bad = p.evaluate(A_OVER)
            check(f'get started no overflow @ {tag}', not bad and not errs, (' | '.join(bad)[:300], errs))
            p.screenshot(path=f'{OUT}/getstarted_{w}{"_dark" if dark else ""}.png', full_page=True)
            p.context.close()
    for w in (340, 640):
        p, errs = newpage(b, w=w)
        p.goto(f'{GBASE}?case=guardfail'); p.wait_for_selector('#load'); p.click('#load'); p.wait_for_selector('#next:not([hidden])', timeout=3000); p.wait_for_timeout(100)
        steps = p.evaluate("() => [...document.querySelectorAll('#guardSteps li')].map(li => li.textContent)")
        why = p.inner_text('#guardWhy')
        check(f'get started {w}: guard not added: the reason and the 3 steps, no "Guard added"', p.locator('#guardDone').is_hidden() and len(steps) == 3 and 'Ouch: stop unsafe agent changes' in steps[1] and why.startswith('Ouch could not add the guard: Jira says other workflow updates are in progress') and 'Created PAY-1 to PAY-14.' == p.inner_text('#result'), (why, steps))
        bad = p.evaluate(A_OVER)
        check(f'get started guard steps no overflow @ {w}', not bad and not errs, (' | '.join(bad)[:300], errs))
        p.screenshot(path=f'{OUT}/getstarted_guardsteps_{w}.png', full_page=True)
        p.context.close()
    p, errs = newpage(b, w=640)
    p.goto(f'{GBASE}?case=exists'); p.wait_for_selector('#load'); p.click('#load'); p.wait_for_selector('#next:not([hidden])', timeout=3000); p.wait_for_timeout(100)
    check('get started: demo already there: "The guard is already on the PAY workflow."', p.inner_text('#guardDone') == 'The guard is already on the PAY workflow.' and p.locator('#guardHow').is_hidden(), p.inner_text('#guardDone'))
    p.context.close()
    p, errs = newpage(b, w=640)
    p.goto(f'{GBASE}?case=error'); p.wait_for_selector('#load'); p.click('#load'); p.wait_for_timeout(400)
    check('get started: a refusal shows the error and no next steps', 'Jira refused' in p.inner_text('#result') and p.locator('#next').is_hidden(), p.inner_text('#result'))
    p.context.close()
    b.close()

fails = [r for r in results if not r[1]]
print(f'\n{len(results) - len(fails)}/{len(results)} passed')
for f in fails: print('  FAIL', f[0], f[2][:200])
sys.exit(len(fails))
