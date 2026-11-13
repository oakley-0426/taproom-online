# Poster Chinese web fonts

`taproom-han-bold.woff2` and `taproom-han-heavy.woff2` are complete, locally hosted
WOFF2 repackagings of the existing `bold.woff` and `sans.woff` from candidate
`223242561451975430c1b95c4cccf35ab4a9bbe6`. They are not character subsets and
do not substitute the newly downloaded static Source Han Sans font for the
existing poster glyphs.

The input fonts report Source Han Sans SC version 2.003 and weights 700/900.
They were already static instances derived from a variable font, with internal
variable-family names. Repackaging preserves every glyph, Unicode mapping,
advance width, kerning/positioning and OpenType layout table byte for byte.
Only the `name` table, SFNT checksum adjustment and WOFF2 lossless-transform flag
change. The verification manifest records the original/output hashes and the
unchanged table hashes; it is checked after decompression.

The font software is distributed under the SIL Open Font License 1.1 in
[LICENSE-SourceHanSans.txt](LICENSE-SourceHanSans.txt). The upstream family is
[Adobe Source Han Sans](https://github.com/adobe-fonts/source-han-sans/tree/2.003R),
whose reserved font name is **Source**. Because format conversion is a Modified
Version under that license, the new files use the internal family **Taproom
Poster Han** and PostScript names `TaproomPosterHan-Bold` / `TaproomPosterHan-Heavy`.
The original copyright/license records are retained. These names describe a web
packaging derivative, not an Adobe original or a new typeface design.

The existing rendering aliases `PosterBold`, `PosterHeavy` and `PosterSans` remain the
rendering API. PSD source-font names and poster layout settings remain unchanged;
this repackaging does not assert that the earlier variable-derived instances
are identical to the separately available original static OTF files.

## Reproduce and verify

Create a temporary build environment; these are not application dependencies:

```sh
python3 -m venv /tmp/taproom-font-tools
/tmp/taproom-font-tools/bin/python -m pip install 'fonttools[woff]==4.60.1' 'brotli==1.1.0' 'zopfli==0.2.3.post1'
/tmp/taproom-font-tools/bin/python scripts/repack-poster-fonts.py
/tmp/taproom-font-tools/bin/python scripts/repack-poster-fonts.py --check
```

`--check` reads existing resources without rewriting them and rejects any glyph,
metric, layout, Unicode-coverage, manifest or unexpected font-header difference.
Keep the source WOFF files for reproducible conversion and rollback.

Font download/parse time still depends on the connection and browser. Smaller
files are not a promise of a fixed first-preview duration. The loader waits up
to 180 seconds by default, reports the required fonts and completed count, and
permits a caller-specific wait up to five minutes. A wait timeout retains the
ongoing same-font load; retry reuses it. A real download/parse failure recreates
the same family and URL, preserving the browser cache and original OpenType
punctuation settings. It never marks a substitute font ready for export.

The loader owns every poster `FontFace` from the initial attempt; CSS does not
register duplicate families. A face is added only after its own `status` is
`loaded`, and readiness also requires membership in the requested font set.
This avoids retaining an unremovable failed CSS face alongside a successful
retry, or mistaking an unknown-family fallback for a loaded font. The existing
Heavy fallback in the canvas font stack is a required dependency whenever
visible text is measured. Empty hidden fields do not add unrelated fonts.

First load and explicit retries use a stable `?v=<full SHA256>` URL from the
manifest. Repackaging a changed source requires updating the loader URLs to the
new audited hash; tests verify that neither attempt keeps an old resource version.
The cloud-test proxy candidate caches successful bundled-font responses for one
hour, while API, user uploads and archived poster responses retain their existing
`no-store` policy. Its HTTP-level status map is used only by the font location:
200/206/304 get the one-hour public policy; every other status, including upstream
or proxy-generated failures, explicitly gets `no-store`.

### Common-text preview and export

The two `*-common.woff2` files contain glyphs from the corresponding complete
Taproom Poster Han file for ASCII, punctuation, GB 2312 level-one characters,
template reference text and brewing terminology. The bundled coverage list is
the intersection of the two generated cmaps. Every visible run, including
uppercase rendering, must meet that coverage before the editor requests these
files. Other families keep their existing resources. A character outside the
coverage or a caller requesting families alone selects the complete file.

Run `python scripts/build-poster-common-fonts.py` with fonttools 4.60.1 and
brotli 1.1.0 to rebuild both files and their content-versioned coverage manifest.
The generator verifies the original files against the repack manifest and
checks all retained horizontal metrics after saving the subsets. The SIL OFL
license in this directory applies to the derived fonts.
