# OCR fixtures

`bilingual-beer-table.png` is a synthetic 1800 × 720 pixel table containing
`酒名`, `酒精度`, `数量`, `Oak Test IPA`, `7.4%`, and `12`.
`bilingual-beer-table-scan.pdf` contains the same image without a PDF text layer.
Both files contain invented test content and no business data.

The fixed images were rendered once with Pillow and Arial Unicode. Running the
tests does not require Pillow for fixture generation, local fonts, or font files
in the repository. The portable OCR backend itself requires Pillow as documented
in the development setup.

Run `npm run test:material-runtime` with the host's native backend, or set
`MATERIAL_OCR_BACKEND=portable` to exercise the same fixtures in a Linux development
environment. The runtime test requires the selected OCR components and Chinese
language support; it never skips unavailable components or connects to MongoDB.
