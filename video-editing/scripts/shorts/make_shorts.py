#!/usr/bin/env python3
import asyncio, os, subprocess, json, math, textwrap
import edge_tts
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.expanduser("~/workspace/youtube/shorts")
W,H = 1080,1920
FB="/usr/share/fonts/truetype/noto/NotoSans-Black.ttf"
FX="/usr/share/fonts/truetype/noto/NotoSans-ExtraBold.ttf"
FR="/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf"
BG=(10,12,20); CARD=(22,27,42); WHITE=(245,247,255); MUT=(165,175,200)
ACC=(139,92,246); GOLD=(250,204,21); GREEN=(74,222,128); RED=(248,113,113); CYAN=(56,189,248)

def font(p,s): return ImageFont.truetype(p,s)
def wrap(d,text,f,maxw):
    words=text.split(); lines=[]; cur=""
    for w in words:
        t=(cur+" "+w).strip()
        if d.textlength(t,font=f)<=maxw: cur=t
        else: lines.append(cur); cur=w
    if cur: lines.append(cur)
    return lines
def draw_text(d,text,x,y,f,fill,maxw,lh=1.12,align="left"):
    for line in wrap(d,text,f,maxw):
        w=d.textlength(line,font=f)
        xx=x if align=="left" else x+(maxw-w)/2
        d.text((xx,y),line,font=f,fill=fill)
        y+=int(f.size*lh)
    return y

def diagram(d,kind,cx,cy):
    if kind=="gas":
        # balance / flask-ish: three gas bubbles vs solid block crossed
        for i,(lab,col) in enumerate([("N₂",CYAN),("H₂",GREEN),("NH₃",GOLD)]):
            x=cx-300+i*300
            d.ellipse([x-105,cy-105,x+105,cy+105],outline=col,width=10)
            f=font(FX,64); w=d.textlength(lab,font=f)
            d.text((x-w/2,cy-40),lab,font=f,fill=WHITE)
        d.rounded_rectangle([cx-170,cy+170,cx+170,cy+300],40,outline=RED,width=8)
        f=font(FX,52); t="SOLID X"; w=d.textlength(t,font=f)
        d.text((cx-w/2,cy+205),t,font=f,fill=RED)
        d.line([cx-190,cy+150,cx+190,cy+320],fill=RED,width=10)
    elif kind=="wheel":
        d.ellipse([cx-260,cy-260,cx+260,cy+260],outline=WHITE,width=12)
        d.ellipse([cx-28,cy-28,cx+28,cy+28],fill=WHITE)
        for a in range(0,360,45):
            x=cx+240*math.cos(math.radians(a)); y=cy+240*math.sin(math.radians(a))
            d.line([cx,cy,x,y],fill=MUT,width=7)
        d.line([cx-420,cy+265,cx+420,cy+265],fill=MUT,width=8)
        for x in range(cx-400,cx+420,70):
            d.line([x,cy+265,x-35,cy+310],fill=MUT,width=6)
        # friction arrow forward at contact
        d.line([cx,cy+265,cx+330,cy+265],fill=GREEN,width=16)
        d.polygon([(cx+330,cy+265),(cx+275,cy+232),(cx+275,cy+298)],fill=GREEN)
        f=font(FX,54); d.text((cx+60,cy+185),"friction",font=f,fill=GREEN)
        d.ellipse([cx-20,cy+245,cx+20,cy+285],fill=GOLD)
    elif kind=="books":
        cols=[RED,GOLD,CYAN,ACC]
        for i,c in enumerate(cols):
            x=cx-340+i*60; y=cy+180-i*95
            d.rounded_rectangle([x,y-70,x+560,y],18,fill=c)
            f=font(FX,44); d.text((x+28,y-58),f"MODULE {i+1}",font=f,fill=(15,15,25))
        f=font(FB,72); t="PYQ = 0"; w=d.textlength(t,font=f)
        d.text((cx-w/2,cy+215),t,font=f,fill=RED)
    elif kind=="app":
        d.rounded_rectangle([cx-250,cy-420,cx+250,cy+420],60,outline=WHITE,width=10,fill=CARD)
        d.ellipse([cx-70,cy-330,cx+70,cy-190],outline=ACC,width=10)
        d.ellipse([cx-22,cy-282,cx+22,cy-238],fill=ACC)
        for a in range(0,360,60):
            x=cx+62*math.cos(math.radians(a)); y=cy-260+62*math.sin(math.radians(a))
            d.ellipse([x-13,y-13,x+13,y+13],fill=CYAN)
        f=font(FB,58); t="JEE Guru"; w=d.textlength(t,font=f)
        d.text((cx-w/2,cy-150),t,font=f,fill=WHITE)
        for i,t in enumerate(["Concept Sheets","PYQ Drills","Teacher + pages"]):
            y=cy-40+i*120
            d.rounded_rectangle([cx-200,y,cx+200,y+88],30,fill=(35,42,66))
            f=font(FX,40); w=d.textlength(t,font=f)
            d.text((cx-w/2,y+20),t,font=f,fill=GREEN if i==1 else WHITE)
    elif kind=="formula":
        d.rounded_rectangle([cx-430,cy-130,cx+430,cy+130],40,fill=CARD,outline=ACC,width=6)
        f=font(FB,86); t="Kp = Kc(RT)^Δn"; w=d.textlength(t,font=f)
        d.text((cx-w/2,cy-55),t,font=f,fill=WHITE)
        f=font(FX,48); t="Δn = gas moles only"; w=d.textlength(t,font=f)
        d.text((cx-w/2,cy+185),t,font=f,fill=GOLD)

