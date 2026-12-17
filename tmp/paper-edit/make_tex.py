from pathlib import Path
import re, zipfile
import pypdfium2 as pf
from pypdf import PdfReader,PdfWriter
from pypdf.generic import RectangleObject,NameObject
root=Path('tex-project');figdir=root/'figures';figdir.mkdir(parents=True,exist_ok=True)
src=Path.home()/'Downloads/CascadeGuard_IEEE.pdf'
orig=PdfReader(src); doc=pf.PdfDocument(src)
def bounded(pg,x1,top,x2,bt):
 return doc[pg-1].get_textpage().get_text_bounded(x1,792-bt,x2,792-top)
def clean(s):
 return ' '.join(s.replace('\x02','').split())
def escape(s):
 for a,b in [('&',r'\&'),('%',r'\%'),('#',r'\#'),('_',r'\_'),('—','---'),('–','--'),('−',r'\ensuremath{-}'),('≥',r'\ensuremath{\geq}'),('≤',r'\ensuremath{\leq}'),('±',r'\ensuremath{\pm}'),('≈',r'\ensuremath{\approx}'),('×',r'\ensuremath{\times}'),('²',r'\ensuremath{^2}'),('σ',r'\ensuremath{\sigma}'),('’',"'"),('“',chr(96)*2),('”',"''"),('<',r'\ensuremath{<}'),('>',r'\ensuremath{>}')]:
  s=s.replace(a,b)
 return re.sub(r'\[(\d+)\]',lambda m:r'\cite{ref'+m[1]+'}',s)
for n,pg,box in [(1,3,(44,562,568,748)),(2,5,(44,669,568,749))]:
 p=orig.pages[pg-1];c=p.get_contents();ops=c.operations
 cap=next(i for i,(a,o) in enumerate(ops) if o in (b'Tj',b'TJ') and 'Fig.' in str(a))
 start=max(i for i in range(cap) if ops[i][1]==b'BT')
 c.operations=ops[:start];p[NameObject('/Contents')]=c
 p.mediabox=RectangleObject(box);p.cropbox=RectangleObject(box)
 writer=PdfWriter();writer.add_page(p);writer.write(figdir/f'fig{n}.pdf')
for pg,first in [(7,3),(8,4),(9,7)]:
 for n,img in enumerate(orig.pages[pg-1].images,first):
  (figdir/f'fig{n}.png').write_bytes(img.data)
caps=[
r'The two tracks of CascadeGuard. Track A carries the estimated hidden load $\hat h$ from theft analytics into contingency screening and mitigation. Track B detects and localises taps on a simpler corridor model. Both apply the same rule: a theft is a physical load followed by a re-solved power flow, and every output is a recommendation for a human.',
r'Airflow DAG \texttt{cascadeguard\_drift\_monitor} (daily, 02:00 IST, three retries). Parallel ingest and report tasks feed a branch operator; the retraining chain ends with shadow verification by AC re-simulation, and promotion still needs operator approval.',
clean(bounded(7,40,383,570,415)),clean(bounded(8,40,425,570,457)),clean(bounded(8,45,587,302,619)),clean(bounded(8,309,584,568,608)),clean(bounded(9,46,327,302,351))]
def figure(n):
 cap=caps[n-1] if n<3 else escape(re.sub(r'^Fig\.\s*\d+\.\s*','',caps[n-1]))
 env='figure*' if n<=4 else 'figure'
 return '\\begin{'+env+'}[t]\n\\centering\n\\includegraphics[width=\\linewidth]{figures/fig'+str(n)+('.pdf' if n<3 else '.png')+'}\n\\caption{'+cap+'}\\label{fig:'+str(n)+'}\n\\end{'+env+'}'
