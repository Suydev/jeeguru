#!/usr/bin/env python3
"""JEE Guru Shorts v2 — god-reel-editing skill: kinetic type, animated diagrams,
karaoke captions = voice, proper sub/superscript formulas, SFX. PIL frames -> ffmpeg."""
import os, subprocess, json, math, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from multiprocessing import Pool

ROOT = os.path.expanduser("~/workspace/youtube/shorts")
OUT = os.path.join(ROOT, "v2"); os.makedirs(OUT, exist_ok=True)
W, H, FPS = 1080, 1920, 30
FB = "/usr/share/fonts/truetype/noto/NotoSans-Black.ttf"
FX = "/usr/share/fonts/truetype/noto/NotoSans-ExtraBold.ttf"
BG = (8, 10, 18); CARD = (20, 25, 40); WHITE = (246, 248, 255); MUT = (165, 175, 200)
ACC = (139, 92, 246); GOLD = (250, 204, 21); GREEN = (74, 222, 128)
RED = (248, 113, 113); CYAN = (56, 189, 248)
_fc = {}
def font(p, s):
    s = max(10, int(round(s)))
    if (p, s) not in _fc: _fc[(p, s)] = ImageFont.truetype(p, s)
    return _fc[(p, s)]
def clamp(x, a=0.0, b=1.0): return max(a, min(b, x))
def eoc(x): x = clamp(x); return 1 - (1 - x) ** 3
def eob(x):  # ease out back (pop)
    x = clamp(x); c = 1.70158
    return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2
def bounce(x):
    x = clamp(x)
    if x < 1/2.75: return 7.5625 * x * x
    if x < 2/2.75: x -= 1.5/2.75; return 7.5625 * x * x + .75
    if x < 2.5/2.75: x -= 2.25/2.75; return 7.5625 * x * x + .9375
    x -= 2.625/2.75; return 7.5625 * x * x + .984375

# rich text: segments (text, size_factor, baseline_dy_factor, colour)
def rich_w(d, segs, size):
    return sum(d.textlength(t, font=font(FB, size * f)) for t, f, dy, c in segs)
def rich(d, segs, cx, y, size, alpha=255):
    x = cx - rich_w(d, segs, size) / 2
    for t, f, dy, c in segs:
        fo = font(FB, size * f)
        d.text((x, y + dy * size), t, font=fo, fill=c + (alpha,) if len(c) == 3 else c)
        x += d.textlength(t, font=fo)
    return x
def sub(t, c=WHITE): return [(t[0], 1, 0, c), (t[1:], .58, .34, c)] if len(t) > 1 else [(t, 1, 0, c)]

