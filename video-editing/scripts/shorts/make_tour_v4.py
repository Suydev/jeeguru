#!/usr/bin/env python3
"""JEE Guru tour v2 premium: desktop browser + phone side by side, travelling
light border on active device, spring cursor/tap, masked headline rise,
karaoke captions = voice. Techniques from MIT repos studied in
GITHUB-ANIMATION-RESEARCH.md (snapcn geometry, bueno cursor, app-launch
springs, Magic UI border-beam idea) reimplemented in PIL."""
import os, subprocess, json, math, sys
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageOps

ROOT = os.path.dirname(os.path.abspath(__file__))
W, H, FPS = 1920, 1080, 24
BG = (10, 10, 18); VIO = (139, 92, 246); GOLD = (255, 190, 80)
WHITE = (246, 246, 252); MUT = (165, 165, 190); BLUE = (96, 150, 255)
_FC = {}
def font(sz, bold=True):
    if (sz, bold) in _FC: return _FC[(sz, bold)]
    p = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
    f = ImageFont.truetype(p, sz); _FC[(sz, bold)] = f; return f

# headline, desktop shot, phone shot(s) [tap swaps], active, tap target in active (fx,fy), voice
S = "shots/"; S2 = "shots2/"
SCENES = [
 ("Mock marks stuck?", S+"01-landing-desktop-1440x900.png", [S+"02-landing-mobile-390x844.png"], "desk", (0.30,0.42),
  "Mock marks stuck? This is JEE Guru, a free study workspace for JEE Main and Advanced. Phone or desktop, same account, same progress."),
 ("Ask the teacher", S2+"10-home-desktop-1440x900.png", [S+"04-teacher-answer-light-780x1688.png"], "phone", (0.5,0.90),
  "Ask any doubt. The teacher teaches concept first, cites the exact notes page, and brings matching previous year questions."),
 ("Search everything", S2+"10-home-desktop-1440x900.png", [S2+"02-search-friction-mobile-780x1688.png"], "phone", (0.5,0.42),
  "One search finds everything. Questions, concept sheets, notes and diagrams, grouped by source. Type friction, get friction."),
 ("Concept Sheets", S2+"11-concept-sheets-desktop-1440x900.png", [S2+"03-concept-sheet-friction-mobile-780x1688.png", S2+"04-concept-topic-detail-mobile-780x1688.png"], "phone", (0.5,0.55),
  "Concept Sheets are built chapter by chapter from the full notes and every previous year question. Core ideas, formulas with conditions, patterns and traps. Tap a topic, read it in four steps."),
 ("PYQ drills", S2+"11-concept-sheets-desktop-1440x900.png", [S2+"05-pyq-drill-question-mobile-780x1688.png"], "phone", (0.5,0.70),
  "Practice is drills, not fake tests. Attempt one real previous year question, check the answer at once, and your time per question is recorded."),
 ("Walk with voice", S2+"10-home-desktop-1440x900.png", ["BOARD"], "phone", (0.5,0.78),
  "Stuck? The walk solves it on a board, line by line, with voice and a red pointer. It stops and asks your turn, so you think, not just watch."),
 ("Scroll Reels", S2+"10-home-desktop-1440x900.png", [S2+"07-scroll-reels-mobile-780x1688.png"], "phone", (0.5,0.62),
  "Scroll Reels teach one idea slowly. Hook, see it step by step, think, then the safe move. Study that feels like scrolling."),
 ("Guru Studio", S2+"11-concept-sheets-desktop-1440x900.png", [S+"06-guru-studio-390x844.png"], "phone", (0.72,0.30),
  "Guru Studio makes things for you. Custom notes, practice sets and explanations, and it remembers your weak points between sessions."),
 ("Stats that target you", S2+"12-study-stats-desktop-1440x900.png", [S2+"08-study-stats-mobile-780x1688.png"], "desk", (0.45,0.45),
  "Your stats and Doubt Deck remember what you got wrong, so revision targets your real weak chapters, not random ones."),
 ("Start free today", S+"01-landing-desktop-1440x900.png", [S+"02-landing-mobile-390x844.png"], "phone", (0.5,0.55),
  "JEE Guru is free at jeeguru dot dpdns dot org. Link is in the description and pinned comment. Start with one chapter today."),
]

def dur(p):
    out = subprocess.check_output(["ffprobe","-v","quiet","-print_format","json","-show_format",p])
    return float(json.loads(out)["format"]["duration"])