tabledata=Path('tables.data').read_text(encoding='utf-8-sig').strip().split('\n\n')
def table(n):
 title,*data=tabledata[n-1].splitlines();rows=[x.split('|') for x in data];cnt=len(rows[0]);assert all(len(x)==cnt for x in rows)
 large=n in (7,8);env='table*' if large else 'table'
 a=['\\begin{'+env+'}[t]',r'\centering\footnotesize',r'\caption{'+escape(title)+r'}\label{tab:'+str(n)+'}',r'\setlength{\tabcolsep}{2.3pt}']
 if n==1:a.append(r'\begin{tabularx}{\linewidth}{@{}p{0.17\linewidth}XX@{}}')
 else:a.append(r'\resizebox{\linewidth}{!}{\begin{tabular}{@{}l'+('r'*(cnt-1))+'@{}}')
 a.append(r'\toprule')
 for i,row in enumerate(rows):
  a.append(' & '.join(escape(x) if i else r'\textbf{'+escape(x)+'}' for x in row)+r' \\')
  if not i:a.append(r'\midrule')
 a += [r'\bottomrule',r'\end{tabularx}' if n==1 else r'\end{tabular}}']
 if n==8:a.append(r'\par\smallskip\footnotesize Mean and median errors in km.')
 a.append(r'\end{'+env+'}');return '\n'.join(a)
bodies={}
for f in ['edits.txt','results.txt','contrib.txt']:
 parts=re.split(r'(?m)^(\d+[LR]) (\d+) (\d+)\s*$',Path(f).read_text(encoding='utf-8-sig'))
 for k,a,b,body in zip(parts[1::4],parts[2::4],parts[3::4],parts[4::4]):bodies[k+'-'+a]=body.strip()
out=[]
def raw(s):out.append(s)
def para(*keys):
 s=' '.join(bodies.pop(k) for k in keys)
 raw(escape(s).replace('\n','\n\n'))
def heading(s):raw(r'\section{'+s+'}')
def sub(s):raw(r'\subsection{'+s+'}')
def algo(n,title,inp,output,lines):
 raw(r'\begin{algorithm}[t]'+'\n'+r'\caption{'+title+r'}\label{alg:'+str(n)+'}\n'+r'\footnotesize\textbf{Input:} '+inp+r'\\'+'\n'+r'\textbf{Output:} '+output+r'\begin{algorithmic}[1]'+'\n'+'\n'.join(r'\STATE '+s for s in lines)+'\n'+r'\end{algorithmic}\end{algorithm}')
