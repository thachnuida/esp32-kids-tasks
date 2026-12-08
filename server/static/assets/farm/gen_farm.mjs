// Pixel-art sprites, frames and icons for the mini farm (spec §6-§7):
//   node static/assets/farm/gen_farm.mjs          (run from server/)
// Every PNG is drawn small and enlarged x2 with nearest neighbour, so one art pixel is 2x2 screen
// pixels everywhere. Sprites keep their alpha; the 480x320 backgrounds are opaque.
// The script also writes preview.html (every PNG at 2x on a checkerboard) and preview_main.png
// (a 480x320 mock of the main screen built only from these PNGs, the scene.js sky and game text).
//
// FONT DECISION: Nunito ExtraBold (static/fonts/Nunito-ExtraBold.ttf, SIL OFL 1.1, licence in
// Nunito-OFL.txt; from the npm package @expo-google-fonts/nunito), drawn through src/fonts.js
// (gameText / textBaseline): 16px, 14px on plot label plates, light text gets a 3px dark outline.
// The spec asked for a pixel font first. Of the openly licensed pixel fonts only Tiny5, VT323 and
// Handjet cover Vietnamese (Pixelify Sans, Silkscreen, Jersey 10/15, Micro 5, Bytesized, Doto,
// Press Start 2P, DotGothic16, Sixtyfour and Workbench miss ơ/ư and ạ..ỹ). The parent compared mocks
// and chose Nunito for readability: Tiny5's small text and digits were hard to read, and VT323 and
// Handjet were rejected because their 0 (slashed / 8-like) and Đ (reads as B) are not legible.
// 'Lời tuần +4/10 Bí ngô Cà rốt Đọc sách Ữ ỹ ặ 0123456789' renders with every mark and no fallback.
//
// Sizes (screen pixels):
//   crop_<key>_<stage>.png, seed.png, dead.png, crop_<key>_icon.png  64x64 sprites, plant base at y~58
//   soil_dry.png, soil_wet.png, plot_frame.png   70x180 (plot_frame: transparent soil window,
//                                                 dark label plates y 0-22 and 158-180, white text;
//                                                 a plate holds ~66px of text: at 14px 'Cà rốt 2/3'
//                                                 fits but 'Rau cải 1/2' does not, so the tag is 'Cải 1/2')
//   garden_frame.png 234x294 (place at x 2 / 244, y 24). Sky window y 6-60 is transparent: draw the
//                    scene.js sky under it. Plots go at x +8/+82/+156, y +68; button_bar at (+6, +250).
//   button_bar.png   222x38, three buttons 70x34 at x 2 / 76 / 150
//   topbar.png       480x24, plaques x 2-52, 54-126, 132-348, 354-426, 428-478 (y 2-22)
//   icon_*.png       24x24 (icon_coin_up 32x32); halve them with nearest neighbour for 12px inline icons
//   badge_*.png      28x28
//   pill.png         140x22 (extra: the "Lời tuần" label on the sky)
//   notice_box.png   216x56
//   card.png         226x40 task card;  card_seed.png 144x200 seed card (extra)
//   tasks_bg.png, panel_bg.png  480x320
import sharp from 'sharp';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { loadFonts, gameText, textBaseline, FONT_FAMILY, FONT_WEIGHT, FONT_SIZE, FONT_SIZE_SMALL } from '../../../src/fonts.js';
import { renderScene } from '../../../src/scene.js';

const SCALE = 2;
const out = dirname(fileURLToPath(import.meta.url));

function rng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const luma = ([r, g, b]) => 0.3 * r + 0.59 * g + 0.11 * b;

// ---------- palette ----------
const INK = [44, 28, 20];                       // outline of every sprite
const LEAF = { d: [32, 112, 56], m: [64, 164, 66], l: [128, 210, 86], h: [196, 240, 128], vein: [170, 226, 120] };
const STEM = { d: [150, 200, 128], m: [212, 240, 186], l: [246, 255, 230] };
const FROND = { d: [34, 118, 50], m: [70, 172, 62], l: [140, 220, 92] };
const ORANGE = { d: [204, 84, 22], m: [246, 134, 34], l: [255, 184, 82], h: [255, 222, 150] };
const PUMPKIN = { d: [196, 82, 20], m: [244, 132, 30], l: [255, 178, 62], h: [255, 224, 146] };
const MOUND = { d: [104, 66, 38], m: [138, 92, 54], l: [172, 120, 72] };
const WILT = [[96, 74, 34], [146, 118, 50], [190, 164, 78], [226, 206, 126]];
const WILT_ORANGE = [[150, 84, 40], [190, 116, 56], [214, 150, 86]];
const DRY = { d: [92, 62, 38], m: [134, 96, 58], l: [176, 138, 88] };
const WOOD = { out: [46, 28, 16], d: [110, 70, 38], m: [158, 104, 58], l: [198, 142, 82], h: [228, 178, 110] };
const CREAM = { out: [92, 58, 32], m: [250, 238, 204], l: [255, 252, 236], d: [222, 196, 146] };
const STAR = { d: [222, 140, 20], m: [255, 204, 48], l: [255, 240, 150] };
const WATER = { d: [34, 98, 196], m: [66, 158, 238], l: [176, 224, 255] };
const GRASS = { d: [72, 150, 62], m: [108, 186, 82], l: [150, 214, 104] };
const GUTTER = [43, 29, 18];