def voices():
    ps = []
    for i, c in enumerate(SCENES):
        p = os.path.join(ROOT, f"v2-voice-{i}.mp3"); ps.append(p)
        if os.path.exists(p) and os.path.getsize(p) > 1000: continue
        subprocess.run(["/opt/hatch/bin/tts","speak","--voice",
          "avocado_v2:vd3_vd2_r8_rep5k_2803_v068_28k_g5k","--language","en",
          "--speed","108","--output",p,"--text",c[5]], check=True, capture_output=True)
    return ps

def cover(im, w, h, top=0.0):
    im = im.convert("RGB"); s = max(w/im.width, h/im.height)
    im = im.resize((int(im.width*s+1), int(im.height*s+1)), Image.LANCZOS)
    x = (im.width-w)//2; y = int((im.height-h)*top)
    return im.crop((x, y, x+w, y+h))

def rmask(w, h, r):
    m = Image.new("L", (w, h), 0); d = ImageDraw.Draw(m)
    d.rounded_rectangle([0,0,w-1,h-1], r, fill=255); return m

def board_image(w, h, prog):
    """Animated walk board illustration (no clean board screenshot exists)."""
    im = Image.new("RGB", (w, h), (16,18,28)); d = ImageDraw.Draw(im, "RGBA")
    d.text((36,40), "Walk  •  Friction", font=font(34), fill=WHITE)
    for i, lab in enumerate(["Read","Plan","Solve","Check"]):
        x = 30+i*86; on = prog > i/4
        d.rounded_rectangle([x,104,x+78,146],20, fill=VIO if on else (40,42,60))
        d.text((x+10,114), lab, font=font(20), fill=WHITE)
    lines = ["Friction opposes", "slipping, not", "motion itself.", "", "Foot pushes road", "back. Road pushes", "you forward."]
    n = int(prog*len(lines)*1.4)
    y = 230
    for i, ln in enumerate(lines[:max(1,n)]):
        d.text((40,y), ln, font=font(27), fill=WHITE if i<2 else (210,215,235)); y += 50
    # diagram: ground + arrow
    gy = int(h*0.78); d.line([50,gy,w-50,gy], fill=MUT, width=4)
    for x in range(60, w-60, 46): d.line([x,gy,x-22,gy+26], fill=MUT, width=3)
    bx = int(w*0.30); d.rounded_rectangle([bx,gy-84,bx+130,gy],14, outline=WHITE, width=5)
    a = min(1, prog*1.6)
    d.line([bx+130,gy-42,bx+130+int(110*a),gy-42], fill=GOLD, width=8)
    d.polygon([(bx+130+int(110*a),gy-42),(bx+104+int(110*a),gy-62),(bx+104+int(110*a),gy-22)], fill=GOLD)
    # red pointer circle on current line
    py = 244 + min(5, max(0,n-1))*50
    d.ellipse([30,py-14,64,py+20], outline=(255,70,70), width=6)
    d.rounded_rectangle([36,h-190,w-36,h-110],28, fill=VIO)
    tw=d.textlength("Your turn",font=font(34)); d.text(((w-tw)//2,h-172), "Your turn", font=font(34), fill=WHITE)
    return im

# device geometry
DESK = (40, 250, 1170, 640)      # x,y,w,h browser window
PHONE = (1300, 56, 452, 880)    # x,y,w,h
def device_base(kind, shot_path, prog=1.0):
    x,y,w,h = DESK if kind=="desk" else PHONE
    layer = Image.new("RGBA", (W,H), (0,0,0,0)); d = ImageDraw.Draw(layer)
    # shadow
    sh = Image.new("RGBA",(W,H),(0,0,0,0)); sd = ImageDraw.Draw(sh)
    sd.rounded_rectangle([x,y+26,x+w,y+h+26], 36 if kind=="phone" else 22, fill=(0,0,0,120))
    layer.alpha_composite(sh.filter(ImageFilter.GaussianBlur(28)))
    if kind == "desk":
        d.rounded_rectangle([x,y,x+w,y+h],22, fill=(24,25,36), outline=(70,72,95), width=2)
        for i,c in enumerate([(255,95,86),(255,189,46),(39,201,63)]):
            d.ellipse([x+22+i*30,y+18,x+40+i*30,y+36], fill=c)
        d.rounded_rectangle([x+130,y+12,x+620,y+44],16, fill=(38,40,56))
        d.text((x+152,y+17), "jeeguru.dpdns.org", font=font(19,False), fill=MUT)
        raw=board_image(1146,564,0.9) if shot_path=="BOARD" else Image.open(os.path.join(ROOT,shot_path)); raw=raw.crop((int(raw.width*0.16),0,raw.width,int(raw.height*0.92))) if raw.width>raw.height and "landing" not in shot_path else raw; scr = cover(raw, w-24, h-76, top=0.0)
        # blur dummy account name top-right
        pass
        layer.paste(scr, (x+12,y+58), rmask(w-24,h-76,14))
    else:
        d.rounded_rectangle([x,y,x+w,y+h],58, fill=(8,8,12), outline=(90,92,115), width=3)
        for by,bh in [(190,54),(270,90),(380,90)]:
            d.rounded_rectangle([x+w-2,y+by,x+w+5,y+by+bh],3, fill=(70,72,90))
        iw, ih = w-28, h-28
        if shot_path == "BOARD":
            scr = board_image(iw, ih, prog)
        else:
            scr = cover(Image.open(os.path.join(ROOT,shot_path)), iw, ih, top=0.0)
        layer.paste(scr, (x+14,y+14), rmask(iw,ih,46))
        pass
    return layer

def border_path(x,y,w,h,r,step=6):
    pts=[]
    def line(x1,y1,x2,y2):
        n=max(1,int(math.hypot(x2-x1,y2-y1)/step))
        for i in range(n): pts.append((x1+(x2-x1)*i/n, y1+(y2-y1)*i/n))
    def arc(cx,cy,a1,a2):
        n=max(2,int(abs(a2-a1)*r/step))
        for i in range(n):
            a=a1+(a2-a1)*i/n; pts.append((cx+r*math.cos(a), cy+r*math.sin(a)))
    line(x+r,y,x+w-r,y); arc(x+w-r,y+r,-math.pi/2,0)
    line(x+w,y+r,x+w,y+h-r); arc(x+w-r,y+h-r,0,math.pi/2)
    line(x+w-r,y+h,x+r,y+h); arc(x+r,y+h-r,math.pi/2,math.pi)
    line(x,y+h-r,x,y+r); arc(x+r,y+r,math.pi,3*math.pi/2)
    return pts

PATHS = {"desk": border_path(*DESK,22), "phone": border_path(*PHONE,58)}
_BEAM={}
def beam(img, kind, t, alpha=1.0):
    key=(kind,int((t/5.5)%1*60),round(alpha,1))
    if key in _BEAM:
        img.alpha_composite(_BEAM[key]); return
    _orig=img.copy()
    pts = PATHS[kind]; n=len(pts); head=int((t/5.5)%1*n); tail=int(n*0.18)
    glow = Image.new("RGBA",(W,H),(0,0,0,0)); gd=ImageDraw.Draw(glow)
    crisp = Image.new("RGBA",(W,H),(0,0,0,0)); cd=ImageDraw.Draw(crisp)
    for i in range(tail):
        p1=pts[(head-i)%n]; p2=pts[(head-i-1)%n]; k=1-i/tail
        col=tuple(int(GOLD[j]*k+BLUE[j]*(1-k)) for j in range(3))
        gd.line([p1,p2], fill=col+(int(150*k*alpha),), width=16)
        cd.line([p1,p2], fill=col+(int(255*k*alpha),), width=5)
    lay=Image.new("RGBA",(W,H),(0,0,0,0))
    lay.alpha_composite(glow.filter(ImageFilter.GaussianBlur(14)))
    lay.alpha_composite(crisp)
    _BEAM[key]=lay; img.alpha_composite(lay)

def ease_out(t): return 1-(1-min(max(t,0),1))**3
def spring(t, dur=0.7):
    if t<=0: return 0.0
    w=2*math.pi/dur; return 1-math.exp(-w*t)*(1+w*t)

def wrap(d,text,f,mw):
    lines=[]; cur=""
    for wd in text.split():
        t=(cur+" "+wd).strip()
        if d.textlength(t,font=f)<=mw: cur=t
        else: lines.append(cur); cur=wd
    if cur: lines.append(cur)
    return lines

_BG=None
def bg_frame(t):
    global _BG
    if _BG is not None: return _BG.copy()
    im = Image.new("RGB",(W,H),BG)
    glow = Image.new("RGB",(W,H),(0,0,0)); gd=ImageDraw.Draw(glow)
    cx,cy=960+int(220*math.sin(t*0.25)),430
    gd.ellipse([cx-620,cy-380,cx+620,cy+380], fill=(42,26,86))
    gd.ellipse([1500,760,2150,1250], fill=(18,34,70))
    im = Image.blend(im, Image.blend(im, glow.filter(ImageFilter.GaussianBlur(160)), 0.85), 0.9)
    _BG=im.convert("RGBA"); return _BG.copy()

_cache={}; _bcache={}
def _board_cache(p):
    if p not in _bcache: _bcache[p]=device_base("phone","BOARD",prog=p)
    return _bcache[p]
def scene_layers(ci):
    if ci in _cache: return _cache[ci]
    head, desk, phones, active, tap, voice = SCENES[ci]
    desk_shot = desk
    layers = [device_base("desk", desk_shot)] + [device_base("phone", p, prog=0.85) for p in phones]
    _cache[ci]=layers; return layers

def frame(ci, t, vdur, sdur, gt):
    head, desk, phones, active, tap, voice = SCENES[ci]
    img = bg_frame(gt)
    layers = scene_layers(ci)
    # entry: devices rise+fade 0.9s
    e = ease_out((t+0.55)/0.9); dy = int(70*(1-e))
    desk_l = layers[0]
    # phone shot swap at tap time
    tap_t = min(vdur*0.55, sdur-2.2)
    pi = 1
    if len(phones)>1 and t>tap_t+0.12: pi=2
    phone_l = layers[pi]
    if phones[0]=="BOARD":
        phone_l = _board_cache(round(min(1,t/max(vdur,1)*1.15)*12)/12)
    for lay, is_active in [(desk_l, active=="desk"), (phone_l, active=="phone")]:
        tmp = lay
        if e<1:
            tmp = lay.copy(); a=tmp.getchannel("A").point(lambda v:int(v*e)); tmp.putalpha(a)
        img.alpha_composite(tmp, (0,dy if is_active else int(dy*0.6)))
    # float active gently after entry
    # light border on active
    beam(img, active, gt, alpha=min(1,t/0.6))
    d = ImageDraw.Draw(img,"RGBA")
    # headline masked word rise top-left
    words=head.split(); x=64; y=54
    d.text((64,34), f"{ci+1:02d} / {len(SCENES)}", font=font(26), fill=VIO)
    for i,wd in enumerate(words):
        p=spring(t+0.45-i*0.055,0.7); off=int(64*(1-p))
        clip=Image.new("RGBA",(W,110),(0,0,0,0)); cd=ImageDraw.Draw(clip)
        cd.text((x,8+off), wd, font=font(58), fill=WHITE)
        img.alpha_composite(clip,(0,y))
        x+=int(d.textlength(wd,font=font(58)))+18
    d.rounded_rectangle([64,150,64+int(180*ease_out(t/0.8)),158],4,fill=GOLD)
    d.text((W-430,52),"JEE GURU  •  jeeguru.dpdns.org",font=font(27),fill=MUT)
    # cursor / fingertip glide to tap target, press+ripple at tap_t
    ax,ay,aw,ah = DESK if active=="desk" else PHONE
    tx,ty = ax+aw*tap[0], ay+ah*tap[1]
    sx,sy = ax+aw*0.5, ay+ah*0.55
    k=ease_out((t-0.8)/max(tap_t-0.8,0.1))
    cx=sx+(tx-sx)*k; cy=sy+(ty-sy)*k-math.sin(k*math.pi)*min(36,abs(tx-sx)*0.07+18)
    if t>tap_t:
        r=8+38*ease_out((t-tap_t)/0.5); al=max(0,1-(t-tap_t)/0.5)
        d.ellipse([tx-r,ty-r,tx+r,ty+r],outline=(255,210,90,int(230*al)),width=5)
        d.ellipse([tx-r*0.55,ty-r*0.55,tx+r*0.55,ty+r*0.55],fill=(255,210,90,int(22*al)))
    press = 0.82 if tap_t<=t<tap_t+0.12 else 1.0
    if active=="desk":
        s=42*press
        d.polygon([(cx,cy),(cx,cy+s),(cx+s*0.32,cy+s*0.76),(cx+s*0.55,cy+s*1.18),(cx+s*0.78,cy+s*1.05),(cx+s*0.55,cy+s*0.68),(cx+s*0.95,cy+s*0.68)],fill=WHITE,outline=(0,0,0))
    else:
        r=15*press
        d.ellipse([cx-r,cy-r,cx+r,cy+r],fill=(255,255,255,70),outline=WHITE,width=4)
        d.ellipse([cx-4,cy-4,cx+4,cy+4],fill=WHITE)
    # karaoke caption pill (never overlaps footer: footer is top-right)
    vw=voice.split(); shown=max(1,int(len(vw)*min(t/max(vdur,0.1),1)))
    chunk_start=max(0,(shown-1)//13*13); voice=" ".join(vw[chunk_start:chunk_start+13]); shown=shown-chunk_start
    cap_lines=wrap(d,voice,font(34),1680)[-2:]
    # rebuild shown text lines with highlight on last shown word
    d.rounded_rectangle([90,H-132,W-90,H-30],26,fill=(0,0,0,205),outline=(80,82,110),width=2)
    # simple: draw full caption dim, shown part bright, centred per line
    all_lines=wrap(d,voice,font(34),1680)
    # map word index to lines
    idx=0; yy=H-118 if len(all_lines)>1 else H-104
    for ln in all_lines[-2:]:
        lw=ln.split(); total=d.textlength(ln,font=font(34)); xx=(W-total)//2
        for wd in lw:
            col=WHITE if idx<shown else (120,122,145)
            if idx==shown-1: col=GOLD
            d.text((xx,yy),wd,font=font(34),fill=col)
            xx+=d.textlength(wd+" ",font=font(34)); idx+=1
        yy+=48
    d.rectangle([0,H-7,int(W*(ci+min(t/sdur,1))/len(SCENES)),H],fill=VIO)
    return img.convert("RGB")

def main():
    vs=voices(); vd=[dur(p) for p in vs]; sd=[v+0.55 for v in vd]
    starts=[]; acc=0
    for s in sd: starts.append(acc); acc+=s
    print("scenes",[round(x,1) for x in sd],"total",round(acc,1),flush=True)
    with open(os.path.join(ROOT,"chapters-v4.txt"),"w") as f:
        for c,s in zip(SCENES,starts): f.write(f"{int(s//60):02d}:{int(s%60):02d} {c[0]}\n")
    if "--stills" in sys.argv:
        for ci in range(len(SCENES)):
            frame(ci, sd[ci]*0.62, vd[ci], sd[ci], starts[ci]+sd[ci]*0.62).save(os.path.join(ROOT,f"still-{ci:02d}.jpg"),quality=88)
        print("stills done"); return
    proc=subprocess.Popen(["ffmpeg","-y","-v","error","-f","rawvideo","-pix_fmt","rgb24",
      "-s",f"{W}x{H}","-r",str(FPS),"-i","-","-an","-c:v","libx264","-preset","medium",
      "-pix_fmt","yuv420p","-crf","18",os.path.join(ROOT,"silent-v4.mp4")],stdin=subprocess.PIPE)
    gt=0.0
    for ci in range(len(SCENES)):
        n=int(sd[ci]*FPS)
        for fi in range(n):
            proc.stdin.write(frame(ci,fi/FPS,vd[ci],sd[ci],gt+fi/FPS).tobytes())
        gt+=sd[ci]; print("scene",ci,"done",flush=True)
    proc.stdin.close(); proc.wait()
    inputs=[]; filt=[]
    for i,p in enumerate(vs): inputs+=["-i",p]
    for i in range(len(SCENES)): filt.append(f"[{i+1}:a]apad,atrim=0:{sd[i]:.3f}[a{i}]")
    filt.append("".join(f"[a{i}]" for i in range(len(SCENES)))+f"concat=n={len(SCENES)}:v=0:a=1,loudnorm=I=-16:TP=-1.5[a]")
    subprocess.run(["ffmpeg","-y","-v","error","-i",os.path.join(ROOT,"silent-v4.mp4")]+inputs+
      ["-filter_complex",";".join(filt),"-map","0:v","-map","[a]","-c:v","copy","-c:a","aac","-shortest",
       os.path.join(ROOT,"jeeguru-tour-v4.mp4")],check=True)
    print("done jeeguru-tour-v4.mp4")

if __name__=="__main__": main()
