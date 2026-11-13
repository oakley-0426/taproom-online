"""Extract source PSD text parameters and layer audit, without modifying sources.
Usage: python scripts/audit-poster-typography.py SOURCE_DIRECTORY
Requires psd-tools and fontTools; audit retains original engine/warp metadata.
"""
import json, sys, math
from pathlib import Path
from psd_tools import PSDImage
from psd_tools.constants import Tag
ROOT=Path(__file__).resolve().parent.parent
sources=json.loads((ROOT/'scripts/poster-template-sources.json').read_text())
templates=json.loads((ROOT/'lib/poster-templates.json').read_text())
def plain(v):
    if hasattr(v,'items'): return {str(plain(k)):plain(x) for k,x in v.items()}
    if hasattr(v,'_items') and not hasattr(v,'items'): return [plain(x) for x in v]
    if hasattr(v,'enum'): return {'enum':plain(v.enum)}
    if isinstance(v,(list,tuple)): return [plain(x) for x in v]
    if hasattr(v,'value'): return plain(v.value)
    if isinstance(v,bytes): return v.decode(errors='replace')
    if isinstance(v,(str,int,float,bool)) or v is None:return v
    return str(v)
def val(v):return v.value if hasattr(v,'value') else v
fonts={'MFZaoZiGongFangNoncommercial-Regular':'PosterDisplay','MFJiaHei_Noncommercial-Regular':'PosterDisplay','SourceHanSansSC-Heavy':'PosterHeavy','SourceHanSansSCVF-Heavy':'PosterHeavy','SourceHanSans-Heavy':'PosterHeavy','SourceHanSansSC-Bold':'PosterBold','MarkPro-BoldItalic':'PosterLatin','MarkPro-Bold':'PosterLatinBold','MarkPro-HeavyItalic':'PosterLatinHeavyItalic','MarkPro-Heavy':'PosterLatinHeavy','Impact':'PosterImpact','AdobeHeitiStd-Regular':'PosterAdobeHeiti'}
for source,t in zip(sources,templates):
    p=PSDImage.open(Path(sys.argv[1])/source['file']); keys={}; sx,sy=2250/p.width,3855/p.height
    def index(parent,prefix=''):
        for n,l in enumerate(parent):
            keys[id(l)]=prefix+str(n)
            if l.is_group():index(l,keys[id(l)]+'/')
    index(p)
    layers=list(p.descendants()); available=[l for l in layers if l.kind=='type' and l.is_visible()]
    audit=[]
    for l in layers:
        entry={'path':keys[id(l)],'name':l.name,'kind':l.kind,'visible':l.is_visible(),'ownVisible':l.visible,'bbox':list(l.bbox),'opacity':l.opacity,'blendMode':plain(l.blend_mode),'clipping':l.clipping,'mask':l.has_mask(),'vectorMask':l.has_vector_mask(),'effects':l.has_effects()}
        if l.kind=='type':
            entry.update(text=l.text,transform=list(l.transform),engine=plain(l.engine_dict),resources=plain(l.resource_dict),warp=plain(l._record.tagged_blocks.get_data(Tag.TYPE_TOOL_OBJECT_SETTING).warp))
        audit.append(entry)
    for f in t['fields']:
        # Previous import kept cached bounds; match on position, not layer names.
        l=min(available,key=lambda l:abs(l.left*sx-f['x'])+abs(l.top*sy-f['y']))
        available.remove(l);e=l.engine_dict;r=l.resource_dict
        base=e['StyleRun']['RunArray'][0]['StyleSheet']['StyleSheetData'];factor=math.hypot(l.transform[2],l.transform[3])*sy;runs=[]
        defaults=r['StyleSheetSet'][0]['StyleSheetData']
        for run,length in zip(e['StyleRun']['RunArray'],e['StyleRun']['RunLengthArray']):
            a={**defaults,**run['StyleSheet']['StyleSheetData']};name=val(r['FontSet'][int(a['Font'])]['Name']);size=float(a['FontSize'])*factor
            color='#'+''.join(f'{round(float(v)*255):02x}' for v in a['FillColor']['Values'][1:4])
            runs.append({'length':int(length),'font':fonts.get(name,'PosterSans'),'fontName':name,'fontSize':size,'horizontalScale':float(a.get('HorizontalScale',1)),'verticalScale':float(a.get('VerticalScale',1)),'tracking':float(a.get('Tracking',0)),'leading':size*float(r['ParagraphSheetSet'][0]['Properties'].get('AutoLeading',1.2)) if val(a.get('AutoLeading',True)) else float(a.get('Leading',size*1.2))*factor,'color':color,'fauxBold':bool(val(a.get('FauxBold',False))),'fauxItalic':bool(val(a.get('FauxItalic',False))),'baselineShift':float(a.get('BaselineShift',0))*factor,'fontCaps':int(a.get('FontCaps',0))})
        text=l.text.replace('\r','\n');first=runs[0];leading=first['leading'];n=len(text.split('\n'))
        f.update(x=round(l.left*sx),y=round(l.top*sy),width=round(l.width*sx),height=round(l.height*sy),font=first['font'],color=first['color'])
        justification=int(e['ParagraphRun']['RunArray'][0]['ParagraphSheet']['Properties'].get('Justification',0))
        f['align']={0:'left',1:'right',2:'center'}.get(justification,'left')
        calibration={k:v for k,v in f.get('typography',{}).items() if k in ['cacheAffine','cacheRegistration','cacheGlyphSpacing']}
        f['typography']={**{k:first[k] for k in ['fontSize','horizontalScale','verticalScale','tracking','leading','fontName','fauxBold','fauxItalic','baselineShift','fontCaps']},'referenceText':text,'runs':runs,'glyphRatio':max(.2,(l.height*sy-(n-1)*leading)/first['fontSize']),'sourcePath':keys[id(l)],'sourceTransform':list(l.transform),'lineIndent':0}
        f['typography'].update(calibration)
    target=ROOT/'public/posters/layers'/source['id']/'source-audit.json'
    target.write_text(json.dumps({'source':source['file'],'width':p.width,'height':p.height,'layers':audit},ensure_ascii=False,indent=2)+'\n')
    t['sourceAudit']=f'/posters/layers/{source["id"]}/source-audit.json'
    print(source['id'],[(f['key'],round(f['typography']['fontSize'],2),f['font']) for f in t['fields']])
(ROOT/'lib/poster-templates.json').write_text(json.dumps(templates,ensure_ascii=False,indent=2)+'\n')