class Canvas {
  constructor(w, h, fill) {
    this.w = w; this.h = h;
    this.data = new Uint8Array(w * h * 4);
    if (fill) this.rect(0, 0, w, h, fill);
  }
  set(x, y, c, alpha = 255) {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 4;
    if (!c) { this.data.fill(0, i, i + 4); return; }
    this.data.set([c[0], c[1], c[2], alpha], i);
  }
  get(x, y) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return null;
    const i = (y * this.w + x) * 4;
    return this.data[i + 3] ? [this.data[i], this.data[i + 1], this.data[i + 2]] : null;
  }
  on(x, y) {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return false;
    return this.data[(y * this.w + x) * 4 + 3] === 255;
  }
  rect(x, y, w, h, c) { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.set(i, j, c); }
  disc(cx, cy, r, c) {
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
      for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) this.set(x, y, c);
      }
    }
  }
  // Rotated ellipse; shade(u, v, d, x, y) picks each pixel's colour (u across, v along, -1..1).
  blob(cx, cy, rx, ry, angle, shade) {
    const ca = Math.cos(angle); const sa = Math.sin(angle); const r = Math.max(rx, ry) + 1;
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
      for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
        const dx = x - cx; const dy = y - cy;
        const u = (dx * ca + dy * sa) / rx; const v = (-dx * sa + dy * ca) / ry;
        const d = u * u + v * v;
        if (d <= 1) { const c = shade(u, v, d, x, y); if (c) this.set(x, y, c); }
      }
    }
  }
  line(x1, y1, x2, y2, c, w = 1) {
    const steps = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1), 1) * 2;
    for (let i = 0; i <= steps; i++) {
      const x = Math.round(x1 + (x2 - x1) * i / steps); const y = Math.round(y1 + (y2 - y1) * i / steps);
      this.rect(x - Math.floor((w - 1) / 2), y - Math.floor((w - 1) / 2), w, w, c);
    }
  }
  poly(points, c) {
    const xs = points.map(p => p[0]); const ys = points.map(p => p[1]);
    for (let y = Math.floor(Math.min(...ys)); y <= Math.ceil(Math.max(...ys)); y++) {
      for (let x = Math.floor(Math.min(...xs)); x <= Math.ceil(Math.max(...xs)); x++) {
        let inside = false;
        for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
          const [xi, yi] = points[i]; const [xj, yj] = points[j];
          if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
        }
        if (inside) this.set(x, y, typeof c === 'function' ? c(x, y) : c);
      }
    }
  }
  // Bold pixel outline: every empty pixel touching the sprite (4-neighbour) becomes `c`.
  outline(c = INK) {
    const marks = [];
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) {
      if (this.on(x, y)) continue;
      if (this.on(x - 1, y) || this.on(x + 1, y) || this.on(x, y - 1) || this.on(x, y + 1)) marks.push([x, y]);
    }
    for (const [x, y] of marks) this.set(x, y, c);
    return this;
  }
  // Soft ground shadow under a plant: only on empty pixels, half transparent.
  shadow(cx, cy, rx, ry = 1.2) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1 && !this.get(x, y)) this.set(x, y, [30, 18, 10], 80);
    }
    return this;
  }
  map(fn) {
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) {
      const c = this.get(x, y); if (c && this.on(x, y)) this.set(x, y, fn(c, x, y));
    }
    return this;
  }
  paste(src, ox, oy) {
    for (let y = 0; y < src.h; y++) for (let x = 0; x < src.w; x++) {
      const i = (y * src.w + x) * 4; const a = src.data[i + 3];
      if (a) this.set(ox + x, oy + y, [src.data[i], src.data[i + 1], src.data[i + 2]], a);
    }
  }
  png(scale = SCALE, opaque = false) {
    let img = sharp(Buffer.from(this.data), { raw: { width: this.w, height: this.h, channels: 4 } })
      .resize(this.w * scale, this.h * scale, { kernel: 'nearest' });
    if (opaque) img = img.removeAlpha();
    return img.png().toBuffer();
  }
}

// Box with stepped (pixel-rounded) corners, an outline, a light top-left and a dark bottom-right edge.
function box(c, x, y, w, h, { out, fill, light, dark }) {
  const shape = (i, j) => {
    if (i < 0 || j < 0 || i >= w || j >= h) return 0;
    const dx = Math.min(i, w - 1 - i); const dy = Math.min(j, h - 1 - j);
    if (dx + dy < 2) return 0;                                    // cut corner
    return dx === 0 || dy === 0 || (dx === 1 && dy === 1) ? 1 : 2; // 1 = outline, 2 = inside
  };
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const s = shape(i, j);
    if (!s) continue;
    if (s === 1) { if (out) c.set(x + i, y + j, out); continue; }
    let col = fill;
    if (light && (shape(i - 1, j) === 1 || shape(i, j - 1) === 1)) col = light;
    if (dark && (shape(i + 1, j) === 1 || shape(i, j + 1) === 1)) col = dark;
    if (col) c.set(x + i, y + j, col);
  }
}

// ---------- plant helpers ----------
function leaf(c, cx, cy, rx, ry, angle, pal = LEAF) {
  c.blob(cx, cy, rx, ry, angle, (u, v, d, x, y) => {
    if (d > 0.7 && c.on(x, y)) return pal.d;          // dark rim where it overlaps another leaf
    if (Math.abs(u) < 0.16 && v > -0.7) return pal.vein ?? pal.l;
    if (u > 0.38) return pal.d;
    if (u < -0.3 && v < 0.2) return pal.l;
    return pal.m;
  });
}

function stalk(c, x1, y1, x2, y2, pal = STEM) {
  c.line(x1, y1, x2, y2, pal.m, 3);
  c.line(x1 - 1, y1, x2 - 1, y2, pal.l);
  c.line(x1 + 1, y1, x2 + 1, y2, pal.d);
}

// Feathery carrot frond: a thin stalk with pairs of short leaflets slanting toward the tip.
function frond(c, x1, y1, x2, y2, pal = FROND) {
  const len = Math.hypot(x2 - x1, y2 - y1); const dx = (x2 - x1) / len; const dy = (y2 - y1) / len;
  c.line(x1, y1, x2, y2, pal.d);
  for (let d = len * 0.35; d <= len; d += 2.2) {
    const x = x1 + dx * d; const y = y1 + dy * d; const s = d > len * 0.7 ? 2 : 1.6;
    for (const side of [-1, 1]) c.line(x, y, x + (-dy * side + dx * 0.8) * s, y + (dx * side + dy * 0.8) * s, d > len * 0.75 ? pal.l : pal.m);
  }
  c.set(x2, y2, pal.l);
}

function mound(c, cx = 16, cy = 29, rx = 8, ry = 2.2) {
  c.blob(cx, cy, rx, ry, 0, (u, v) => (v < -0.3 ? MOUND.l : v > 0.4 ? MOUND.d : MOUND.m));
}

function pumpkinBody(c, cx, cy, rx, ry, pal = PUMPKIN) {
  const ridges = [-0.68, -0.24, 0.24, 0.68];
  c.blob(cx, cy, rx, ry, 0, (u, v) => {
    if (Math.abs(u) < 0.16 && v < -0.86) return null;          // dent where the stem sits
    const w = Math.sqrt(Math.max(0.05, 1 - v * v)); const su = u / w;
    if (ridges.some(k => Math.abs(su - k) < 0.09)) return pal.d;
    const edges = [-1, ...ridges, 1]; const lobe = edges.findIndex((e, i) => su >= e && su < edges[i + 1]);
    const pos = (su - edges[lobe]) / (edges[lobe + 1] - edges[lobe]);
    if (v > 0.62) return pal.d;
    if (pos < 0.3 && v < 0.35) return v < -0.4 && lobe === 1 ? pal.h : pal.l;
    return pal.m;
  });
}

function lobedLeaf(c, cx, cy, r, pal = LEAF) {
  for (const [dx, dy, rr] of [[0, 0, r], [-r * 0.7, -r * 0.5, r * 0.7], [r * 0.7, -r * 0.5, r * 0.7], [0, -r * 0.8, r * 0.65]]) {
    c.blob(cx + dx, cy + dy, rr, rr, 0, (u, v, d, x, y) => (d > 0.75 && c.on(x, y) ? pal.d : u > 0.35 && v > -0.2 ? pal.d : u < -0.2 && v < 0 ? pal.l : pal.m));
  }
  c.line(cx, cy + r * 0.6, cx, cy - r * 0.9, pal.d);
  c.line(cx, cy, cx - r * 0.7, cy - r * 0.7, pal.d);
  c.line(cx, cy, cx + r * 0.7, cy - r * 0.7, pal.d);
}