SHORTS=[
 dict(id="01-kp-kc-trap",title="Solids are NOT invited 😳 Kp Kc trap #JEE #Shorts",
  scenes=[
   ("CHEMISTRY · EQUILIBRIUM","Solids are\nNOT invited.","This one line kills marks every year.","gas","Solids are not invited. This one line kills marks in J E E every year."),
   ("THE TRAP","Count GAS\nmoles only.","Solids and liquids never enter Δn.","formula","Count gas moles only. Solids and liquids never enter delta n."),
   ("EXAMPLE","N₂ + 3H₂ → 2NH₃","Δn = 2 − (1+3) = −2","gas","Nitrogen plus three H two gives two ammonia. Delta n is two minus four, equal to minus two."),
   ("ANSWER","Kp = Kc ÷ (RT)²","Not Kp = Kc. Check Δn first.","formula","So K p is K c divided by R T squared. Always check delta n first."),
   ("JEE GURU · FREE","Traps like this,\nchapter by chapter.","Concept Sheets + PYQ drills. Link in bio.","app","J E E Guru has traps like this, chapter by chapter, with concept sheets and P Y Q drills. Free. Link in bio."),
  ]),
 dict(id="02-friction-forward",title="Friction pushes you FORWARD?! #JEEPhysics #Shorts",
  scenes=[
   ("PHYSICS · FRICTION","Friction can push\nyou FORWARD.","Yes. Your car proves it daily.","wheel","Friction can push you forward. Yes, your car proves it every day."),
   ("WHY?","Contact point\nis at rest.","Rolling without slipping: v = ωR","wheel","In rolling without slipping, the contact point is instantaneously at rest."),
   ("THE IDEA","Friction opposes\nslipping.","Not motion. Slipping.","wheel","Friction opposes slipping, not motion. That one word changes everything."),
   ("JEE TRAP","Direction?\nAsk the contact.","Which way would it slip without friction?","wheel","For direction, ask the contact point. Which way would it slip if friction vanished?"),
   ("JEE GURU · FREE","Concepts first.\nThen PYQs.","Teacher, sheets, drills. Link in bio.","app","J E E Guru teaches concepts first, then P Y Qs. Free. Link in bio."),
  ]),
 dict(id="03-modules-pyq-zero",title="Modules finished. PYQs zero. Percentile? #JEE #Shorts",
  scenes=[
   ("JEE REALITY CHECK","Modules finished.\nPYQs: zero.","Percentile? You already know.","books","Modules finished. P Y Qs zero. Percentile? You already know the answer."),
   ("THE WAR","Theory feels safe.\nPYQs tell truth.","JEE asks patterns, not chapters.","books","Theory feels safe. P Y Qs tell the truth. J E E asks patterns, not chapters."),
   ("FIX IT","1 concept →\n10 PYQs. Daily.","See the pattern. Then the trap.","app","Fix it. One concept, then ten P Y Qs, daily. See the pattern, then the trap."),
   ("JEE GURU · FREE","Built for\nPYQ-first study.","Sheets + drills + teacher. Link in bio.","app","J E E Guru is built for P Y Q first study. Sheets, drills and a teacher. Free. Link in bio."),
  ]),
]

