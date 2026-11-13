#!/usr/bin/env python3
"""Repackage the existing complete poster fonts; never subset or redraw glyphs.

Build-only dependencies (install in a temporary venv, not the application):
  fonttools[woff]==4.60.1 brotli==1.1.0 zopfli==0.2.3.post1
Run from any directory: python scripts/repack-poster-fonts.py [--check]
"""

import argparse
import hashlib
import json
from pathlib import Path
import struct

from fontTools.ttLib import TTFont


ROOT = Path(__file__).resolve().parent.parent
DIRECTORY = ROOT / "public/posters/fonts"
VARIANTS = (
    ("bold.woff", "taproom-han-bold.woff2", "Bold"),
    ("sans.woff", "taproom-han-heavy.woff2", "Heavy"),
)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def normalize_head(data):
    # WOFF2 sets the lossless-transform flag and recalculates the SFNT checksum.
    value = bytearray(data)
    value[8:12] = b"\0" * 4
    flags = struct.unpack(">H", value[16:18])[0] & ~(1 << 11)
    value[16:18] = struct.pack(">H", flags)
    return bytes(value)


def verify(original, output):
    before = TTFont(original, lazy=True, recalcTimestamp=False)
    after = TTFont(output, lazy=True, recalcTimestamp=False)
    before_tags = set(before.keys()) - {"GlyphOrder"}
    after_tags = set(after.keys()) - {"GlyphOrder"}
    if before_tags != after_tags:
        raise ValueError("Font table set changed: " + output.name)
    unchanged = {}
    for tag in sorted(before_tags - {"name", "head"}):
        source, target = before.getTableData(tag), after.getTableData(tag)
        if source != target:
            raise ValueError("Glyph, metric or layout table changed: " + tag)
        unchanged[tag] = digest(target)
    if normalize_head(before.getTableData("head")) != normalize_head(after.getTableData("head")):
        raise ValueError("Head changed beyond checksum/lossless flag")
    if before.getBestCmap() != after.getBestCmap():
        raise ValueError("Unicode coverage changed")
    family_names = {1, 3, 4, 6, 16, 18, 20, 21, 25}
    if any("Source" in record.toUnicode() or "思源" in record.toUnicode()
           for record in after["name"].names if record.nameID in family_names):
        raise ValueError("Reserved family name remains on modified font")
    result = {
        "source": original.name,
        "file": output.name,
        "sourceSha256": digest(original.read_bytes()),
        "sha256": digest(output.read_bytes()),
        "sourceBytes": original.stat().st_size,
        "bytes": output.stat().st_size,
        "unicodeCount": len(after.getBestCmap()),
        "weight": after["OS/2"].usWeightClass,
        "postScriptName": after["name"].getDebugName(6),
        "unchangedTables": unchanged,
        "headChanges": ["checkSumAdjustment", "flags.losslessTransform"],
        "nameChanges": "Reserved family names replaced; copyright and license notices retained",
    }
    before.close()
    after.close()
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Verify existing files without writing")
    options = parser.parse_args()
    records = []
    for source, target, style in VARIANTS:
        original, output = DIRECTORY / source, DIRECTORY / target
        if not options.check:
            font = TTFont(original, lazy=True, recalcBBoxes=False, recalcTimestamp=False)
            family, ps_name = "Taproom Poster Han", "TaproomPosterHan-" + style
            # Format conversion is a Modified Version under the OFL. Preserve
            # copyright/license records while avoiding the reserved family name.
            replacement = {
                1: family, 2: style, 3: "2.003;Taproom;" + ps_name,
                4: family + " " + style, 6: ps_name, 16: family, 17: style,
                18: family + " " + style, 20: ps_name, 21: family, 22: style,
                25: "TaproomPosterHan",
            }
            for record in font["name"].names:
                if record.nameID in replacement:
                    record.string = replacement[record.nameID].encode(record.getEncoding())
            font.flavor = "woff2"
            font.save(output, reorderTables=False)
            font.close()
        records.append(verify(original, output))
    manifest = {"schema": "taproom-poster-font-repack-v1", "fontTools": "4.60.1", "brotli": "1.1.0", "fonts": records}
    manifest_file = DIRECTORY / "repack-manifest.json"
    if options.check:
        if json.loads(manifest_file.read_text()) != manifest:
            raise ValueError("Font manifest differs from verified resources")
    else:
        manifest_file.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    for item in records:
        print(f"{item['file']}: {item['sourceBytes']} -> {item['bytes']} bytes; "
              f"{item['unicodeCount']} Unicode entries; glyph/metric/layout tables unchanged")


if __name__ == "__main__":
    main()