SHORTS = [
 dict(id="01-kp-kc-trap", scenes=[
  ("CHEMISTRY · EQUILIBRIUM", "Solids are\n*NOT* invited.", "This one line kills marks every year.", "gas",
   "Solids are not invited. This one line kills marks in J E E every year."),
  ("THE TRAP", "Count *GAS*\nmoles only.", "Solids and liquids never enter Δn.", "formula",
   "Count gas moles only. Solids and liquids never enter delta n."),
  ("EXAMPLE", "Watch the\n*count.*", "Gas moles in, gas moles out.", "example",
   "Nitrogen plus three H two gives two ammonia. Delta n is two minus four, equal to minus two."),
  ("ANSWER", "Check *Δn*\nfirst.", "Not Kp equals Kc. Ever.", "answer",
   "So K p is K c divided by R T squared. Always check delta n first."),
  ("JEE GURU · FREE", "Traps like this,\n*chapter* by chapter.", "Concept Sheets + PYQ drills. Link in bio.", "app",
   "J E E Guru has traps like this, chapter by chapter, with concept sheets and P Y Q drills. Free. Link in bio."),
 ]),
 dict(id="02-friction-forward", scenes=[
  ("PHYSICS · FRICTION", "Friction can push\nyou *FORWARD.*", "Yes. Your car proves it daily.", "wheel",
   "Friction can push you forward. Yes, your car proves it every day."),
  ("WHY?", "Contact point\nis *at rest.*", "Rolling without slipping: v = ωR", "wheel",
   "In rolling without slipping, the contact point is instantaneously at rest."),
  ("THE IDEA", "Friction opposes\n*slipping.*", "Not motion. Slipping.", "wheel",
   "Friction opposes slipping, not motion. That one word changes everything."),
  ("JEE TRAP", "Direction?\nAsk the *contact.*", "Which way would it slip without friction?", "wheel",
   "For direction, ask the contact point. Which way would it slip if friction vanished?"),
  ("JEE GURU · FREE", "Concepts first.\nThen *PYQs.*", "Teacher, sheets, drills. Link in bio.", "app",
   "J E E Guru teaches concepts first, then P Y Qs. Free. Link in bio."),
 ]),
 dict(id="03-modules-pyq-zero", scenes=[
  ("JEE REALITY CHECK", "Modules finished.\nPYQs: *zero.*", "Percentile? You already know.", "books",
   "Modules finished. P Y Qs zero. Percentile? You already know the answer."),
  ("THE WAR", "Theory feels safe.\nPYQs tell *truth.*", "JEE asks patterns, not chapters.", "books",
   "Theory feels safe. P Y Qs tell the truth. J E E asks patterns, not chapters."),
  ("FIX IT", "1 concept →\n*10 PYQs.* Daily.", "See the pattern. Then the trap.", "app",
   "Fix it. One concept, then ten P Y Qs, daily. See the pattern, then the trap."),
  ("JEE GURU · FREE", "Built for\n*PYQ-first* study.", "Sheets + drills + teacher. Link in bio.", "app",
   "J E E Guru is built for P Y Q first study. Sheets, drills and a teacher. Free. Link in bio."),
 ]),
]

def dur(path):
    out = subprocess.check_output(["ffprobe", "-v", "error", "-show_entries",
        "format=duration", "-of", "json", path])
    return float(json.loads(out)["format"]["duration"])

# ---------- background ----------
_yy, _xx = np.mgrid[0:H, 0:W].astype(np.float32)
_base = np.zeros((H, W, 3), np.float32)
_base[..., 0] = 8 + 14 * (1 - _yy / H); _base[..., 1] = 10 + 10 * (1 - _yy / H)
_base[..., 2] = 18 + 34 * (1 - _yy / H)
PARTS = [( (i * 137) % W, (i * 291) % H, 2 + i % 4, 18 + (i * 7) % 40) for i in range(70)]
def background(t, accent):
    gx = W * (0.5 + 0.35 * math.sin(t * 0.35)); gy = 420 + 160 * math.cos(t * 0.27)
    glow = np.exp(-((_xx - gx) ** 2 + (_yy - gy) ** 2) / (2 * 520.0 ** 2))
    img = _base + glow[..., None] * np.array(accent, np.float32) * 0.16
    im = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8), "RGB").convert("RGBA")
    d = ImageDraw.Draw(im)
    for x, y, r, sp in PARTS[::2]:
        yy = (y - t * sp) % H
        c = tuple(int(a*0.35 + b*0.65) for a, b in zip(accent, (12, 16, 30)))
        d.ellipse([x-r, yy-r, x+r, yy+r], fill=c + (255,))
    return im

