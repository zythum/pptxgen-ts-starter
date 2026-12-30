#!/usr/bin/env tsx
/**
 * screenshot-pptx.ts
 *
 * Rasterize a generated .pptx into slide images (JPEG by default; PNG/WebP
 * optional) or one stitched long image.
 *
 * Why:
 *   1. Share the finished deck as images (chat, docs, PR description).
 *   2. Let a multimodal agent LOOK at the real output — run this after
 *      `npm run generate`, read the image, and verify layout / overflow /
 *      contrast instead of guessing from source coordinates.
 *
 * Rendering pipeline:
 *   @silurus/ooxml/node  — PowerPoint renderer (canvas 2D, same code as the
 *                          browser viewer in web/index.html)
 *   @napi-rs/canvas      — Canvas 2D backend for Node (skia, prebuilt binary)
 *
 * Fonts: every font file in `.fonts/` is registered automatically, plus any
 * `--font` path. Register the fonts your deck uses (src/token/typography.ts)
 * or text falls back to a system font and metrics no longer match the design.
 *
 * Usage:
 *   npx tsx scripts/screenshot-pptx.ts                              # all slides → output/preview/slide-XX.jpg
 *   npx tsx scripts/screenshot-pptx.ts --long                       # one tall image → output/preview/<deck>.long.jpg
 *   npx tsx scripts/screenshot-pptx.ts -s 3 -o output/s3.jpg        # one slide
 *   npx tsx scripts/screenshot-pptx.ts -s 1-4 --long -o out.jpg     # slides 1-4 as a long image
 *   npx tsx scripts/screenshot-pptx.ts --entry src/ppt.tsx --long   # build from JSX, then screenshot
 *
 * Options:
 *   -i, --input <file>   .pptx to render (default: output/presentation.pptx)
 *       --entry <file>   Build the .pptx in memory from a JSX entry (e.g. src/ppt.tsx) first
 *   -o, --out <path>     Output file (single image) or directory (multiple slides)
 *   -s, --slide <spec>   1-based selector: "3" | "1-4" | "1,3,5" (default: all slides)
 *   -w, --width <px>     CSS width of one slide (default: 1280)
 *       --dpr <n>        Device pixel ratio / scale (default: 2 → 2560px wide slides)
 *       --format <fmt>   jpeg | png | webp (default: jpeg, or the --out file extension)
 *       --quality <n>    JPEG / WebP quality 1-100 (default: 90)
 *       --long           Stitch the selected slides into one image
 *       --columns <n>    Columns in the long image (default: 1 = vertical stack)
 *       --gap <px>       Gap between slides in the long image, CSS px (default: 24)
 *       --bg <hex>       Long-image background, hex without "#" (default: FFFFFF; "none" = transparent)
 *       --font <file>    Extra font file (.ttf/.otf/.woff) to register (repeatable)
 *       --cjk <lang>     CJK fallback: auto | sc | tc | hk | jp | kr (default: auto)
 *       --json           Print machine-readable output
 *   -h, --help           Show this help
 */

import arg from "arg";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createCanvas, GlobalFonts, loadImage, type Canvas } from "@napi-rs/canvas";
import { openPptxPresentation, type NodeCanvasFactory } from "@silurus/ooxml/node";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const DEFAULT_INPUT = "output/presentation.pptx";
const DEFAULT_OUT_DIR = "output/preview";
const DEFAULT_WIDTH = 1280;
const DEFAULT_DPR = 2;
const DEFAULT_GAP = 24;
const DEFAULT_QUALITY = 90;
const DEFAULT_BG = "FFFFFF";
// JPEG is the default: slides are opaque, and it is far smaller for photo-heavy decks.
const DEFAULT_FORMAT: ImageFormat = "jpeg";

// Skia raster surfaces cap out at 32767px per side; PNG viewers choke far earlier.
const MAX_IMAGE_SIDE = 32767;
const WARN_IMAGE_SIDE = 16384;

type ImageFormat = "png" | "jpeg" | "webp";
type CjkFallback = "auto" | "sc" | "tc" | "hk" | "jp" | "kr";

