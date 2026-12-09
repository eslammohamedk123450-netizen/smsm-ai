#!/usr/bin/env python3
"""Runs INSIDE the Daytona sandbox (snapshot suly-montage-v1: ffmpeg + Pillow/raqm + Tajawal).
Reads spec.json from its own directory, writes out.mp4 next to it.

spec = {
  "title":    "Arabic headline over the opening shots" | "",
  "subtitle": "one line under the headline" | "",
  "brand":    "end-card wordmark" | "",
  "cta":      "end-card button label" | "",
  "timeline": [{"type": "video"|"image", "file": "f0.mp4", "seconds": 6, "caption": "Arabic line"}, ...],
  "audio": "f6.m4a" | null,
  "transition": "fade"|"slideleft"|"slideright"|"wipeleft"|"dissolve",
  "transition_seconds": 0.6
}

The renderer is deliberately split into small ffmpeg passes (normalise each shot, join with cross
fades, draw the type, mux the music). Every pass is plain ffmpeg so a failure names the pass that
broke, and the output keeps the exact duration the customer was quoted for: the end card is drawn
over the tail of the last shot instead of adding seconds nobody paid for.
"""
import json
import math
import os
import shutil
import subprocess
import sys

from PIL import Image, ImageDraw, ImageFilter, ImageFont

WORK = os.path.dirname(os.path.abspath(__file__))
SPEC = os.path.join(WORK, "spec.json")
OUT = os.path.join(WORK, "out.mp4")
TMP = os.path.join(WORK, "build")

W, H, FPS = 1920, 1080, 30
MAX_TOTAL = 60.0
# A single clip keeps its title for the opening only: it fades out at this time (about 4.5 s gone).
TITLE_HOLD_SINGLE = 3.8
TRANSITIONS = {"fade", "slideleft", "slideright", "wipeleft", "dissolve"}

CREAM = (246, 238, 227)
ACCENT = (214, 160, 96)
INK = (16, 14, 12)

FONT_DIRS = [
    "/usr/share/fonts/truetype/suly",
    os.path.join(WORK, "fonts"),
    "/usr/share/fonts/truetype/noto",
    "/usr/share/fonts/truetype/dejavu",
]
FONT_FILES = {
    "bold": ["Tajawal-Bold.ttf", "NotoSansArabic-Bold.ttf", "NotoNaskhArabic-Bold.ttf", "DejaVuSans-Bold.ttf"],
    "medium": ["Tajawal-Medium.ttf", "Tajawal-Bold.ttf", "NotoSansArabic-Bold.ttf", "DejaVuSans-Bold.ttf"],
    "regular": ["Tajawal-Regular.ttf", "Tajawal-Bold.ttf", "NotoSansArabic-Regular.ttf", "DejaVuSans.ttf"],
}


def fail(msg):
    print("RENDER_ERROR " + msg, file=sys.stderr)
    sys.exit(2)


def run(cmd, what):
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=900)
    if r.returncode != 0:
        fail(what + " " + (r.stderr or "")[-500:])


_font_cache = {}


def font(weight, size):
    key = (weight, size)
    if key in _font_cache:
        return _font_cache[key]
    for d in FONT_DIRS:
        for name in FONT_FILES.get(weight, FONT_FILES["bold"]):
            p = os.path.join(d, name)
            if os.path.exists(p):
                try:
                    f = ImageFont.truetype(p, size, layout_engine=ImageFont.Layout.RAQM)
                except Exception:
                    continue
                _font_cache[key] = f
                return f
    fail("no_font")


def ink(fnt, text):
    """Ink box of a shaped Arabic run (raqm), independent of the drawing origin."""
    return fnt.getbbox(text, direction="rtl", language="ar")


def ease_out(k):
    k = max(0.0, min(1.0, k))
    return 1.0 - (1.0 - k) ** 3


def word_bitmap(word, fnt, fill, pad=22, blur=13, shadow_alpha=170, shadow_dy=8):
    """One shaped word on its own RGBA tile, with a soft drop shadow so it stays readable on any shot."""
    b = ink(fnt, word)
    w, h = max(1, b[2] - b[0]), max(1, b[3] - b[1])
    tile = Image.new("RGBA", (w + 2 * pad, h + 2 * pad), (0, 0, 0, 0))
    ImageDraw.Draw(tile).text((pad - b[0], pad - b[1]), word, font=fnt, fill=fill + (255,), direction="rtl", language="ar")
    alpha = tile.split()[3]
    shadow = Image.new("RGBA", tile.size, (0, 0, 0, 0))
    shadow.putalpha(alpha.point(lambda v: int(v * shadow_alpha / 255)))
    shadow = shadow.filter(ImageFilter.GaussianBlur(blur))
    out = Image.new("RGBA", tile.size, (0, 0, 0, 0))
    out.alpha_composite(shadow, (0, shadow_dy))
    out.alpha_composite(tile)
    return out


def alpha_scale(tile, k):
    if k >= 0.999:
        return tile
    out = tile.copy()
    out.putalpha(tile.split()[3].point(lambda v: int(v * k)))
    return out


# ----------------------------------------------------------------------------- music


