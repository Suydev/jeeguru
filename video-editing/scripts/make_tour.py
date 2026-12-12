#!/usr/bin/env python3
import os, subprocess, json, math
from PIL import Image, ImageDraw, ImageFont, ImageFilter
ROOT=os.path.dirname(os.path.abspath(__file__)); W,H,FPS=1920,1080,24
BG=(27,33,38); PANEL=(32,42,50); LAV=(165,180,252); GOLD=(255,190,80); WHITE=(246,246,252); MUT=(180,190,205)
FP="shots/"
# headline, sub, image, crop_top_frac, devanagari tts, roman caption
SCENES=[
("Mock marks stuck?","One free workspace. Notes + PYQs, together.",FP+"01-home-signed-in.png",0,
 "मॉक के मार्क्स अटके हैं? ये है जे ई ई गुरु, नोट्स और पी वाई क्यू एक साथ।",
 "Mock ke marks atke hain? Ye hai JEE Guru, notes aur PYQ ek saath."),
("Ask. Get evidence.","Teacher cites the exact notes page.",ROOT+"/shots/04-teacher-answer-light-780x1688.png",0,
 "डाउट पूछो। टीचर कॉन्सेप्ट पहले सिखाता है, और नोट्स का exact पेज भी दिखाता है।",
 "Doubt poochho. Teacher concept pehle sikhata hai, aur notes ka exact page bhi dikhata hai."),
("Deep Concept Sheets","Gravitation: 8 topics, 173 PYQs linked.", "shots/gravitation.png",0.08,
 "कॉन्सेप्ट शीट्स अब डीप हैं। ग्रैविटेशन में आठ टॉपिक्स, और एक सौ तिहत्तर पी वाई क्यू जुड़े हैं।",
 "Concept Sheets ab deep hain. Gravitation mein 8 topics, aur 173 PYQ jude hain."),
("Highlights that teach","Gold key lines, page chips, notes diagrams.",FP+"07-chem-topic-sheet-03.png",0,
 "हर आइडिया में गोल्ड हाइलाइट, पेज चिप, और नोट्स का डायग्राम वहीं attached है।",
 "Har idea mein gold highlight, page chip, aur notes ka diagram wahin attached hai."),
("Derivations, step by step","566 derivations. Assumptions + traps after.", "shots/derivations.png",0.03,
 "चैप्टर के end में derivations हैं, step by step। साथ में assumptions और traps भी।",
 "Chapter ke end mein derivations hain, step by step. Saath mein assumptions aur traps bhi."),
("Unique PYQ drills","Real questions. Check answer at once.",ROOT+"/shots2/05-pyq-drill-question-mobile-780x1688.png",0,
 "प्रैक्टिस मतलब drills, fake test नहीं। Real पी वाई क्यू करो, answer तुरंत check करो।",
 "Practice matlab drills, fake test nahi. Real PYQ karo, answer turant check karo."),
("Walk board","Line by line, voice, your turn to think.","BOARD",0,
 "अटको तो walk board पर line by line solve करता है, फिर तुम्हारी turn आती है।",
 "Atko to walk board par line by line solve karta hai, phir tumhari turn aati hai."),
("Guru Studio","Custom notes and practice, made for you.",ROOT+"/shots/06-guru-studio-390x844.png",0,
 "गुरु स्टूडियो तुम्हारे लिए custom notes और practice sets बनाता है।",
 "Guru Studio tumhare liye custom notes aur practice sets banata hai."),
("Start free today","jeeguru.dpdns.org — one chapter today.",FP+"01-home-signed-in.png",0,
 "जे ई ई गुरु free है, jeeguru dot dpdns dot org पर। आज एक chapter से शुरू करो।",
 "JEE Guru free hai, jeeguru dot dpdns dot org par. Aaj ek chapter se shuru karo."),
]
def font(sz,bold=True):
 p="/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
 return ImageFont.truetype(p,sz)
def dur(p):
 o=subprocess.check_output(["ffprobe","-v","quiet","-print_format","json","-show_format",p]); return float(json.loads(o)["format"]["duration"])
