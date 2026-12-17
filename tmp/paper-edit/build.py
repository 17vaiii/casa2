from pathlib import Path
import io,json,re
import pypdfium2 as pdf
from pypdf import PdfReader,PdfWriter
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics as fm
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.utils import simpleSplit
from PIL import Image,ImageChops,ImageDraw
src=Path.home()/'Downloads/CascadeGuard_IEEE.pdf'
rows=json.loads(Path('rows.json').read_text())
fm.registerFont(TTFont('Roman','C:/Windows/Fonts/times.ttf'))
fm.registerFont(TTFont('Bold','C:/Windows/Fonts/timesbd.ttf'))
records={}
for filename in ['edits.txt','results.txt','contrib.txt']:
 parts=re.split(r'(?m)^(\d+[LR]) (\d+) (\d+)\s*$',Path(filename).read_text(encoding='utf-8-sig'))
 for k,a,b,body in zip(parts[1::4],parts[2::4],parts[3::4],parts[4::4]):
  x=48.964 if k[-1]=='L' else 311.978
  s=rows[k][int(a):int(b)+1]
  top,bot=min(r['top'] for r in s),max(r['bottom'] for r in s)
  records.setdefault(int(k[:-1]),[]).append((x,top,bot,body.strip(),k=='1L' and a=='6'))
d=pdf.PdfDocument(src)
ov=canvas.Canvas('prose.pdf',pagesize=(612,792))
for n in range(1,11):
 p=d[n-1]; objects=list(p.get_objects(filter=[1],max_depth=1))
 for x,t,b,body,ab in records.get(n,[]):
  hit=[]
  for o in objects:
   l,lo,r,hi=o.get_bounds();cx=(l+r)/2;cy=792-(hi+lo)/2
   if x-4<cx<x+254 and t-1<cy<b+1: hit.append(o)
  assert hit,(n,body[:40])
  for o in hit:p.remove_obj(o);objects.remove(o)
  f='Bold' if ab else 'Roman';sz=9 if ab else 10
  while True:
   paras=[simpleSplit(s,f,sz,250) for s in body.splitlines()];ct=sum(map(len,paras));h=b-t
   lead=min(12.0 if not ab else 10.4,(h-sz-2*(len(paras)-1))/max(1,ct-1))
   if lead>=sz*0.99 or ct==1:break
   sz-=0.1
   assert sz>7.7,(n,body[:45],h)
  y=792-t-sz*.80
  for lines in paras:
   for ix,line in enumerate(lines):
    txt=ov.beginText(x,y);txt.setFont(f,sz);txt.setWordSpace(0)
    gap=(250-fm.stringWidth(line,f,sz))/max(1,line.count(' '))
    if ix+1<len(lines) and gap<2:txt.setWordSpace(gap)
    txt.textOut(line);ov.drawText(txt);y-=lead
   y-=2
 if records.get(n):p.gen_content()
 ov.showPage()
ov.save();d.save('cleared.pdf');d.close()
orig=PdfReader(src); cleared=PdfReader('cleared.pdf');overlay=PdfReader('prose.pdf')
wr=PdfWriter(clone_from="cleared.pdf")
for i,p in enumerate(wr.pages):
 if i+1 not in records:continue
 # Keep the source page's annotations and use the edited page's objects and fonts.
 from pypdf.generic import NameObject

 if i==2:
  c=p.get_contents()
  assert 'Fig.' in str(c.operations[724])
  c.operations=c.operations[:7]+c.operations[717:]
  p.replace_contents(c)
  fig=orig.pages[i]
  fc=fig.get_contents()
  assert fc.operations[679][1]==b'BT'
  fc.operations=fc.operations[:679]
  fig[NameObject('/Contents')]=fc
  p.merge_page(fig,over=False)
 p.merge_page(overlay.pages[i])
out='CascadeGuard_Humanized.pdf'
with open(out,'wb') as h:wr.write(h)
d=pdf.PdfDocument(out);original=pdf.PdfDocument(src)
thumbs=[]
for n in range(1,11):
 a=original[n-1].render(scale=1.5).to_pil().convert('RGB')
 b=d[n-1].render(scale=1.5).to_pil().convert('RGB')
 diff=ImageChops.difference(a,b);dr=ImageDraw.Draw(diff)
 for x,t,bt,_,_ in records.get(n,[]):dr.rectangle(((x-4)*1.5,(t-2)*1.5,(x+254)*1.5,(bt+2)*1.5),fill=(0,0,0))
 if n==3:print('diff bounds',diff.getbbox())
 import numpy as np
 arr=np.array(diff);print(n,'outside pixels > 30:',int((arr.max(2)>30).sum()))
 b.thumbnail((245,317));thumbs.append(b.copy())
contact=Image.new('RGB',(245*5,317*2),'white')
for i,im in enumerate(thumbs):contact.paste(im,((i%5)*245,(i//5)*317))
contact.save('preview.png')