// ---------- crops (32x32 art, plant base at y 29) ----------
const crops = {
  cai: {
    sprout(c) {
      stalk(c, 16, 29, 16, 23, { d: [120, 180, 90], m: [170, 220, 130], l: [210, 244, 170] });
      leaf(c, 12, 21, 3.6, 2.8, 1.25); leaf(c, 20, 21, 3.6, 2.8, -1.25);
      mound(c, 16, 29, 5, 1.6);
    },
    young(c) {
      leaf(c, 10.5, 16, 3.6, 6.5, -0.5); leaf(c, 21.5, 16, 3.6, 6.5, 0.5); leaf(c, 16, 12, 4.2, 7, 0);
      stalk(c, 15, 29, 12, 21); stalk(c, 17, 29, 20, 21); stalk(c, 16, 29, 16, 18);
      c.rect(13, 27, 7, 3, STEM.m); c.rect(13, 27, 1, 3, STEM.l); c.rect(19, 27, 1, 3, STEM.d);
    },
    ripe(c) {
      leaf(c, 7.5, 12, 5, 8.5, -0.55); leaf(c, 24.5, 12, 5, 8.5, 0.55); leaf(c, 16, 8, 5.6, 8.5, 0);
      leaf(c, 11, 15, 4.6, 7, -0.25); leaf(c, 21, 15, 4.6, 7, 0.25);
      stalk(c, 14, 29, 10, 19); stalk(c, 18, 29, 22, 19); stalk(c, 15, 29, 13, 21); stalk(c, 17, 29, 19, 21); stalk(c, 16, 29, 16, 16);
      c.rect(12, 26, 9, 4, STEM.m); c.rect(12, 26, 1, 4, STEM.l); c.rect(20, 26, 1, 4, STEM.d);
      c.rect(14, 26, 1, 4, STEM.d); c.rect(18, 26, 1, 4, STEM.d);
    },
    icon(c) {
      leaf(c, 8.5, 11, 5, 8, -0.5); leaf(c, 23.5, 11, 5, 8, 0.5); leaf(c, 16, 7, 5.6, 8, 0);
      leaf(c, 11.5, 14, 4.6, 6.5, -0.2); leaf(c, 20.5, 14, 4.6, 6.5, 0.2);
      stalk(c, 14, 28, 10, 18); stalk(c, 18, 28, 22, 18); stalk(c, 16, 28, 16, 15);
      c.rect(12, 24, 9, 5, STEM.m); c.rect(12, 24, 1, 5, STEM.l); c.rect(20, 24, 1, 5, STEM.d);
      c.rect(14, 24, 1, 5, STEM.d); c.rect(18, 24, 1, 5, STEM.d); c.rect(13, 29, 7, 1, STEM.d);
    },
  },
  carot: {
    sprout(c) {
      c.line(16, 28, 13, 21, FROND.m); c.line(16, 28, 18, 19, FROND.m); c.line(16, 28, 21, 22, FROND.m);
      for (const [x, y] of [[13, 21], [18, 19], [21, 22]]) { c.set(x - 1, y, FROND.l); c.set(x + 1, y, FROND.l); c.set(x, y - 1, FROND.l); }
      mound(c, 16, 29, 5, 1.6);
    },
    young(c) {
      for (const [x, y] of [[8, 13], [13, 8], [19, 8], [24, 13]]) frond(c, 16, 24, x, y);
      c.rect(14, 23, 5, 5, ORANGE.m); c.rect(14, 23, 1, 5, ORANGE.l); c.rect(18, 23, 1, 5, ORANGE.d);
      mound(c, 16, 29, 7, 2);
    },
    ripe(c) {
      for (const [x, y] of [[4, 8], [10, 2], [17, 1], [23, 2], [28, 8]]) frond(c, 16, 15, x, y);
      for (let y = 14; y <= 29; y++) {
        const hw = y === 14 ? 4 : y === 15 ? 5.5 : 6.5 - (y - 16) * 0.28;
        for (let x = Math.round(16 - hw); x <= Math.round(16 + hw); x++) {
          const edge = x - (16 - hw);
          let col = edge < 1.5 ? ORANGE.l : x > 16 + hw - 2 ? ORANGE.d : ORANGE.m;
          if (edge >= 1.5 && edge < 2.5 && y < 22) col = ORANGE.h;
          if ([19, 23, 27].includes(y) && (x === Math.round(16 - hw) + 2 || x === Math.round(16 - hw) + 3)) col = ORANGE.d;
          if ([21, 25].includes(y) && (x === Math.round(16 + hw) - 3 || x === Math.round(16 + hw) - 2)) col = ORANGE.d;
          c.set(x, y, col);
        }
      }
      mound(c, 16, 29, 10, 2.2);
    },
    icon(c) {
      const ax = 6; const ay = 28; const bx = 19; const by = 13;
      const len = Math.hypot(bx - ax, by - ay); const ux = (bx - ax) / len; const uy = (by - ay) / len;
      for (const [x, y] of [[27, 3], [22, 2], [30, 9], [25, 6]]) frond(c, 20, 12, x, y);
      for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
        const px = x - ax; const py = y - ay; const t = (px * ux + py * uy) / len; const d = px * -uy + py * ux;
        if (t < 0 || t > 1) continue;
        const r = 0.8 + 4.6 * Math.pow(t, 0.75);
        if (Math.abs(d) > r) continue;
        let col = d < -r * 0.45 ? ORANGE.l : d > r * 0.45 ? ORANGE.d : ORANGE.m;
        if (d < -r * 0.2 && d > -r * 0.5 && t > 0.6) col = ORANGE.h;
        if ([0.32, 0.52, 0.72].some(k => Math.abs(t - k) < 0.03) && d > -r * 0.1) col = ORANGE.d;
        c.set(x, y, col);
      }
    },
  },
  bi: {
    sprout(c) {
      stalk(c, 16, 29, 16, 22, { d: [90, 150, 60], m: [130, 196, 90], l: [180, 230, 130] });
      leaf(c, 11, 20, 2.8, 5, 1.2); leaf(c, 21, 20, 2.8, 5, -1.2);
      mound(c, 16, 29, 5, 1.6);
    },
    young(c) {
      c.line(3, 27, 29, 26, [60, 130, 50], 2);
      lobedLeaf(c, 9, 19, 5.5); lobedLeaf(c, 21, 15, 5);
      c.line(21, 20, 22, 26, [60, 130, 50]);
      c.disc(25, 22, 3, [255, 214, 60]); c.disc(25, 22, 1.4, [240, 140, 30]);
      for (const [x, y] of [[25, 18], [29, 22], [21, 22], [25, 26]]) c.set(x, y, [255, 236, 130]);
      c.blob(13, 26, 4, 3, 0, (u, v) => (Math.abs(u) < 0.15 || Math.abs(Math.abs(u) - 0.6) < 0.14 ? [76, 140, 52] : u < -0.3 && v < 0 ? [176, 220, 110] : [130, 190, 80]));
    },
    ripe(c) {
      lobedLeaf(c, 6, 13, 5); lobedLeaf(c, 27, 14, 3.8);
      c.line(18, 10, 23, 8, [60, 130, 50], 2); c.line(23, 8, 27, 10, [60, 130, 50]);
      for (const [x, y] of [[28, 9], [29, 8], [29, 7], [28, 6], [27, 6], [26, 7]]) c.set(x, y, [70, 150, 60]);
      pumpkinBody(c, 16, 20, 13.2, 9.6);
      c.rect(15, 7, 3, 5, [118, 146, 54]); c.rect(17, 7, 1, 5, [76, 100, 36]); c.rect(15, 7, 1, 5, [160, 190, 80]);
      c.rect(16, 6, 3, 1, [118, 146, 54]);
    },
    icon(c) {
      lobedLeaf(c, 24, 9, 4.2);
      pumpkinBody(c, 16, 19, 13.2, 10);
      c.rect(15, 6, 3, 5, [118, 146, 54]); c.rect(17, 6, 1, 5, [76, 100, 36]); c.rect(15, 6, 1, 5, [160, 190, 80]);
      c.rect(16, 5, 3, 1, [118, 146, 54]);
    },
  },
};

