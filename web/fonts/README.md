# Fonts

All fonts of the web app are served from this folder. The page never loads fonts from
another website (no Google Fonts). `styles/fonts.css` declares them with `@font-face`
(`font-display: swap`), and the browser only downloads a font when some text uses it.

Only the **latin** subset, weight **400**, as `.woff2`. Each font has its licence file next to it.

| Font | Used for | File | Source | Licence |
|---|---|---|---|---|
| Shrikhand | Logo "Videoclub Disco Loco" | `shrikhand-latin-400-normal.woff2` | `@fontsource/shrikhand` 5.3.1 | SIL OFL 1.1 (`shrikhand-LICENSE.txt`) |
| DM Serif Display | Titles and section headings | `dm-serif-display-latin-400-normal.woff2` | `@fontsource/dm-serif-display` 5.3.1 | SIL OFL 1.1 (`dm-serif-display-LICENSE.txt`) |
| Covered By Your Grace | Post-it notes | `covered-by-your-grace-latin-400-normal.woff2` | `@fontsource/covered-by-your-grace` 5.3.1 | SIL OFL 1.1 (`covered-by-your-grace-LICENSE.txt`) |
| Special Elite | Technical data: year, rank, score, pages, member numbers | `special-elite-latin-400-normal.woff2` | `@fontsource/special-elite` 5.3.1 | **Apache 2.0** (`special-elite-LICENSE.txt`) |
| Playfair Display (italic 600) | Coquette titles | `playfair-display-latin-600-italic.woff2` | `@fontsource/playfair-display` 5.3.1 | SIL OFL 1.1 (`playfair-display-LICENSE.txt`) |
| Press Start 2P | Retro · Platformer logo and section titles | `press-start-2p-latin-400-normal.woff2` | `@fontsource/press-start-2p` 5.3.1 | SIL OFL 1.1 (`press-start-2p-LICENSE.txt`) |
| Silkscreen | Retro · Maze logo and section titles | `silkscreen-latin-400-normal.woff2` | `@fontsource/silkscreen` 5.3.1 | SIL OFL 1.1 (`silkscreen-LICENSE.txt`) |
| Creepster | Haunted section titles | `creepster-latin-400-normal.woff2` | `@fontsource/creepster` 5.3.1 | SIL OFL 1.1 (`creepster-LICENSE.txt`) |
| Metal Mania | Punk logo and titles | `metal-mania-latin-400-normal.woff2` | `@fontsource/metal-mania` 5.3.1 | SIL OFL 1.1 (`metal-mania-LICENSE.txt`) |
| Cormorant Garamond (600) | Cottage titles | `cormorant-garamond-latin-600-normal.woff2` | `@fontsource/cormorant-garamond` 5.3.1 | SIL OFL 1.1 (`cormorant-garamond-LICENSE.txt`) |

The fonts of the themed rooms (the last six rows) are declared in their room's CSS (`styles/rooms/<id>.css`), not in `fonts.css`, so they only load while that room is shown.

Special Elite is published under the Apache License 2.0, not the OFL. It is also free to
use and to self-host; keep its licence file next to it.

## Add a font

In a temporary folder **outside the repository**:

```bash
npm pack @fontsource/<name>
tar -xzf fontsource-<name>-*.tgz
```

Copy only `package/files/<name>-latin-400-normal.woff2` (or the weight/style you need) and
`package/LICENSE` (as `<name>-LICENSE.txt`) into this folder, add an `@font-face` in
`styles/fonts.css` and a row in the table above. Fonts used by only one room (themed rooms,
PR12) are referenced only from that room's CSS, so other rooms never download them.
