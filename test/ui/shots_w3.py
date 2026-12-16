"""Before/after screenshots for the wave-3 UI clean-up (docs/research/ui-slop-audit.md).

Usage: python test/ui/shots_w3.py before|after
Needs the harness served on OUCH_UI_URL (default http://127.0.0.1:5191/index.html). Writes test/ui/out/<tag>_*_w3.png.
"""
import os, sys
from playwright.sync_api import sync_playwright

TAG = sys.argv[1] if len(sys.argv) > 1 else 'after'
BASE = os.environ.get('OUCH_UI_URL', 'http://127.0.0.1:5191/index.html')
ROOT = BASE.rsplit('/', 1)[0]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out')
os.makedirs(OUT, exist_ok=True)
saved = []


def shot(p, name):
    path = os.path.join(OUT, f'{TAG}_{name}_w3.png')
    p.screenshot(path=path, full_page=True)
    saved.append(path)


def agent(p):
    p.evaluate("() => { document.getElementById('details').open = true; }")
    p.click('#agent')
    p.wait_for_function("() => document.querySelector('#verdict').className.includes('stop')", timeout=5000)
    p.evaluate("() => { document.getElementById('details').open = false; }")


with sync_playwright() as pw:
    b = pw.chromium.launch(headless=True, args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    for w in (340, 700):
        for name, case in (('person', 'demo'), ('agentstop', 'demo'), ('approved', 'demo'), ('empty', 'zero')):
            ctx = b.new_context(viewport={'width': w, 'height': 900}, reduced_motion='reduce')
            p = ctx.new_page()
            p.goto(f'{BASE}?case={case}'); p.wait_for_selector('#verdict .vt', timeout=10000); p.wait_for_timeout(800)
            if name in ('agentstop', 'approved'):
                agent(p); p.wait_for_timeout(1200)
            if name == 'approved':
                p.click('#approve'); p.wait_for_function("() => document.getElementById('actmsg').textContent.startsWith('Approved')", timeout=3000); p.wait_for_timeout(1200)
            shot(p, f'panel_{name}_{w}')
            ctx.close()
    ctx = b.new_context(viewport={'width': 1000, 'height': 900})
    p = ctx.new_page(); p.goto(f'{ROOT}/activity.html'); p.wait_for_selector('#rows tr', timeout=10000); p.wait_for_timeout(500)
    shot(p, 'activity_1000'); ctx.close()
    ctx = b.new_context(viewport={'width': 640, 'height': 900})
    p = ctx.new_page(); p.goto(f'{ROOT}/admin.html'); p.wait_for_selector('#load'); p.wait_for_timeout(200)
    shot(p, 'getstarted_640')
    p.click('#load'); p.wait_for_selector('#next:not([hidden])', timeout=3000); p.wait_for_timeout(200)
    shot(p, 'getstarted_loaded_640'); ctx.close()
    b.close()
print('\n'.join(saved))
