# pptxgen-ts-starter — Agent Guide

> Build `.pptx` presentations with JSX + TypeScript + pptxgenjs. Slides are JSX components compiled into PowerPoint files.

## Tech Stack

| Layer            | Technology                                                                                    |
| ---------------- | --------------------------------------------------------------------------------------------- |
| JSX Components   | `@zythum02/pptxgenjsx` — `<Slide>`, `<Text>`, `<Rect>`, `<Chart>`, `<Table>`, `<Image>`, etc. |
| Rendering Engine | `pptxgenjs` ^4.0.1                                                                            |
| Dev Server       | Vanilla Node HTTP via `tsx` — **no file watching, refresh browser manually**                  |
| PPTX Viewer      | `@silurus/ooxml` (browser)                                                                    |
| TS Config        | `jsx: "react-jsx"`, `jsxImportSource: "@zythum02/pptxgenjsx"`                                 |

## Project Structure

```
src/
├── ppt.tsx                  # Entry — default export, composes all slides in <Deck>
├── slides/                  # One file per slide, numbered: 01-title.tsx, 02-*.tsx …
├── components/              # Shared UI: SlideBackground, SectionHeader, Card
├── token/
│   ├── colors.ts            # Color tokens — single source of truth for slide colors
│   └── typography.ts        # Font & size tokens — single source of truth for slide typography
└── media/images/            # Image assets — paths relative to src/ppt.tsx
scripts/
├── color-tool.ts            # Derive palette variants + check WCAG contrast
├── dev-server.ts            # Dev server — do not modify
├── estimate-text.ts         # Measure rendered text height (prevent overflow)
├── generate-pptx.ts         # .pptx builder — do not modify
├── image-tool.ts            # Query image metadata, crop, resize
└── screenshot-pptx.ts       # Rasterize .pptx → slide images (JPEG) / one long image
web/index.html               # Browser PPTX viewer
.agents/skills/pptxgenjsx/   # Component API reference (loaded on demand)
.agents/skills/design/       # Design guidance: workflow + templates & themes
.deck/                       # Per-deck workspace: brief.md / research.md / outline.md / spec.md
output/                      # Generated .pptx files
```

## Conventions

### Slides

- **Default async exports (anonymous)** — `export default async function ()`. Components are regular functions (`export function Card()`). **Never annotate return types.**
- **Numbered files** — `01-title.tsx`, `02-overview.tsx`, ordered by presentation flow.
- **Full-size background first** — every slide's first child is `<SlideBackground />`.
- **Composed in `src/ppt.tsx`** — import all slides, arrange inside `<Deck>`.

### Components

- Extract into `components/` when a pattern appears in **3+ slides**.
- Expose only what varies — `<SlideBackground color="dark" />` takes zero position props; `<Card>` takes all four (`x, y, w, h`).
- Keep positioning visible in the slide file, not hidden behind a component abstraction.

### Positioning & Canvas

- **Absolute inches** — every element needs `x`, `y`, `w`, `h`. No flexbox, no grid.
- Canvas size — `<Deck layout={...}>` accepts a built-in enum (e.g. `"LAYOUT_WIDE"`) or a custom `{ width, height }` object. For enums, look up dimensions in `.agents/skills/pptxgenjsx/references/deck.md` (built-in layout table).

### Colors

- Hex **without `#`** — `"7C3AED"` not `"#7C3AED"`.
- Transparency: `fill: { color: "18181B", transparency: 50 }` (0–100).
- **Single source of truth** — all colors used in slides must come from
  `src/token/colors.ts` (`colors.background`, `colors.primary`, …). Never
  hardcode bare hex in slide files. Fill the token file from a chosen palette
  (see `.agents/skills/design/templates-themes/palettes.md`) when starting a
  deck; derive new variants with `scripts/color-tool.ts`, then register them
  in `colors.ts` under a semantic name.

### Typography

- **Single source of truth** — `fontFace` / `fontSize` come from
  `src/token/typography.ts` (`typography.font.*`, `typography.size.*`) — no
  magic numbers in slides.
