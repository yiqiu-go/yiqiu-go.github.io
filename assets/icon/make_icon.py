"""弈秋 EchoGo icon: the whole icon is a speech bubble, and inside it is a piece of the board: a black stone,
a white stone and the vermilion point that the commentary suggests (the A mark of the app).
The bubble says someone is talking; what it holds says it is talking about the game. The colours are the
app's own: the board's kaya and its lines, the stones, the A mark's vermilion (src/app/style.css).

One SVG serves every size: under 25 px it drops the board lines, thickens the edge and enlarges the stones.

python make_icon.py  ->  yiqiu-icon.svg here and public/mark.svg
(then make_wordmark.py for the lockup, and node render.mjs for the PNGs and the app's icons).
"""
from pathlib import Path

OUT = Path(__file__).parent
PUBLIC = OUT.parent.parent / 'public'

WOOD_LINE = '#412714'              # --color-wood-line: the board lines and the bubble's edge
VERMILION = '#b63325'              # --color-best (the A mark)
KAYA = ('#d6ab6c', '#b9874e')      # the board as the app renders it (~#c19459), lighter at the top left

X0, Y0, X1, Y1, CORNER = 84, 72, 940, 812, 150    # the bubble's body; its tail hangs from the lower left
SPACING = 190
XS = [512 + (k - 1.5) * SPACING for k in range(4)]    # four lines each way, centred on the body
YS = [442 + (k - 1.5) * SPACING for k in range(4)]
STONE, MARK = 86, 50


def num(v: float) -> str:
    return f'{v:.1f}'.rstrip('0').rstrip('.')


def bubble() -> str:
    """Clockwise from the top left; the tail leaves the bottom edge and points down to the left."""
    r = CORNER
    return (f'M {X0 + r} {Y0} H {X1 - r} A {r} {r} 0 0 1 {X1} {Y0 + r} V {Y1 - r} A {r} {r} 0 0 1 {X1 - r} {Y1} '
            f'H 420 C 380 {Y1 + 60} 300 {Y1 + 124} 150 {Y1 + 154} C 214 {Y1 + 100} 246 {Y1 + 50} 250 {Y1} '
            f'H {X0 + r} A {r} {r} 0 0 1 {X0} {Y1 - r} V {Y0 + r} A {r} {r} 0 0 1 {X0 + r} {Y0} Z')


def icon(size=512) -> str:
    shape = bubble()
    lines = (''.join(f'<line x1="{num(x)}" y1="0" x2="{num(x)}" y2="1024"/>' for x in XS)
             + ''.join(f'<line x1="0" y1="{num(y)}" x2="1024" y2="{num(y)}"/>' for y in YS))
    r = CORNER
    body = f'<rect x="{X0}" y="{Y0}" width="{X1 - X0}" height="{Y1 - Y0}" rx="{r}"/>'
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="{size}" height="{size}">
<style>.stone {{ transform-box: fill-box; transform-origin: center }}
@media (max-width: 24px) {{ .lines {{ display: none }} .edge {{ stroke-width: 44 }} .stone {{ transform: scale(1.3) }} }}</style>
<defs>
<linearGradient id="kaya" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{KAYA[0]}"/><stop offset="1" stop-color="{KAYA[1]}"/></linearGradient>
<radialGradient id="black" cx="0.38" cy="0.34" r="0.72"><stop offset="0" stop-color="#4d4741"/><stop offset="0.55" stop-color="#1e1a17"/><stop offset="1" stop-color="#110e0c"/></radialGradient>
<radialGradient id="white" cx="0.38" cy="0.34" r="0.75"><stop offset="0" stop-color="#fbf8f1"/><stop offset="0.6" stop-color="#ece4d2"/><stop offset="1" stop-color="#d3c7ae"/></radialGradient>
<clipPath id="body">{body}</clipPath>
</defs>
<path d="{shape}" fill="url(#kaya)"/>
<g class="lines" clip-path="url(#body)" stroke="{WOOD_LINE}" stroke-opacity="0.85" stroke-width="13">{lines}</g>
<circle class="stone" cx="{num(XS[1])}" cy="{num(YS[1])}" r="{STONE}" fill="url(#black)"/>
<circle class="stone" cx="{num(XS[2])}" cy="{num(YS[2])}" r="{STONE}" fill="url(#white)"/>
<circle class="stone" cx="{num(XS[2])}" cy="{num(YS[1])}" r="{MARK}" fill="{VERMILION}"/>
<path class="edge" d="{shape}" fill="none" stroke="{WOOD_LINE}" stroke-width="26" stroke-linejoin="round"/>
</svg>
'''


if __name__ == '__main__':
    for target in (OUT / 'yiqiu-icon.svg', PUBLIC / 'mark.svg'):
        target.write_text(icon(), encoding='utf-8')
        print('wrote', target)
