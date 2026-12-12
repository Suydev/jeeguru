#!/usr/bin/env python3
"""Acadza-style catchy thumbnails for JEE Guru Shorts.
Pattern studied: dark saturated bg, badge top-left, huge condensed
3-colour text left, hero visual right/bottom, curiosity pill,
subject + JEE Main 2027 pills, name pill. No teacher face -> diagram hero.
Outputs vertical 1080x1920 (Shorts) + landscape 1280x720 each.
"""
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import math, os

OUT = os.path.dirname(os.path.abspath(__file__))
CB = "/usr/share/fonts/truetype/noto/NotoSansDisplay-CondensedBlack.ttf"
BL = "/usr/share/fonts/truetype/noto/NotoSans-Black.ttf"
EB = "/usr/share/fonts/truetype/noto/NotoSans-ExtraBold.ttf"
LOGO = os.path.expanduser("~/workspace/youtube/channel/profile-picture/jeeguru-profile-512.png")

YEL=(255,214,0); WHT=(255,255,255); CY=(0,220,255); MAG=(255,45,150)
RED=(255,45,45); GRN=(0,230,120); ORG=(255,130,0); BLK=(10,10,18)

def F(p,s): return ImageFont.truetype(p,s)
def tw(d,t,f): return d.textbbox((0,0),t,font=f)[2]
def fit(d,t,maxw,start,path=CB):
    s=start
    while s>20 and tw(d,t,F(path,s))>maxw: s-=6
    return F(path,s)

def bg(w,h,c1,c2,glow):
    im=Image.new("RGB",(w,h),c1); px=im.load()
    for y in range(h):
        t=y/h
        col=tuple(int(c1[i]+(c2[i]-c1[i])*t) for i in range(3))
        for x in range(0,w,4):
            for dx in range(4):
                if x+dx<w: px[x+dx,y]=col
    ov=Image.new("RGBA",(w,h),(0,0,0,0)); od=ImageDraw.Draw(ov)
    od.ellipse([w*0.35,-h*0.25,w*1.35,h*0.45],fill=glow+(90,))
    od.ellipse([-w*0.4,h*0.55,w*0.5,h*1.25],fill=glow+(55,))
    ov=ov.filter(ImageFilter.GaussianBlur(90)); im.paste(ov,(0,0),ov)
    d=ImageDraw.Draw(im,"RGBA")
    # faint diagonal stripes top-right (Acadza accent)
    for i in range(6):
        x=w-40-i*46
        d.line([x,0,x-180,300],fill=(255,255,255,28),width=14)
    # faint dots
    for i in range(70):
        x=(i*173)%w; y=(i*291)%h
        d.ellipse([x,y,x+5,y+5],fill=(255,255,255,36))
    return im

