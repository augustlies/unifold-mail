#!/usr/bin/env python3
"""Unifold desktop web UI — design-web v2 (F1 logo, provider logos, 墨蓝 palette), 1440×900.

Writes each page's HTML next to this file (they link shared.css and ../favicon.svg),
screenshots them with headless Chrome into the parent folder, then builds overview.png.

Needs: google-chrome, Pillow, fonts Geist + Noto Sans CJK SC + Noto Serif CJK SC installed
on the rendering machine. No font files are bundled; CSS only names them in its font stacks.
Run:  python3 build_web.py   (env CHROME=… another Chrome; env GEIST_DIR=… a folder with
      geist-latin.woff2 / geist-latin-ext.woff2, injected only into the throwaway render copy)
"""
from __future__ import annotations

import os
import subprocess
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from web_pages import page_approval, page_compose, page_confirm, page_reading, page_rescue
from web_pages_more import page_accounts, page_files, page_search, page_settings

HTML_DIR = Path(__file__).resolve().parent
OUT = HTML_DIR.parent
CHROME = os.environ.get("CHROME", "google-chrome")
GEIST_DIR = os.environ.get("GEIST_DIR", "")
LATIN = ("U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,"
         "U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD")


def render_fonts() -> str:
    """Render-only @font-face for Geist (not written into the committed HTML)."""
    if not GEIST_DIR:
        return ""
    d = Path(GEIST_DIR)
    face = "@font-face{{font-family:Geist;src:url('file://{}') format('woff2');font-weight:100 900;{}}}"
    return "<style>" + face.format(d / "geist-latin-ext.woff2", "unicode-range:U+0100-024F;") + \
        face.format(d / "geist-latin.woff2", f"unicode-range:{LATIN};") + "</style>"
CJK_SANS_R = "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"
CJK_SERIF_B = "/usr/share/fonts/opentype/noto/NotoSerifCJK-Bold.ttc"


def chrome_shot(html_path: Path, png_path: Path, w=1440, h=900, dsf=2) -> None:
    tmp = html_path.with_name(f".render-{html_path.name}")
    tmp.write_text(html_path.read_text(encoding="utf-8").replace("</head>", render_fonts() + "</head>", 1),
                   encoding="utf-8")
    cmd = [
        CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars",
        "--no-sandbox", f"--force-device-scale-factor={dsf}",
        "--default-background-color=00000000", "--virtual-time-budget=4000",
        f"--window-size={w},{h}", f"--screenshot={png_path}", f"file://{tmp}",
    ]
    r = subprocess.run(cmd, capture_output=True, text=True)
    tmp.unlink(missing_ok=True)
    if r.returncode != 0 or not png_path.exists():
        raise RuntimeError(f"chrome failed {png_path}: {r.stderr[-400:]}")
    print("shot", png_path.name, png_path.stat().st_size)


def _font(path, size, index=2):
    try:
        return ImageFont.truetype(path, size, index=index)
    except Exception:
        return ImageFont.load_default()


def overview(pairs: list[tuple[str, Path]]) -> None:
    """Contact sheet of desktop pages."""
    thumb_w, thumb_h = 400, 250
    gap_x, gap_y = 28, 52
    pad = 48
    cols = 5
    rows = (len(pairs) + cols - 1) // cols
    W = pad * 2 + cols * thumb_w + (cols - 1) * gap_x
    H = pad + 72 + rows * (thumb_h + gap_y) + pad
    bg, ink, muted = (246, 244, 240), (26, 24, 22), (92, 88, 84)
    canvas = Image.new("RGB", (W, H), bg)
    draw = ImageDraw.Draw(canvas)
    font_title = _font(CJK_SERIF_B, 28)
    font_sub = _font(CJK_SANS_R, 14)
    font_cap = _font(CJK_SANS_R, 14)
    draw.text((pad, pad), "归一  ·  网页版界面", font=font_title, fill=ink)
    draw.text((pad, pad + 40), "1440 × 900   ·   示例数据   ·   v2（F1）", font=font_sub, fill=muted)
    y0 = pad + 72
    for i, (label, path) in enumerate(pairs):
        r, c = divmod(i, cols)
        x = pad + c * (thumb_w + gap_x)
        y = y0 + r * (thumb_h + gap_y)
        im = Image.open(path).convert("RGB").resize((thumb_w, thumb_h), Image.Resampling.LANCZOS)
        canvas.paste(im, (x, y))
        draw.rectangle([x, y, x + thumb_w - 1, y + thumb_h - 1], outline=(232, 228, 222))
        draw.text((x, y + thumb_h + 10), label, font=font_cap, fill=ink)
    out = OUT / "overview.png"
    canvas.save(out, optimize=True)
    print("overview", out, out.stat().st_size, canvas.size)


PAGES = [
    ("reading-desktop", lambda: page_reading("light"), True),
    ("reading-desktop-dark", lambda: page_reading("dark"), True),
    ("inbox-desktop", lambda: page_reading("light"), False),
    ("inbox-desktop-dark", lambda: page_reading("dark"), False),
    ("compose-desktop", lambda: page_compose("light"), True),
    ("approval-desktop", lambda: page_approval("light"), True),
    ("confirm-desktop", lambda: page_confirm("light"), True),
    ("rescue-desktop", lambda: page_rescue("light"), True),
    ("accounts-desktop", lambda: page_accounts("light"), True),
    ("attachments-desktop", lambda: page_files("light"), True),
    ("settings-desktop", lambda: page_settings("light"), True),
    ("search-desktop", lambda: page_search("light"), True),
]

LABELS = [
    ("收件箱 / 阅读", "reading-desktop"), ("收件箱 · 暗色", "reading-desktop-dark"),
    ("写邮件", "compose-desktop"), ("待审批", "approval-desktop"), ("待确认", "confirm-desktop"),
    ("救援", "rescue-desktop"), ("邮箱账户", "accounts-desktop"), ("附件管理", "attachments-desktop"),
    ("设置 · AI / MCP", "settings-desktop"), ("搜索结果", "search-desktop"),
]


def main():
    pngs = {}
    for name, build, shoot in PAGES:
        hp = HTML_DIR / f"{name}.html"
        hp.write_text(build(), encoding="utf-8")
        if shoot:  # inbox-* are the same view as reading-*; HTML only
            pp = OUT / f"{name}.png"
            chrome_shot(hp, pp)
            pngs[name] = pp
    overview([(label, pngs[key]) for label, key in LABELS])
    print("DONE")


if __name__ == "__main__":
    main()