def voices():
 ps=[]
 for i,c in enumerate(SCENES):
  p=os.path.join(ROOT,f"v9-voice-{i}.mp3"); ps.append(p)
  if os.path.exists(p) and os.path.getsize(p)>1000: continue
  subprocess.run(["/opt/hatch/bin/tts","speak","--voice","avocado_v2:miles","--language","hi","--speed","96","--output",p,"--text",c[4]],check=True,capture_output=True)
 return ps
def rmask(w,h,r):
 m=Image.new("L",(w,h),0); ImageDraw.Draw(m).rounded_rectangle([0,0,w-1,h-1],r,fill=255); return m
def board(w,h,prog):
 im=Image.new("RGB",(w,h),(16,18,28)); d=ImageDraw.Draw(im)
 d.text((44,44),"Walk board",font=font(52),fill=WHITE); d.text((44,120),"Friction opposes",font=font(46),fill=WHITE); d.text((44,180),"slipping, not motion.",font=font(42),fill=GOLD)
 gy=int(h*0.62); d.line([50,gy,w-50,gy],fill=MUT,width=5)
 for x in range(70,w-60,52): d.line([x,gy,x-24,gy+28],fill=MUT,width=4)
 bx=int(w*0.28); d.rounded_rectangle([bx,gy-110,bx+180,gy],16,outline=WHITE,width=6)
 a=min(1,prog*1.5); d.line([bx+180,gy-55,bx+180+int(180*a),gy-55],fill=GOLD,width=10)
 d.polygon([(bx+180+int(180*a),gy-55),(bx+145+int(180*a),gy-82),(bx+145+int(180*a),gy-28)],fill=GOLD)
 d.ellipse([36,300,84,348],outline=(255,70,70),width=7)
 d.rounded_rectangle([44,h-130,w-44,h-50],36,fill=(139,92,246)); t="Your turn"; d.text(((w-d.textlength(t,font=font(42)))//2,h-112),t,font=font(42),fill=WHITE)
 return im
def wrap(d,text,f,mw):
 lines=[];cur=""
 for wd in text.split():
  t=(cur+" "+wd).strip()
  if d.textlength(t,font=f)<=mw: cur=t
  else: lines.append(cur);cur=wd
 if cur:lines.append(cur)
 return lines
_BG=None
def _bg():
 global _BG
 if _BG is None:
  im=Image.new("RGB",(W,H),BG); glow=Image.new("RGB",(W,H),(0,0,0)); gd=ImageDraw.Draw(glow); gd.ellipse([900,-300,2100,700],fill=(38,42,86)); _BG=Image.blend(im,glow.filter(ImageFilter.GaussianBlur(150)),0.55)
 return _BG
_BG=_bg()
_SCR={}
def frame(scene,t,total):
 head,sub,path,ct,_,cap=scene; prog=min(1,t/max(total,0.1))
 im=_BG.copy(); d=ImageDraw.Draw(im,"RGBA")
 # progress
 d.rectangle([0,0,W*prog,8],fill=LAV)
 d.text((80,90),"JEE GURU  •  TOUR",font=font(30),fill=LAV)
 y=190
 for ln in wrap(d,head,font(84),920):
  d.text((80,y),ln,font=font(84),fill=WHITE); y+=100
 y+=20
 for ln in wrap(d,sub,font(42,False),900):
  d.text((80,y),ln,font=font(42,False),fill=MUT); y+=56
 # trust chips
 chips=["FREE","JEE MAIN 2027","NOTES + PYQs"]
 x=80
 for ch in chips:
  w=int(d.textlength(ch,font=font(26)))+36; d.rounded_rectangle([x,620,x+w,672],26,fill=PANEL,outline=LAV,width=2); d.text((x+18,633),ch,font=font(26),fill=WHITE); x+=w+18
 # caption karaoke
 words=cap.split(); active=int(prog*len(words))
 # wrap caption into lines of words
 lines=[];cur=[]
 for i,wd in enumerate(words):
  if d.textlength(" ".join([w for _,w in cur]+[wd]),font=font(40))>920 and cur: lines.append(cur);cur=[]
  cur.append((i,wd))
 if cur:lines.append(cur)
 cy=760
 d.rounded_rectangle([64,cy-24,1040,cy+24+len(lines)*54],28,fill=(10,12,18,225))
 for line in lines:
  x=88
  for i,wd in line:
   col=GOLD if i==active else WHITE; d.text((x,cy),wd,font=font(40),fill=col); x+=d.textlength(wd+" ",font=font(40))
  cy+=54
 d.text((80,1010),"jeeguru.dpdns.org",font=font(30),fill=MUT)
 # phone large readable
 px,py,pw,ph=1140,45,680,990
 d.rounded_rectangle([px,py+24,px+pw,py+ph+24],64,fill=(12,14,18))
 d.rounded_rectangle([px,py,px+pw,py+ph],64,fill=(8,8,12),outline=(120,125,150),width=3)
 iw,ih=pw-28,ph-28
 if path=="BOARD": scr=board(iw,ih,prog)
 else:
  if path not in _SCR:
   raw=Image.open(path).convert("RGB"); raw=raw.crop((0,int(raw.height*ct),raw.width,raw.height))
   s=iw/raw.width; r=raw.resize((iw,int(raw.height*s)),Image.LANCZOS); _SCR[path]=r  # v10: whole app width, no side crop
  raw=_SCR[path]
  maxoff=max(0,raw.height-ih); off=int(maxoff*(0.12 if 'derivations' in path else 0.35)*prog)  # gentle pan, not to bottom
  scr=Image.new("RGB",(iw,ih),(16,18,28)); scr.paste(raw,(0,-off))
 im.paste(scr,(px+14,py+14),rmask(iw,ih,52))
 return im
def main():
 vs=voices(); durs=[dur(p)+0.35 for p in vs]; print("durs",durs,"total",sum(durs))
 # audio concat with pads
 inputs=[]; filt=""
 for i,p in enumerate(vs): inputs+=["-i",p]; filt+=f"[{i}:a]apad=pad_dur=0.35,atrim=0:{durs[i]:.3f}[a{i}];"
 filt+="".join(f"[a{i}]" for i in range(len(vs)))+f"concat=n={len(vs)}:v=0:a=1,loudnorm=I=-14:TP=-1[aout]"
 subprocess.run(["ffmpeg","-y",*inputs,"-filter_complex",filt,"-map","[aout]","-c:a","aac","-b:a","160k",os.path.join(ROOT,"v10-audio-raw.m4a")],check=True,capture_output=True)
 subprocess.run(["python3","../improved-voice/improve_voice.py",os.path.join(ROOT,"v10-audio-raw.m4a"),os.path.join(ROOT,"v10-audio-improved.mp3")],check=True)
 proc=subprocess.Popen(["ffmpeg","-y","-f","rawvideo","-pix_fmt","rgb24","-s",f"{W}x{H}","-r",str(FPS),"-i","-","-i",os.path.join(ROOT,"v10-audio-improved.mp3"),"-c:v","libx264","-pix_fmt","yuv420p","-crf","19","-preset","veryfast","-c:a","aac","-shortest",os.path.join(ROOT,"jeeguru-tour-v10.mp4")],stdin=subprocess.PIPE,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 for si,scene in enumerate(SCENES):
  n=int(durs[si]*FPS)
  for f in range(n): proc.stdin.write(frame(scene,f/FPS,durs[si]).tobytes())
 proc.stdin.close(); proc.wait(); print("done",proc.returncode)
 # chapters
 t=0; lines=[]
 for i,c in enumerate(SCENES): lines.append(f"{int(t//60):02d}:{int(t%60):02d} {c[0]}"); t+=durs[i]
 open(os.path.join(ROOT,"chapters-v10.txt"),"w").write("\n".join(lines)+"\n")
if __name__=="__main__": main()
