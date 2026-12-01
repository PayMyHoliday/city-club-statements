from PIL import Image, ImageDraw
m=Image.open('mark.png').convert('RGBA')
a=m.getchannel('A').point(lambda v: min(255,int(v*255/156)))
w=Image.new('RGBA',m.size,(255,255,255,255)); w.putalpha(a)
def make(S, pad=0.16, radius=0.22):
  big=S*4
  bg=Image.new('RGBA',(big,big),(0,0,0,0))
  ImageDraw.Draw(bg).rounded_rectangle([0,0,big-1,big-1],radius=int(big*radius),fill=(0,0,0,255))
  inner=int(big*(1-2*pad)); mw,mh=w.size; sc=inner/max(mw,mh)
  mk=w.resize((int(mw*sc),int(mh*sc)),Image.LANCZOS)
  if S<=48:
    from PIL import ImageFilter
    al=mk.getchannel('A').filter(ImageFilter.MaxFilter(5 if S<=32 else 3)); mk=Image.new('RGBA',mk.size,(255,255,255,255)); mk.putalpha(al)
  bg.alpha_composite(mk,((big-mk.size[0])//2,(big-mk.size[1])//2))
  return bg.resize((S,S),Image.LANCZOS)
make(64).save('dist/favicon.png'); make(32).save('dist/favicon-32.png')
make(180,pad=0.15,radius=0).save('dist/apple-touch-icon.png'); make(192).save('dist/icon-192.png')
ico=[make(16),make(32),make(48)]
ico[2].save('dist/favicon.ico',sizes=[(16,16),(32,32),(48,48)],append_images=ico[:2])
sheet=Image.new('RGBA',(820,280),(255,255,255,255)); x=40
for s in (192,128,64,32,16):
  sheet.alpha_composite(make(s),(x,(280-s)//2)); x+=s+50
sheet.save('favicon-preview.png')
