# Third-Party Notices

This project includes data and font files derived from third-party open-source projects:

## models.dev

- **Source**: https://github.com/anomalyco/models.dev (`https://models.dev/api.json`)
- **Usage**: Embedded AI provider catalog snapshot (`backend/internal/aiprovider/catalog/models-dev.json`)
- **License**: MIT License

```text
MIT License

Copyright (c) 2025 models.dev

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Creepster (font)

- **Source**: https://github.com/google/fonts/tree/main/ofl/creepster (`Creepster-Regular.ttf`, `OFL.txt`)
- **Usage**: Display face for page titles under the optional Kiroween skin
  (`web/public/fonts/kiroween/Creepster-Regular.woff2`, converted losslessly from the TTF to WOFF2, not subset, not renamed)
- **Copyright**: Copyright (c) 2011, Font Diner, Inc (diner@fontdiner.com), with Reserved Font Names "Creepster"
- **License**: SIL Open Font License, Version 1.1. The full license text is kept verbatim next to the font file in
  `web/public/fonts/kiroween/OFL.txt`. The exception covers that directory only (`docs/DECISIONS.md` D-26).

## glisse

- **Source**: https://www.npmjs.com/package/glisse (`glisse@1.0.1`, docs https://glisse.kelvinzhang.com)
- **Usage**: npm dependency of `web/`; its `Glass` component is the decorative material behind the shell chrome
  under the optional Liquid Glass skin, lazy-loaded only when that skin is on (`docs/DECISIONS.md` D-29)
- **Copyright**: Copyright (c) 2026 Kelvin Zhang
- **License**: MIT License (full text in the package's `LICENSE` file, same terms as the MIT text above)