// Wilted: a drooping plant (leaves hang down, the top bends over), recoloured dry yellow-brown.
const drooping = {
  cai(c) {
    stalk(c, 16, 29, 16, 22); stalk(c, 16, 22, 19, 17);
    leaf(c, 9, 21, 3.4, 7, 0.95); leaf(c, 23, 21, 3.4, 7, -0.95); leaf(c, 22, 14, 3, 6, -1.35);
    c.rect(13, 27, 7, 3, STEM.m); c.rect(13, 27, 1, 3, STEM.l); c.rect(19, 27, 1, 3, STEM.d);
  },
  carot(c) {
    for (const [x, y] of [[7, 26], [8, 19], [24, 19], [25, 26]]) frond(c, 16, 22, x, y);
    frond(c, 16, 22, 17, 15); frond(c, 17, 15, 22, 15);
    c.rect(14, 23, 5, 5, ORANGE.m); c.rect(14, 23, 1, 5, ORANGE.l); c.rect(18, 23, 1, 5, ORANGE.d);
    mound(c, 16, 29, 7, 2);
  },
  bi(c) {
    c.line(3, 28, 29, 28, [60, 130, 50], 2);
    c.line(10, 28, 11, 22, [60, 130, 50]); c.line(21, 28, 21, 21, [60, 130, 50]);
    c.blob(9, 23, 6, 3.2, 0.35, (u, v) => (v > 0.3 ? LEAF.d : u < -0.3 ? LEAF.l : LEAF.m));
    c.blob(22, 22, 5.5, 3, -0.4, (u, v) => (v > 0.3 ? LEAF.d : u > 0.3 ? LEAF.l : LEAF.m));
    c.line(4, 24, 14, 22, LEAF.d); c.line(17, 21, 27, 23, LEAF.d);
    c.disc(26, 26, 1.6, [240, 140, 30]);
    c.blob(14, 27, 3.4, 2.4, 0, (u, v) => (Math.abs(u) < 0.15 ? [76, 140, 52] : [130, 190, 80]));
  },
};
function wilt(draw) {
  const c = new Canvas(32, 32); draw(c);
  const mound = [MOUND.d, MOUND.m, MOUND.l].map(m => m.join());
  return c.map(col => {
    if (mound.includes(col.join())) return col;
    if (col[0] > 200 && col[1] < 200 && col[2] < 110) return WILT_ORANGE[Math.min(2, Math.floor(luma(col) / 70))];
    return WILT[Math.min(3, Math.floor(luma(col) / 58))];
  });
}

const sprite = draw => {
  const c = new Canvas(32, 32); draw(c);
  return c.outline().shadow(16, 30.5, 8);
};

const assets = {};
for (const [key, crop] of Object.entries(crops)) {
  for (const stage of ['sprout', 'young', 'ripe']) assets[`crop_${key}_${stage}`] = () => sprite(crop[stage]);
  assets[`crop_${key}_wilted`] = () => wilt(drooping[key]).outline().shadow(16, 30.5, 8);
  assets[`crop_${key}_icon`] = () => { const c = new Canvas(32, 32); crop.icon(c); return c.outline(); };
}

assets.seed = () => sprite(c => {
  c.blob(16, 27.5, 8.5, 3.2, 0, (u, v) => (v < -0.35 ? MOUND.l : v > 0.4 ? MOUND.d : MOUND.m));
  c.blob(16, 24, 3.4, 2.4, -0.45, (u, v) => (u < -0.2 && v < 0.2 ? [255, 242, 206] : u > 0.4 ? [196, 150, 84] : [238, 204, 136]));
  for (const [x, y] of [[11, 26], [21, 27], [19, 25]]) c.set(x, y, MOUND.d);
  for (const [x, y] of [[22, 18], [22, 16], [21, 17], [23, 17]]) c.set(x, y, [255, 255, 255]);
});

assets.dead = () => sprite(c => {
  c.line(16, 29, 15, 18, DRY.m, 2); c.line(15, 18, 17, 13, DRY.m, 2); c.line(17, 13, 21, 12, DRY.m); c.line(21, 12, 23, 16, DRY.m);
  c.line(16, 29, 15, 18, DRY.l); c.line(17, 13, 21, 12, DRY.l);
  leaf(c, 11.5, 22, 1.6, 3.6, 0.9, { d: DRY.d, m: DRY.m, l: DRY.l, vein: DRY.d });
  leaf(c, 20, 20, 1.5, 3.4, -0.7, { d: DRY.d, m: DRY.m, l: DRY.l, vein: DRY.d });
  leaf(c, 23.5, 18, 1.4, 2.6, -0.2, { d: DRY.d, m: [120, 90, 56], l: DRY.l, vein: DRY.d });
  c.blob(9, 28.5, 2.2, 0.9, 0.3, () => DRY.l); c.blob(23, 28.6, 1.8, 0.8, -0.3, () => DRY.m);
  mound(c, 16, 29, 6, 1.8);
});

