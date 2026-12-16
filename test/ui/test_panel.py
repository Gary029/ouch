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
COPY_BAD = re.compile(r'\(s\)|undefined|null|NaN|No AI decides|(?<![\d,])0 [a-z]')


def newpage(b, w=560, h=900, reduced=False, dark=False):
    ctx = b.new_context(viewport={'width': w, 'height': h}, reduced_motion='reduce' if reduced else 'no-preference', color_scheme='dark' if dark else 'light')
    p = ctx.new_page(); errs = []
    p.on('console', lambda m: m.type in ('error', 'warning') and errs.append(m.type + ': ' + m.text))
    p.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    return p, errs


def verdict_text(p): return p.locator('#verdict').inner_text()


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
    vt = verdict_text(p); check('human default: warn, 43', 'Check before you ship' in vt and 'Risk 43/100' in vt, str(vt.splitlines()[0:2]))
    check('no stamp on human/warn', p.locator('.stamp').count() == 0)
    check('copy: no (s), undefined, zero counts or AI disclaimer (human)', not COPY_BAD.search(vt + p.inner_text('#foot')), vt[:300])
    gap = p.evaluate("() => document.getElementById('foot').getBoundingClientRect().top - document.getElementById('stage').getBoundingClientRect().bottom")
    check('no empty gap under the 3D stage', gap < 30, f'gap={gap}')
    check('stage background follows --ds-surface-sunken (light)', close(canvas_corner(p), (247, 248, 249)), str(canvas_corner(p)))
    p.screenshot(path=f'{OUT}/01_human_warn_560.png', full_page=True)
    p.click('#agent'); p.wait_for_function("() => document.querySelector('#verdict').className.includes('stop')", timeout=5000)
    vt = verdict_text(p); check('agent: stop, 55', 'Stopped' in vt and 'Risk 55/100' in vt, str(vt.splitlines()[0:2]))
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
    p.click('#replay'); p.wait_for_timeout(80)
    gone = p.locator('.stamp').count() == 0
    p.wait_for_timeout(4000); back = p.locator('.stamp').count() == 1
    check('replay restarts wave (stamp cleared then returns)', gone and back, f'cleared={gone} returned={back}')
    p.screenshot(path=f'{OUT}/03_agent_after_replay_560.png', full_page=True)
    p.click('#human'); p.wait_for_function("() => document.querySelector('#verdict').className.includes('warn')"); p.wait_for_timeout(3500)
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
    for _ in range(4):
        p.keyboard.press('Tab'); order.append(p.evaluate('document.activeElement.id || document.activeElement.tagName'))
    check('Tab reaches human, agent, replay', order[:3] == ['human', 'agent', 'replay'], str(order))
    p.focus('#agent'); p.keyboard.press('Enter'); p.wait_for_function("() => document.querySelector('#verdict').className.includes('stop')", timeout=5000)
    check('Enter on agent toggles', True)
    focus = p.evaluate("() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle + ' ' + s.outlineColor; }")
    check('focus ring uses the focused border token', focus == 'solid rgb(56, 139, 255)', focus)
    pressed = p.evaluate("() => { const s = getComputedStyle(document.getElementById('agent')); return s.backgroundColor + ' / ' + s.color; }")
    check('pressed toggle uses the selected tokens', pressed == 'rgb(233, 242, 255) / rgb(12, 102, 228)', pressed)
    p.focus('#replay'); p.screenshot(path=f'{OUT}/04_replay_focus_ring.png', clip={'x': 0, 'y': 0, 'width': 560, 'height': 700})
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
    p.context.close()

    # --- widths, 3D ---
    for w in (400, 560, 720):
        for case in ('demo', 'worst', 'eighty'):
            p, errs = newpage(b, w=w)
            p.goto(f'{BASE}?case={case}'); p.wait_for_selector('#verdict .vt', timeout=10000)
            p.click('#agent'); p.wait_for_timeout(4500)
            bad = p.evaluate(OVERFLOW_JS) + p.evaluate(LBL_OVER)
            check(f'no overflow @ {w}px case={case}', not bad, ' | '.join(bad)[:600])
            if case == 'demo':
                coll = p.evaluate(LBL_COLLIDE); check(f'3D labels do not overlap @ {w}px', not coll, ' | '.join(coll))
            if case == 'eighty':
                lis = p.locator('#verdict li').count(); more = p.locator('#verdict button', has_text=re.compile(r'Show 7 more'))
                check(f'long reason list capped at 5 with "Show 7 more" @ {w}', lis == 5 and more.count() == 1, f'li={lis}')
                vt = verdict_text(p)
                check(f'big counts formatted, zero counts hidden @ {w}', '12,840' in vt and '0 incident' not in vt, vt.splitlines()[1] if len(vt.splitlines()) > 1 else vt)
                if more.count():
                    more.click(); check(f'"Show more" reveals all reasons @ {w}', p.locator('#verdict li').count() == 12)
            p.screenshot(path=f'{OUT}/w{w}_{case}.png', full_page=True)
            if errs: check(f'console clean @ {w} {case}', False, '; '.join(errs)[:300])
            p.context.close()

    # --- 2D fallback ---
    for w in (400, 560, 720):
        for case in ('demo', 'worst', 'eighty'):
            p, errs = newpage(b, w=w)
            p.goto(f'{BASE}?nogl=1&case={case}'); p.wait_for_selector('#verdict .vt', timeout=10000)
            if case == 'demo' and w == 400:
                check('2D fallback: stage hidden, svg shown', p.evaluate("() => document.getElementById('stage').hidden && !document.getElementById('g').hasAttribute('hidden') && document.querySelectorAll('#g .n').length > 0"))
                ep = p.evaluate("""() => { const s = document.getElementById('g'); const vb = s.viewBox.baseVal; const c = s.querySelector('.n[data-id="pay301"] circle');
                  return [Math.round(+c.getAttribute('cx') - vb.width / 2), Math.round(+c.getAttribute('cy') - vb.height / 2)]; }""")
                check('2D fallback: epicentre at the centre', ep == [0, 0], str(ep))
            p.click('#agent'); p.wait_for_timeout(3000)
            if case == 'demo' and w == 400:
                check('2D fallback: agent verdict stop', 'Stopped' in verdict_text(p))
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
            if case == 'warnbreach': p.click('#agent')
            p.wait_for_timeout(4000)
            tag = '2D' if gl else '3D'
            stamp = p.locator('.stamp').count(); vt = verdict_text(p)
            cls = p.get_attribute('#verdict', 'class')
            if case == 'warnbreach': check(f'{tag} stamp only when verdict=stop (warn+breach)', stamp == 0, f'verdict={cls} stamp={stamp}')
            if case == 'stopnobreach': check(f'{tag} stamp shown when verdict=stop without breach', stamp == 1, f'verdict={cls} stamp={stamp}')
            if case == 'missing': check(f'{tag} missing fields render without crash', not errs and 'could not' not in vt and 'undefined' not in vt, '; '.join(errs)[:300] + ' | ' + vt[:200])
            if case == 'zero': check(f'{tag} 0 hits: no crash, sensible copy', not errs and not COPY_BAD.search(vt) and 'Safe to go' in vt, vt.replace('\n', ' / ')[:200] + ' ' + '; '.join(errs)[:200])
            if case == 'unknown': check(f'{tag} unknown verdict: no "undefined" title', 'undefined' not in vt and vt.strip() != '', vt[:120])
            if case == 'error':
                hid = p.evaluate("() => document.getElementById('stage').hidden && document.getElementById('g').hasAttribute('hidden') && document.getElementById('replay').hidden")
                check(f'{tag} error state: stage, svg and replay hidden', hid)
                check(f'{tag} error state: message shown once, not doubled', vt.strip() == 'Ouch cannot open PAYMENTS-301: it does not exist or you cannot see it', vt[:200])
            if case == 'zero' and not gl:
                lit = p.evaluate("() => document.getElementById('stage').dataset.lit")
                check('3D zero hits: only the epicentre lights', lit == '1', f'lit={lit}')
            p.screenshot(path=f'{OUT}/edge_{case}{"_2d" if gl else ""}.png', full_page=True)
            p.context.close()

    # --- dark theme ---
    p, errs = newpage(b, w=560, dark=True)
    p.goto(f'{BASE}?theme=dark'); p.wait_for_selector('#verdict .vt'); p.wait_for_timeout(300)
    check('stage background follows --ds-surface-sunken (dark)', close(canvas_corner(p), (22, 26, 29)), str(canvas_corner(p)))
    p.screenshot(path=f'{OUT}/01_human_warn_560_dark.png', full_page=True)
    p.click('#agent'); p.wait_for_timeout(4500)
    check('dark: stamp on stop', p.locator('.stamp').count() == 1)
    check('dark: decision label readable', p.evaluate(DECISION_READABLE) == '', p.evaluate(DECISION_READABLE))
    check('dark: console clean', not errs, '; '.join(errs)[:300])
    p.screenshot(path=f'{OUT}/02_agent_stop_560_dark.png', full_page=True); p.context.close()
    p, errs = newpage(b, w=560, dark=True)
    p.goto(f'{BASE}?theme=dark&nogl=1'); p.wait_for_selector('#verdict .vt'); p.click('#agent'); p.wait_for_timeout(3000)
    p.screenshot(path=f'{OUT}/dark_2d_agent_560.png', full_page=True); p.context.close()

    # --- mid-wave frames (the wow moment) ---
    for dark in (False, True):
        p, errs = newpage(b, w=560, dark=dark)
        p.goto(f'{BASE}{"?theme=dark" if dark else ""}'); p.wait_for_selector('#verdict .vt'); p.wait_for_timeout(500)
        p.click('#agent'); p.wait_for_timeout(1200)
        p.screenshot(path=f'{OUT}/05_agent_midwave_560{"_dark" if dark else ""}.png', full_page=True); p.context.close()

    # --- reduced motion ---
    p, errs = newpage(b, w=560, reduced=True)
    p.goto(BASE); p.wait_for_selector('#verdict .vt'); p.wait_for_timeout(800)
    want = p.evaluate("() => window.__ouchLast.graph.nodes.filter(n => n.hops != null || n.id === window.__ouchLast.issueKey).length")
    lit = p.evaluate("() => +document.getElementById('stage').dataset.lit")
    check('reduced motion: only reached nodes light', lit == want, f'lit={lit} reached={want}')
    p.click('#agent'); p.wait_for_timeout(1500)
    c = p.locator('#gl canvas')
    h1 = hashlib.md5(c.screenshot()).hexdigest(); p.wait_for_timeout(170); h2 = hashlib.md5(c.screenshot()).hexdigest()
    check('reduced motion: 3D canvas static once settled', h1 == h2, 'canvas keeps changing (fence pulse / pop)' if h1 != h2 else '')
    check('reduced motion: stamp has no animation', p.evaluate("() => { const s=document.querySelector('.stamp'); return !!s && getComputedStyle(s).animationName === 'none'; }"))
    p.screenshot(path=f'{OUT}/reduced_agent_560.png', full_page=True)
    p.click('#human'); p.wait_for_timeout(1500); p.screenshot(path=f'{OUT}/reduced_human_560.png', full_page=True)
    p.context.close()
    p, errs = newpage(b, w=560)
    p.goto(BASE); p.wait_for_selector('#verdict .vt'); p.wait_for_timeout(5000); p.screenshot(path=f'{OUT}/motion_human_settled_560.png', full_page=True)
    p.context.close()
    b.close()

fails = [r for r in results if not r[1]]
print(f'\n{len(results) - len(fails)}/{len(results)} passed')
for f in fails: print('  FAIL', f[0], f[2][:200])
sys.exit(len(fails))
