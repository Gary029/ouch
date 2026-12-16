import math, sys, pathlib
OUT = pathlib.Path(sys.argv[1])
# ---- mark geometry, 24 grid ----
C=12.0; R=7.4; SW=3.2; DOT=2.8; NODE=3.8; CLR=1.4; ANG=45
def f(v): return ('%.2f'%v).rstrip('0').rstrip('.')
def mark_parts(cx=C, cy=C, s=1.0):
    r=R*s; sw=SW*s; nr=NODE*s; dr=DOT*s
    nx=cx+r*math.cos(math.radians(ANG)); ny=cy-r*math.sin(math.radians(ANG))
    half=2*math.degrees(math.asin(((NODE+CLR+SW/2*0.35)*s)/(2*r)))
    a1=math.radians(ANG-half); a2=math.radians(ANG+half)
    p1=(cx+r*math.cos(a1), cy-r*math.sin(a1)); p2=(cx+r*math.cos(a2), cy-r*math.sin(a2))
    ring=f'M{f(p1[0])} {f(p1[1])}A{f(r)} {f(r)} 0 1 1 {f(p2[0])} {f(p2[1])}'
    return ring, sw, (cx,cy,dr), (nx,ny,nr)
def mark_svg_body(ink, red, cx=C, cy=C, s=1.0):
    ring, sw, d, n = mark_parts(cx,cy,s)
    return (f'<path d="{ring}" fill="none" stroke="{ink}" stroke-width="{f(sw)}"/>'
            f'<circle cx="{f(d[0])}" cy="{f(d[1])}" r="{f(d[2])}" fill="{ink}"/>'
            f'<circle cx="{f(n[0])}" cy="{f(n[1])}" r="{f(n[2])}" fill="{red}"/>')
def mark_svg(ink, red, title='Ouch'):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" role="img" aria-label="{title}">'
            f'<title>{title}</title>{mark_svg_body(ink, red)}</svg>\n')
# ---- wordmark: geometric monoline, cap 100, x-height 72, stroke 18 ----
S=18; RB=27; BY=64  # bowl radius (centerline), bowl centre y
def word_paths(x0):
    # O is the mark scaled so outer radius = 50 (cap height 100, centre y 50)
    s=50/(R+SW/2); oc=x0+50
    obody=('O', oc, s)
    ul=x0+100+22+S/2; ur=ul+2*RB
    u=f'M{f(ul)} 28V{BY}A{RB} {RB} 0 0 0 {f(ur)} {BY}M{f(ur)} 28V100'
    ccx=ur+S/2+22+RB+9
    k=RB*math.cos(math.radians(42)); kk=RB*math.sin(math.radians(42))
    c=f'M{f(ccx+k)} {f(BY-kk)}A{RB} {RB} 0 1 0 {f(ccx+k)} {f(BY+kk)}'
    hl=ccx+RB*0.74+S/2+20; hr=hl+2*RB
    h=f'M{f(hl)} 0V100M{f(hl)} {BY}A{RB} {RB} 0 0 1 {f(hr)} {BY}V100'
    return obody, u+c+h, hr+S/2
def lockup_svg(ink, red, pad=0):
    (_, oc, s), letters, right = word_paths(0)
    # mark drawn in 24-grid, transformed so its centre lands at (oc,50)
    body=mark_svg_body(ink, red)
    W=right
    # node pokes beyond O radius at upper right; compute top
    vb=f'{-pad} {f(-pad-2)} {f(W+2*pad)} {f(104+2*pad)}'
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}" role="img" aria-label="Ouch">'
            f'<title>Ouch</title>'
            f'<g transform="translate({f(oc-12*s)} {f(50-12*s)}) scale({f(s)})">{body}</g>'
            f'<path d="{letters}" fill="none" stroke="{ink}" stroke-width="{S}"/></svg>\n')
LIGHT=('#22272B','#C9372C'); DARK=('#DEE4EA','#F15B50'); MID=('#738496','#E2483D')
(OUT/'icon.svg').write_text(mark_svg(*MID))
(OUT/'logo-mark.svg').write_text(mark_svg(*LIGHT))
(OUT/'logo-mark-dark.svg').write_text(mark_svg(*DARK))
(OUT/'logo.svg').write_text(lockup_svg(*LIGHT))
(OUT/'logo-dark.svg').write_text(lockup_svg(*DARK))
print((OUT/'logo.svg').read_text())