interface ScreenshotOptions {
  /** .pptx to render. Default: output/presentation.pptx */
  input?: string;
  /** JSX deck entry to build in memory first (e.g. src/ppt.tsx). Wins over input. */
  entry?: string;
  /** Output file (single image) or directory (multiple slides). */
  out?: string;
  /** 1-based slide selector: "3" | "1-4" | "1,3,5". Default: all slides. */
  slide?: string;
  /** CSS width of one slide in px. Default: 1280 */
  width?: number;
  /** Device pixel ratio / scale factor. Default: 2 */
  dpr?: number;
  format?: ImageFormat;
  quality?: number;
  /** Stitch selected slides into one image. */
  long?: boolean;
  /** Columns in the long image. Default: 1 (vertical stack) */
  columns?: number;
  /** Gap between slides in the long image, CSS px. Default: 24 */
  gap?: number;
  /** Long-image background: hex without "#" or "none". Default: FFFFFF */
  bg?: string;
  /** Extra font files to register (in addition to .fonts/). */
  font?: string[];
  cjk?: CjkFallback;
}

interface ScreenshotImage {
  /** Absolute path of the written image */
  file: string;
  width: number;
  height: number;
  /** 1-based slide numbers contained in this image */
  slides: number[];
}

/* ------------------------------------------------------------------ */
/*  Canvas backend                                                     */
/* ------------------------------------------------------------------ */

const factory: NodeCanvasFactory = {
  createCanvas: (width, height) => createCanvas(width, height),
  loadImage: (buffer) =>
    loadImage(
      buffer instanceof Uint8Array
        ? Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength)
        : Buffer.from(new Uint8Array(buffer)),
    ),
};

/* ------------------------------------------------------------------ */
/*  Fonts                                                              */
/* ------------------------------------------------------------------ */

const FONT_EXTENSIONS = new Set([".ttf", ".otf", ".woff"]);

function registerFonts(extra: string[]): void {
  const files: string[] = [];

  const fontsDir = path.join(ROOT, ".fonts");
  if (fs.existsSync(fontsDir)) {
    for (const name of fs.readdirSync(fontsDir).sort()) {
      if (FONT_EXTENSIONS.has(path.extname(name).toLowerCase())) {
        files.push(path.join(fontsDir, name));
      }
    }
  }

  for (const file of extra) {
    const abs = path.resolve(file);
    if (!fs.existsSync(abs)) {
      throw new Error(
        `Font file not found: ${file}\n  Registered fonts must be .ttf/.otf/.woff — .woff2 is not supported.`,
      );
    }
    files.push(abs);
  }

  for (const file of files) {
    if (!GlobalFonts.registerFromPath(file)) {
      console.error(`⚠ Could not register font: ${file}`);
    }
  }
}

/* ------------------------------------------------------------------ */
/*  Slide selection                                                    */
/* ------------------------------------------------------------------ */

function parseSlides(spec: string | undefined, count: number): number[] {
  if (!spec) return Array.from({ length: count }, (_, i) => i);

  const picked = new Set<number>();
  for (const part of spec.split(",")) {
    const token = part.trim();
    if (!token) continue;

    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(token);
    if (!match) {
      throw new Error(`Invalid --slide selector "${token}" (expected "3", "1-4" or "1,3,5")`);
    }
    const start = Number(match[1]);
    const end = match[2] ? Number(match[2]) : start;
    if (start < 1 || end < start) {
      throw new Error(
        `Invalid --slide selector "${token}" (slides are 1-based; ranges run low→high)`,
      );
    }
    if (end > count) {
      throw new Error(
        `Slide ${end} is out of range — the deck has ${count} slide${count === 1 ? "" : "s"}`,
      );
    }
    for (let n = start; n <= end; n++) picked.add(n - 1);
  }

  if (picked.size === 0) throw new Error(`--slide "${spec}" selected no slides`);
  return [...picked].sort((a, b) => a - b);
}

/* ------------------------------------------------------------------ */
/*  Small helpers                                                      */
/* ------------------------------------------------------------------ */

/** Image format implied by a file extension, or undefined for non-image paths. */
function formatFromExtension(file: string | undefined): ImageFormat | undefined {
  if (!file) return undefined;
  const ext = path.extname(file).slice(1).toLowerCase();
  if (ext === "png") return "png";
  if (ext === "jpg" || ext === "jpeg") return "jpeg";
  if (ext === "webp") return "webp";
  return undefined;
}

function hasImageExtension(file: string): boolean {
  return formatFromExtension(file) !== undefined;
}

function extensionFor(format: ImageFormat): string {
  return format === "jpeg" ? "jpg" : format;
}

function normalizeFormat(value: string | undefined): ImageFormat {
  const raw = (value ?? DEFAULT_FORMAT).toLowerCase();
  const normalized = raw === "jpg" ? "jpeg" : raw;
  if (normalized !== "png" && normalized !== "jpeg" && normalized !== "webp") {
    throw new Error(`Unsupported --format "${value}" (expected png, jpeg or webp)`);
  }
  return normalized;
}