// ---------- soil (35x90 art = the whole plot) ----------
function soil(wet) {
  const c = new Canvas(35, 90);
  const base = wet ? [112, 72, 46] : [200, 150, 96];
  const dark = wet ? [86, 52, 32] : [170, 120, 74];
  const ridge = wet ? [136, 92, 60] : [222, 178, 120];
  const r = rng(wet ? 7 : 3);
  box(c, 0, 0, 35, 90, { out: base, fill: base });
  for (let y = 14; y < 80; y += 9) {
    c.rect(2, y, 31, 1, ridge);
    c.rect(2, y + 1, 31, 1, dark);
  }
  for (let i = 0; i < 70; i++) c.set(2 + Math.floor(r() * 31), 2 + Math.floor(r() * 86), r() < 0.5 ? dark : ridge);
  if (!wet) {
    // cracks in dry earth
    for (let i = 0; i < 6; i++) {
      let x = 5 + Math.floor(r() * 25); let y = 14 + Math.floor(r() * 60);
      for (let k = 0; k < 5; k++) { c.set(x, y, [150, 102, 60]); x += r() < 0.5 ? 1 : -1; y += 1; }
    }
  } else {
    for (let i = 0; i < 14; i++) {
      const x = 3 + Math.floor(r() * 29); const y = 13 + Math.floor(r() * 64);
      c.set(x, y, [150, 200, 232]); if (r() < 0.4) c.set(x + 1, y, [220, 242, 255]);
    }
    for (const [x, y] of [[8, 40], [24, 62]]) { c.rect(x, y, 4, 1, [96, 140, 176]); c.rect(x + 1, y, 2, 1, [150, 200, 232]); }
  }
  for (let i = 0; i < 8; i++) {
    const x = 3 + Math.floor(r() * 28); const y = 13 + Math.floor(r() * 64);
    c.set(x, y, wet ? [150, 130, 120] : [236, 222, 196]); c.set(x + 1, y, wet ? [100, 90, 84] : [176, 160, 140]);
  }
  return c;
}
assets.soil_dry = () => soil(false);
assets.soil_wet = () => soil(true);

// ---------- plot frame (35x90): wood edge, label plates, transparent soil window ----------
const PLATE = { out: [52, 32, 18], fill: [92, 58, 34], light: [126, 84, 50], dark: [70, 44, 26] };
assets.plot_frame = () => {
  const c = new Canvas(35, 90);
  box(c, 0, 0, 35, 90, { out: PLATE.out, fill: WOOD.m });
  for (let y = 2; y < 88; y++) for (let x = 2; x < 33; x++) c.set(x, y, null);   // soil window
  for (let y = 2; y < 88; y++) { c.set(1, y, WOOD.l); c.set(33, y, WOOD.d); }
  box(c, 0, 0, 35, 11, PLATE);
  box(c, 0, 79, 35, 11, PLATE);
  c.rect(2, 11, 31, 1, [30, 18, 10]); for (let x = 2; x < 33; x++) c.set(x, 11, [30, 18, 10], 90);
  return c;
};

// ---------- garden frame (117x147): wood border, sky window, grass, fence ----------
assets.garden_frame = () => {
  const W = 117; const H = 147; const c = new Canvas(W, H);
  const r = rng(11);
  box(c, 0, 0, W, H, { out: WOOD.out, fill: WOOD.m, light: WOOD.l, dark: WOOD.d });
  // grass field
  for (let y = 30; y < H - 3; y++) for (let x = 3; x < W - 3; x++) c.set(x, y, GRASS.m);
  for (let i = 0; i < 260; i++) {
    const x = 3 + Math.floor(r() * (W - 6)); const y = 31 + Math.floor(r() * (H - 35));
    c.set(x, y, GRASS.d); c.set(x + 1, y - 1, GRASS.d); if (r() < 0.3) c.set(x, y - 1, GRASS.l);
  }
  c.rect(3, 30, W - 6, 1, GRASS.l);
  // little flowers along the edges and between plots
  for (const [x, y, col] of [[3, 40, [250, 120, 160]], [113, 60, [255, 220, 90]], [39, 100, [255, 255, 255]], [76, 50, [250, 120, 160]], [40, 72, [255, 220, 90]], [77, 110, [255, 255, 255]], [3, 96, [190, 130, 240]], [113, 118, [250, 120, 160]]]) {
    c.set(x, y, col); c.set(x, y + 1, GRASS.d);
  }
  // sky window (transparent), stepped top corners
  for (let y = 3; y < 30; y++) for (let x = 3; x < W - 3; x++) c.set(x, y, null);
  for (const [x, y] of [[3, 3], [4, 3], [3, 4], [W - 4, 3], [W - 5, 3], [W - 4, 4]]) c.set(x, y, WOOD.d);
  // wooden border: planks and bolts
  for (let x = 3; x < W - 3; x++) { c.set(x, 2, WOOD.d); c.set(x, H - 3, WOOD.d); }
  for (let y = 3; y < H - 3; y++) { c.set(2, y, WOOD.d); c.set(W - 3, y, WOOD.d); }
  for (let x = 18; x < W - 6; x += 22) { c.set(x, 1, WOOD.d); c.set(x + 9, H - 2, WOOD.d); }
  for (let y = 22; y < H - 6; y += 26) { c.set(1, y, WOOD.d); c.set(W - 2, y, WOOD.d); }
  for (const [x, y] of [[2, 2], [W - 3, 2], [2, H - 3], [W - 3, H - 3]]) c.set(x, y, WOOD.h);
  // white picket fence on the horizon
  c.rect(3, 25, W - 6, 1, [236, 222, 196]); c.rect(3, 28, W - 6, 1, [236, 222, 196]);
  c.rect(3, 26, W - 6, 1, [168, 146, 120]); c.rect(3, 29, W - 6, 1, [168, 146, 120]);
  for (let x = 5; x < W - 4; x += 7) {
    c.rect(x, 22, 2, 9, [250, 244, 228]); c.set(x + 1, 22, [214, 200, 176]); c.rect(x + 1, 23, 1, 8, [214, 200, 176]);
    c.set(x, 21, [250, 244, 228]);
  }
  // button strip backing (button_bar.png covers it)
  c.rect(3, 125, W - 6, 19, [61, 42, 26]);
  return c;
};

// ---------- button bar (111x19): three buttons ----------
function button(c, x, y, w, h) {
  box(c, x, y, w, h, { out: CREAM.out, fill: [196, 160, 104] });
  box(c, x, y, w, h - 2, { out: CREAM.out, fill: CREAM.m, light: CREAM.l, dark: CREAM.d });
}
assets.button_bar = () => {
  const c = new Canvas(111, 19, [61, 42, 26]);
  c.rect(0, 0, 111, 1, [96, 66, 40]);
  for (const x of [1, 38, 75]) button(c, x, 1, 35, 18);
  return c;
};