- `bold: true/false` is written directly — pptxgenjs has no numeric
  `fontWeight`.
- New sizes: update `.deck/spec.md` §4 first, then propagate to `typography.ts`.
- Per-slide exceptions (measured with `estimate-text.ts`) may use literal
  values, with a comment explaining why.

### Shapes

| Component     | Use when                                                            |
| ------------- | ------------------------------------------------------------------- |
| `<Rect>`      | Plain rectangle — backgrounds, accent bars, dividers                |
| `<RoundRect>` | **Visible** rounded corners — cards, badges. Never `rectRadius={0}` |
| `<Ellipse>`   | Circles and ellipses                                                |

### Code Style

- **No return type annotations** — let TypeScript infer from JSX.
- `src/ppt.tsx` must be a **default export** (`export default function ()`).
- **No HTML elements** — `<div>`, `<span>`, `<p>` are not in `JSX.IntrinsicElements`. Only imported components are valid.
- **Don't modify** `scripts/*` `web/*` — infrastructure, not content.

## Workflow: Add or Edit a Slide

1. Create `src/slides/NN-name.tsx` — async function returning the slide content in `<>`, with `<SlideBackground>` as the first child.
2. Compose content using `<Text>`, `<TextRun>`, `<Rect>`, `<Chart>`, `<Table>`, etc. (see [pptxgenjsx](.agents/skills/pptxgenjsx/SKILL.md) for component API).
3. **Verify layout** — use `estimate-text.ts` and `image-tool.ts` to prevent text overflow, element overlap, and image distortion (see [Layout Quality Check](#layout-quality-check) below).
4. Import the slide in `src/ppt.tsx` — use `component: () => import("../slides/NN-name")` and add it inside `<Deck>`.
5. `npm run dev` → **refresh browser** to preview, or `npm run generate` for `.pptx`.
6. **Look at the real output** — `npm run screenshot -- --long` (or `--slide 3`) rasterizes the generated `.pptx` to JPEG (or PNG/WebP). If you can read images, open the result and check it visually (see [Visual check](#visual-check--render-the-real-pptx) below).

### Slide Template

```tsx
import { Slide, Text, TextRun, Notes } from "@zythum02/pptxgenjsx";
import { SlideBackground } from "../components/SlideBackground";
import { SectionHeader } from "../components/SectionHeader";
import { colors } from "../token/colors";
import { typography } from "../token/typography";

export default async function () {
  return (
    <Slide>
      <SlideBackground color="light" />
      <SectionHeader title="My Section" />

      <Text x={0.8} y={2.0} w={6} h={0.8} align="left" valign="middle">
        <TextRun
          text="Content goes here"
          options={{ fontSize: typography.size.body, color: colors.ink }}
        />
      </Text>

      <Notes
        text={`[Hook]
Frame the page.

[Track]
Explain what is not duplicated on-screen.

[Action]
Pause, point, ask, or demo.

[Transition]
Connect to the next page.`}
      />
    </Slide>
  );
}
```

## Layout Quality Check

Before committing a slide, verify content fits properly to avoid runtime surprises.

### Text overflow

When text content has variable length (data-driven, speaker names, long titles), **always** measure rendered height before picking container `h`.

**Apply a 5 % width buffer** — pass `container_width × 0.95` as `-w` to absorb
cross-platform font-metric variance (use 8 % for CJK, 10 % for fallback-risk
fonts). The slide code keeps the full container width; only the measurement
input is narrower.

```
# Container is 6.5 in → measure at 6.5 × 0.95 ≈ 6.175
npx tsx scripts/estimate-text.ts -w 6.175 -f "18pt Inter" --leading 26 \
  "Variable-length text that might overflow its box"

# Match a <Text margin={10}> box — pass the same pt value (margin unit is always pt)
npx tsx scripts/estimate-text.ts -w 6.175 -f "18pt Inter" --leading 26 --margin 10 \
  "Text with 10pt internal padding"

# Asymmetric padding — four pt values as [left, right, bottom, top]
# (same order as <Text margin={[l, r, b, t]}> runtime behavior)
npx tsx scripts/estimate-text.ts -w 6.175 -f "18pt Inter" --leading 26 --margin 5,10,15,20 \
  "Text with asymmetric padding"
```

**Check against container** — if the reported height exceeds your `h`, widen the box, reduce font size, or add `shrinkText` to the `<Text>` component.

**Use `--json` for programmatic checks** — parse the output in scripts or CI.

### Element overlap

After placing all elements on a slide, verify their bounding boxes don't collide:

```
# Measure each text block
npx tsx scripts/estimate-text.ts -w 4 -f "14pt Arial" --json "Title text"
npx tsx scripts/estimate-text.ts -w 4 -f "12pt Arial" --json "Body text"
```

Manually sum `y + height` for each element and confirm it's ≤ the next element's `y`. Common overlap points:

- `<SectionHeader>` fixed height vs. content below it
- Multi-column text layouts where columns share vertical space
- `<Image>` + caption `<Text>` stacked vertically

### Image stretching

For `<Image>` elements, always confirm the source image aspect ratio matches your container:

```
npx tsx scripts/image-tool.ts --image src/media/images/photo.png
```

Output shows native `width × height`. Compute aspect ratio (e.g. `1920/1080 = 1.778`) and compare to your `<Image w / h>` (e.g. `6.5/3.656 = 1.778`). If they don't match, use `--crop` or `--resize` to produce a correctly-sized asset:

```
# Crop photo to 16:9 then resize to fit 6.5" × 3.656" at 96 DPI
npx tsx scripts/image-tool.ts --image photo.png --crop 16:9 --resize 624x351 --output photo-ready.png
```

**Rule of thumb:** always crop/resize **before** referencing the image in a slide. Never rely on `pptxgenjs` to stretch an image into a mismatched container — PowerPoint handles non-native aspect ratios poorly.

### Visual check — render the real .pptx

`estimate-text.ts` and your own coordinate math are approximations. The ground truth is the rendered deck: `scripts/screenshot-pptx.ts` runs the same renderer as the browser viewer (`@silurus/ooxml/node` + `@napi-rs/canvas`) inside Node and writes image files.

```
npm run generate                                            # build output/presentation.pptx
npm run screenshot -- --long                                # whole deck → output/preview/presentation.long.jpg
npm run screenshot -- --slide 3 -o output/preview/s3.jpg    # one slide, closer look
npm run screenshot -- --entry src/ppt.tsx --long            # build from JSX + screenshot in one step
```

With vision, read the produced image and check what coordinate math cannot:

- text clipped at a box edge, wrapped onto an unwanted extra line, or colliding with another element
- contrast of text against its background / accent color
- image stretch, wrong crop, invisible image
- alignment drift between cards, columns, and page numbers

Fonts are registered from `.fonts/` automatically — if a slide uses a family that is not there (and not installed on the system), text silently falls back to a default font and wraps differently than designed. Add the file to `.fonts/` (or `--font path/to/Font.ttf`) before judging layout.

Caveat: the OOXML renderer is a reimplementation, not PowerPoint itself — minor glyph/kerning differences are possible. Treat it as a strong preview, and the `.pptx` as the deliverable.

## Common Mistakes

| ❌ Wrong                       | ✅ Correct                                                           |
| ------------------------------ | -------------------------------------------------------------------- |
| `color="#FFFFFF"`              | `color="FFFFFF"` (no `#`)                                            |
| `fontSize: 18` literal         | `fontSize: typography.size.body` (from `src/token/typography.ts`)    |
| `<RoundRect rectRadius={0}>`   | `<Rect>`                                                             |
| `margin={0.3}` expecting 0.3in | `margin={21.6}` — `<Text margin>` is in **points** (0.3in ≈ 21.6pt)  |
| `<div>`, `<span>`, `<p>`       | `<Text>` + `<TextRun>`                                               |
| Named export in `src/ppt.tsx`  | `export default function ()`                                         |
| Missing full-size background   | `<SlideBackground />` as first child                                 |
| `function Foo(): PptxNode`     | `async function Foo()` — no return type                              |
| Modifying `scripts/*.ts`       | Content belongs in `src/slides/` and `src/components/`               |
| Forgetting `breakLine: true`   | Set on the last `<TextRun>` of each line                             |
| Using `\n` in `text` for lines | Separate `<TextRun breakLine>` per line (allows per-line formatting) |

## Skills

- [pptxgenjsx](.agents/skills/pptxgenjsx/SKILL.md) — Component API reference. Use when authoring slide components.
- [design](.agents/skills/design/SKILL.md) — Design guidance: seven-stage workflow with per-slide visual preflight before coordinates, core/registered layouts, templates, and QA. Use when planning a deck, choosing styles/colors/typography, or running pre-delivery QA.

Both apply **inside** a scaffolded project. The front-door skill that bootstraps one
(scaffold → `npm install` → hand off) deliberately lives in a separate repository so
this template stays free of distribution-only files:

- [pptxgen-ts-starter-skill](https://github.com/zythum/pptxgen-ts-starter-skill) — install with `npx skills add zythum/pptxgen-ts-starter-skill -g`

## CLI Tools

### `scripts/estimate-text.ts` — Text measurement

Measure exact rendered height of text at a given width, font, and line-spacing. Uses Canvas 2D `measureText` for precise word-wrap.

```
npx tsx scripts/estimate-text.ts -w 3.5 -f "11pt Arial" --leading 22 "Long text to measure…"
echo "..." | npx tsx scripts/estimate-text.ts --stdin -w 5 -f "14pt Inter"
```

**Options:**

- `--width/-w` — container width in inches
- `--font/-f` — CSS font string
- `--leading/-l` — line spacing in pt (default: `fontSize × 1.35`)
- `--margin` — container padding in **pt**, same unit as `<Text margin={N}>` and `--leading` (default: `0`)
  - single value for all sides: `--margin 10`
  - four values as `[left, right, bottom, top]`: `--margin 5,10,15,20` (brackets optional)
  - no unit suffixes accepted
- `--json` — structured JSON output (`margin` in pt, `layout.height` in inches)
- `--download-font/-d` — download from Google Fonts
- `--font-file` — register local .ttf/.otf/.woff2
- `--stdin` — read from stdin

**Output:** human-readable description by default; use `--json` for structured output.

### `scripts/image-tool.ts` — Image query & processing

Query image metadata, resize, or crop images. All operations use `sharp`.

```
npx tsx scripts/image-tool.ts --image photo.png          # query metadata only
npx tsx scripts/image-tool.ts --image photo.png --resize 800   # scale to 800px wide
npx tsx scripts/image-tool.ts --image photo.png --crop 16:9    # center crop to 16:9
npx tsx scripts/image-tool.ts --image photo.png --crop 1:1 --resize 400
```

**Options:**

- `--image <path>` — (required) path to the image file
- `--resize <w>` — scale to width `w` px (maintain aspect ratio)
- `--resize <w>x<h>` — scale to exact `w × h` px
- `--crop <aspect>` — center crop by aspect ratio, e.g. `16:9`, `4:3`, `1:1`
- `--crop <w>x<h>` — center crop to exact pixel dimensions
- `--crop <w>x<h>+<x>+<y>` — crop rectangle with offset from top-left
- `--output <path>` — output path (default: auto-named next to source)

### `scripts/color-tool.ts` — Color derivation & contrast

Derive colors from a base hex (lighten / darken / desaturate) and check WCAG
contrast ratios. Never hand-compute hex math — the design skill forbids
inventing colors, and derived values must come from this tool. Color math is
delegated to the `color` npm package.

```
npx tsx scripts/color-tool.ts --hex 7C3AED --lighten 15   # lighter
npx tsx scripts/color-tool.ts --hex 7C3AED --darken 10    # darker
npx tsx scripts/color-tool.ts --hex 7C3AED --gray         # desaturated
npx tsx scripts/color-tool.ts --hex 1F2937 --hex F9FAFB --contrast  # WCAG ratio
```

**Options:**

- `--hex <color>` — base color; accepts `7C3AED` / `#7C3AED` / `7C3`; repeat for `--contrast`
- `--lighten <0-100>` — lighten by N HSL lightness points
- `--darken <0-100>` — darken by N HSL lightness points
- `--gray` — desaturate (HSL saturation → 0, lightness kept)
- `--contrast` — compute WCAG contrast ratio against the second `--hex`
- `--json` — structured JSON output (for `--contrast`)

**Output:** derivation mode prints ONLY the resulting hex, e.g.
`npx tsx scripts/color-tool.ts --hex 7C3AED --darken 10` → `5F14E0`
(6-digit uppercase, no `#` — the pptxgenjs format). `--contrast` prints the
ratio + WCAG AA pass flags; add `--json` for structured output
(`contrast`, `passesAA`, `passesAALarge`).

### `scripts/screenshot-pptx.ts` — Slide images & long image

Rasterize a generated `.pptx` into JPEG (default) / PNG / WebP — one file per slide, or one stitched long image. Used for sharing the deck as images and for visual QA of the real `.pptx` output.

```
npx tsx scripts/screenshot-pptx.ts                              # all slides → output/preview/slide-XX.jpg
npx tsx scripts/screenshot-pptx.ts --long                       # one tall image → output/preview/<deck>.long.jpg
npx tsx scripts/screenshot-pptx.ts -s 3 -o output/s3.jpg        # one slide
npx tsx scripts/screenshot-pptx.ts --entry src/ppt.tsx --long   # build from JSX, then screenshot
npx tsx scripts/screenshot-pptx.ts --long --columns 2 --gap 32 --bg F1F1F4 --format jpeg
```

**Options:**

- `pptx` / `--input <file>` — `.pptx` to render (default: `output/presentation.pptx`)
- `--entry <file>` — build the `.pptx` in memory from a JSX entry first (e.g. `src/ppt.tsx`)
- `--out/-o <path>` — output file (single image) or directory (multiple slides; default: `output/preview/`)
- `--slide/-s <spec>` — 1-based selector: `3` | `1-4` | `1,3,5` (default: all slides)
- `--width/-w <px>` — CSS width of one slide (default: `1280`)
- `--dpr <n>` — device pixel ratio (default: `2` → 2560px wide slides)
- `--format <fmt>` — `jpeg` (default) | `png` | `webp`; when `--out` is an image file, its extension picks the format (`-o deck.png` writes PNG). `--quality <n>` for JPEG/WebP (default: 90)
- `--long` — stitch selected slides into one image; `--columns <n>` (default 1 = vertical stack), `--gap <px>` (default 24), `--bg <hex>` (default `FFFFFF`, `none` = transparent)
- `--font <file>` — extra font file (`.ttf`/`.otf`/`.woff`, repeatable); every font in `.fonts/` is registered automatically
- `--cjk <lang>` — CJK fallback: `auto` | `sc` | `tc` | `hk` | `jp` | `kr` (default `auto`)
- `--json` — machine-readable output (file, width, height, slides)

The renderer is `@silurus/ooxml/node` on `@napi-rs/canvas`, the same engine as `web/index.html`. Keep that canvas backend: it is already used by `estimate-text.ts`, so measured text width and rendered text width come from the same implementation.

## NPM Scripts

| Command              | Action                                                                           |
| -------------------- | -------------------------------------------------------------------------------- |
| `npm run dev`        | Dev server at `localhost:5173` (refresh browser to see changes)                  |
| `npm run generate`   | Build `output/presentation.pptx`                                                 |
| `npm run screenshot` | Rasterize `.pptx` → `output/preview/*.jpg` (pass `-- --long` for one long image) |
| `npm run typecheck`  | Type check, no emit                                                              |
| `npm run lint`       | Lint with oxlint                                                                 |
| `npm run format`     | Format with oxfmt                                                                |
