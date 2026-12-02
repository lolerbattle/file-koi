# PDF.js support files

Copied from `pdfjs-dist` 6.5.438 (Mozilla PDF.js, Apache-2.0; see LICENSE and
the licence files in each folder). Annotate's PDF viewer loads these only
when a PDF needs them, and they ship with the app so it works offline:

- `cmaps/` – character maps for Chinese, Japanese and Korean text
- `standard_fonts/` – the 14 standard PDF fonts, for PDFs that don't include them
- `wasm/` – decoders for some scanned-image formats (JPEG 2000, JBIG2) and colour profiles
- `iccs/` – a colour profile used for CMYK images

Left out on purpose: `quickjs-eval` (runs JavaScript inside PDFs, which we
don't allow) and the `*_nowasm_fallback.js` decoders (only for browsers
without WebAssembly, which FileMaster doesn't support).

When upgrading pdfjs-dist, copy these folders again from
`node_modules/pdfjs-dist/` so the versions match.
