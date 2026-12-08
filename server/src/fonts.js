// Font for all game text on the device screens: Nunito ExtraBold (SIL OFL 1.1,
// static/fonts/Nunito-OFL.txt). The parent chose it over pixel fonts for readability: it covers all
// Vietnamese letters, stacked marks included, and its digits are very clear on the 3.5" screen.
// Light text on dark wood gets a 3px dark outline (OUTLINE_WIDTH / OUTLINE_COLOR) so it sits well on
// the pixel-art UI; dark text on cream boxes (pill, buttons, cards) has no outline.
//
// How the font reaches librsvg: SVG text in sharp goes through pango + fontconfig. Setting
// FONTCONFIG_FILE from JavaScript does not work on Windows (where the server runs): the native
// libraries read their own copy of the environment taken at process start. Instead loadFonts()
// renders one tiny text image with sharp's `fontfile` option; libvips registers that file with the
// process-wide fontconfig (FcConfigAppFontAddFile), and from then on every SVG can use
// font-family="Nunito" font-weight="800". This works on Windows and Linux alike.
// IMPORTANT: await loadFonts() before the FIRST SVG text render in the process (e.g. at the top of
// render.js). Pango keeps one font map per libuv worker thread; a thread that rendered text before the
// font was registered keeps a stale map and intermittently draws a fallback face.
import sharp from 'sharp';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const serverDirectory = join(dirname(fileURLToPath(import.meta.url)), '..');

export const FONT_FAMILY = 'Nunito';
export const FONT_WEIGHT = 800;
export const FONT_FILE = join(serverDirectory, 'static', 'fonts', 'Nunito-ExtraBold.ttf');
export const FONT_SIZE = 16;          // top bar, pill, buttons, panels
export const FONT_SIZE_SMALL = 14;    // plot label plates (about 66px of text fits a plate)
export const OUTLINE_WIDTH = 3;
export const OUTLINE_COLOR = '#2a1a10';

let loading;

/** Registers the font with fontconfig once per process. Await it before rendering SVG text. */
export function loadFonts() {
  loading ??= sharp({ text: { text: '.', font: FONT_FAMILY, fontfile: FONT_FILE } }).png().toBuffer()
    .then(() => undefined);
  return loading;
}

const escapeXml = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

/** Baseline that centres a line of `size` px text vertically in a box from `top` to `top + height`. */
export const textBaseline = (top, height, size = FONT_SIZE) => Math.round(top + height / 2 + size * 0.36);

/**
 * One SVG <text> element in the game font. `outline: true` adds the dark outline used for light
 * text on dark wood. `anchor` is the SVG text-anchor (start | middle | end).
 */
export function gameText(x, y, text, { size = FONT_SIZE, fill = '#fff8e6', anchor = 'middle', outline = false } = {}) {
  const stroke = outline
    ? ` stroke="${OUTLINE_COLOR}" stroke-width="${OUTLINE_WIDTH}" stroke-linejoin="round" paint-order="stroke"` : '';
  return `<text x="${x}" y="${y}" text-anchor="${anchor}" font-family="${FONT_FAMILY}" font-weight="${FONT_WEIGHT}"`
    + ` font-size="${size}" fill="${fill}"${stroke}>${escapeXml(text)}</text>`;
}