/** Accept "FFFFFF", "#FFFFFF"; "none" / "transparent" → null (no fill). */
function normalizeBackground(value: string): string | null {
  const raw = value.trim();
  if (raw === "none" || raw === "transparent") return null;
  const hex = raw.replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) {
    throw new Error(
      `Invalid --bg "${value}" (expected a 6-digit hex color without "#", or "none")`,
    );
  }
  return `#${hex}`;
}

function encodeImage(canvas: Canvas, format: ImageFormat, quality: number): Buffer {
  if (format === "png") return canvas.toBuffer("image/png");
  if (format === "jpeg") return canvas.toBuffer("image/jpeg", quality);
  return canvas.toBuffer("image/webp", quality);
}

function writeImage(canvas: Canvas, file: string, format: ImageFormat, quality: number): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, encodeImage(canvas, format, quality));
}

/* ------------------------------------------------------------------ */
/*  Source bytes                                                       */
/* ------------------------------------------------------------------ */

async function buildFromEntry(entry: string): Promise<Uint8Array> {
  // Imported lazily: only needed when rendering straight from JSX.
  const { generate } = await import("./generate-pptx");
  const buffer = await generate({ entry, outputType: "arraybuffer" });
  if (!buffer) throw new Error("generate() returned no .pptx data");
  return new Uint8Array(buffer);
}

function readInput(file: string): Uint8Array {
  if (!fs.existsSync(file)) {
    throw new Error(
      `PPTX not found: ${file}\n  Run \`npm run generate\` first, or pass --entry src/ppt.tsx to build and screenshot in one step.`,
    );
  }
  return new Uint8Array(fs.readFileSync(file));
}

/* ------------------------------------------------------------------ */
/*  Render                                                             */
/* ------------------------------------------------------------------ */