# ---------- diagrams ----------
def diagram(d, kind, cx, cy, t, p):
    if kind == "gas":
        labs = [("N", "2", CYAN), ("H", "2", GREEN), ("NH", "3", GOLD)]
        for i, (a, b, col) in enumerate(labs):
            s = eob((t - 0.15 - i * 0.16) / 0.45)
            if s <= 0: continue
            x = cx - 310 + i * 310; y = cy - 60 + math.sin(t * 2.2 + i * 2.1) * 16
            r = 108 * s
            d.ellipse([x-r, y-r, x+r, y+r], outline=col + (255,), width=10)
            d.ellipse([x-r*.5, y-r*.72, x-r*.22, y-r*.44], fill=(200,225,255,255))
            rich(d, [(a, 1, 0, WHITE), (b, .58, .34, WHITE)], x, y - 42 * s, 68 * s)
        s = eob((t - 0.75) / 0.4)
        if s > 0:
            w2, h2 = 190 * s, 62 * s
            d.rounded_rectangle([cx-w2, cy+150-h2, cx+w2, cy+150+h2], 34,
                                outline=RED + (255,), width=9)
            fo = font(FX, 54 * s); tw = d.textlength("SOLID", font=fo)
            d.text((cx - tw/2, cy + 150 - 34 * s), "SOLID", font=fo, fill=RED + (255,))
            q = eoc((t - 1.05) / 0.28)  # slash draws itself
            if q > 0:
                x0, y0 = cx - 220, cy + 62; x1, y1 = cx + 220, cy + 238
                d.line([x0, y0, x0 + (x1-x0)*q, y0 + (y1-y0)*q], fill=RED + (255,), width=14)
    elif kind in ("formula", "answer", "example"):
        s = eob(t / 0.45); punch = 1 + 0.05 * math.sin(min(t, 1.2) * 9) * max(0, 1 - t / 1.2)
        w2, h2 = 450 * s * punch, 150 * s
        d.rounded_rectangle([cx-w2, cy-h2, cx+w2, cy+h2], 44, fill=CARD + (255,),
                            outline=ACC + (255,), width=7)
        if kind == "formula":
            segs = [("K",1,0,WHITE),("p",.55,.36,CYAN),(" = K",1,0,WHITE),("c",.55,.36,CYAN),
                    ("(RT)",1,0,WHITE),("Δn",.62,-.40,GOLD),("g",.42,-.06,GOLD)]
            rich(d, segs, cx, cy - 58 * s, 96 * s)
            a = int(255 * eoc((t - 0.55) / 0.4))
            fo = font(FX, 50); txt = "Δn = gas moles only"; tw = d.textlength(txt, font=fo)
            d.text((cx - tw/2, cy + 195), txt, font=fo, fill=GOLD + (a,))
        elif kind == "answer":
            segs = [("K",1,0,WHITE),("p",.55,.36,CYAN),(" = K",1,0,WHITE),("c",.55,.36,CYAN),
                    (" ÷ (RT)",1,0,WHITE),("2",.62,-.40,GOLD)]
            rich(d, segs, cx, cy - 58 * s, 96 * s)
            a = int(255 * eoc((t - 0.55) / 0.4))
            fo = font(FX, 50); txt = "Δn = −2  →  divide by (RT)²"; tw = d.textlength(txt, font=fo)
            d.text((cx - tw/2, cy + 195), txt, font=fo, fill=GOLD + (a,))
        else:
            segs = [("N",1,0,WHITE),("2",.55,.36,CYAN),(" + 3H",1,0,WHITE),("2",.55,.36,CYAN),
                    (" → 2NH",1,0,WHITE),("3",.55,.36,CYAN)]
            rich(d, segs, cx, cy - 105 * s, 82 * s)
            a = eoc((t - 0.6) / 0.5)
            if a > 0:
                segs2 = [("Δn = 2 − (1+3) = ", .8, 0, MUT), ("−2", 1.05, 0, GOLD)]
                rich(d, segs2, cx, cy + 30, 76 * eob(a))
    elif kind == "wheel":
        ang = t * 130
        d.ellipse([cx-265, cy-265, cx+265, cy+265], outline=WHITE + (255,), width=13)
        d.ellipse([cx-30, cy-30, cx+30, cy+30], fill=WHITE + (255,))
        for k in range(8):
            a = math.radians(ang + k * 45)
            d.line([cx, cy, cx + 245*math.cos(a), cy + 245*math.sin(a)], fill=MUT + (255,), width=8)
            d.ellipse([cx+245*math.cos(a)-13, cy+245*math.sin(a)-13,
                       cx+245*math.cos(a)+13, cy+245*math.sin(a)+13], fill=CYAN + (255,))
        d.line([cx-440, cy+268, cx+440, cy+268], fill=MUT + (255,), width=9)
        off = int(t * 180) % 80
        for x in range(cx-440-off, cx+440, 80):
            d.line([x, cy+268, x-38, cy+316], fill=MUT + (200,), width=7)
        g = eoc((t - 0.35) / 0.6) * (1 + 0.04 * math.sin(t * 7))
        x1 = cx + 350 * g
        if g > 0.05:
            d.line([cx, cy+268, x1, cy+268], fill=GREEN + (255,), width=18)
            d.polygon([(x1, cy+268), (x1-58, cy+232), (x1-58, cy+304)], fill=GREEN + (255,))
            fo = font(FX, 56); d.text((cx+70, cy+180), "friction", font=fo, fill=GREEN + (255,))
        r = 22 + 7 * math.sin(t * 7)
        d.ellipse([cx-r, cy+268-r, cx+r, cy+268+r], fill=GOLD + (255,))
    elif kind == "books":
        cols = [RED, GOLD, CYAN, ACC]
        for i, c in enumerate(cols):
            q = bounce((t - 0.12 - i * 0.22) / 0.7)
            if q <= 0: continue
            x = cx - 350 + i * 62; y = cy + 190 - i * 98 - (1 - q) * 300
            d.rounded_rectangle([x, y-74, x+580, y], 20, fill=c + (255,))
            fo = font(FX, 46); d.text((x+30, y-62), f"MODULE {i+1}", font=fo, fill=(15,15,25,255))
        q = clamp((t - 1.25) / 0.3)
        if q > 0:
            sc = 2.2 - 1.2 * eoc(q); shake = (1-q) * 14 * math.sin(t * 60)
            fo = font(FB, 96 * sc); txt = "PYQ = 0"; tw = d.textlength(txt, font=fo)
            d.rounded_rectangle([cx-tw/2-36, cy+225, cx+tw/2+36, cy+225+130*sc], 26,
                                outline=RED + (255,), width=8)
            d.text((cx - tw/2 + shake, cy + 238), txt, font=fo, fill=RED + (255,))
    elif kind == "app":
        s = eoc(t / 0.5); y0 = cy - 430 + (1 - s) * 500
        d.rounded_rectangle([cx-255, y0, cx+255, y0+860], 62, outline=WHITE + (255,),
                            width=10, fill=CARD + (255,))
        d.ellipse([cx-72, y0+70, cx+72, y0+214], outline=ACC + (255,), width=11)
        d.ellipse([cx-23, y0+120, cx+23, y0+166], fill=ACC + (255,))
        for k in range(6):
            a = math.radians(t * 60 + k * 60)
            x, y = cx + 64*math.cos(a), y0 + 142 + 64*math.sin(a)
            d.ellipse([x-14, y-14, x+14, y+14], fill=CYAN + (255,))
        fo = font(FB, 60); txt = "JEE Guru"; tw = d.textlength(txt, font=fo)
        d.text((cx - tw/2, y0 + 245), txt, font=fo, fill=WHITE + (255,))
        for i, txt in enumerate(["Concept Sheets", "PYQ Drills", "Teacher + pages"]):
            q = eob((t - 0.45 - i * 0.28) / 0.45)
            if q <= 0.18: continue
            y = y0 + 360 + i * 135; w2 = 205 * q
            d.rounded_rectangle([cx-w2, y, cx+w2, y+96], 32, fill=(35, 42, 66, 255))
            fo = font(FX, 42 * q); tw = d.textlength(txt, font=fo)
            d.text((cx - tw/2, y + 24), txt, font=fo,
                   fill=(GREEN if i == 1 else WHITE) + (255,))