def audio_beats(path):
    """Tempo and beat times of the customer's music, so the cuts can land on the beat.

    Pure stdlib on purpose: the sandbox has no numpy. Onset strength is the positive difference of a
    10 ms RMS envelope, tempo comes from its autocorrelation between 60 and 180 bpm, and the phase is
    the offset whose beat grid catches the most onset energy.
    """
    import array
    import wave

    wav = os.path.join(TMP, "audio.wav")
    run(["ffmpeg", "-y", "-v", "error", "-i", path, "-ac", "1", "-ar", "22050", "-c:a", "pcm_s16le", wav], "audio_failed")
    w = wave.open(wav)
    sr = w.getframerate()
    raw = array.array("h")
    raw.frombytes(w.readframes(w.getnframes()))
    hop = int(sr * 0.01)
    env = []
    for i in range(0, len(raw) - hop, hop):
        acc = 0
        for j in range(i, i + hop, 4):
            v = raw[j]
            acc += v * v
        env.append(math.sqrt(acc / (hop / 4.0)))
    onset = [0.0]
    for i in range(1, len(env)):
        onset.append(max(0.0, env[i] - env[i - 1]))
    sm = [sum(onset[max(0, i - 2):i + 3]) / 5.0 for i in range(len(onset))]
    if not sm:
        return None
    best_bpm, best_score = 0, -1.0
    for bpm in range(60, 181):
        lag = int(round(60.0 / bpm / 0.01))
        if lag >= len(sm) - 10:
            continue
        score = sum(sm[i] * sm[i + lag] for i in range(0, len(sm) - lag, 2))
        if score > best_score:
            best_bpm, best_score = bpm, score
    if not best_bpm:
        return None
    # autocorrelation happily reports double time; fold it back into a musical range
    while best_bpm > 140 and best_bpm / 2 >= 60:
        best_bpm = best_bpm / 2
    period = 60.0 / best_bpm
    best_off, best_sum = 0.0, -1.0
    steps = max(1, int(round(period * 100)))
    for k in range(steps):
        t = k * 0.01
        acc = 0.0
        while t < len(sm) * 0.01:
            acc += sm[int(t * 100)]
            t += period
        if acc > best_sum:
            best_off, best_sum = k * 0.01, acc
    grid, t = [], best_off
    while t < len(sm) * 0.01:
        grid.append(round(t, 3))
        t += period
    return {"bpm": best_bpm, "period": period, "offset": grid[0] if grid else 0.0, "beats": grid}


def snap_cuts(secs, T, beats, tol=0.35):
    """Move each cut onto the nearest beat inside a tolerance, never changing the total length.

    A cut is the boundary between two shots, so shifting it lengthens one shot and shortens its
    neighbour by the same amount: the delivered duration, and therefore the price, stays exact.
    """
    out = [float(x) for x in secs]
    n = len(out)
    if not beats:
        return out, []
    acc, moved = 0.0, []
    for i in range(n - 1):
        acc += out[i] - T
        nearest = min(beats, key=lambda b: abs(b - acc))
        d = nearest - acc
        if abs(d) > tol or abs(d) < 0.001:
            moved.append(round(acc, 3))
            continue
        if out[i] + d < 2 * T + 0.6 or out[i + 1] - d < 2 * T + 0.6 or out[i] + d > 30 or out[i + 1] - d > 30:
            moved.append(round(acc, 3))
            continue
        out[i] += d
        out[i + 1] -= d
        acc += d
        moved.append(round(acc, 3))
    return out, moved


# ----------------------------------------------------------------------------- type blocks


def _lin(v):
    c = v / 255.0
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def rel_luminance(rgb):
    r, g, b = (_lin(v) for v in rgb[:3])
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def bg_limit(text_rgb, ratio=4.5):
    """The brightest sRGB grey the backdrop may be and still hold `ratio` against this text."""
    lt = rel_luminance(text_rgb)
    lb = (lt + 0.05) / ratio - 0.05
    if lb <= 0:
        return 0
    s = 12.92 * lb if lb <= 0.0031308 else 1.055 * (lb ** (1 / 2.4)) - 0.055
    return max(0, min(255, int(round(s * 255))))


def region_level(frame, box, pct=0.85):
    """The brightness the type will actually sit on: an upper percentile of the pixels behind it.

    Sampled from the rendered shot, not reasoned about from the source image, because the shot has
    been scaled, zoomed and graded by the time the caption lands on it.
    """
    x0, y0, x1, y1 = [int(v) for v in box]
    x0, y0 = max(0, x0), max(0, y0)
    x1, y1 = min(frame.width - 1, x1), min(frame.height - 1, y1)
    if x1 <= x0 or y1 <= y0:
        return 255
    crop = frame.crop((x0, y0, x1, y1)).convert("L")
    hist = crop.histogram()
    total = float(sum(hist))
    acc = 0
    for level in range(256):
        acc += hist[level]
        if acc >= total * pct:
            return level
    return 255


def probe_frame(path, seconds):
    """One frame of a rendered shot, for measuring what sits behind the caption."""
    out = os.path.join(TMP, "probe_%d.png" % int(abs(hash((path, round(seconds, 2)))) % 10 ** 8))
    r = subprocess.run(["ffmpeg", "-y", "-v", "error", "-ss", "%0.3f" % max(0.0, seconds), "-i", path,
                        "-frames:v", "1", out], capture_output=True, text=True)
    if r.returncode != 0 or not os.path.exists(out):
        return None
    return Image.open(out).convert("RGB")


def legibility_scrim(size, peak, block_top=0, strength_floor=0.0):
    """A shade behind the caption, strong enough that the type keeps a measured contrast ratio.

    `peak` is the alpha the type needs, measured from the frame behind it (0 means the shot is
    already dark enough and nothing is drawn). The ramp reaches `peak` by the top of the text block
    and holds it to the bottom edge, so the small kicker gets the same protection as the big line -
    small type needs more contrast, not less - and the shade has no visible border anywhere.
    """
    w, h = size
    ramp = Image.new("L", (1, h), 0)
    peak = max(0.0, min(0.94, peak))
    if peak <= 0.01:
        return Image.new("RGBA", size, (0, 0, 0, 0))
    top = max(0, min(h - 1, int(block_top)))
    for y in range(h):
        k = 1.0 if y >= top else (y / float(top) if top else 1.0)
        ramp.putpixel((0, y), int(round(255 * peak * k)))
    field = ramp.resize((w, h), Image.BICUBIC)
    scrim = Image.new("RGBA", size, (0, 0, 0, 0))
    scrim.putalpha(field)
    return scrim