export async function screenshotPptx(options: ScreenshotOptions = {}): Promise<ScreenshotImage[]> {
  const cwd = process.cwd();
  const quality = options.quality ?? DEFAULT_QUALITY;
  const width = options.width ?? DEFAULT_WIDTH;
  const dpr = options.dpr ?? DEFAULT_DPR;
  const rawGap = options.gap ?? DEFAULT_GAP;

  if (!Number.isFinite(width) || width <= 0) throw new Error(`Invalid --width "${options.width}"`);
  if (!Number.isFinite(dpr) || dpr <= 0) throw new Error(`Invalid --dpr "${options.dpr}"`);
  if (!Number.isFinite(quality) || quality < 1 || quality > 100) {
    throw new Error(`Invalid --quality "${options.quality}" (expected 1-100)`);
  }
  if (!Number.isFinite(rawGap) || rawGap < 0) {
    throw new Error(`Invalid --gap "${options.gap}" (expected 0 or a positive number of CSS px)`);
  }
  if (options.columns !== undefined && (!Number.isFinite(options.columns) || options.columns < 1)) {
    throw new Error(`Invalid --columns "${options.columns}" (expected 1 or more)`);
  }

  const gap = Math.round(rawGap * dpr);

  // Resolve every path up front — --entry changes process.cwd() while it builds.
  const entryAbs = options.entry ? path.resolve(cwd, options.entry) : undefined;
  const inputAbs = entryAbs ? undefined : path.resolve(cwd, options.input ?? DEFAULT_INPUT);
  const outAbs = options.out ? path.resolve(cwd, options.out) : undefined;

  // Format: explicit --format wins; otherwise an output file extension decides
  // (so `-o deck.png` really writes PNG); otherwise the JPEG default.
  const explicitFormat = options.format ? normalizeFormat(options.format) : undefined;
  const outFormat = formatFromExtension(outAbs);
  if (explicitFormat && outFormat && explicitFormat !== outFormat) {
    throw new Error(
      `--format ${explicitFormat} does not match the --out extension "${path.extname(outAbs!)}"`,
    );
  }
  const format = explicitFormat ?? outFormat ?? DEFAULT_FORMAT;
  const ext = extensionFor(format);

  registerFonts(options.font ?? []);

  const bytes = entryAbs ? await buildFromEntry(entryAbs) : readInput(inputAbs!);
  const session = await openPptxPresentation(
    bytes,
    options.cjk ? { cjkFallback: options.cjk } : undefined,
  );

  try {
    const slideCount = session.slideCount;
    const indices = parseSlides(options.slide, slideCount);
    const aspect = session.slideHeight / session.slideWidth;
    const tileW = Math.round(width * dpr);
    const tileH = Math.round(width * aspect * dpr);

    /* ── One stitched image ─────────────────────────────────────── */
    if (options.long) {
      const columns = Math.max(1, Math.round(options.columns ?? 1));
      const rows = Math.ceil(indices.length / columns);
      const totalW = columns * tileW + (columns - 1) * gap;
      const totalH = rows * tileH + (rows - 1) * gap;

      if (totalW > MAX_IMAGE_SIDE || totalH > MAX_IMAGE_SIDE) {
        throw new Error(
          `Long image would be ${totalW}×${totalH}px (limit ${MAX_IMAGE_SIDE}px per side). ` +
            `Lower --dpr / --width, or add --columns 2.`,
        );
      }
      if (totalH > WARN_IMAGE_SIDE) {
        console.error(
          `⚠ Long image is ${totalW}×${totalH}px — large for sharing. Consider --dpr 1 or --columns 2.`,
        );
      }

      const sheet = createCanvas(totalW, totalH);
      const ctx = sheet.getContext("2d");
      const background = normalizeBackground(options.bg ?? DEFAULT_BG);
      if (background === null && format === "jpeg") {
        throw new Error(
          `JPEG has no transparency — pass a --bg <hex> color, or use --format png / webp.`,
        );
      }
      if (background) {
        ctx.fillStyle = background;
        ctx.fillRect(0, 0, totalW, totalH);
      }

      const slotBySlide = new Map(indices.map((slideIndex, slot) => [slideIndex, slot]));
      let current = 0;
      for await (const slide of session.slides()) {
        const slot = slotBySlide.get(current);
        if (slot !== undefined) {
          const tile = createCanvas(tileW, tileH);
          await session.renderSlide(tile, slide, { width, dpr, factory });
          ctx.drawImage(
            tile,
            (slot % columns) * (tileW + gap),
            Math.floor(slot / columns) * (tileH + gap),
          );
        }
        current++;
      }

      const deckName = path.basename(
        (inputAbs ?? entryAbs)!,
        path.extname((inputAbs ?? entryAbs)!),
      );
      // --out is a directory (or omitted) → default name inside it; a file path is used as-is.
      const file =
        outAbs && hasImageExtension(outAbs)
          ? outAbs
          : path.join(outAbs ?? path.resolve(cwd, DEFAULT_OUT_DIR), `${deckName}.long.${ext}`);
      writeImage(sheet, file, format, quality);

      return [{ file, width: totalW, height: totalH, slides: indices.map((i) => i + 1) }];
    }

    /* ── One image per slide ────────────────────────────────────── */
    const single = indices.length === 1;
    const outIsFile = outAbs !== undefined && hasImageExtension(outAbs);
    if (outIsFile && !single) {
      throw new Error(
        `--out "${options.out}" looks like an image file, but ${indices.length} slides are selected. ` +
          `Pass a directory, select one slide with --slide, or use --long.`,
      );
    }

    const fileForSingle = outIsFile ? outAbs : undefined;
    const outDir = fileForSingle
      ? path.dirname(fileForSingle)
      : (outAbs ?? path.resolve(cwd, DEFAULT_OUT_DIR));
    fs.mkdirSync(outDir, { recursive: true });

    const wanted = new Set(indices);
    const results: ScreenshotImage[] = [];
    let current = 0;
    for await (const slide of session.slides()) {
      if (wanted.has(current)) {
        const tile = createCanvas(tileW, tileH);
        await session.renderSlide(tile, slide, { width, dpr, factory });
        const file =
          fileForSingle ??
          path.join(outDir, `slide-${String(current + 1).padStart(2, "0")}.${ext}`);
        writeImage(tile, file, format, quality);
        results.push({ file, width: tileW, height: tileH, slides: [current + 1] });
      }
      current++;
    }
    return results;
  } finally {
    await session.close();
  }
}

/* ------------------------------------------------------------------ */
/*  CLI                                                                */
/* ------------------------------------------------------------------ */