# ---------- captions (karaoke, = voice) ----------
def caption_layout(words):
    fo = font(FX, 47); lines, cur, cw = [], [], 0
    for w in words:
        ww = ImageDraw.Draw(Image.new("RGB", (8, 8))).textlength(w + " ", font=fo)
        if cw + ww > 860 and cur: lines.append(cur); cur, cw = [], 0
        cur.append((w, ww)); cw += ww
    if cur: lines.append(cur)
    return lines

def draw_caption(d, voice, t, vdur):
    cap = voice.replace("J E E", "JEE").replace("P Y Q", "PYQ")
    words = cap.split()
    weights = [len(w) + 2 for w in words]; total = sum(weights)
    acc, cur_i = 0, len(words) - 1
    for i, wt in enumerate(weights):
        if t / max(vdur, .1) < (acc + wt) / total: cur_i = i; break
        acc += wt
    lines = caption_layout(words)
    lh, bh = 62, len(lines) * 62 + 44
    d.rounded_rectangle([55, 1395, W-55, 1395+bh], 38, fill=(0, 0, 0, 225))
    idx = 0
    for li, line in enumerate(lines):
        lw = sum(w for _, w in line) - 14
        x = (W - lw) / 2; y = 1418 + li * lh
        for w, ww in line:
            fo = font(FX, 47)
            if idx == cur_i:
                pop = 1 + 0.0 * math.sin(min(1, (t % 0.3) / 0.3) * math.pi)
                d.rounded_rectangle([x-6, y-4, x+ww-22, y+56], 16, fill=GOLD + (255,))
                d.text((x, y), w, font=font(FX, 47*pop), fill=(10, 10, 16, 255))
            else:
                d.text((x, y), w, font=fo, fill=WHITE + (255,))
            x += ww; idx += 1