def caption_frames(text, out_dir, seconds, accent_bar=True, bg_probe=None):
    """Kinetic Arabic line, two levels: a small accent kicker, then the line rising word by word.

    The kicker is written before a "|" in the customer's text ("الطحن | بنطحن طازة كل صباح").
    Returns (dir, frame_count, x, y) for the overlay input, in frame coordinates.

    The block is sized to the frame, never the other way round: the type shrinks until the line
    fits inside the margins, and a line that still does not fit at the smallest readable size
    breaks into two balanced lines. It used to be laid out from a fixed right margin, so on a
    1080-wide reel a long line simply ran off the left edge. Every frame also carries a soft
    scrim behind the type, so the caption stays legible on any shot rather than only on dark ones.
    """
    space = 6
    bar_w, gap = 9, 26
    margin = 40
    right = 120
    room = W - right - 2 * margin  # widest block this frame can hold

    parts = [p.strip() for p in str(text).split("|") if p.strip()]
    if not parts:
        return None
    kicker = parts[0] if len(parts) > 1 else ""
    main = parts[-1]
    words = [w for w in main.split() if w]
    if not words:
        return None

    def tiles_for(ws, size):
        fnt = font("bold", size)
        ts = [word_bitmap(w, fnt, CREAM) for w in ws]
        return ts, sum(t.width for t in ts) + space * (len(ts) - 1)

    bar_extra = bar_w + gap if accent_bar else 0
    size = 66
    row_tiles = None
    while True:
        ts, wide = tiles_for(words, size)
        if wide + bar_extra <= room:
            row_tiles = [ts]
            break
        if size <= 46 and len(words) > 1:
            best = None
            for cut in range(1, len(words)):
                a = tiles_for(words[:cut], size)[1]
                b = tiles_for(words[cut:], size)[1]
                if a + bar_extra <= room and b + bar_extra <= room:
                    err = abs(a - b)
                    if best is None or err < best[0]:
                        best = (err, cut)
            if best:
                cut = best[1]
                row_tiles = [tiles_for(words[:cut], size)[0], tiles_for(words[cut:], size)[0]]
                break
        if size <= 34:
            row_tiles = [ts]
            break
        size -= 4

    row_w = [sum(t.width for t in ts) + space * (len(ts) - 1) for ts in row_tiles]
    row_h = [max(t.height for t in ts) for ts in row_tiles]
    line_gap = 10
    text_w = max(row_w)
    main_h = sum(row_h) + line_gap * (len(row_tiles) - 1)

    kick = word_bitmap(kicker, font("bold", 34), ACCENT) if kicker else None
    kick_h = kick.height if kick else 0
    gap_k = 14 if kick else 0
    block_h = kick_h + gap_k + main_h
    block_w = text_w + bar_extra

    xs = []
    for ts in row_tiles:
        cursor, row_xs = text_w, []
        for tile in ts:
            cursor -= tile.width
            row_xs.append(cursor)
            cursor -= space
        xs.append(row_xs)
    ys = []
    top = margin + kick_h + gap_k
    for i in range(len(row_tiles)):
        ys.append(top)
        top += row_h[i] + line_gap

    # The overlay is frame-wide and runs to the bottom edge, so the scrim can span the whole
    # picture: a block-sized overlay would end its ramp inside the frame and draw a visible edge.
    block_x = W - right - block_w - margin
    block_y = max(40, H - 140 - block_h - margin)
    top = max(0, block_y - int((block_h + 2 * margin) * 0.55))
    canvas = Image.new("RGBA", (W, H - top), (0, 0, 0, 0))

    # What the type will actually sit on, measured from the rendered shot. The small kicker needs a
    # darker field than the big line (accent is dimmer than cream), so the peak is the worse of the
    # two: one shade that satisfies both, rather than a mood that satisfies neither.
    peak = 0.0
    probe = probe_frame(bg_probe[0], bg_probe[1]) if bg_probe else None
    if probe is not None:
        main_box = (block_x, block_y + kick_h + gap_k, block_x + text_w, block_y + block_h)
        level_main = region_level(probe, main_box)
        limit_main = bg_limit(CREAM)
        if level_main > limit_main:
            peak = max(peak, 1.0 - limit_main / float(level_main))
        if kick is not None:
            kick_box = (block_x + text_w - kick.width, block_y, block_x + text_w, block_y + kick_h)
            level_kick = region_level(probe, kick_box)
            limit_kick = bg_limit(ACCENT)
            if level_kick > limit_kick:
                peak = max(peak, 1.0 - limit_kick / float(level_kick))
    scrim = legibility_scrim(canvas.size, peak, block_top=block_y - top)
    ox, oy = block_x, block_y - top

    stagger, rise = 4, 11
    total = max(1, int(round(seconds * FPS)))
    out = 12
    os.makedirs(out_dir, exist_ok=True)
    word_index = 0
    for f in range(total):
        fade = 1.0 - ease_out((f - (total - out)) / float(out))
        presence = min(1.0, ease_out((f - 2) / 8.0)) * fade
        frame = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
        if presence > 0.01:
            frame.alpha_composite(alpha_scale(scrim, presence))
        if accent_bar:
            grow = ease_out((f - 6) / 10.0)
            if grow > 0:
                bh = int(block_h * 0.66 * grow)
                by = oy + (block_h - bh) // 2
                bar = Image.new("RGBA", (bar_w, max(1, bh)), ACCENT + (235,))
                frame.alpha_composite(bar, (ox + text_w + gap, oy + by))
        if kick:
            k = ease_out((f - 2) / 8.0)
            if k > 0:
                frame.alpha_composite(alpha_scale(kick, k * fade), (ox + text_w - kick.width, oy + int((1 - k) * 10)))
        word_index = 0
        for i, ts in enumerate(row_tiles):
            for j, tile in enumerate(ts):
                k = ease_out((f - 8 - word_index * stagger) / float(rise))
                word_index += 1
                if k <= 0:
                    continue
                a = k * fade
                if a <= 0.01:
                    continue
                dy = int(round((1.0 - k) * 26))
                frame.alpha_composite(alpha_scale(tile, a), (ox + xs[i][j], oy + ys[i] + dy))
        frame.save(os.path.join(out_dir, "f%04d.png" % f))
    return (out_dir, total, 0, top)