def pill(d,x,y,text,fill,fg,size,pad_x=28,pad_y=14,outline=None):
    f=F(BL,size); w=tw(d,text,f)+pad_x*2; h=size+pad_y*2
    d.rounded_rectangle([x,y,x+w,y+h],radius=h//2,fill=fill,outline=outline,width=4 if outline else 1)
    d.text((x+pad_x,y+pad_y-4),text,font=f,fill=fg)
    return w,h

def big(d,x,y,lines,maxw,start,lh=0.98):
    """lines: [(text,color)] huge condensed, black offset shadow"""
    cy=y
    for text,col in lines:
        f=fit(d,text,maxw,start)
        d.text((x+7,cy+7),text,font=f,fill=(0,0,0))
        d.text((x,cy),text,font=f,fill=col,stroke_width=3,stroke_fill=(0,0,0))
        cy+=int(f.size*lh)
    return cy

def logo(d,im,x,y,s):
    try:
        lg=Image.open(LOGO).convert("RGBA").resize((s,s))
        mask=Image.new("L",(s,s),0); ImageDraw.Draw(mask).ellipse([0,0,s,s],fill=255)
        im.paste(lg,(x,y),mask)
        d.ellipse([x,y,x+s,y+s],outline=WHT,width=6)
    except Exception as e: print("logo skip",e)

def arrow(d,x1,y1,x2,y2,col,width=34):
    d.line([x1,y1,x2,y2],fill=col,width=width)
    ang=math.atan2(y2-y1,x2-x1); L=width*2.6
    for a in (ang+2.65,ang-2.65):
        d.line([x2,y2,x2+L*math.cos(a),y2+L*math.sin(a)],fill=col,width=width)

# ---------- hero visuals ----------
def hero_wheel(d,cx,cy,R):
    d.ellipse([cx-R,cy-R,cx+R,cy+R],outline=WHT,width=22)
    for i in range(8):
        a=i*math.pi/4+0.4; x=cx+R*math.cos(a); y=cy+R*math.sin(a)
        d.line([cx,cy,x,y],fill=(170,185,220),width=12)
        d.ellipse([x-26,y-26,x+26,y+26],fill=CY,outline=BLK,width=5)
    d.ellipse([cx-42,cy-42,cx+42,cy+42],fill=WHT,outline=BLK,width=6)
    gy=cy+R+6
    d.line([cx-R-60,gy,cx+R+180,gy],fill=(170,185,220),width=12)
    for i in range(9):
        x=cx-R-30+i*105; d.line([x,gy,x-46,gy+52],fill=(170,185,220),width=10)
    d.ellipse([cx-44,gy-44,cx+44,gy+44],fill=YEL,outline=BLK,width=6)
    arrow(d,cx+40,gy,cx+R+150,gy,GRN,40)
    f=F(BL,64); d.text((cx+90,gy-118),"friction",font=f,fill=GRN,stroke_width=3,stroke_fill=BLK)

def hero_gas(d,cx,cy,scale=1.0):
    items=[("N", "2",CY,-330,0),("H","2",GRN,0,-60),("NH","3",YEL,330,0)]
    R=int(165*scale)
    for main,sub,col,dx,dy in items:
        x,y=cx+int(dx*scale),cy+int(dy*scale)
        d.ellipse([x-R,y-R,x+R,y+R],fill=(8,16,38),outline=col,width=18)
        d.ellipse([x-R+42,y-R+34,x-R+92,y-R+84],fill=(210,235,255))
        f=F(BL,int(120*scale)); fs=F(BL,int(74*scale))
        w=tw(d,main,f)+tw(d,sub,fs)
        d.text((x-w//2,y-int(72*scale)),main,font=f,fill=WHT)
        d.text((x-w//2+tw(d,main,f),y-int(8*scale)),sub,font=fs,fill=WHT)
    # SOLID crossed box
    bw,bh=int(560*scale),int(150*scale); bx,by=cx-bw//2,cy+int(250*scale)
    d.rounded_rectangle([bx,by,bx+bw,by+bh],radius=36,fill=(60,8,18),outline=RED,width=14)
    f=F(BL,int(96*scale)); t="SOLID"
    d.text((cx-tw(d,t,f)//2,by+int(22*scale)),t,font=f,fill=(255,110,110))
    d.line([bx-50,by-24,bx+bw+50,by+bh+24],fill=RED,width=int(30*scale))

def hero_books(d,cx,cy,scale=1.0):
    cols=[(255,110,110),YEL,CY,(168,110,255)]
    for i,col in enumerate(cols):
        w=int((620+i*55)*scale); h=int(118*scale)
        x=cx-w//2+int((i%2)*36-18); y=cy+int((3-i)*142*scale)
        d.rounded_rectangle([x,y,x+w,y+h],radius=26,fill=col,outline=BLK,width=6)
        f=F(BL,int(66*scale)); d.text((x+34,y+int(22*scale)),f"MODULE {i+1}",font=f,fill=BLK)
    # big zero stamp
    sx,sy=cx+int(270*scale),cy-int(170*scale); R=int(165*scale)
    d.ellipse([sx-R,sy-R,sx+R,sy+R],fill=RED,outline=WHT,width=14)
    f=F(CB,int(240*scale)); d.text((sx-tw(d,"0",f)//2,sy-int(150*scale)),"0",font=f,fill=WHT,stroke_width=4,stroke_fill=BLK)

CARDS=[
 dict(slug="01-kp-kc-trap",badge="JEE MAIN 2027",subject="CHEMISTRY TRAP",
      lines=[("SOLIDS",WHT),("NOT",MAG),("INVITED!",YEL)],
      pill="MARKS KILLER!",pillcol=RED,sub="Kp vs Kc — yahi galti hoti hai!",
      bg=((24,6,54),(6,10,44)),glow=(140,40,220),hero=hero_gas),
 dict(slug="02-friction-forward",badge="JEE MAIN 2027",subject="PHYSICS TRAP",
      lines=[("FRICTION",WHT),("PUSHES",CY),("FORWARD?!",YEL)],
      pill="SAB GALAT SOCHTE HAIN!",pillcol=MAG,sub="Car chalta hi isi se hai!",
      bg=((4,26,64),(4,8,34)),glow=(0,120,255),hero=hero_wheel),
 dict(slug="03-modules-pyq-zero",badge="JEE MAIN 2027",subject="REALITY CHECK",
      lines=[("MODULES",WHT),("DONE.",CY),("PYQs 0!",YEL)],
      pill="PERCENTILE?",pillcol=RED,sub="Sach kadwa hai…",
      bg=((46,8,30),(10,8,40)),glow=(255,60,90),hero=hero_books),
]

def vertical(c):
    w,h=1080,1920
    im=bg(w,h,c["bg"][0],c["bg"][1],c["glow"]); d=ImageDraw.Draw(im,"RGBA")
    pill(d,56,64,c["badge"],YEL,BLK,52)
    pill(d,56,168,c["subject"],(0,0,0,0),WHT,44,outline=WHT)
    logo(d,im,w-196,56,140)
    y=big(d,52,300,c["lines"],w-104,238)
    y+=26
    pill(d,56,y,c["pill"],c["pillcol"],WHT,62)
    y+=150
    f=fit(d,c["sub"],w-110,64,EB); d.text((58,y),c["sub"],font=f,fill=WHT,stroke_width=2,stroke_fill=BLK)
    # hero
    if c["hero"] is hero_wheel: hero_wheel(d,470,1490,260)
    elif c["hero"] is hero_gas: hero_gas(d,540,1440,0.82)
    else: hero_books(d,500,1360,0.78)
    # bottom name bar
    d.rectangle([0,h-128,w,h],fill=(0,0,0,215))
    f=F(BL,58); d.text((56,h-98),"JEE GURU",font=f,fill=YEL)
    f2=F(EB,44); t="Daily Shorts • FREE"
    d.text((w-56-tw(d,t,f2),h-92),t,font=f2,fill=WHT)
    p=os.path.join(OUT,c["slug"]+"-thumbnail-vertical.png"); im.save(p); return p

def landscape(c):
    w,h=1280,720
    im=bg(w,h,c["bg"][0],c["bg"][1],c["glow"]); d=ImageDraw.Draw(im,"RGBA")
    pill(d,44,40,c["badge"],YEL,BLK,40)
    pill(d,44,122,c["subject"],(0,0,0,0),WHT,34,outline=WHT)
    y=big(d,42,195,c["lines"],700,118,lh=0.96)
    pill(d,44,min(y+14,548),c["pill"],c["pillcol"],WHT,42)
    if c["hero"] is hero_wheel: hero_wheel(d,920,320,185)
    elif c["hero"] is hero_gas: hero_gas(d,960,290,0.60)
    else: hero_books(d,920,250,0.58)
    logo(d,im,w-118,h-118,92)
    p=os.path.join(OUT,c["slug"]+"-thumbnail-1280x720.png"); im.save(p); return p

if __name__=="__main__":
    paths=[]
    for c in CARDS:
        paths.append(vertical(c)); paths.append(landscape(c))
    # contact sheet: verticals full + small-feed simulation
    thumbs=[Image.open(p) for p in paths if "vertical" in p]
    sheet=Image.new("RGB",(1080,640),(18,18,24))
    for i,t in enumerate(thumbs):
        sheet.paste(t.resize((360,640)),(i*360,0))
    sheet.save(os.path.join(OUT,"contact-sheet-vertical.jpg"),quality=90)
    small=Image.new("RGB",(810,480),(18,18,24))
    for i,t in enumerate(thumbs):
        small.paste(t.resize((270,480)),(i*270,0))
    small.save(os.path.join(OUT,"contact-sheet-small-feed.jpg"),quality=90)
    land=[Image.open(p) for p in paths if "1280" in p]
    ls=Image.new("RGB",(1280,1080),(18,18,24))
    for i,t in enumerate(land):
        ls.paste(t.resize((640,360)),((i%2)*640,(i//2)*360))
    ls.save(os.path.join(OUT,"contact-sheet-landscape.jpg"),quality=90)
    for p in paths: print(p, Image.open(p).size, os.path.getsize(p)//1024,"KB")
