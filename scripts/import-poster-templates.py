"""Re-import approved backgrounds and editable raster layers from supplied PSDs.
Requires psd-tools[composite], Pillow. Original source PSDs remain untouched.
Usage: python scripts/import-poster-templates.py SOURCE_DIRECTORY [TEMPLATE_IDS...]
Layer paths are explicit approved exclusions, never position-based guesses.
"""
import json, sys, time
from pathlib import Path
from psd_tools import PSDImage
from psd_tools.constants import BlendMode
from PIL import Image
ROOT = Path(__file__).resolve().parent.parent
sources = json.loads((ROOT / 'scripts/poster-template-sources.json').read_text())
selected = set(sys.argv[2:]) or {s['id'] for s in sources}
for source in sources:
    if source['id'] not in selected: continue
    started = time.time()
    psd = PSDImage.open(Path(sys.argv[1]) / source['file'])
    keys = {}
    def index(parent, prefix=''):
        for n, layer in enumerate(parent):
            key = prefix + str(n); keys[id(layer)] = key
            if layer.is_group(): index(layer, key + '/')
    index(psd)
    def included(layer):
        key = keys[id(layer)]
        return layer.is_visible() and layer.kind != 'type' and not any(key == p or key.startswith(p + '/') for p in source['excludedArtworkPaths'])
    # Preserve mask/effect/clip groups as independent composited layers. Their
    # appearance is baked, so downstream PSD writers need not recreate effects.
    def atoms(parent):
        for layer in parent:
            if not included(layer) or layer.clipping: continue
            if layer.is_group() and not (layer.has_mask() or layer.has_vector_mask() or layer.has_effects() or layer.has_clip_layers(True) or layer.opacity != 255 or layer.blend_mode not in [BlendMode.NORMAL, BlendMode.PASS_THROUGH]):
                yield from atoms(layer)
            else: yield layer
    sx, sy = 2250 / psd.width, 3855 / psd.height
    result = Image.new('RGBA', (2250,3855)); assets = []
    directory = ROOT / 'public/posters/layers' / source['id']; directory.mkdir(parents=True, exist_ok=True)
    for n, layer in enumerate(atoms(psd)):
        x,y,r,b = layer.bbox
        box = (max(0,x),max(0,y),min(psd.width,r),min(psd.height,b))
        if box[2] <= box[0] or box[3] <= box[1]: continue
        bitmap = layer.composite(viewport=box, layer_filter=included, color=1., alpha=0.)
        if bitmap is None: continue
        left,top,right,bottom = round(box[0]*sx),round(box[1]*sy),round(box[2]*sx),round(box[3]*sy)
        bitmap = bitmap.convert('RGBA').resize((right-left,bottom-top),Image.Resampling.LANCZOS)
        bounds = bitmap.getbbox()
        if not bounds: continue
        bitmap = bitmap.crop(bounds); left += bounds[0]; top += bounds[1]
        asset = f'/posters/layers/{source["id"]}/{n}.webp'
        bitmap.save(ROOT / 'public' / asset.lstrip('/'),lossless=True)
        result.alpha_composite(bitmap,(left,top))
        assets.append({'name':f'{keys[id(layer)]} · {layer.name.strip()}','sourcePath':keys[id(layer)],'image':asset,'x':left,'y':top,'width':bitmap.width,'height':bitmap.height})
    result.convert('RGB').save(ROOT / f'public/posters/template-{source["id"]}.webp',lossless=True)
    result.resize((180,308),Image.Resampling.LANCZOS).save(ROOT / f'public/posters/thumb-{source["id"]}.webp',quality=85)
    (directory/'manifest.json').write_text(json.dumps({'layers':assets,'artwork':source['artwork']},ensure_ascii=False,indent=2)+'\n')
    print(f'Template {source["id"]}: {len(assets)} independent layers, {time.time()-started:.1f}s',flush=True)
