#!/usr/bin/env python3
"""Feature demo videos, tour template (Suyash 2026-12-12).
Phone left, whole app visible; right text updates per step.
Inside phone: automatic actions only - typing, tap ripple, auto-scroll,
screen change. Tabs/nav themselves are never shown as a manual tour.
Voice: Miles Hinglish -> improved-voice pipeline. Captions = voice, gold word.
"""
import os, subprocess, json, sys, math
from PIL import Image, ImageDraw, ImageFont, ImageFilter
ROOT=os.path.dirname(os.path.abspath(__file__)); W,H,FPS=1920,1080,24
BG=(27,33,38); PANEL=(32,42,50); LAV=(165,180,252); GOLD=(255,190,80); WHITE=(246,246,252); MUT=(180,190,205); RED=(255,90,90)
FP="/home/hatch/workspace/jeeguru-topic-sheets/fingerprint-shots/"
SH="/home/hatch/workspace/youtube/regular/tour-v2/shots/"
SH2="/home/hatch/workspace/youtube/regular/tour-v2/shots2/"
DP="/home/hatch/workspace/jeeguru-topic-sheets/deep-all/proof/"
SF="/home/hatch/workspace/youtube/regular/feature-videos/shots-fixed/"
# step: headline, sub, image, action(typing/tap/scroll/show), typed_text, tap_xy(frac), dev_tts, roman_caption
FEATURES={
"chat-teacher":("Chat Teacher",[
 ("Type your doubt","Question types itself in the phone.",SF+"home.png","typing","Why does friction oppose slipping, not motion?",(0.86,0.92),
  "अपना doubt type करो, जैसे friction slipping को क्यों रोकता है, motion को क्यों नहीं।","Apna doubt type karo, jaise friction slipping ko kyun rokta hai, motion ko kyun nahi."),
 ("Ask. Teacher responds","Concept first, exact notes page cited.",SF+"teacher-answer2.png","scroll","",(0.5,0.5),
  "पूछते ही teacher concept पहले सिखाता है, और notes का exact page भी दिखाता है।","Poochhte hi teacher concept pehle sikhata hai, aur notes ka exact page bhi dikhata hai."),
 ("Buttons around it","Listen, walk, report - one tap.",SF+"teacher-answer2.png","tap","",(0.65,0.72),
  "Answer के आस पास listen, walk और report buttons हैं, एक tap में।","Answer ke aas paas listen, walk aur report buttons hain, ek tap mein."),
 ("Continue, never restart","Remaining topics named, resume exact.",SF+"home.png","tap","Continue",(0.5,0.78),
  "Chapter लंबा हो तो continue दबाओ, बचे topics वहीं से आगे बढ़ते हैं, restart नहीं।","Chapter lamba ho to continue dabao, bache topics wahin se aage badhte hain, restart nahi."),
]),
"concept-sheets":("Concept Sheets",[
 ("Open a chapter","Topics inside the chapter, automatic.",SF+"gravitation-chapter.png","tap","",(0.5,0.42),
  "Chapter खोलो, अंदर topics अपने आप सामने आते हैं।","Chapter kholo, andar topics apne aap saamne aate hain."),
 ("Deep topic sheet","Gold highlights, page chips, diagrams.",SF+"topic-sheet-top.png","scroll","",(0.5,0.5),
  "हर topic deep है, gold highlight, page chip और notes diagram वहीं attached।","Har topic deep hai, gold highlight, page chip aur notes diagram wahin attached."),
 ("Remembered or not yet","Mark it, saved concepts update.",SF+"topic-remembered2.png","tap","",(0.30,0.52),
  "समझ आया तो remembered mark करो, नहीं तो not yet, saved concepts update हो जाते हैं।","Samajh aaya to remembered mark karo, nahi to not yet, saved concepts update ho jaate hain."),
 ("Linked PYQs","Real questions on this exact topic.",SF+"topic-linked-pyqs.png","tap","",(0.5,0.55),
  "Sheet के end में उसी topic के real पी वाई क्यू जुड़े हैं।","Sheet ke end mein usi topic ke real PYQ jude hain."),
]),
"derivations":("Derivations",[
 ("Last section: derivations","Chosen from chapter PYQs.",SF+"derivations.png","scroll","",(0.5,0.5),
  "Chapter के end में derivations हैं, chapter के पी वाई क्यू से चुने हुए।","Chapter ke end mein derivations hain, chapter ke PYQ se chune hue."),
 ("Step by step","Diagram attached, result highlighted.",SF+"derivations-steps.png","scroll","",(0.5,0.5),
  "हर derivation step by step है, diagram attached और result highlighted।","Har derivation step by step hai, diagram attached aur result highlighted."),
 ("Assumptions + traps","After the result, what can go wrong.",SF+"derivations-steps.png","tap","",(0.5,0.72),
  "Result के बाद assumptions और traps भी दिए हैं, गलती वहीं पकड़ी जाती है।","Result ke baad assumptions aur traps bhi diye hain, galti wahin pakdi jaati hai."),
]),
"pyq-drill":("PYQ Drill",[
 ("Real PYQ, on screen","Year, shift, topic - all shown.",SF+"pyq-drill.png","show","",(0.5,0.5),
  "Real पी वाई क्यू screen पर है, year, shift और topic सब दिखता है।","Real PYQ screen par hai, year, shift aur topic sab dikhta hai."),
 ("Tap your option","Option selects itself, then check.",SF+"pyq-drill.png","tap","",(0.5,0.68),
  "अपना option tap करो, फिर answer check करो।","Apna option tap karo, phir answer check karo."),
 ("Answer at once","Drills, not a fake test.",SF+"pyq-drill.png","tap","",(0.86,0.94),
  "Answer तुरंत मिलता है। Practice मतलब drills, fake test नहीं।","Answer turant milta hai. Practice matlab drills, fake test nahi."),
]),
"walk":("Walk Board",[
 ("Stuck? Walk it","Board opens, line by line.","BOARD","show","",(0.5,0.5),
  "अटको तो walk board खुलता है, line by line solve होता है।","Atko to walk board khulta hai, line by line solve hota hai."),
 ("Voice + pointer","Teacher points, captions exact.","BOARD","tap","",(0.5,0.82),
  "Teacher voice के साथ point करता है, captions exact वही words।","Teacher voice ke saath point karta hai, captions exact wahi words."),
 ("Your turn","Think first, then reveal.","BOARD","tap","",(0.5,0.90),
  "फिर तुम्हारी turn आती है, पहले सोचो, फिर reveal करो।","Phir tumhari turn aati hai, pehle socho, phir reveal karo."),
]),
"studio":("Guru Studio",[
 ("Ask Studio","Type what you need made.",SF+"studio.png","typing","Make my Gravitation revision notes",(0.5,0.90),
  "Studio को बताओ क्या बनाना है, जैसे gravitation revision notes।","Studio ko batao kya banana hai, jaise Gravitation revision notes."),
 ("Agent plans + builds","Steps stream, leave and return.",SF+"studio.png","scroll","",(0.5,0.5),
  "Agent plan बनाकर build करता है, तुम छोड़कर वापस भी आ सकते हो।","Agent plan banakar build karta hai, tum chhodkar wapas bhi aa sakte ho."),
 ("Made for you","Custom notes, tests, PYQ sets.",SF+"studio-memory.png","tap","",(0.5,0.55),
  "Custom notes, tests और पी वाई क्यू sets तुम्हारे लिए बनते हैं।","Custom notes, tests aur PYQ sets tumhare liye bante hain."),
]),
"unique-pyqs":("Unique PYQs",[
 ("Chapter-wise unique","Each concept once, repeats removed.",SF+"gravitation-chapter.png","tap","",(0.5,0.45),
  "Unique पी वाई क्यू chapter wise हैं, हर concept एक बार, repeats हटे हुए।","Unique PYQ chapter wise hain, har concept ek baar, repeats hate hue."),
 ("From the sheet","One tap into the unique set.",SF+"gravitation-chapter.png","tap","",(0.5,0.185),
  "Concept sheet से एक tap में unique set खुल जाता है।","Concept sheet se ek tap mein unique set khul jaata hai."),
 ("Practice the traps","Different trap, kept separate.",SF+"pyq-drill.png","tap","",(0.5,0.68),
  "अलग trap वाला question अलग रखा है, वही marks दिलाता है।","Alag trap wala question alag rakha hai, wahi marks dilata hai."),
]),
"report":("Report Button",[
 ("Something wrong?","Red flag, liquid glass, right place.",SF+"teacher-answer2.png","tap","",(0.70,0.72),
  "कुछ गलत दिखे तो red flag दबाओ, सही जगह पर ही मिलता है।","Kuch galat dikhe to red flag dabao, sahi jagah par hi milta hai."),
 ("It knows the place","Answer, sheet or question attached.",SF+"topic-remembered2.png","tap","",(0.88,0.20),
  "Report को पता है तुम कहाँ थे, answer, sheet या question attached जाता है।","Report ko pata hai tum kahaan the, answer, sheet ya question attached jaata hai."),
 ("Plain words, sent","We fix it, you keep studying.",SF+"teacher-answer2.png","tap","",(0.5,0.80),
  "Plain words में भेजो, हम fix करेंगे, तुम पढ़ते रहो।","Plain words mein bhejo, hum fix karenge, tum padhte raho."),
]),
"agent-opens-sheet":("Agent Opens Sheet",[
 ("Say: revise Solutions","Question types, agent understands.",SF+"home.png","typing","Revise Solutions deeply",(0.86,0.92),
  "बोलो, solutions deeply revise करना है। Agent समझ जाता है।","Bolo, Solutions deeply revise karna hai. Agent samajh jaata hai."),
 ("Sheet opens itself","Relevant sheet in front of you.",SF+"gravitation-chapter.png","show","",(0.5,0.5),
  "Relevant concept sheet अपने आप तुम्हारे सामने खुल जाती है।","Relevant concept sheet apne aap tumhare saamne khul jaati hai."),
 ("Teach + sheet together","Answer runs, sheet stays open.",SF+"topic-sheet-top.png","scroll","",(0.5,0.5),
  "Teacher पढ़ाता है और sheet साथ खुली रहती है, back दबाओ तो exact जगह वापस।","Teacher padhata hai aur sheet saath khuli rehti hai, back dabao to exact jagah wapas."),
]),
}
def font(sz,bold=True):
 p="/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
 return ImageFont.truetype(p,sz)