async def tts(text,path):
    # Neerja via edge-tts is blocked by this VM proxy cert (known); use Muse tts, Indian feminine calm teacher voice
    subprocess.run(["/opt/hatch/bin/tts","speak","--voice","avocado_v2:vd3_vd2_r8_rep5k_2803_v068_28k_g5k",
      "--language","en","--speed","108","--output",path,"--text",text],check=True,capture_output=True)

def dur(path):
    out=subprocess.check_output(["ffprobe","-v","error","-show_entries","format=duration","-of","json",path])
    return float(json.loads(out)["format"]["duration"])

def scene_png(short,idx,total,scene,path):
    tag,head,sub,kind,voice=scene
    img=Image.new("RGB",(W,H),BG); d=ImageDraw.Draw(img)
    # glow bands
    for i in range(220):
        d.line([(0,i),(W,i)],fill=(10+i//14,12+i//22,20+i//9))
    # progress segments
    for i in range(total):
        x0=60+i*((W-120)//total); x1=x0+((W-120)//total)-14
        d.rounded_rectangle([x0,54,x1,68],7,fill=WHITE if i<=idx else (70,78,100))
    f=font(FX,40); d.text((70,105),tag,font=f,fill=GOLD)
    f=font(FX,40); t="JEE Guru"; w=d.textlength(t,font=f); d.text((W-70-w,105),t,font=f,fill=MUT)
    y=210
    for line in head.split("\n"):
        f=font(FB,104)
        while d.textlength(line,font=f)>920 and f.size>60: f=font(FB,f.size-6)
        d.text((70,y),line,font=f,fill=WHITE); y+=int(f.size*1.08)
    y+=18
    y=draw_text(d,sub,70,y,font(FX,54),CYAN,920,1.18)
    diagram(d,kind,W//2,1080)
    # caption = voice, safe zone above bottom 300
    cap=voice.replace("J E E","JEE").replace("P Y Q","PYQ")
    d.rounded_rectangle([60,1400,W-60,1595],36,fill=(0,0,0))
    draw_text(d,cap,95,1428,font(FX,46),WHITE,890,1.2,align="center")
    img.save(path)

async def main():
    for s in SHORTS:
        d=os.path.join(ROOT,s["id"]); os.makedirs(d,exist_ok=True)
        clips=[]
        for i,scene in enumerate(s["scenes"]):
            png=os.path.join(d,f"s{i}.png"); mp3=os.path.join(d,f"s{i}.mp3"); clip=os.path.join(d,f"c{i}.mp4")
            scene_png(s,i,len(s["scenes"]),scene,png)
            await tts(scene[4],mp3) if not os.path.exists(mp3) else None
            dd=dur(mp3)+0.35
            subprocess.run(["ffmpeg","-y","-loop","1","-i",png,"-i",mp3,"-t",str(dd),
              "-vf","scale=1080:1920,fps=30,format=yuv420p",
              "-c:v","libx264","-preset","medium","-crf","19","-c:a","aac","-b:a","160k","-shortest",clip],
              check=True,capture_output=True)
            clips.append(clip); print(s["id"],i,round(dd,2))
        lst=os.path.join(d,"list.txt")
        open(lst,"w").write("".join(f"file '{c}'\n" for c in clips))
        out=os.path.join(ROOT,s["id"]+".mp4")
        subprocess.run(["ffmpeg","-y","-f","concat","-safe","0","-i",lst,"-c","copy",out],check=True,capture_output=True)
        # cover = first scene
        subprocess.run(["cp",os.path.join(d,"s0.png"),os.path.join(ROOT,s["id"]+"-cover.png")],check=True)
        print("DONE",out,round(dur(out),2),"s")

asyncio.run(main())
