"""Register browser text alpha caches against source PSD raster caches.
Usage: python scripts/register-poster-text.py SOURCE_DIR BROWSER_CACHE_DIR [IDS...]
Or: python scripts/register-poster-text.py --source-cache BROWSER_CACHE_DIR [IDS...]
The cache option uses read-only PSD layer PNGs from capture-poster-source-caches.mjs.
Requires Pillow and numpy; direct PSD mode additionally requires psd-tools. Read-only sources; inferred transforms are
kept separate from PSD-declared typography. Failed fits are never applied.
"""
import json,sys
from pathlib import Path
import numpy as np
from PIL import Image
SOURCE_CACHE=sys.argv[1]=='--source-cache'
if not SOURCE_CACHE:
 from psd_tools import PSDImage
ROOT=Path(__file__).resolve().parent.parent
sources=json.loads((ROOT/'scripts/poster-template-sources.json').read_text());templates=json.loads((ROOT/'lib/poster-templates.json').read_text());selected=set(sys.argv[3:]) or {t['id'] for t in templates}
reports=[]
for t,source in zip(templates,sources):
 if t['id'] not in selected:continue
 p=None if SOURCE_CACHE else PSDImage.open(Path(sys.argv[1])/source['file']);layers={}
 def index(parent,prefix=''):
  for n,l in enumerate(parent):
   key=prefix+str(n);layers[key]=l
   if l.is_group():index(l,key+'/')
 if p is not None:index(p)
 for f in t['fields']:
  if not (Path(sys.argv[2])/f'{t["id"]}-{f["key"]}.png').exists():continue
  pad=100;box=(f['x']-pad,f['y']-pad,f['x']+f['width']+pad,f['y']+f['height']+pad)
  if SOURCE_CACHE:
   target=Image.open(Path(sys.argv[2])/f'{t["id"]}-{f["key"]}-source.png').getchannel('A').crop(box)
  else:
   l=layers[f['typography']['sourcePath']];sx,sy=2250/p.width,3855/p.height
   target=Image.new('L',(f['width']+2*pad,f['height']+2*pad));im=l.topil().convert('RGBA').getchannel('A').resize((round(l.width*sx),round(l.height*sy)),Image.Resampling.LANCZOS);target.paste(im,(pad,pad))
  moving=Image.open(Path(sys.argv[2])/f'{t["id"]}-{f["key"]}.png').getchannel('A').crop(box);ratio=min(.4,500/target.width);size=(round(target.width*ratio),round(target.height*ratio));target=target.resize(size);moving=moving.resize(size);target_array=np.array(target,dtype=float)/255;cx,cy=(np.array(size)-1)/2
  def centroid(im):
   a=np.array(im,dtype=float);y,x=np.indices(a.shape);return np.array([(a*x).sum(),(a*y).sum()])/max(a.sum(),1)
  def loss(q):
   a,b,c,d,tx,ty=q;m=np.array([[a,c],[b,d]]);inv=np.linalg.inv(m);offset=np.array([cx,cy])-inv@(np.array([cx,cy])+np.array([tx,ty])*ratio);coef=(inv[0,0],inv[0,1],offset[0],inv[1,0],inv[1,1],offset[1]);pred=moving.transform(size,Image.Transform.AFFINE,coef,resample=Image.Resampling.BILINEAR);return float(np.mean((np.array(pred,dtype=float)/255-target_array)**2))
  slope={'headline':-.062,'taste':-.114,'tagline':-.067,'rating':-.081,'ratingLabel':-.081}.get(f['key'],0)
  q=np.array([1,slope,0,1,0,0],dtype=float);m=np.array([[1,0],[slope,1]]);center=np.array([cx,cy]);q[4:]=(centroid(target)-(m@(centroid(moving)-center)+center))/ratio;best=loss(q)
  # Sparse text and mixed fonts can shift the alpha centroid even when the
  # correct solution is a three-pixel translation. Search bounded translations
  # before local refinement rather than locking onto a repeated letter.
  if best>.015 and f['key']=='attributes':
   candidates=[]
   for tx in range(-40,41,2):
    for ty in range(-5,6,2):
     candidate=np.array([1,0,0,1,tx,ty],dtype=float);candidates.append((loss(candidate),candidate))
   score,candidate=min(candidates,key=lambda pair:pair[0])
   if score<best:best,q=score,candidate
  # Small coordinate steps with centroid initialization avoid matching the wrong
  # repeated stroke/word; no unconstrained global distortion is permitted.
  for steps in [(0.004,0.004,0.004,0.004,2,2),(0.001,0.001,0.001,0.001,.5,.5),(.00025,.00025,.00025,.00025,.125,.125)]:
   for iteration in range(25):
    changed=False
    for i in [4,5,1,0,3,2]:
     choices=[]
     for delta in [-steps[i],steps[i]]:
      candidate=q.copy();candidate[i]+=delta
      if i in [0,3] and not .9<candidate[i]<1.1:continue
      if i in [1,2] and abs(candidate[i])>.2:continue
      choices.append((loss(candidate),candidate))
     score,candidate=min(choices,key=lambda pair:pair[0])
     if score<best:best,q=score,candidate;changed=True
    if not changed:break
  params=[round(float(v),6) for v in q];verified=best<.015 and not any(run['fontName']=='MFJiaHei_Noncommercial-Regular' for run in f['typography']['runs'])
  f['typography']['cacheRegistration']={'meanSquaredAlphaError':round(best,6),'verified':verified,'method':'原PSD文字缓存与浏览器透明度配准；推算值，非原PSD声明的变换'}
  if verified:f['typography']['cacheAffine']=params
  else:f['typography'].pop('cacheAffine',None)
  reports.append({'template':t['id'],'field':f['key'],'affine':params,'error':best,'verified':verified})
  print(t['id'],f['key'],round(best,6),params,flush=True)
(ROOT/'lib/poster-templates.json').write_text(json.dumps(templates,ensure_ascii=False,indent=2)+'\n')
(ROOT/'outputs/poster-editor/registration-audit.json').write_text(json.dumps(reports,ensure_ascii=False,indent=2)+'\n')
