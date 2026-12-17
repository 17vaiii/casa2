import pdfplumber, pathlib,json
src=pathlib.Path.home()/'Downloads/CascadeGuard_IEEE.pdf'
d=pdfplumber.open(src)
allrows={}
for i,p in enumerate(d.pages):
 for j,(a,b) in enumerate([(0,306),(306,612)]):
  lines=p.crop((a,0,b,792)).extract_text_lines(return_chars=False)
  tag=f'{i+1}{"LR"[j]}'
  allrows[tag]=lines
  print(tag+' '+'\n'.join(f'{k} {l["text"]}' for k,l in enumerate(lines)))
pathlib.Path('rows.json').write_text(json.dumps(allrows))
