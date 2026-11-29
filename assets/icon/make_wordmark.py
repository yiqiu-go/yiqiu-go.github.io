"""Turn the name 弈秋 and the quote from Mencius into vector paths (华文行楷 outlines).

Only the shapes are kept, never the font file, so the app ships no font and looks the same
on every machine. Needs fontTools 4.38+ (SVGPathPen's ntos) and the font installed locally.

python make_wordmark.py  ->  writes yiqiu-wordmark-*.svg / yiqiu-quote-*.svg next to this file.
"""
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen

OUT = Path(__file__).parent
FONT = TTFont(r'C:\Windows\Fonts\STXINGKA.TTF')
CMAP = FONT.getBestCmap()
GLYPHS = FONT.getGlyphSet()
UPM = FONT['head'].unitsPerEm


def text_path(text: str, size: float, tracking: float = 0.0):
    """SVG path data for `text` at `size` px, baseline at y = 0, plus its bounds."""
    scale = size / UPM
    pen = SVGPathPen(GLYPHS, ntos=lambda v: ('%.1f' % v).rstrip('0').rstrip('.'))
    bounds = BoundsPen(GLYPHS)
    x = 0.0
    for ch in text:
        name = CMAP[ord(ch)]
        glyph = GLYPHS[name]
        # Font units are y-up; SVG is y-down.
        t = (scale, 0, 0, -scale, x, 0)
        glyph.draw(TransformPen(pen, t))
        glyph.draw(TransformPen(bounds, t))
        x += glyph.width * scale + tracking
    return pen.getCommands(), bounds.bounds


def standalone(text: str, size: float, color: str, tracking: float = 0.0, pad: float = 4.0) -> str:
    d, (x0, y0, x1, y1) = text_path(text, size, tracking)
    w, h = x1 - x0 + 2 * pad, y1 - y0 + 2 * pad
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x0 - pad:.1f} {y0 - pad:.1f} {w:.1f} {h:.1f}" '
            f'width="{w:.0f}" height="{h:.0f}"><path d="{d}" fill="{color}"/></svg>\n')


INK_LIGHT, INK_DARK, VERMILION = '#e8e4dc', '#2b2a33', '#c9493a'
QUOTE = ['“使弈秋诲二人弈，', '其一人专心致志，惟弈秋之为听。”']


def lines_path(lines: list[str], size: float, tracking: float, leading: float, align: str):
    """Several lines of text as one path (first baseline at y = 0); align 'left' or 'center'."""
    parts = [text_path(t, size, tracking) for t in lines]
    width = max(b[2] - b[0] for _, b in parts)
    out, y0, y1 = [], None, None
    for k, (d, (bx0, by0, bx1, by1)) in enumerate(parts):
        dx = (width - (bx1 - bx0)) / 2 - bx0 if align == 'center' else -bx0
        dy = k * size * leading
        out.append(f'<path transform="translate({dx:.1f} {dy:.1f})" d="{d}"/>')
        y0 = by0 + dy if y0 is None else min(y0, by0 + dy)
        y1 = by1 + dy if y1 is None else max(y1, by1 + dy)
    return ''.join(out), (0.0, y0, width, y1)


def standalone_lines(lines: list[str], size: float, color: str, tracking: float = 0.0, pad: float = 4.0) -> str:
    body, (x0, y0, x1, y1) = lines_path(lines, size, tracking, 1.45, 'center')
    w, h = x1 - x0 + 2 * pad, y1 - y0 + 2 * pad
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x0 - pad:.1f} {y0 - pad:.1f} {w:.1f} {h:.1f}" '
            f'width="{w:.0f}" height="{h:.0f}"><g fill="{color}">{body}</g></svg>\n')

FILES = {
    'wordmark-light': standalone('弈秋', 200, INK_LIGHT, tracking=12),   # on the dark app UI
    'wordmark-dark': standalone('弈秋', 200, INK_DARK, tracking=12),     # on light backgrounds
    'quote': standalone_lines(QUOTE, 80, VERMILION, tracking=4),
}

def lockup() -> str:
    """Icon + 弈秋 + EchoGo + the quote (two lines), for the README (light background)."""
    icon = (OUT / 'yiqiu-icon.svg').read_text(encoding='utf-8')
    inner = icon[icon.index('<defs>'):icon.rindex('</svg>')]
    name, _ = text_path('弈秋', 190, tracking=10)
    quote, _ = lines_path(QUOTE, 34, 2, 1.5, 'left')
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1240 512" width="1240" height="512">'
        f'<svg x="0" y="0" width="512" height="512" viewBox="0 0 1024 1024">{inner}</svg>'
        f'<path transform="translate(588 250)" d="{name}" fill="{INK_DARK}"/>'
        '<text x="600" y="330" font-family="Georgia, serif" font-size="58" letter-spacing="6" fill="#7c7972">EchoGo</text>'
        f'<g transform="translate(596 410)" fill="{VERMILION}">{quote}</g>'
        '</svg>\n'
    )


FILES['lockup'] = None   # built after the icon exists

if __name__ == '__main__':
    for name, text in FILES.items():
        text = text if text is not None else lockup()
        (OUT / f'yiqiu-{name}.svg').write_text(text, encoding='utf-8')
        print('wrote', OUT / f'yiqiu-{name}.svg')