ACCENTS = [CYAN, GOLD, GREEN, ACC, RED]
def frame(short, si, t, vdur, sdur, total_t, scene_start):
    tag, head, sub, kind, voice = short["scenes"][si]
    accent = ACCENTS[si % len(ACCENTS)]
    im = background(total_t, accent); d = ImageDraw.Draw(im)
    # whip-in
    whip = eoc(t / 0.18); xoff = (1 - whip) * 130
    if t < 0.12:
        d.rectangle([0, 0, W, H], fill=(255, 255, 255, int(90 * (1 - t / 0.12))))
    # progress segments (continuous)
    n = len(short["scenes"])
    for i in range(n):
        x0 = 60 + i * ((W - 120) // n); x1 = x0 + ((W - 120) // n) - 14
        d.rounded_rectangle([x0, 54, x1, 70], 8, fill=(70, 78, 100, 255))
        f = clamp((total_t - scene_start) / sdur) if i == si else (1 if i < si else 0)
        if f > 0.02:
            d.rounded_rectangle([x0, 54, max(x0+24, x0 + (x1-x0)*f), 70], 7, fill=WHITE + (255,))
    fo = font(FX, 40); d.text((70 + xoff, 105), tag, font=fo, fill=GOLD + (255,))
    txt = "JEE Guru"; tw = d.textlength(txt, font=fo)
    d.text((W - 70 - tw + xoff, 105), txt, font=fo, fill=MUT + (255,))
    # kinetic headline: word stagger pop
    y = 205; wi = 0
    for line in head.split("\n"):
        x = 70 + xoff
        for raw in line.split(" "):
            hot = raw.startswith("*"); w = raw.strip("*")
            q = eob((t - 0.05 - wi * 0.13) / 0.42)
            size = 108
            line_w = sum(d.textlength(x.strip("*") + " ", font=font(FB, size)) for x in line.split(" "))
            while line_w > 940 and size > 64:
                size -= 6
                line_w = sum(d.textlength(x.strip("*") + " ", font=font(FB, size)) for x in line.split(" "))
            if q > 0:
                fo = font(FB, size * (0.6 + 0.4 * q))
                d.text((x, y + (1-q) * 46), w, font=fo,
                       fill=(accent if hot else WHITE) + (int(255 * clamp(q)),))
                if hot and q > 0.7:  # underline swipe
                    uw = d.textlength(w, font=font(FB, size)) * eoc((t - 0.5 - wi*0.13) / 0.35)
                    if uw > 16:
                        d.rounded_rectangle([x, y + size + 14, x + uw, y + size + 26], 6,
                                            fill=accent + (255,))
            x += d.textlength(w + " ", font=font(FB, size)); wi += 1
        y += 122
    a = int(255 * eoc((t - 0.45) / 0.4))
    if a > 0:
        fo = font(FX, 53)
        words, lines, cur = sub.split(), [], ""
        for w in words:
            if d.textlength(cur + " " + w, font=fo) > 920 and cur: lines.append(cur); cur = w
            else: cur = (cur + " " + w).strip()
        if cur: lines.append(cur)
        for ln in lines:
            d.text((70 + xoff, y + 6), ln, font=fo, fill=CYAN + (a,)); y += 66
    diagram(d, kind, W//2 + int(xoff), 1000, t, t / sdur)
    draw_caption(d, voice, t, vdur)
    return im.convert("RGB")

# ---------- SFX ----------
def sfx_track(total, starts, sid="x"):
    sr = 44100; buf = np.zeros(int(total * sr) + sr, np.float32)
    def add(t0, sig, gain):
        i = int(t0 * sr); buf[i:i+len(sig)] += sig * gain
    tt = np.arange(int(.35*sr)) / sr
    impact = np.sin(2*np.pi*(120*np.exp(-tt*9)+45)*tt) * np.exp(-tt*11)
    tt2 = np.arange(int(.14*sr)) / sr
    pop = np.sin(2*np.pi*(700*np.exp(-tt2*16)+240)*tt2) * np.exp(-tt2*26)
    rng = np.random.default_rng(7); noise = rng.standard_normal(int(.3*sr)).astype(np.float32)
    whoosh = np.convolve(noise, np.ones(90)/90, "same") * np.sin(np.pi*np.arange(len(noise))/len(noise))**2
    for i, s in enumerate(starts):
        add(s, impact if i == 0 else whoosh, .5 if i == 0 else .35)
        add(s + 0.42, pop, .30); add(s + 1.15, pop, .18)
    path = os.path.join(OUT, f"sfx-{sid}.wav")
    import wave
    with wave.open(path, "wb") as wf:
        wf.setnchannels(1); wf.setsampwidth(2); wf.setframerate(sr)
        wf.writeframes((np.clip(buf, -1, 1) * 32767).astype(np.int16).tobytes())
    return path

def render(short):
    sid = short["id"]; scenes = short["scenes"]
    vdurs = [dur(os.path.join(ROOT, sid, f"s{i}.mp3")) for i in range(len(scenes))]
    sdurs = [v + 0.35 for v in vdurs]; starts = np.cumsum([0] + sdurs[:-1]).tolist()
    total = sum(sdurs)
    silent = os.path.join(OUT, sid + "-silent.mp4")
    proc = subprocess.Popen(["ffmpeg", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
        "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-", "-an", "-c:v", "libx264",
        "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", silent],
        stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for si in range(len(scenes)):
        for fi in range(int(sdurs[si] * FPS)):
            t = fi / FPS
            im = frame(short, si, t, vdurs[si], sdurs[si], starts[si] + t, starts[si])
            proc.stdin.write(im.tobytes())
        print(sid, "scene", si, flush=True)
    proc.stdin.close(); proc.wait()
    # voice track: concat with pads to scene durations
    inputs, filt = [], []
    for i in range(len(scenes)):
        inputs += ["-i", os.path.join(ROOT, sid, f"s{i}.mp3")]
        filt.append(f"[{i+1}:a]apad=whole_dur={sdurs[i]:.3f}[a{i}]")
    filt.append("".join(f"[a{i}]" for i in range(len(scenes))) +
                f"concat=n={len(scenes)}:v=0:a=1[voice]")
    sfx = sfx_track(total, starts, sid)
    out = os.path.join(OUT, sid + "-v2.mp4")
    subprocess.run(["ffmpeg", "-y", "-i", silent] + inputs + ["-i", sfx,
        "-filter_complex", ";".join(filt) +
        f";[voice][{len(scenes)+1}:a]amix=inputs=2:weights=1 0.55:normalize=0,"
        "loudnorm=I=-14:TP=-1.5:LRA=11[aout]",
        "-map", "0:v", "-map", "[aout]", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k",
        "-shortest", out], check=True, capture_output=True)
    # cover: hook landed frame
    cover = frame(short, 0, 1.1, vdurs[0], sdurs[0], 1.1, 0)
    cover.save(os.path.join(OUT, sid + "-v2-cover.png"))
    # contact sheet frames
    for tt in [0.4, 2.0]:
        subprocess.run(["ffmpeg", "-y", "-ss", str(tt), "-i", out, "-frames:v", "1",
            os.path.join(OUT, f"{sid}-v2-f{tt}.png")], capture_output=True)
    print("DONE", out, round(dur(out), 2), "s", flush=True)
    return out

if __name__ == "__main__":
    todo = SHORTS if len(sys.argv) < 2 else [s for s in SHORTS if sys.argv[1] in s["id"]]
    with Pool(len(todo)) as pool:
        print(pool.map(render, todo))
