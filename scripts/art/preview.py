import json, os, sys, glob
from PIL import Image, ImageDraw
R=os.path.join(os.path.dirname(__file__),'..','..','assets','sprites')
out=sys.argv[1]
A=json.load(open(f'{R}/cat/anchors.json'))
names=['stand','walk0','walk1','walk2','walk3','sit','sleep','jump']
S=5; W=sum(A[n]['w'] for n in names)*S+10*len(names); H=70*S
im=Image.new('RGBA',(W,H),(245,236,225,255)); d=ImageDraw.Draw(im); x=0
for n in names:
    s=Image.open(f'{R}/cat/{n}.png'); s=s.resize((s.width*S,s.height*S),Image.NEAREST); im.alpha_composite(s,(x,0))
    a=A[n]
    for e in a.get('eyes',[]): d.ellipse([x+e['x']*S-4,e['y']*S-4,x+e['x']*S+4,e['y']*S+4],outline=(0,200,0),width=2)
    for e in a.get('ears',[]): d.ellipse([x+e[0]*S-4,e[1]*S-4,x+e[0]*S+4,e[1]*S+4],outline=(255,0,0),width=2)
    x+=a['w']*S+10
im.save(out)
# toys/acc/icons sheet
fs=sorted(glob.glob(f'{R}/toys/*.png'))+sorted(glob.glob(f'{R}/acc/*.png'))+sorted(glob.glob(f'{R}/icons/*.png'))+sorted(glob.glob(f'{R}/cat/*_blink.png'))+sorted(glob.glob(f'{R}/cat/*_happy.png'))
S=4; cols=10; cw=36*S; im=Image.new('RGBA',(cols*cw,((len(fs)+cols-1)//cols)*cw),(245,236,225,255))
for i,f in enumerate(fs):
    s=Image.open(f).convert('RGBA'); sc=max(1,min(S,int(cw/max(s.width,s.height)))); s=s.resize((s.width*sc,s.height*sc),Image.NEAREST)
    im.alpha_composite(s,((i%cols)*cw+(cw-s.width)//2,(i//cols)*cw+(cw-s.height)//2))
im.save(out.replace('.png','_items.png'))
