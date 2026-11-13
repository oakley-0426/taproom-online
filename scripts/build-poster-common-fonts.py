"""Build the common-text poster fonts. Run with fonttools 4.60.1 and brotli 1.1.0."""
from pathlib import Path
from hashlib import sha256
import json
from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[1]
FONTS = ROOT / 'public/posters/fonts'
metadata = json.loads((FONTS / 'repack-manifest.json').read_text())
templates = json.loads((ROOT / 'lib/poster-templates.json').read_text())
# GB 2312 level 1 is the published set of 3,755 frequent simplified Chinese characters.
corpus = {ord(c) for c in ''.join(bytes((row, col)).decode('gb2312', errors='ignore')
          for row in range(0xB0, 0xD8) for col in range(0xA1, 0xFF))}
for start, end in [(0x20,0x7E),(0xA0,0xFF),(0x2000,0x206F),(0x3000,0x303F),(0xFF01,0xFF60)]:
    corpus.update(range(start,end+1))
for template in templates:
    for field in template['fields']:
        corpus.update(map(ord, field.get('typography',{}).get('referenceText','')))
corpus.update(map(ord, '国酒标图片顽啤猴精酿艾尔拉格浑浊柑橘荔枝芒果柚子馥郁醇厚醪糟酵母麦芽苦度烘焙咖啡可可波特世涛香槟琥珀比利时德式黑啤低醇酸啤桶陈窖藏果泥西楚马赛克高山之窗麦客栗辉•℃°×'))

common = corpus.copy()
files = {}
for entry in metadata['fonts']:
    src = FONTS / entry['file']
    if sha256(src.read_bytes()).hexdigest() != entry['sha256']:
        raise ValueError(f'Source font identity changed: {src.name}')
    font = TTFont(src, recalcTimestamp=False)
    covered = corpus.intersection(font.getBestCmap())
    common.intersection_update(covered)
    options = subset.Options()
    options.layout_features = ['*']
    options.name_IDs = ['*']
    options.name_languages = ['*']
    options.name_legacy = True
    sub = subset.Subsetter(options=options)
    sub.populate(unicodes=covered)
    sub.subset(font)
    out = src.with_name(src.stem + '-common.woff2')
    font.save(out)
    with TTFont(src) as full, TTFont(out) as small:
        before, after = full.getBestCmap(), small.getBestCmap()
        assert set(after) == covered
        assert all(full['hmtx'][before[cp]] == small['hmtx'][after[cp]] for cp in covered)
    digest = sha256(out.read_bytes()).hexdigest()
    files[str(entry['weight'])] = f'{out.name}?v={digest}'
    print(out.name, out.stat().st_size, len(covered), digest, flush=True)
data = {'files':files, 'characters':''.join(map(chr,sorted(common)))}
(ROOT / 'lib/poster-common-fonts.json').write_text(json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n')