function printHelp(): void {
  console.log(`Usage: npx tsx scripts/screenshot-pptx.ts [options] [pptx]

Rasterize a generated .pptx into slide images or one stitched long image.

Arguments:
  pptx                    .pptx to render (default: ${DEFAULT_INPUT})

Options:
  -i, --input <file>      Same as the positional pptx argument
      --entry <file>      Build the .pptx in memory from a JSX entry first (e.g. src/ppt.tsx)
  -o, --out <path>        Output file (single image) or directory (multiple slides)
                          (default: ${DEFAULT_OUT_DIR}/)
  -s, --slide <spec>      1-based selector: "3" | "1-4" | "1,3,5" (default: all slides)
  -w, --width <px>        CSS width of one slide (default: ${DEFAULT_WIDTH})
      --dpr <n>           Device pixel ratio / scale (default: ${DEFAULT_DPR} → ${DEFAULT_WIDTH * DEFAULT_DPR}px wide)
      --format <fmt>      jpeg | png | webp (default: jpeg, or the --out file extension)
      --quality <n>       JPEG / WebP quality 1-100 (default: ${DEFAULT_QUALITY})
      --long              Stitch the selected slides into one image
      --columns <n>       Columns in the long image (default: 1 = vertical stack)
      --gap <px>          Gap between slides in the long image, CSS px (default: ${DEFAULT_GAP})
      --bg <hex>          Long-image background, hex without "#" (default: ${DEFAULT_BG}; "none" = transparent)
      --font <file>       Extra font file (.ttf/.otf/.woff) to register (repeatable)
      --cjk <lang>        CJK fallback: auto | sc | tc | hk | jp | kr (default: auto)
      --json              Print machine-readable output
  -h, --help              Show this help

Examples:
  npx tsx scripts/screenshot-pptx.ts                             # all slides → ${DEFAULT_OUT_DIR}/slide-XX.jpg
  npx tsx scripts/screenshot-pptx.ts --long                      # one tall image → ${DEFAULT_OUT_DIR}/<deck>.long.jpg
  npx tsx scripts/screenshot-pptx.ts -s 3 -o output/s3.jpg       # one slide
  npx tsx scripts/screenshot-pptx.ts --entry src/ppt.tsx --long  # build from JSX, then screenshot
`);
}

function parseCli(argv: string[]) {
  const args = arg(
    {
      "--input": String,
      "-i": "--input",
      "--entry": String,
      "--out": String,
      "-o": "--out",
      "--slide": String,
      "-s": "--slide",
      "--width": Number,
      "-w": "--width",
      "--dpr": Number,
      "--format": String,
      "--quality": Number,
      "--long": Boolean,
      "--columns": Number,
      "--gap": Number,
      "--bg": String,
      "--font": [String],
      "--cjk": String,
      "--json": Boolean,
      "--help": Boolean,
      "-h": "--help",
    },
    { argv },
  );

  if (args._.length > 1) {
    throw new Error(`Unexpected extra arguments: ${args._.slice(1).join(" ")}`);
  }

  const cjk = args["--cjk"] as CjkFallback | undefined;
  if (cjk && !["auto", "sc", "tc", "hk", "jp", "kr"].includes(cjk)) {
    throw new Error(`Invalid --cjk "${cjk}" (expected auto, sc, tc, hk, jp or kr)`);
  }

  return {
    help: Boolean(args["--help"]),
    json: Boolean(args["--json"]),
    options: {
      input: args["--input"] ?? args._[0],
      entry: args["--entry"],
      out: args["--out"],
      slide: args["--slide"],
      width: args["--width"],
      dpr: args["--dpr"],
      format: args["--format"] as ImageFormat | undefined,
      quality: args["--quality"],
      long: Boolean(args["--long"]),
      columns: args["--columns"],
      gap: args["--gap"],
      bg: args["--bg"],
      font: args["--font"],
      cjk,
    } satisfies ScreenshotOptions,
  };
}

async function main(): Promise<void> {
  let parsed: ReturnType<typeof parseCli>;
  try {
    parsed = parseCli(process.argv.slice(2));
  } catch (err) {
    console.error(`✖ ${err instanceof Error ? err.message : String(err)}`);
    console.error("Run with --help for usage.");
    process.exit(1);
  }

  if (parsed.help) {
    printHelp();
    return;
  }

  // --entry switches cwd while building; remember the caller's cwd for output paths.
  const cwd = process.cwd();

  try {
    const images = await screenshotPptx(parsed.options);
    if (parsed.json) {
      console.log(
        JSON.stringify(
          {
            images: images.map((image) => ({
              file: image.file,
              width: image.width,
              height: image.height,
              slides: image.slides,
            })),
          },
          null,
          2,
        ),
      );
    } else {
      for (const image of images) {
        const rel = path.relative(cwd, image.file);
        console.log(`✔ ${rel}  ${image.width}×${image.height}  (slide ${image.slides.join(", ")})`);
      }
    }
  } catch (err) {
    const e = err instanceof Error ? err : new Error(String(err));
    console.error("✖ Failed to screenshot PPTX");
    console.error("  Error:", e.message);
    if (e.stack) console.error("  Stack:", e.stack);
    process.exit(1);
  }
}

const currentUrl = pathToFileURL(process.argv[1]!).href;
if (currentUrl === import.meta.url) {
  await main();
}
