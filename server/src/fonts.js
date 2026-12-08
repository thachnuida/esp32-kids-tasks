// Pixel font for every device screen: Tiny5 (SIL OFL 1.1, static/fonts/Tiny5-OFL.txt).
// It covers all Vietnamese letters, including stacked marks (ầ ẫ ặ ữ ỹ).
//
// Tiny5 is drawn on a 128-unit grid (1024 units per em), so one font pixel is fontSize / 8 screen
// pixels. Use FONT_SIZE (16 -> 2 px per font pixel) or 24, and whole-pixel baselines, so glyphs stay
// crisp. Capitals are 5 font pixels tall; marks over a capital need 4 more rows above it, and a dot
// below needs 2 rows under the baseline: allow FONT_SIZE * 1.4 per line.
//
// How the font reaches librsvg: SVG text in sharp goes through pango + fontconfig. The plan was to point
// FONTCONFIG_FILE at a generated conf before sharp loads, but on Windows (where the server runs) the
// native libraries read their own copy of the environment taken at process start, so a value set from
// JavaScript is never seen. Instead loadFonts() renders one tiny text image with sharp's `fontfile`
// option; libvips registers that file with the process-wide fontconfig (FcConfigAppFontAddFile), and
// from then on every SVG can use font-family="Tiny5". This works on Windows and Linux alike, and also
// when other SVGs were rendered before.
import sharp from 'sharp';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const serverDirectory = join(dirname(fileURLToPath(import.meta.url)), '..');

export const FONT_FAMILY = 'Tiny5';
export const FONT_SIZE = 16;
export const FONT_FILE = join(serverDirectory, 'static', 'fonts', 'Tiny5-Regular.ttf');

let loading;

/** Registers the pixel font with fontconfig once per process. Await it before rendering SVG text. */
export function loadFonts() {
  loading ??= sharp({ text: { text: '.', font: FONT_FAMILY, fontfile: FONT_FILE } }).png().toBuffer()
    .then(() => undefined);
  return loading;
}