def title_card(spec, low=False, at=None):
    """Opening headline: kicker, big Arabic headline, rule. Drawn once; ffmpeg fades it.

    low=True when the opening shot is fitted rather than filled: the subject then sits in the middle
    of the frame, so a headline at 44% would land across the face. It moves to the lower third.
    """
    title = str(spec.get("title") or "").strip()
    if not title:
        return None
    sub = str(spec.get("subtitle") or "").strip()
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    fh = font("bold", 132)
    fs = font("medium", 46)
    while ink(fh, title)[2] - ink(fh, title)[0] > W - 320 and fh.size > 60:
        fh = font("bold", fh.size - 6)
    tb = ink(fh, title)
    tw, th = tb[2] - tb[0], tb[3] - tb[1]
    ty = int((H * (at if at is not None else (0.70 if low else 0.50))) - th / 2.0)
    d.text(((W - tw) // 2 - tb[0], ty - tb[1]), title, font=fh, fill=CREAM + (255,), direction="rtl", language="ar")

    rule_y = ty + th + 46
    d.rounded_rectangle(((W - 96) // 2, rule_y, (W + 96) // 2, rule_y + 5), 3, fill=ACCENT + (235,))

    if sub:
        sb = ink(fs, sub)
        sw = sb[2] - sb[0]
        d.text(((W - sw) // 2 - sb[0], rule_y + 46 - sb[1]), sub, font=fs, fill=CREAM + (205,), direction="rtl", language="ar")
    # Readability comes from a shadow under the type, not from a wash over the footage: the old
    # full-frame dark pool stayed up as long as the headline did, which - now that the headline
    # holds for the whole opening shot - would have dimmed the entire video.
    layer = img.split()[3]
    shadow = Image.new("RGBA", (W, H), INK + (255,))
    shadow.putalpha(layer.point(lambda v: int(v * 0.55)))
    shadow = shadow.filter(ImageFilter.GaussianBlur(16))
    out = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    out.alpha_composite(shadow, (0, 4))
    out.alpha_composite(img)

    p = os.path.join(TMP, "title.png")
    out.save(p)
    return p


def end_card(spec):
    """End card over the tail of the last shot: scrim, wordmark, CTA pill."""
    brand = str(spec.get("brand") or "").strip()
    if not brand:
        return None
    cta = str(spec.get("cta") or "").strip()
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    scrim = Image.new("L", (1, H), 0)
    for y in range(H):
        t = y / float(H - 1)
        scrim.putpixel((0, y), int(255 * min(1.0, 0.62 + 0.55 * t)))
    scrim = scrim.resize((W, H))
    layer = Image.new("RGBA", (W, H), (10, 9, 8, 255))
    layer.putalpha(scrim)
    img.alpha_composite(layer)

    fb = font("bold", 116)
    while ink(fb, brand)[2] - ink(fb, brand)[0] > W - 420 and fb.size > 56:
        fb = font("bold", fb.size - 6)
    bb = ink(fb, brand)
    bw, bh = bb[2] - bb[0], bb[3] - bb[1]
    by = int(H * 0.40)
    d.text(((W - bw) // 2 - bb[0], by - bb[1]), brand, font=fb, fill=CREAM + (255,), direction="rtl", language="ar")

    rule_y = by + bh + 40
    d.rounded_rectangle(((W - 84) // 2, rule_y, (W + 84) // 2, rule_y + 4), 2, fill=ACCENT + (240,))

    if cta:
        fc = font("bold", 48)
        cb = ink(fc, cta)
        cw, ch = cb[2] - cb[0], cb[3] - cb[1]
        pill_w, pill_h = cw + 116, ch + 64
        px, py = (W - pill_w) // 2, rule_y + 62
        d.rounded_rectangle((px, py, px + pill_w, py + pill_h), pill_h // 2, fill=CREAM + (250,))
        d.text((px + (pill_w - cw) // 2 - cb[0], py + (pill_h - ch) // 2 - cb[1]), cta, font=fc, fill=INK + (255,), direction="rtl", language="ar")

    p = os.path.join(TMP, "endcard.png")
    img.save(p)
    return p


def gradient_band():
    """Static bottom scrim so captions sit on a clean edge instead of raw footage."""
    band_h = 460
    img = Image.new("RGBA", (W, band_h), (0, 0, 0, 0))
    alpha = Image.new("L", (1, band_h), 0)
    for y in range(band_h):
        t = y / float(band_h - 1)
        alpha.putpixel((0, y), int(122 * t ** 2.2))
    alpha = alpha.resize((W, band_h))
    layer = Image.new("RGBA", (W, band_h), (12, 10, 9, 255))
    layer.putalpha(alpha)
    img.alpha_composite(layer)
    p = os.path.join(TMP, "band.png")
    img.save(p)
    return p


# ----------------------------------------------------------------------------- video passes


# No grade. The customer's own colour is the output's colour: no contrast, no curves, no saturation
# shift, no vignette, no grain, no look of any kind. The version before this applied all of that to
# every shot and darkened a real customer's footage by 35-60% without anyone asking for it.
# If a title ever needs contrast to be readable, that is a treatment on the title, never on the footage.
GRADE = ""
def frame_size(tl):
    """The frame is the footage. When every visual source shares an aspect, the output takes that
    aspect with 1920 on the long edge, so a portrait take comes out portrait. Mixed shapes stay
    16:9: there is no single right frame for a plan that mixes them, and a blurred fill is better
    than cutting one of them to fit.
    """
    ratios = []
    for it in tl:
        w, h, _a = probe(os.path.join(WORK, os.path.basename(str(it.get("file") or ""))))
        if w and h:
            ratios.append(float(w) / h)
    if not ratios:
        return 1920, 1080
    r0 = ratios[0]
    if any(abs(r - r0) > 0.02 for r in ratios):
        return 1920, 1080
    if r0 >= 1.0:
        return 1920, max(2, int(round(1920.0 / r0 / 2.0)) * 2)
    return max(2, int(round(1920.0 * r0 / 2.0)) * 2), 1920


def cover():
    """Fill the frame with the source. Built per call, because the frame size is decided per job."""
    return "scale=%d:%d:force_original_aspect_ratio=increase,crop=%d:%d" % (W, H, W, H)


def is_mono(path):
    """True when the first audio stream has exactly one channel."""
    r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a:0",
                        "-show_entries", "stream=channels", "-of", "csv=p=0", path],
                       capture_output=True, text=True)
    return r.stdout.strip() == "1"


def probe(path):
    """(width, height, has_audio) for one input. ffprobe is already in the snapshot."""
    r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0",
                        "-show_entries", "stream=width,height", "-of", "csv=p=0", path],
                       capture_output=True, text=True)
    try:
        w, h = [int(x) for x in r.stdout.strip().split(",")[:2]]
    except Exception:
        w, h = 0, 0
    a = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a",
                        "-show_entries", "stream=index", "-of", "csv=p=0", path],
                       capture_output=True, text=True)
    return w, h, bool(a.stdout.strip())


def fit_chain(w, h):
    """Fill the 16:9 frame without cutting the subject.

    A source already close to 16:9 is scaled to cover, as before. A portrait or square source is NOT
    centre-cropped - that is what cut a customer's face off at the nose. The whole picture is scaled
    to fit and centred, and the sides are filled with a blurred copy of the same shot at its own
    brightness. Nothing is darkened and nothing is lost.
    """
    ar = (float(w) / h) if h else (16.0 / 9.0)
    if abs(ar - (float(W) / H)) < 0.12:
        return cover()
    return (
        "split=2[bg][fg];"
        "[bg]scale=%d:%d:force_original_aspect_ratio=increase,crop=%d:%d,gblur=sigma=42[bgb];"
        "[fg]scale=%d:%d:force_original_aspect_ratio=decrease[fgs];"
        "[bgb][fgs]overlay=(W-w)/2:(H-h)/2"
    ) % (W, H, W, H, W, H)


AUDIO_NORM = "aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo"


def normalise_shot(item, idx, seconds):
    """One shot at output size and length, WITH its own audio.

    Every shot used to be written with -an, so a talking head lost its voice before the final mux
    even started and the only audio that could reach the output was a music file. Each shot now
    carries an audio track - the clip's own sound trimmed to its window, or silence for a still -
    so the timeline always has something to join.
    """
    if item.get("shape") == "compare":
        return compare_shot(item, idx, seconds)
    src = os.path.join(WORK, os.path.basename(item["file"]))
    dst = os.path.join(TMP, "s%02d.mp4" % idx)
    frames = max(2, int(round(seconds * FPS)))
    w, h, has_a = probe(src)
    fit = fit_chain(w, h)

    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
    cmd += (["-loop", "1", "-i", src] if item["type"] == "image" else ["-i", src])
    silent = not (item["type"] == "video" and has_a)
    if silent:
        cmd += ["-f", "lavfi", "-t", "%0.3f" % seconds,
                "-i", "anullsrc=channel_layout=stereo:sample_rate=48000"]
    ai = 1 if silent else 0

    if item["type"] == "image":
        zw = 2500
        zh = int(round(zw * H / float(W)))
        z = ("1.0+0.11*on/%d" if idx % 2 == 0 else "1.11-0.11*on/%d") % frames
        chain = (
            fit + ","
            + "scale=%d:%d:force_original_aspect_ratio=increase,crop=%d:%d," % (zw, zh, zw, zh)
            + "zoompan=z='%s':x='(iw-iw/zoom)/2':y='(ih-ih/zoom)/2':d=%d:s=%dx%d:fps=%d," % (z, frames, W, H, FPS)
            + "setsar=1"
        )
        frames_flag = ["-frames:v", str(frames)]
    else:
        chain = (
            fit + ","
            + "fps=%d,setsar=1," % FPS
            + "tpad=stop_mode=clone:stop_duration=%0.2f," % (seconds + 1.0)
            + "trim=0:%0.3f,setpts=PTS-STARTPTS" % seconds
        )
        frames_flag = ["-t", "%0.3f" % seconds]
    if GRADE:
        chain += "," + GRADE
    # ffmpeg's default mono to stereo upmix drops each channel by 3 dB, so a mono voice memo came out
    # quieter than it went in. Copy the one channel to both sides at full level instead.
    norm = AUDIO_NORM
    if not silent and is_mono(src):
        norm = "aresample=48000,pan=stereo|c0=c0|c1=c0,aformat=sample_fmts=fltp"
    af = ("[%d:a]" % ai + norm
          + ",apad=whole_dur=%0.3f,atrim=0:%0.3f,asetpts=PTS-STARTPTS[a]" % (seconds, seconds))
    cmd += ["-filter_complex", "[0:v]" + chain + "[v];" + af, "-map", "[v]", "-map", "[a]"]
    cmd += frames_flag
    cmd += ["-c:v", "libx264", "-crf", "16", "-preset", "veryfast", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "192k", "-ar", "48000", dst]
    run(cmd, "shot_failed")
    return dst


# ----------------------------------------------------------------------------- shot shapes
#
# A timeline item may carry "shape". Without one it is the plain shot it always was. Two shapes
# add things a plain shot with a caption cannot do:
#   "stat":    a figure that counts up over the shot ("320+ عميل راضي"). The shot keeps its slow zoom,
#              the number is drawn over it, and the shade behind it is measured like a caption's.
#   "compare": before / after on one frame. "before_file" is revealed on the right (Arabic reads
#              right to left), "file" on the left, and a divider sweeps across.

ARABIC_DIGITS = str.maketrans("0123456789", "٠١٢٣٤٥٦٧٨٩")


def format_figure(n, arabic=True):
    s = "{:,}".format(int(round(n))).replace(",", "،" if arabic else ",")
    return s.translate(ARABIC_DIGITS) if arabic else s


def stat_frames(item, out_dir, seconds, bg_probe=None):
    """A count-up figure with a label under it, centred on the shot. Returns (dir, n, x, y)."""
    try:
        value = float(item.get("value"))
    except (TypeError, ValueError):
        return None
    if not 0 <= value <= 10 ** 12:
        return None
    arabic = str(item.get("digits") or "arabic").lower() != "latin"
    suffix = str(item.get("suffix") or "").strip()[:6]
    label = str(item.get("label") or "").strip()[:60]
    margin = 60

    def fig_tile(text, size):
        return word_bitmap(text, font("bold", size), CREAM, pad=26, blur=16, shadow_alpha=190, shadow_dy=10)

    final = format_figure(value, arabic) + suffix
    size = 240
    while size > 80:
        probe_t = fig_tile(final, size)
        if probe_t.width <= W - 2 * margin:
            break
        size -= 12
    lab = None
    if label:
        ls = 64
        while ls > 34:
            lab = word_bitmap(label, font("medium", ls), CREAM, pad=20, blur=12, shadow_alpha=180)
            if lab.width <= W - 2 * margin:
                break
            ls -= 4
    fig_h = fig_tile(final, size).height
    rule_h = 8 if lab else 0
    gap = 26
    block_h = fig_h + ((gap + rule_h + gap + lab.height) if lab else 0)
    block_w = max(fig_tile(final, size).width, lab.width if lab else 0)
    cx = W // 2
    top_y = int(H * 0.42 - block_h / 2)

    peak = 0.0
    probe = probe_frame(bg_probe[0], bg_probe[1]) if bg_probe else None
    if probe is not None:
        box = (cx - block_w // 2, top_y, cx + block_w // 2, top_y + block_h)
        level = region_level(probe, box)
        limit = bg_limit(CREAM)
        if level > limit:
            peak = 1.0 - limit / float(level)
    # one even shade over the whole frame (a block-sized one would show its edge), feathered
    # towards the corners so it reads as a vignette rather than a veil
    shade = Image.new("L", (W, H), 255)
    if peak > 0.01:
        yy = Image.radial_gradient("L").resize((W, H), Image.BICUBIC)  # 0 centre -> 255 edge
        shade = yy.point(lambda v: int(255 * peak * (0.82 + 0.18 * v / 255.0)))
    scrim = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    if peak > 0.01:
        scrim.putalpha(shade)

    total = max(1, int(round(seconds * FPS)))
    out_fade = 12
    count_frames = int(1.6 * FPS)
    os.makedirs(out_dir, exist_ok=True)
    cache = {}
    for f in range(total):
        fade = 1.0 - ease_out((f - (total - out_fade)) / float(out_fade))
        presence = min(1.0, ease_out((f - 2) / 8.0)) * fade
        frame = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        if presence > 0.01 and peak > 0.01:
            frame.alpha_composite(alpha_scale(scrim, presence))
        k = ease_out((f - 6) / float(count_frames))
        shown = value * k
        text = format_figure(shown, arabic) + suffix
        if text not in cache:
            cache.clear()
            cache[text] = fig_tile(text, size)
        tile = cache[text]
        rise = int(round((1.0 - min(1.0, ease_out((f - 4) / 12.0))) * 30))
        if presence > 0.01:
            frame.alpha_composite(alpha_scale(tile, presence),
                                  (cx - tile.width // 2, top_y + rise))
            if lab:
                ry = top_y + fig_h + gap
                grow = ease_out((f - 14) / 14.0)
                rw = int(min(block_w, 360) * grow)
                if rw > 0:
                    frame.alpha_composite(Image.new("RGBA", (rw, rule_h), ACCENT + (int(235 * presence),)),
                                          (cx - rw // 2, ry))
                la = ease_out((f - 18) / 12.0) * presence
                if la > 0.01:
                    frame.alpha_composite(alpha_scale(lab, la),
                                          (cx - lab.width // 2, ry + rule_h + gap + int((1 - la) * 14)))
        frame.save(os.path.join(out_dir, "f%04d.png" % f))
    return (out_dir, total, 0, 0)


def _cover_image(path):
    im = Image.open(path).convert("RGB")
    s = max(W / float(im.width), H / float(im.height))
    im = im.resize((int(math.ceil(im.width * s)), int(math.ceil(im.height * s))), Image.LANCZOS)
    x, y = (im.width - W) // 2, (im.height - H) // 2
    return im.crop((x, y, x + W, y + H))


def _pill(text, size=46):
    t = word_bitmap(text, font("bold", size), CREAM, pad=0, blur=1, shadow_alpha=0, shadow_dy=0)
    pw, ph = t.width + 56, t.height + 30
    pill = Image.new("RGBA", (pw, ph), (0, 0, 0, 0))
    ImageDraw.Draw(pill).rounded_rectangle((0, 0, pw - 1, ph - 1), radius=ph // 2, fill=INK + (210,))
    pill.alpha_composite(t, ((pw - t.width) // 2, (ph - t.height) // 2))
    return pill


def compare_shot(item, idx, seconds):
    """Before / after, built frame by frame and piped to ffmpeg. Same output contract as normalise_shot."""
    after = os.path.join(WORK, os.path.basename(item["file"]))
    before = os.path.join(WORK, os.path.basename(item.get("before_file") or ""))
    if not os.path.isfile(before) or not os.path.isfile(after):
        fail("compare_needs_two_images")
    a, b = _cover_image(after), _cover_image(before)
    dst = os.path.join(TMP, "s%02d.mp4" % idx)
    frames = max(2, int(round(seconds * FPS)))
    lab_before = _pill(str(item.get("before_label") or "قبل")[:14])
    lab_after = _pill(str(item.get("after_label") or "بعد")[:14])
    hold_in, hold_out = int(0.9 * FPS), int(0.9 * FPS)
    sweep = max(1, frames - hold_in - hold_out)
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
           "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", "%dx%d" % (W, H), "-r", str(FPS), "-i", "-",
           "-f", "lavfi", "-t", "%0.3f" % seconds, "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
           "-map", "0:v", "-map", "1:a", "-frames:v", str(frames),
           "-c:v", "libx264", "-crf", "16", "-preset", "veryfast", "-pix_fmt", "yuv420p",
           "-c:a", "aac", "-b:a", "192k", "-ar", "48000", dst]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    margin = 54
    for f in range(frames):
        k = min(1.0, max(0.0, (f - hold_in) / float(sweep)))
        k = k * k * (3 - 2 * k)  # smoothstep: slow at both ends
        dx = int(round(k * W))  # after (left of the divider) grows from nothing to the full frame
        frame = b.copy()
        if dx > 0:
            frame.paste(a.crop((0, 0, dx, H)), (0, 0))
        im = frame.convert("RGBA")
        if 0 < dx < W:
            d = ImageDraw.Draw(im)
            d.rectangle((dx - 3, 0, dx + 3, H), fill=CREAM + (255,))
            cy, r = H // 2, 34
            d.ellipse((dx - r, cy - r, dx + r, cy + r), fill=CREAM + (255,), outline=INK + (255,), width=4)
            d.polygon([(dx - 8, cy), (dx + 4, cy - 12), (dx + 4, cy + 12)], fill=INK + (255,))
        # each label shows while its side still has room for it
        if (W - dx) > lab_before.width + 2 * margin:
            im.alpha_composite(lab_before, (W - margin - lab_before.width, margin + 120))
        if dx > lab_after.width + 2 * margin:
            im.alpha_composite(lab_after, (margin, margin + 120))
        p.stdin.write(im.convert("RGB").tobytes())
    p.stdin.close()
    err = p.stderr.read().decode("utf-8", "ignore")
    if p.wait() != 0:
        fail("shot_failed " + err[-400:])
    return dst


def main():
    if os.path.isdir(TMP):
        shutil.rmtree(TMP)
    os.makedirs(TMP)
    spec = json.load(open(SPEC, encoding="utf-8"))
    tl = spec.get("timeline") or []
    if not 1 <= len(tl) <= 6:
        fail("bad_timeline")
    global W, H
    W, H = frame_size(tl)
    T = float(spec.get("transition_seconds", 1) or 1)
    if not 0.5 <= T <= 2:
        T = 1.0
    tr = spec.get("transition", "fade")
    if tr not in TRANSITIONS:
        tr = "fade"
    secs = [float(i["seconds"]) for i in tl]
    if any(s < 2 * T + 0.5 for s in secs) and len(tl) > 1:
        fail("segment_too_short")
    total = sum(secs) - T * (len(tl) - 1)
    if total > MAX_TOTAL + 0.01 or total < 1:
        fail("bad_total")

    audio_mode = str(spec.get("audio_mode") or "").strip().lower()
    if audio_mode not in ("voice", "bed", "mute"):
        audio_mode = "voice"  # default: the source's own sound, nothing added
    try:
        music_level = float(spec.get("music_level", 0.20))
    except (TypeError, ValueError):
        music_level = 0.20
    music_level = min(1.0, max(0.0, music_level))

    audio_path = (os.path.join(WORK, os.path.basename(spec["audio"]))
                  if (audio_mode == "bed" and spec.get("audio")) else None)
    music, cut_log = None, {}
    if audio_path and os.path.exists(audio_path):
        music = audio_beats(audio_path)
        if music:
            off = music["offset"]
            grid = [round(b - off, 3) for b in music["beats"] if b - off >= 0]
            secs, moved = snap_cuts(secs, T, grid)
            total = sum(secs) - T * (len(tl) - 1)
            cut_log = {"bpm": music["bpm"], "audio_offset": round(off, 3), "cuts": moved}
    else:
        audio_path = None

    shots = [normalise_shot(it, i, secs[i]) for i, it in enumerate(tl)]

    # global start of every shot once the cross fades are applied
    starts, acc = [], 0.0
    for i in range(len(tl)):
        starts.append(acc)
        acc += secs[i] - T
    starts[-1] = sum(secs[:len(tl) - 1]) - T * (len(tl) - 1)

    inputs = []
    for s in shots:
        inputs += ["-i", s]

    vparts = []
    for i in range(len(tl)):
        vparts.append("[%d:v]setpts=PTS-STARTPTS,format=yuv420p[b%d]" % (i, i))
    last, cur = "b0", secs[0]
    for i in range(1, len(tl)):
        off = cur - T
        vparts.append("[%s][b%d]xfade=transition=%s:duration=%0.3f:offset=%0.3f[x%d]" % (last, i, tr, T, off, i))
        last, cur = "x%d" % i, cur + secs[i] - T
    chain = last
    # The sound follows the picture: one acrossfade per join, the same length as the xfade above, so
    # the audio and video timelines stay exactly as long as the customer was quoted for.
    n_inputs = len(shots)

    # captions live inside their own shot's window
    endcard_start = max(0.0, total - 3.0) if str(spec.get("brand") or "").strip() else total
    for i, it in enumerate(tl):
        shape = it.get("shape")
        text = str(it.get("caption") or "").strip()
        if shape == "compare":
            continue  # the comparison draws its own labels
        if not text and shape != "stat":
            continue
        if i == 0 and str(spec.get("title") or "").strip():
            continue  # the opening headline owns the first shot
        room = endcard_start - 0.25 - (starts[i] + 0.30)
        dur = min(max(0.8, secs[i] - T * 0.9), room)
        if dur < 0.9:
            continue
        if shape == "stat":
            block = stat_frames(it, os.path.join(TMP, "cap%d" % i), dur,
                                bg_probe=(shots[i], 0.30 + min(dur, 1.8)))
        else:
            block = caption_frames(text[:70], os.path.join(TMP, "cap%d" % i), dur,
                                   bg_probe=(shots[i], 0.30 + dur / 2.0))
        if not block:
            continue
        d, n, bx, by = block
        inputs += ["-framerate", str(FPS), "-start_number", "0", "-i", os.path.join(d, "f%04d.png")]
        idx = n_inputs
        n_inputs += 1
        vparts.append("[%d:v]setpts=PTS-STARTPTS+%0.3f/TB,format=rgba[c%d]" % (idx, starts[i] + 0.30, i))
        vparts.append("[%s][c%d]overlay=x=%d:y=%d:eof_action=pass[o%d]" % (chain, i, bx, by, i))
        chain = "o%d" % i

    # The scrim under the captions was painted on every frame whether or not there was a caption to
    # sit on, which darkened the bottom of the picture for nothing.
    if any(str(it.get("caption") or "").strip() for it in tl):
        band = gradient_band()
        inputs += ["-loop", "1", "-framerate", str(FPS), "-t", "%0.3f" % (total + 1.0), "-i", band]
        vparts.append("[%d:v]format=rgba[bd]" % n_inputs)
        vparts.append("[%s][bd]overlay=x=0:y=%d:eof_action=pass[ob]" % (chain, H - 460))
        chain = "ob"
        n_inputs += 1

    fw, fh_, _fa = probe(os.path.join(WORK, os.path.basename(tl[0]["file"])))
    fitted = abs((float(fw) / fh_) if fh_ else (16.0 / 9.0)) - (float(W) / H) < -0.12
    tcard = title_card(spec, low=fitted)
    if tcard:
        # The headline belongs to the opening shot, not to its first four seconds: it used to fade
        # out at 4.1 s whatever the shot length, so the video ran on with no title at all.
        hold = max(2.4, secs[0] - 0.6) if len(tl) > 1 else min(TITLE_HOLD_SINGLE, max(2.4, total - 1.2))
        inputs += ["-loop", "1", "-framerate", str(FPS), "-t", "%0.3f" % (total + 1.0), "-i", tcard]
        vparts.append("[%d:v]format=rgba,fade=t=in:st=0:d=0.9:alpha=1,fade=t=out:st=%0.2f:d=0.7:alpha=1,setpts=PTS+0.15/TB[tc]" % (n_inputs, hold))
        vparts.append("[%s][tc]overlay=x=0:y='-(1-min(1,(t-0.15)/1.1))*46':eof_action=pass[ot]" % chain)
        chain = "ot"
        n_inputs += 1

    ecard = end_card(spec)
    if ecard:
        start = max(0.0, total - 3.0)
        inputs += ["-loop", "1", "-framerate", str(FPS), "-t", "%0.3f" % (total + 1.0), "-i", ecard]
        vparts.append("[%d:v]format=rgba,fade=t=in:st=0:d=0.7:alpha=1,setpts=PTS+%0.3f/TB[ec]" % (n_inputs, start))
        vparts.append("[%s][ec]overlay=x=0:y=0:eof_action=pass[oe]" % chain)
        chain = "oe"
        n_inputs += 1

    vparts.append("[%s]fade=t=in:st=0:d=0.45,fade=t=out:st=%0.3f:d=0.7,format=yuv420p[v]" % (chain, max(0.0, total - 0.7)))

    # Picture and sound are written in two passes. One 1080p graph carrying both needed close to
    # two gigabytes and was killed outright on a one-core box; split, the picture pass peaks near
    # 600 MB and the sound pass copies the picture instead of encoding it again.
    pic = os.path.join(TMP, "picture.mp4")
    cmd = (["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"] + inputs
           + ["-filter_complex_threads", "1", "-filter_complex", ";".join(vparts), "-map", "[v]",
              "-t", "%0.3f" % total, "-r", str(FPS), "-c:v", "libx264", "-preset", "medium",
              "-crf", "19", "-pix_fmt", "yuv420p", "-profile:v", "high", "-an", pic])
    run(cmd, "picture_failed")

    fade_out_at = max(total - 1.6, 0)
    if audio_mode == "mute":
        cmd = (["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", pic]
               + ["-map", "0:v", "-c", "copy", "-an", "-movflags", "+faststart", OUT])
        run(cmd, "mux_failed")
    else:
        ainputs = ["-i", pic]
        for s in shots:
            ainputs += ["-i", s]
        ai_music = None
        if audio_mode == "bed" and audio_path:
            ai_music = len(shots) + 1
            ainputs += ["-ss", "%0.3f" % (cut_log.get("audio_offset", 0.0) or 0.0), "-i", audio_path]
        aparts = []
        for i in range(len(tl)):
            aparts.append("[%d:a]asetpts=PTS-STARTPTS[a%d]" % (i + 1, i))
        alast = "a0"
        for i in range(1, len(tl)):
            aparts.append("[%s][a%d]acrossfade=d=%0.3f:c1=tri:c2=tri[xa%d]" % (alast, i, T, i))
            alast = "xa%d" % i
        if ai_music is not None:
            # A bed, not a soundtrack: the customer's voice keeps its level and the music is set
            # under it, then ducked further wherever the voice is present.
            aparts.append(
                "[%d:a]" % ai_music + AUDIO_NORM +
                ",atrim=0:%0.3f,asetpts=PTS-STARTPTS,volume=%0.3f,"
                "afade=t=in:d=0.8,afade=t=out:st=%0.3f:d=1.6[bed]" % (total, music_level, fade_out_at)
            )
            aparts.append(
                "[%s]asplit=2[voice][key];"
                "[bed][key]sidechaincompress=threshold=0.05:ratio=6:attack=12:release=320[duck];"
                "[voice][duck]amix=inputs=2:duration=first:dropout_transition=0,"
                "loudnorm=I=-14:TP=-1.5:LRA=11[a]" % alast
            )
        else:
            # Voice alone is the customer's voice as recorded: no loudness change.
            aparts.append("[%s]anull[a]" % alast)
        cmd = (["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"] + ainputs
               + ["-filter_complex", ";".join(aparts), "-map", "0:v", "-map", "[a]",
                  "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
                  "-t", "%0.3f" % total, "-movflags", "+faststart", OUT])
        run(cmd, "mux_failed")

    print(json.dumps({"ok": True, "seconds": round(total, 3), "bytes": os.path.getsize(OUT),
                      "audio_mode": audio_mode, "music_level": music_level, "beat": cut_log}))


main()