// ---------- top bar (240x12) ----------
const PLAQUE = { out: [214, 170, 110], fill: [122, 82, 50], light: [150, 104, 64], dark: [100, 66, 38] };
const PLAQUE_DARK = { out: [236, 198, 132], fill: [92, 58, 34], light: [120, 80, 48], dark: [72, 44, 26] };
assets.topbar = () => {
  const c = new Canvas(240, 12, GUTTER);
  c.rect(0, 11, 240, 1, [70, 46, 28]);
  for (const [x, w] of [[1, 25], [27, 36], [66, 108], [177, 36], [214, 25]]) box(c, x, 1, w, 10, PLAQUE);
  return c;
};

// ---------- small icons (12x12 art -> 24x24) ----------
function starShape(c, cx, cy, R, r, pal = STAR) {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 5; const rad = i % 2 ? r : R;
    pts.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad]);
  }
  c.poly(pts, (x, y) => (x - cx + (y - cy) * 0.8 < -1.2 ? pal.l : x - cx + (y - cy) > 1.5 ? pal.d : pal.m));
}
assets.icon_star = () => { const c = new Canvas(12, 12); starShape(c, 5.5, 6.4, 5.4, 2.3); return c.outline(); };
assets.icon_drop = () => {
  const c = new Canvas(12, 12);
  const hw = [0, 0.5, 1, 1.6, 2.4, 3, 3.5, 3.6, 3.4, 2.6, 1.4];
  for (let y = 1; y <= 10; y++) for (let x = 0; x < 12; x++) {
    const d = x - 5.5; if (Math.abs(d) > hw[y] + 0.1) continue;
    c.set(x, y, d > hw[y] - 1.2 && y > 4 ? WATER.d : WATER.m);
  }
  for (const [x, y] of [[4, 6], [4, 7], [5, 5]]) c.set(x, y, WATER.l);
  c.set(3, 8, WATER.l);
  return c.outline();
};
assets.icon_seed = () => {
  const c = new Canvas(12, 12);
  c.blob(5.5, 7.6, 4.4, 3.4, 0, (u, v) => (u > 0.45 || v > 0.6 ? [184, 136, 72] : u < -0.4 && v < 0 ? [244, 212, 150] : [224, 182, 112]));
  c.rect(4, 2, 4, 3, [224, 182, 112]); c.set(7, 2, [184, 136, 72]); c.set(7, 3, [184, 136, 72]);
  c.rect(3, 4, 6, 1, [150, 58, 40]);
  c.set(3, 1, [224, 182, 112]); c.set(8, 1, [224, 182, 112]);
  for (const [x, y] of [[5, 6], [6, 7], [5, 8], [5, 9], [4, 7]]) c.set(x, y, [60, 150, 60]);
  c.set(6, 6, [120, 200, 90]);
  return c.outline();
};
assets.icon_price = () => {
  const c = new Canvas(12, 12);
  c.poly([[0.5, 6], [4, 1.5], [11, 1.5], [11, 10.5], [4, 10.5]], (x, y) => (y >= 9 || x >= 10 ? [222, 146, 30] : y <= 2 ? [255, 236, 150] : [255, 202, 64]));
  c.set(3, 6, null); c.set(3, 5, [120, 70, 20]);
  c.rect(6, 4, 3, 1, [160, 90, 20]); c.rect(6, 6, 3, 1, [160, 90, 20]); c.rect(6, 8, 2, 1, [160, 90, 20]);
  return c.outline();
};
assets.icon_tasks = () => {
  const c = new Canvas(12, 12);
  c.rect(1, 2, 9, 9, [176, 112, 60]); c.rect(9, 3, 1, 8, [130, 80, 40]); c.rect(1, 10, 9, 1, [130, 80, 40]);
  c.rect(2, 3, 7, 7, [252, 248, 236]); c.rect(8, 4, 1, 6, [226, 220, 206]);
  c.rect(3, 1, 5, 2, [160, 164, 176]); c.rect(4, 1, 3, 1, [210, 214, 224]);
  for (const [x, y] of [[3, 6], [4, 7], [5, 6], [6, 5], [7, 4]]) c.set(x, y, [52, 160, 70]);
  c.set(4, 8, [52, 160, 70]);
  return c.outline();
};
assets.icon_coin_up = () => {
  const c = new Canvas(16, 16);
  c.disc(6.5, 9.5, 5.6, STAR.d); c.disc(6, 9, 5, STAR.m); c.disc(5, 8, 2.2, STAR.l);
  starShape(c, 6.2, 9.4, 3.2, 1.4, { l: [255, 250, 210], m: [255, 236, 150], d: [255, 214, 90] });
  c.rect(12, 5, 2, 8, [60, 176, 70]); c.rect(12, 5, 1, 8, [120, 220, 110]);
  c.poly([[9.5, 6.5], [13, 1], [16.5, 6.5]], [60, 176, 70]); c.set(12, 3, [120, 220, 110]); c.set(12, 4, [120, 220, 110]);
  return c.outline();
};

// ---------- badges (14x14 art -> 28x28) ----------
assets.badge_pending = () => {
  const c = new Canvas(14, 14);
  c.disc(6.5, 6.5, 6, [250, 176, 60]); c.disc(6, 6, 5, [255, 206, 100]);
  c.rect(3, 2, 8, 1, [110, 66, 34]); c.rect(3, 11, 8, 1, [110, 66, 34]);
  const glass = [[4, 3, 6], [4, 4, 6], [5, 5, 4], [6, 6, 2], [6, 7, 2], [5, 8, 4], [4, 9, 6], [4, 10, 6]];
  for (const [x, y, w] of glass) c.rect(x, y, w, 1, [236, 246, 255]);
  c.rect(5, 4, 4, 1, [214, 150, 60]); c.rect(6, 5, 2, 1, [214, 150, 60]); c.set(6, 7, [214, 150, 60]);
  c.rect(5, 9, 4, 1, [214, 150, 60]); c.rect(4, 10, 6, 1, [214, 150, 60]);
  for (let y = 3; y <= 10; y++) { c.set(3, y, [110, 66, 34]); c.set(10, y, [110, 66, 34]); }
  return c.outline();
};
assets.badge_approved = () => {
  const c = new Canvas(14, 14);
  c.disc(6.5, 6.5, 6, [52, 150, 70]); c.disc(6, 6, 5, [84, 190, 90]);
  starShape(c, 6.5, 7, 5, 2.1);
  c.set(2, 3, [255, 255, 255]);
  return c.outline();
};