def dur(p):
 o=subprocess.check_output(["ffprobe","-v","quiet","-print_format","json","-show_format",p]); return float(json.loads(o)["format"]["duration"])
def wrap(d,text,f,mw):
 lines=[];cur=""
 for wd in text.split():
  t=(cur+" "+wd).strip()
  if d.textlength(t,font=f)<=mw: cur=t
  else: lines.append(cur);cur=wd
 if cur:lines.append(cur)
 return lines
_BG=None
def bg():
 global _BG
 if _BG is None:
  im=Image.new("RGB",(W,H),BG); glow=Image.new("RGB",(W,H),(0,0,0)); gd=ImageDraw.Draw(glow)
  gd.ellipse([-300,-300,900,700],fill=(38,42,86)); _BG=Image.blend(im,glow.filter(ImageFilter.GaussianBlur(150)),0.55)
 return _BG
def rmask(w,h,r):
 m=Image.new("L",(w,h),0); ImageDraw.Draw(m).rounded_rectangle([0,0,w-1,h-1],r,fill=255); return m
_SCR={}
def board(w,h,prog):
 im=Image.new("RGB",(w,h),(16,18,28)); d=ImageDraw.Draw(im)
 d.text((44,44),"Walk board",font=font(52),fill=WHITE); d.text((36,120),"Friction opposes",font=font(38),fill=WHITE)
 d.text((36,175),"slipping, not",font=font(38),fill=GOLD);d.text((36,225),"motion.",font=font(38),fill=GOLD)
 gy=int(h*0.62); d.line([50,gy,w-50,gy],fill=MUT,width=5)
 for x in range(70,w-60,52): d.line([x,gy,x-24,gy+28],fill=MUT,width=4)
 bx=int(w*0.28); d.rounded_rectangle([bx,gy-110,bx+180,gy],16,outline=WHITE,width=6)
 a=min(1,prog*1.5); d.line([bx+180,gy-55,bx+180+int(180*a),gy-55],fill=GOLD,width=10)
 d.polygon([(bx+180+int(180*a),gy-55),(bx+145+int(180*a),gy-82),(bx+145+int(180*a),gy-28)],fill=GOLD)
 d.ellipse([36,300,84,348],outline=(255,70,70),width=7)
 d.rounded_rectangle([44,h-130,w-44,h-50],36,fill=(139,92,246)); t="Your turn"
 d.text(((w-d.textlength(t,font=font(42)))//2,h-112),t,font=font(42),fill=WHITE); return im
def screen(path,iw,ih,prog,action):
 if path=="BOARD": return board(iw,ih,prog)
 if path not in _SCR:
  raw=Image.open(path).convert("RGB"); s=iw/raw.width
  _SCR[path]=raw.resize((iw,int(raw.height*s)),Image.LANCZOS)
 raw=_SCR[path]; scr=Image.new("RGB",(iw,ih),(16,18,28))
 maxoff=max(0,raw.height-ih)
 off=0  # full app screen, nothing cut; no pan crop
 scr.paste(raw,(0,-off)); return scr
def frame(title,step,t,total,idx,nsteps):
 head,sub,path,action,typed,tap,_,cap=step; prog=min(1,t/max(total,0.1))
 im=bg().copy(); d=ImageDraw.Draw(im,"RGBA")
 d.rectangle([0,0,W*((idx+prog)/nsteps),8],fill=LAV)
 # phone LEFT, whole width visible
 px,py,pw,ph=100,15,500,1050
 d.rounded_rectangle([px,py+12,px+pw,py+ph+12],64,fill=(12,14,18))
 d.rounded_rectangle([px,py,px+pw,py+ph],64,fill=(8,8,12),outline=(120,125,150),width=3)
 iw,ih=pw-28,ph-28; scr=screen(path,iw,ih,prog,action); sd=ImageDraw.Draw(scr,"RGBA")
 if action=="typing" and typed:
  shown=typed[:int(len(typed)*min(1,prog*1.4))]
  sd.rounded_rectangle([24,ih-300,iw-24,ih-190],36,fill=(24,30,40,245),outline=LAV,width=3)
  for li,ln in enumerate(wrap(sd,shown+("|" if int(t*2)%2==0 else ""),font(28,False),iw-110)[:2]):
   sd.text((44,ih-278+li*36),ln,font=font(28,False),fill=WHITE)
 if action=="tap":
  # No yellow dot (Suyash 2026-12-12 18:47 IST): subtle tap ripple only,
  # thin fading lavender ring, no filled centre, nothing clicking around.
  cx,cy=int(iw*tap[0]),int(ih*tap[1]); ph=(prog*2)%1; r=18+int(40*ph)
  sd.ellipse([cx-r,cy-r,cx+r,cy+r],outline=LAV+(int(200*(1-ph)),),width=3)
 im.paste(scr,(px+14,py+14),rmask(iw,ih,52))
 # right text updates per step
 x=700; d.text((x,90),f"JEE GURU  •  {title.upper()}  •  {idx+1}/{nsteps}",font=font(30),fill=LAV)
 y=190
 for ln in wrap(d,head,font(80),1120): d.text((x,y),ln,font=font(80),fill=WHITE); y+=96
 y+=16
 for ln in wrap(d,sub,font(42,False),1100): d.text((x,y),ln,font=font(42,False),fill=MUT); y+=56
 chips=["FREE","JEE MAIN 2027","NOTES + PYQs"]; cx=x
 for ch in chips:
  w=int(d.textlength(ch,font=font(26)))+36; d.rounded_rectangle([cx,600,cx+w,652],26,fill=PANEL,outline=LAV,width=2)
  d.text((cx+18,613),ch,font=font(26),fill=WHITE); cx+=w+18
 words=cap.split(); active=int(prog*len(words)); lines=[];cur=[]
 for i,wd in enumerate(words):
  if d.textlength(" ".join([w for _,w in cur]+[wd]),font=font(40))>1100 and cur: lines.append(cur);cur=[]
  cur.append((i,wd))
 if cur:lines.append(cur)
 cy=740; d.rounded_rectangle([x-16,cy-24,1840,cy+24+len(lines)*54],28,fill=(10,12,18,225))
 for line in lines:
  lx=x
  for i,wd in line:
   d.text((lx,cy),wd,font=font(40),fill=GOLD if i==active else WHITE); lx+=d.textlength(wd+" ",font=font(40))
  cy+=54
 d.text((x,1010),"jeeguru.dpdns.org",font=font(30),fill=MUT); return im
def build(slug):
 title,steps=FEATURES[slug]; vs=[]
 for i,st in enumerate(steps):
  p=os.path.join(ROOT,f"{slug}-voice-{i}.mp3"); vs.append(p)
  if not (os.path.exists(p) and os.path.getsize(p)>1000):
   subprocess.run(["/opt/hatch/bin/tts","speak","--voice","avocado_v2:miles","--language","hi","--speed","96","--output",p,"--text",st[6]],check=True,capture_output=True)
 durs=[dur(p)+0.35 for p in vs]; print(slug,"durs",[round(x,1) for x in durs],"total",round(sum(durs),1))
 inputs=[];filt=""
 for i,p in enumerate(vs): inputs+=["-i",p]; filt+=f"[{i}:a]apad=pad_dur=0.35,atrim=0:{durs[i]:.3f}[a{i}];"
 filt+="".join(f"[a{i}]" for i in range(len(vs)))+f"concat=n={len(vs)}:v=0:a=1,loudnorm=I=-14:TP=-1[aout]"
 raw=os.path.join(ROOT,f"{slug}-audio-raw.m4a"); imp=os.path.join(ROOT,f"{slug}-audio-improved.mp3")
 subprocess.run(["ffmpeg","-y",*inputs,"-filter_complex",filt,"-map","[aout]","-c:a","aac","-b:a","160k",raw],check=True,capture_output=True)
 subprocess.run(["python3","/home/hatch/workspace/improved-voice/improve_voice.py",raw,imp],check=True,capture_output=True)
 out=os.path.join(ROOT,f"feature-{slug}.mp4")
 proc=subprocess.Popen(["ffmpeg","-y","-f","rawvideo","-pix_fmt","rgb24","-s",f"{W}x{H}","-r",str(FPS),"-i","-","-i",imp,
  "-c:v","libx264","-pix_fmt","yuv420p","-crf","19","-preset","veryfast","-c:a","aac","-shortest",out],
  stdin=subprocess.PIPE,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 for si,st in enumerate(steps):
  for f in range(int(durs[si]*FPS)): proc.stdin.write(frame(title,st,f/FPS,durs[si],si,len(steps)).tobytes())
 proc.stdin.close(); proc.wait()
 # contact sheet: one frame per step mid
 tiles=[frame(title,st,durs[i]/2,durs[i],i,len(steps)).resize((640,360)) for i,st in enumerate(steps)]
 sheet=Image.new("RGB",(640*2,360*((len(tiles)+1)//2)),BG)
 for i,tile in enumerate(tiles): sheet.paste(tile,((i%2)*640,(i//2)*360))
 sheet.save(os.path.join(ROOT,f"contact-{slug}.jpg"),quality=88)
 print("done",slug,proc.returncode,out)
if __name__=="__main__":
 slugs=sys.argv[1:] or list(FEATURES)
 for s in slugs: build(s)