raw(r"""% Compile with pdfLaTeX. Keep the figures directory beside this file.
\documentclass[conference]{IEEEtran}
\usepackage[T1]{fontenc}
\usepackage[utf8]{inputenc}
\usepackage{amsmath,amssymb,graphicx,booktabs,tabularx}
\usepackage{algorithm,algorithmic}
\usepackage[hidelinks]{hyperref}
\urlstyle{same}
\title{CascadeGuard: Theft-Aware Cascade-Failure Screening and Verified Mitigation for the Sharavathi--Bengaluru 220 kV Corridor}
\author{\IEEEauthorblockN{K V Daiwik, Vaibhav Malkari, Sumadhwa J, Jnanesh J P, Gagandeep Rai, Smriti Srivastava}
\IEEEauthorblockA{Department of Computer Science and Engineering\\RV College of Engineering, Bengaluru, India}}
\begin{document}
\maketitle
\begin{abstract}""")
bodies['1L-6']=bodies['1L-6'].removeprefix('Abstract—');para('1L-6');raw(r'\end{abstract}')
raw(r'\begin{IEEEkeywords}Cascading failure, non-technical loss, electricity theft, graph neural networks, contingency screening, mixed-integer optimisation, calibration, concept drift.\end{IEEEkeywords}')
heading('Introduction');para('1L-36','1R-6');para('1R-20');raw(r'\begin{itemize}')
for a in [26,31,35,39,43,46]:raw(r'\item '+escape(bodies.pop(f'1R-{a}').removeprefix('• ')))
raw(r'\end{itemize}');raw(figure(1))
heading('Related Work')
for k in [1,9,19,27]:para('2L-'+str(k))
heading('Corridor Model and the Two Tracks');para('2L-39');raw(table(1))
heading('Methods');sub('Corridor Physics and Cascade Engine (Track A)');para('2L-50','2R-28')
algo(1,'Compute-Cascade',r'corridor $N$, season $s$, initial trip set $C$','final state, load lost, relay trip sequence',[r'$N\gets\textsc{ApplySeason}(N,s)$; $N\gets N\setminus C$; $\mathrm{seq}\gets[\,]$',r'\textbf{repeat}',r'\quad shed load of islands not connected to the slack bus',r'\quad $\mathrm{PF}\gets\textsc{ACPowerFlow}(N,\mathrm{init}=\mathrm{DC})$',r'\quad \textbf{if} PF did not converge \textbf{then return} \textsc{Blackout}',r'\quad $T\gets$ branches loaded above 100\% of rating',r'\quad $\mathrm{seq}\gets\mathrm{seq}+T$; $N\gets N\setminus T$',r'\textbf{until} $T=\varnothing$',r'\textbf{return} $(N,\text{load lost},\mathrm{seq})$'])
sub('Cascade-Screening GNN (Track A)');para('2R-43')
raw(r"""\begin{equation}\hat{p}_{\ell}=\sigma(z_{\ell}/T),\label{eq:temp}\end{equation}
where $z_\ell$ is the logit of line $\ell$ and $T$ is fitted on the validation split by minimising negative log-likelihood ($T=0.678$). Load-loss intervals come from inductive conformal prediction \cite{ref12} at a 90\% target, with non-conformity quantile $q=6.60$~MW.""")
sub('Distribution Layer and Consumer Theft Analytics (Track A)');para('3L-22');para('3L-34')
raw(r'\begin{equation}z_i=(r_i-\mu_{i,\mathrm{ref}})/\sigma_{i,\mathrm{ref}},\end{equation}'+'\n'+r'and flag nodes with $z_i\geq 3$.')
para('3L-45','3R-22')
sub('Theft-Aware Contingency Screening (Track A)');para('3R-34')
algo(2,'Theft-Aware-Screen',r'contingencies $\mathcal C$ ($|\mathcal C|=196$), estimate $\hat h$, truth $h^*$, multiplier $m$','missed cascades and load-loss error per state',[r'$S\gets\{\mathrm{SCADA}:0,\ \mathrm{AWARE}:m\hat h,\ \mathrm{TRUTH}:mh^*\}$',r'\textbf{for each} state $\sigma\in S$ and each $c\in\mathcal C$ \textbf{do}',r'\quad $o[\sigma][c]\gets\textsc{Compute-Cascade}(N+h_\sigma,c)$',r'$\mathrm{missed}[\sigma]\gets|\{c:\text{cascade in TRUTH, none in }\sigma\}|$',r'$\mathrm{err}[\sigma]\gets\operatorname{mean}|\text{load loss}(\sigma)-\text{load loss}(\mathrm{TRUTH})|$',r'\textbf{return} $(\mathrm{missed},\mathrm{err})$'])
sub('Verified Mitigation Optimiser (Track A)');para('3R-44','4L-11');para('4L-19');para('4L-27')
algo(3,'Verified-Mitigation',r'post-contingency state $x$, controls $U$, limits $L$',r'plan $P$ with status \textsc{Verified} or \textsc{Unverified}',[r'$X\gets\textsc{LinearSensitivities}(x,U)$',r'$P\gets\textsc{MILP}(X,L)$ \hfill $\triangleright$ loading $\leq96\%$',r'\textbf{for} a bounded number of attempts \textbf{do}',r'\quad \textbf{if} \textsc{Verify}(\textsc{ACResim}$(x,P)$) \textbf{then return} $(P,\textsc{Verified})$',r'\quad $X\gets\textsc{Relinearise}(x,U,\mathrm{tighter})$; $P\gets\textsc{MILP}(X,L)$',r'$P_g\gets\textsc{Greedy}(x,U,L)$',r'\textbf{if} \textsc{Verify}(\textsc{ACResim}$(x,P_g)$) \textbf{then return} $(P_g,\textsc{Verified})$',r'\textbf{return} (best candidate, \textsc{Unverified})'])
sub('Detection and Localisation (Track B)');para('4L-34');para('4L-47','4R-0')
sub('Drift Monitoring and Gated Retraining (Track A)');para('4R-3')
raw(r"""\begin{equation}\mathrm{PSI}=\sum_k(a_k-e_k)\ln(a_k/e_k),\end{equation}
where $e_k$ and $a_k$ are the reference and scoring shares in bin $k$, flagged at $\mathrm{PSI}>0.2$. Dataset drift is declared when more than half the features drift. We also track the Jensen--Shannon distance between cascade-probability histograms and a rolling ECE on contingencies whose outcome is later re-simulated.""");para('4R-23');raw(figure(2))
sub('Copilot and Operator Console');para('4R-32');heading('Experimental Setup');para('4R-42');para('5L-18');para('5L-28')
heading('Results');sub('Cascade Screening');para('5L-37');raw(table(2))
sub('Distribution-Layer Theft Analytics');para('5L-47');para('5R-28');raw(table(3));para('5R-40');raw(table(4));para('5R-45')
sub('Theft-Aware Contingency Screening');para('6L-8');raw(table(5));para('6L-19');para('6L-27')
sub('Verified Mitigation and Warm Start');para('6L-36');raw(table(6));para('6L-48','6R-13');para('6R-17')
sub('Detection (Track B)');para('6R-23');raw(table(7));para('6R-32')
sub('Localisation and Sensor Placement (Track B)');para('6R-40','7L-11');raw(table(8))
sub('Drift Detection and Retraining');para('7L-19','7R-3');raw(table(9))
sub('Operator Console');para('7R-19');para('8L-6','8R-4');para('9L-11')
for i in range(3,8):raw(figure(i))
heading('Discussion and Limitations');para('9L-15');para('9L-23');para('9L-31','9R-0');para('9R-9')
heading('Conclusion');para('9R-19');raw(r'\section*{Acknowledgment}');para('9R-35');assert not bodies
refs=bounded(9,310,410,575,770);refs=bounded(9,310,400,575,770) if '[1]' not in refs else refs
refs=(bounded(9,310,0,575,790).split('REFERENCES')[-1]+'\n'+bounded(10,0,0,612,792))
matches=list(re.finditer(r'(?m)^\[(\d+)\]\s*',refs));assert len(matches)==26
raw(r'\begin{thebibliography}{99}')
for i,m in enumerate(matches):
 s=clean(refs[m.end():matches[i+1].start() if i+1<len(matches) else len(refs)])
 s=s.replace('Exposito, ´','Expósito,').replace('Gunnemann','Günnemann').replace('An ¨ empirical','An empirical').replace('Zliobait ˇ e','Žliobaitė').replace('“A ˙ survey','“A survey').replace('evidentlyai/ evidently','evidentlyai/evidently')
 s=escape(s);s=re.sub(r'https?://\S+',lambda x:r'\url{'+x[0]+'}',s)
 raw(r'\bibitem{ref'+m[1]+'} '+s)
raw(r'\end{thebibliography}'+'\n'+r'\end{document}')
srcfile=root/'CascadeGuard.tex';srcfile.write_text('\n\n'.join(out)+'\n',encoding='utf-8')
with zipfile.ZipFile('CascadeGuard_Overleaf_Humanized.zip','w',zipfile.ZIP_DEFLATED) as z:
 for f in sorted(root.rglob('*')):
  if f.is_file():z.write(f,f.relative_to(root))
print(srcfile.resolve());print(caps[2:])