// ---------- boxes ----------
assets.pill = () => {
  const c = new Canvas(70, 11);
  box(c, 0, 0, 70, 11, { out: [150, 104, 56], fill: [255, 248, 226], light: [255, 255, 255], dark: [232, 212, 168] });
  return c;
};
assets.notice_box = () => {
  const c = new Canvas(108, 28);
  box(c, 0, 0, 108, 28, { out: WOOD.out, fill: WOOD.m, light: WOOD.l, dark: WOOD.d });
  box(c, 3, 3, 102, 22, { out: [120, 80, 46], fill: [255, 246, 222], light: [255, 255, 244], dark: [236, 218, 180] });
  for (const [x, y] of [[1, 13], [106, 13]]) { c.set(x, y, WOOD.h); }
  return c;
};
assets.card = () => {
  const c = new Canvas(113, 20);
  box(c, 0, 0, 113, 20, { out: CREAM.out, fill: [204, 170, 116] });
  box(c, 0, 0, 113, 18, { out: CREAM.out, fill: CREAM.m, light: CREAM.l, dark: CREAM.d });
  return c;
};
assets.card_seed = () => {
  const c = new Canvas(72, 100);
  box(c, 0, 0, 72, 100, { out: CREAM.out, fill: [204, 170, 116] });
  box(c, 0, 0, 72, 98, { out: CREAM.out, fill: CREAM.m, light: CREAM.l, dark: CREAM.d });
  box(c, 4, 4, 64, 42, { out: [120, 150, 90], fill: [200, 232, 255], light: [226, 244, 255] });
  c.rect(5, 34, 62, 11, GRASS.m); c.rect(5, 34, 62, 1, GRASS.l);
  const r = rng(5);
  for (let i = 0; i < 30; i++) c.set(5 + Math.floor(r() * 62), 36 + Math.floor(r() * 9), GRASS.d);
  for (let x = 6; x < 66; x++) c.set(x, 45, [120, 150, 90]);
  return c;
};

// ---------- full-screen backgrounds (240x160 art -> 480x320) ----------
function planks(c, y0, y1, r) {
  for (let y = y0; y < y1; y++) {
    const row = Math.floor((y - y0) / 6);
    c.rect(0, y, c.w, 1, row % 2 ? [150, 100, 58] : [140, 92, 52]);
    if ((y - y0) % 6 === 5) c.rect(0, y, c.w, 1, [104, 66, 36]);
  }
  for (let i = 0; i < 26; i++) {
    const x = Math.floor(r() * c.w); const y = y0 + Math.floor(r() * (y1 - y0));
    c.rect(x, y, 3, 1, [122, 80, 44]);
  }
}
function arrow(c, x, cy, dir, col = [255, 240, 200]) {
  // a 7-pixel-tall triangle with a shaft; dir -1 points left, 1 points right
  const shape = new Canvas(10, 9);
  for (let i = 0; i < 4; i++) shape.rect(dir < 0 ? 1 + i : 8 - i, 4 - i, 1, i * 2 + 1, col);
  shape.rect(dir < 0 ? 4 : 2, 3, 4, 3, col);
  shape.outline([70, 44, 26]);
  c.paste(shape, x, cy - 4);
}
function house(c, x, y) {
  const s = new Canvas(12, 11);
  s.poly([[0.5, 5.5], [6, 0], [11.5, 5.5]], [250, 204, 60]);
  s.rect(2, 5, 8, 5, [255, 236, 160]); s.rect(5, 7, 2, 3, [150, 90, 40]);
  s.outline([70, 44, 26]);
  c.paste(s, x, y);
}
function screenFrame(c) {
  box(c, 0, 0, c.w, c.h, { out: WOOD.out, fill: null });
  for (let x = 2; x < c.w - 2; x++) c.set(x, 1, WOOD.h);
}
assets.tasks_bg = () => {
  const c = new Canvas(240, 160);
  const r = rng(21);
  planks(c, 0, 160, r);
  screenFrame(c);
  for (const [x, w] of [[6, 28], [36, 29], [68, 105], [174, 29], [206, 26]]) box(c, x, 5, w, 17, PLAQUE_DARK);
  arrow(c, 38, 13, -1); arrow(c, 192, 13, 1);
  house(c, 213, 8);
  box(c, 4, 25, 232, 131, { out: WOOD.out, fill: [62, 44, 32], light: [84, 60, 42], dark: [48, 34, 24] });
  for (let x = 20; x < 232; x += 22) for (let y = 27; y < 154; y++) c.set(x, y, [54, 38, 28]);
  for (let i = 0; i < 40; i++) c.set(6 + Math.floor(r() * 228), 27 + Math.floor(r() * 126), [72, 52, 38]);
  return c;
};
assets.panel_bg = () => {
  const c = new Canvas(240, 160);
  const r = rng(31);
  planks(c, 0, 160, r);
  screenFrame(c);
  box(c, 6, 5, 50, 17, PLAQUE_DARK);
  box(c, 68, 5, 104, 17, PLAQUE_DARK);
  box(c, 182, 5, 52, 17, { out: [40, 80, 30], fill: [92, 160, 70], light: [140, 204, 104], dark: [64, 124, 50] });
  arrow(c, 186, 13, -1);
  box(c, 4, 25, 232, 131, { out: WOOD.out, fill: [246, 234, 200], light: [255, 248, 224], dark: [226, 206, 162] });
  for (let y = 30; y < 152; y += 6) for (let x = 9 + (y % 12 ? 3 : 0); x < 232; x += 6) c.set(x, y, [236, 220, 180]);
  return c;
};

// ---------- write PNGs ----------
const OPAQUE = new Set(['tasks_bg', 'panel_bg', 'topbar', 'button_bar']);   // soil keeps alpha for its stepped corners
const files = {};
for (const [name, draw] of Object.entries(assets)) {
  const c = draw();
  files[name] = { w: c.w * SCALE, h: c.h * SCALE };
  await writeFile(join(out, `${name}.png`), await c.png(SCALE, OPAQUE.has(name)));
  console.log(`wrote ${name}.png ${c.w * SCALE}x${c.h * SCALE}`);
}

// ---------- preview.html: every PNG at 2x on a checkerboard ----------
const groups = [
  ['Rau cải', Object.keys(files).filter(n => n.startsWith('crop_cai'))],
  ['Cà rốt', Object.keys(files).filter(n => n.startsWith('crop_carot'))],
  ['Bí ngô', Object.keys(files).filter(n => n.startsWith('crop_bi'))],
  ['Chung', ['seed', 'dead', 'soil_dry', 'soil_wet', 'plot_frame']],
  ['Biểu tượng', Object.keys(files).filter(n => n.startsWith('icon_') || n.startsWith('badge_'))],
  ['Khung và nút', ['garden_frame', 'topbar', 'button_bar', 'pill', 'notice_box', 'card', 'card_seed']],
  ['Nền màn hình', ['tasks_bg', 'panel_bg']],
];
const tile = n => `<figure><div class="chk"><img src="${n}.png" width="${files[n].w * 2}" height="${files[n].h * 2}"></div><figcaption>${n}.png<br>${files[n].w}×${files[n].h}</figcaption></figure>`;
const html = `<!DOCTYPE html>
<html lang="vi"><head><meta charset="utf-8"><title>Nông trại mini: bộ hình pixel</title>
<style>
body{background:#2b1d12;color:#f3e3b8;font:15px/1.4 system-ui,sans-serif;margin:24px}
h1{font-size:22px}h2{font-size:17px;margin:28px 0 8px;border-bottom:2px solid #7a5232}
.row{display:flex;flex-wrap:wrap;gap:18px;align-items:flex-end}
figure{margin:0;text-align:center}
figcaption{font-size:12px;color:#c9a06a;margin-top:4px}
img{image-rendering:pixelated;display:block}
.chk{background:repeating-conic-gradient(#ccc 0 25%,#fff 0 50%) 0 0/16px 16px;padding:6px;display:inline-block}
</style></head><body>
<h1>Nông trại mini: bộ hình pixel (phóng to 2 lần)</h1>
<p>Màn hình chính ghép thử từ các hình này (kích thước thật 480×320, ở đây phóng to 2 lần):</p>
<img src="preview_main.png" width="960" height="640">
${groups.map(([title, names]) => `<h2>${title}</h2><div class="row">${names.map(tile).join('')}</div>`).join('\n')}
</body></html>
`;
await writeFile(join(out, 'preview.html'), html);
console.log('wrote preview.html');

