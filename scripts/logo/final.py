import pathlib
from playwright.sync_api import sync_playwright
D=pathlib.Path('.').resolve()
def svg(n,**a):
    s=(D/n).read_text(); attrs=' '.join(f'{k}="{v}"' for k,v in a.items())
    return s.replace('<svg ',f'<svg {attrs} ',1)
pages={
 'logo-mark-512.png':(512,512,'transparent',f'{svg("logo-mark.svg",width=512,height=512)}',True),
 'devpost-thumbnail.png':(1200,800,'#1d2125',f'<div style="display:grid;place-items:center;height:100%">{svg("logo-dark.svg",width=720)}</div>',False),
 'banner.png':(1280,640,'#ffffff',f'<div style="display:flex;flex-direction:column;justify-content:center;align-items:center;height:100%;gap:48px">{svg("logo.svg",width=560)}<div style="font:500 40px/1.2 \'Segoe UI\',sans-serif;color:#44546F;letter-spacing:-.01em">See what a change will hit before it ships.</div></div>',False),
}
with sync_playwright() as p:
    b=p.chromium.launch()
    for name,(w,h,bg,body,transp) in pages.items():
        pg=b.new_page(viewport={'width':w,'height':h},device_scale_factor=1)
        pg.set_content(f'<html><body style="margin:0;width:{w}px;height:{h}px;background:{bg};overflow:hidden">{body}</body></html>')
        pg.screenshot(path=str(D/name),omit_background=transp); pg.close()
    b.close()