// ---------- preview_main.png: the main screen built from these PNGs ----------
await loadFonts();
const png = name => join(out, `${name}.png`);
// Width of a text line in the game font (trimmed render), for centring text next to an icon.
async function textWidth(str, size) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="60"><rect width="400" height="60" fill="#fff"/>
    <text x="10" y="40" font-family="${FONT_FAMILY}" font-weight="${FONT_WEIGHT}" font-size="${size}">${str}</text></svg>`;
  const { info } = await sharp(Buffer.from(svg)).trim({ background: '#fff' }).toBuffer({ resolveWithObject: true });
  return info.width;
}
const gardens = [
  { name: 'Bống', stars: 32, week: 4, plots: [
    { soil: 'wet', sprite: 'crop_carot_young', top: 'Cà rốt 2/3', bottom: 'Đã tưới' },
    { soil: 'dry', sprite: 'crop_cai_sprout', top: 'Cải 1/2', bottom: 'Tưới -1', star: true },
    { soil: 'wet', sprite: 'crop_bi_ripe', top: 'Chín!', bottom: 'Bán 10', star: true },
  ] },
  { name: 'Bắp', stars: 27, week: 7, plots: [
    { soil: 'dry', sprite: null, top: 'Trống', bottom: 'Gieo hạt' },
    { soil: 'dry', sprite: 'crop_cai_wilted', top: 'Héo!', bottom: 'Tưới -1', star: true },
    { soil: 'wet', sprite: 'crop_carot_ripe', top: 'Chín!', bottom: 'Bán 6', star: true },
  ] },
];
const now = new Date('2026-12-08T03:00:00Z');   // 10:00 in Vietnam, daylight
const layers = [{ input: png('topbar'), left: 0, top: 0 }];
const texts = [];
const icon12 = name => sharp(png(name)).resize(12, 12, { kernel: 'nearest' }).png().toBuffer();
const star12 = await icon12('icon_star');
const drop12 = await icon12('icon_drop');
const icons = { HẠT: png('icon_seed'), GIÁ: png('icon_price'), VIỆC: png('icon_tasks') };
const BROWN = '#5a3a1a';
for (const [g, garden] of gardens.entries()) {
  const gx = g ? 244 : 2; const gy = 24;
  // scene.js sky: its lower 54 rows (sky and hills), stretched from 212 to 222 px wide
  const scene = await renderScene(g, now, { weather: 'sunny' });
  const sky = await sharp(scene).extract({ left: 2, top: 34, width: 212, height: 54 })
    .resize(222, 54, { kernel: 'nearest', fit: 'fill' }).png().toBuffer();
  layers.push({ input: sky, left: gx + 6, top: gy + 6 }, { input: png('garden_frame'), left: gx, top: gy });
  layers.push({ input: png('pill'), left: gx + 47, top: gy + 6 });
  const pill = `Lời tuần +${garden.week}/10`;
  const pw = await textWidth(pill, FONT_SIZE - 1);
  const px0 = gx + 117 - Math.round((pw + 14) / 2);
  texts.push(gameText(px0, textBaseline(gy + 6, 22, FONT_SIZE - 1), pill, { size: FONT_SIZE - 1, fill: BROWN, anchor: 'start' }));
  layers.push({ input: star12, left: px0 + pw + 2, top: gy + 11 });
  for (const [p, plot] of garden.plots.entries()) {
    const px = gx + 8 + p * 74; const py = 92;
    layers.push({ input: png(`soil_${plot.soil}`), left: px, top: py });
    if (plot.sprite) layers.push({ input: png(plot.sprite), left: px + 3, top: py + 70 });
    layers.push({ input: png('plot_frame'), left: px, top: py });
    texts.push(gameText(px + 35, textBaseline(py, 22, FONT_SIZE_SMALL), plot.top, { size: FONT_SIZE_SMALL, outline: true }));
    const watered = plot.bottom === 'Đã tưới';
    const bw = await textWidth(plot.bottom, FONT_SIZE_SMALL);
    const bx = px + 35 - Math.round((bw + (plot.star || watered ? 14 : 0)) / 2);
    const y = textBaseline(py + 158, 22, FONT_SIZE_SMALL);
    if (watered) {
      layers.push({ input: drop12, left: bx, top: py + 163 });
      texts.push(gameText(bx + 14, y, plot.bottom, { size: FONT_SIZE_SMALL, fill: '#a8dcff', anchor: 'start', outline: true }));
    } else {
      texts.push(gameText(bx, y, plot.bottom, { size: FONT_SIZE_SMALL, anchor: 'start', outline: true }));
      if (plot.star) layers.push({ input: star12, left: bx + bw + 2, top: py + 163 });
    }
  }
  layers.push({ input: png('button_bar'), left: gx + 6, top: gy + 250 });
  for (const [b, label] of ['HẠT', 'GIÁ', 'VIỆC'].entries()) {
    const bx = gx + 6 + 2 + b * 74;
    layers.push({ input: icons[label], left: bx + 4, top: gy + 254 });
    texts.push(gameText(bx + 48, textBaseline(gy + 251, 32), label, { fill: BROWN }));
  }
  texts.push(gameText(g ? 457 : 31, textBaseline(2, 20), String(garden.stars), { outline: true }));
  layers.push({ input: star12, left: g ? 432 : 6, top: 6 });
  texts.push(gameText(g ? 390 : 90, textBaseline(2, 20), garden.name, { outline: true }));
}
texts.push(gameText(240, textBaseline(2, 20), 'Thứ 3, 08/12/2026', { outline: true }));
const overlay = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="320">${texts.join('')}</svg>`;
layers.push({ input: Buffer.from(overlay), left: 0, top: 0 });
await sharp({ create: { width: 480, height: 320, channels: 3, background: { r: GUTTER[0], g: GUTTER[1], b: GUTTER[2] } } })
  .composite(layers).png().toFile(join(out, 'preview_main.png'));
console.log('wrote preview_main.png');
