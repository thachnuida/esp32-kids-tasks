// Generates the pixel-art backgrounds shown while a pet is being fed, played with or healed:
//   node static/assets/activities/gen_activities.mjs
// Output: <action>_<name>.png (480x320), drawn at 120x80 and scaled x4 with nearest neighbour.
// The pet stands in the middle (art x 40-80, y 24-64); the top 10 and bottom 12 rows stay calm
// because the server writes a title banner and the "back" button over them.
import sharp from 'sharp';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const W = 120;
const H = 80;
const SCALE = 4;
const GROUND = 52;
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

class Canvas {
  constructor() { this.data = new Uint8Array(W * H * 3); }
  set(x, y, c) {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    this.data.set(c, (y * W + x) * 3);
  }
  rect(x, y, w, h, c) { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.set(i, j, c); }
  disc(cx, cy, r, c) {
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
      for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) this.set(x, y, c);
      }
    }
  }
  ring(cx, cy, r, c) {
    for (let a = 0; a < 720; a++) this.set(cx + Math.cos(a * Math.PI / 360) * r, cy + Math.sin(a * Math.PI / 360) * r, c);
  }
  line(x1, y1, x2, y2, c) {
    const steps = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1), 1) * 2;
    for (let i = 0; i <= steps; i++) this.set(x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps, c);
  }
  gradient(y1, y2, top, bottom) {
    const bands = 6;
    for (let y = y1; y < y2; y++) {
      const band = Math.min(bands - 1, Math.floor((y - y1) * bands / (y2 - y1)));
      this.rect(0, y, W, 1, mix(top, bottom, band / (bands - 1)));
    }
  }
  png() {
    return sharp(Buffer.from(this.data), { raw: { width: W, height: H, channels: 3 } })
      .resize(W * SCALE, H * SCALE, { kernel: 'nearest' }).png().toBuffer();
  }
}

const sky = (c, top = [110, 180, 240], bottom = [200, 232, 255]) => c.gradient(0, GROUND, top, bottom);
const cloud = (c, x, y) => { for (const [dx, dy, r] of [[0, 2, 3], [4, 0, 4], [9, 2, 3]]) c.disc(x + dx, y + dy, r, [252, 252, 255]); };
const sun = c => { c.disc(104, 14, 6, [255, 214, 90]); c.disc(103, 13, 4, [255, 244, 170]); };
const tree = (c, x, y, leaf = [66, 150, 70], trunk = [110, 74, 44]) => {
  c.rect(x - 1, y - 6, 3, 10, trunk);
  c.disc(x, y - 9, 6, leaf); c.disc(x - 4, y - 6, 4, leaf); c.disc(x + 4, y - 6, 4, leaf);
  c.disc(x - 2, y - 11, 2, mix(leaf, [255, 255, 255], 0.2));
};
const grass = (c, color, edge, seed) => {
  const r = rng(seed);
  c.rect(0, GROUND, W, H - GROUND, color);
  c.rect(0, GROUND, W, 1, edge);
  for (let i = 0; i < 70; i++) {
    const x = Math.floor(r() * W); const y = GROUND + 2 + Math.floor(r() * (H - GROUND - 3));
    c.set(x, y, mix(color, [40, 110, 50], 0.45)); c.set(x + 1, y - 1, mix(color, [40, 110, 50], 0.45));
  }
};
const hills = (c, color, seed, base = 44) => {
  const p = rng(seed)() * 6;
  for (let x = 0; x < W; x++) {
    const top = Math.round(base + 3 * Math.sin(x * 0.07 + p) + 1.5 * Math.sin(x * 0.19 + p * 2));
    c.rect(x, top, 1, GROUND - top, color);
  }
};
const flowers = (c, seed, n = 14) => {
  const r = rng(seed); const cols = [[250, 120, 160], [255, 220, 90], [250, 250, 250], [190, 130, 240]];
  for (let i = 0; i < n; i++) {
    const x = Math.floor(r() * W); const y = GROUND + 3 + Math.floor(r() * 12);
    if (x > 34 && x < 86) continue;   // keep the pet's spot clear
    c.set(x, y + 1, [60, 140, 60]); c.set(x, y, cols[Math.floor(r() * cols.length)]);
  }
};
const fence = (c, y, color = [250, 244, 230]) => {
  c.rect(0, y + 2, W, 1, color); c.rect(0, y + 5, W, 1, color);
  for (let x = 2; x < W; x += 8) c.rect(x, y, 2, 8, color);
};

const scenes = {};

// ---------- PLAY ----------
scenes.play_park = () => {
  const c = new Canvas(); sky(c); sun(c); cloud(c, 14, 14); cloud(c, 66, 10);
  hills(c, [120, 180, 130], 11); grass(c, [112, 196, 96], [150, 220, 120], 12);
  tree(c, 10, GROUND + 2); tree(c, 112, GROUND + 3, [80, 160, 84]);
  // swing set
  c.line(88, 30, 84, GROUND + 5, [200, 70, 70]); c.line(88, 30, 92, GROUND + 5, [200, 70, 70]);
  c.line(106, 30, 102, GROUND + 5, [200, 70, 70]); c.line(106, 30, 110, GROUND + 5, [200, 70, 70]);
  c.rect(88, 29, 19, 2, [200, 70, 70]);
  for (const x of [93, 100]) { c.line(x, 31, x, 45, [90, 90, 100]); c.rect(x - 2, 45, 5, 2, [250, 190, 60]); }
  // slide
  c.rect(14, 38, 8, 2, [250, 190, 60]); c.rect(14, 38, 2, 19, [90, 90, 100]); c.rect(20, 40, 2, 17, [90, 90, 100]);
  c.line(22, 40, 34, GROUND + 5, [90, 170, 240]); c.line(22, 41, 34, GROUND + 6, [90, 170, 240]);
  // path + flowers
  c.rect(30, GROUND + 9, 60, 3, [226, 206, 160]); flowers(c, 13);
  return c;
};

scenes.play_ricefield = () => {
  const c = new Canvas(); sky(c, [130, 196, 244], [255, 236, 190]); cloud(c, 8, 12); cloud(c, 80, 16);
  // distant mountains
  for (let x = 0; x < W; x++) {
    const h = Math.round(14 + 10 * Math.abs(Math.sin(x * 0.045 + 1)));
    c.rect(x, GROUND - h - 6, 1, h, [128, 158, 168]);
  }
  hills(c, [140, 190, 110], 21, 46);
  // terraced paddy: stripes of green and gold
  for (let y = GROUND; y < H; y++) {
    const band = Math.floor((y - GROUND) / 4) % 2;
    c.rect(0, y, W, 1, band ? [146, 206, 84] : [170, 214, 96]);
  }
  c.rect(0, GROUND, W, 1, [200, 230, 130]);
  const r = rng(22);
  for (let i = 0; i < 120; i++) {
    const x = Math.floor(r() * W); const y = GROUND + 1 + Math.floor(r() * (H - GROUND - 2));
    c.set(x, y, [96, 160, 60]); c.set(x, y - 1, [210, 230, 110]);
  }
  // palm trees
  for (const x of [12, 104]) {
    c.rect(x, 30, 2, 26, [120, 84, 50]);
    for (const [dx, dy] of [[-6, 3], [6, 3], [-4, -1], [4, -1], [0, -3]]) c.line(x + 1, 30, x + 1 + dx, 30 + dy, [56, 140, 64]);
  }
  // straw hat hut
  c.rect(92, 40, 12, 12, [186, 140, 84]); c.rect(90, 38, 16, 3, [226, 190, 110]); c.rect(98, 45, 4, 7, [90, 60, 36]);
  return c;
};

scenes.play_funfair = () => {
  const c = new Canvas(); sky(c, [255, 170, 150], [255, 224, 170]); cloud(c, 90, 12); cloud(c, 10, 16);
  grass(c, [124, 192, 100], [160, 220, 120], 31);
  // ferris wheel
  const cx = 94; const cy = 28;
  c.ring(cx, cy, 16, [250, 250, 250]); c.ring(cx, cy, 15, [250, 250, 250]);
  const gondola = [[230, 70, 90], [250, 190, 60], [90, 170, 240], [110, 200, 110]];
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4;
    c.line(cx, cy, cx + Math.cos(a) * 16, cy + Math.sin(a) * 16, [240, 240, 240]);
    c.rect(cx + Math.cos(a) * 16 - 1, cy + Math.sin(a) * 16, 3, 3, gondola[i % 4]);
  }
  c.line(cx, cy, cx - 8, GROUND + 3, [120, 120, 140]); c.line(cx, cy, cx + 8, GROUND + 3, [120, 120, 140]);
  // carousel tent
  c.rect(12, 36, 22, 16, [250, 244, 230]);
  for (let i = 0; i < 11; i++) c.rect(12 + i * 2, 36, 2, 16, i % 2 ? [250, 244, 230] : [230, 70, 90]);
  for (let i = 0; i < 7; i++) c.rect(10 + i + 2, 29 + i, 22 - i * 2, 1, i % 2 ? [250, 244, 230] : [230, 70, 90]);
  c.rect(21, 25, 2, 5, [250, 190, 60]);
  // balloons
  for (const [x, y, col] of [[46, 14, [230, 70, 90]], [52, 10, [90, 170, 240]], [58, 16, [250, 190, 60]]]) {
    c.disc(x, y, 3, col); c.line(x, y + 3, 52, 30, [255, 255, 255]);
  }
  flowers(c, 32, 8);
  return c;
};

scenes.play_beach = () => {
  const c = new Canvas(); sky(c, [100, 190, 250], [190, 236, 255]); sun(c); cloud(c, 20, 12);
  c.rect(0, 34, W, 18, [60, 160, 220]);
  const r = rng(41);
  for (let i = 0; i < 26; i++) c.rect(Math.floor(r() * W), 36 + Math.floor(r() * 14), 4, 1, [180, 226, 250]);
  c.rect(0, 34, W, 1, [220, 244, 255]);
  c.rect(0, GROUND, W, H - GROUND, [244, 222, 160]);
  for (let x = 0; x < W; x++) c.set(x, GROUND + Math.round(Math.sin(x * 0.3) * 1), [200, 236, 250]);
  for (let i = 0; i < 60; i++) c.set(Math.floor(r() * W), GROUND + 3 + Math.floor(r() * 24), [220, 196, 130]);
  // umbrella and shell
  c.line(100, 36, 100, GROUND + 8, [120, 84, 50]);
  for (let i = 0; i < 12; i++) c.rect(90 + i, 36 - Math.round(Math.sin(i / 11 * Math.PI) * 5), 1, 4 + 0, i % 4 < 2 ? [230, 70, 90] : [250, 250, 250]);
  c.disc(18, GROUND + 8, 2, [250, 180, 190]); c.disc(26, GROUND + 5, 1.5, [250, 236, 220]);
  tree(c, 8, GROUND + 4, [60, 150, 90]);
  return c;
};

// ---------- FEED ----------
scenes.feed_picnic = () => {
  const c = new Canvas(); sky(c); sun(c); cloud(c, 12, 14); cloud(c, 60, 8);
  hills(c, [120, 180, 130], 51); grass(c, [112, 196, 96], [150, 220, 120], 52);
  tree(c, 108, GROUND + 3); tree(c, 14, GROUND + 3, [80, 160, 84]);
  // checkered blanket
  for (let y = 0; y < 12; y++) for (let x = 0; x < 62; x++) {
    c.set(29 + x - Math.floor(y / 2), GROUND + 9 + y, (Math.floor(x / 4) + Math.floor(y / 3)) % 2 ? [230, 70, 90] : [250, 244, 240]);
  }
  // basket + apples
  c.rect(92, GROUND + 4, 10, 6, [186, 130, 70]); c.rect(92, GROUND + 4, 10, 1, [140, 94, 50]);
  c.disc(95, GROUND + 3, 2, [220, 50, 50]); c.disc(99, GROUND + 3, 2, [250, 200, 60]);
  // sandwich stack
  c.rect(24, GROUND + 6, 8, 2, [230, 190, 110]); c.rect(24, GROUND + 5, 8, 1, [110, 190, 90]); c.rect(24, GROUND + 4, 8, 1, [230, 190, 110]);
  flowers(c, 53, 10);
  return c;
};

scenes.feed_orchard = () => {
  const c = new Canvas(); sky(c, [140, 200, 245], [225, 240, 255]); cloud(c, 70, 12);
  hills(c, [130, 186, 120], 61); grass(c, [128, 200, 100], [160, 224, 120], 62);
  const r = rng(63);
  for (const x of [14, 100]) {
    tree(c, x, GROUND + 6, [60, 150, 70]);
    for (let i = 0; i < 6; i++) c.disc(x - 6 + r() * 12, GROUND - 14 + r() * 8, 1.4, [230, 60, 60]);
  }
  tree(c, 30, GROUND - 1, [74, 160, 76]); tree(c, 86, GROUND - 1, [74, 160, 76]);
  for (const x of [30, 86]) for (let i = 0; i < 4; i++) c.disc(x - 4 + r() * 8, GROUND - 15 + r() * 6, 1.3, [250, 170, 50]);
  // crate of fruit
  c.rect(92, GROUND + 6, 12, 7, [186, 130, 70]); c.rect(92, GROUND + 6, 12, 1, [140, 94, 50]);
  for (let i = 0; i < 4; i++) c.disc(94 + i * 3, GROUND + 5, 1.7, i % 2 ? [250, 170, 50] : [230, 60, 60]);
  flowers(c, 64, 10);
  return c;
};

scenes.feed_kitchen = () => {
  const c = new Canvas();
  c.rect(0, 0, W, GROUND + 2, [255, 236, 200]);
  for (let x = 0; x < W; x += 8) c.rect(x, 0, 1, GROUND + 2, [250, 224, 184]);
  // window
  c.rect(8, 12, 26, 22, [250, 250, 250]); c.rect(10, 14, 22, 18, [150, 210, 250]); c.rect(20, 14, 2, 18, [250, 250, 250]); c.rect(10, 22, 22, 2, [250, 250, 250]);
  c.disc(16, 19, 3, [255, 230, 120]);
  // shelf with jars
  c.rect(84, 20, 30, 2, [150, 100, 60]);
  for (const [x, col] of [[86, [230, 90, 90]], [94, [250, 190, 60]], [102, [110, 190, 100]], [109, [90, 160, 230]]]) c.rect(x, 12, 6, 8, col);
  // counter and stove
  c.rect(0, GROUND + 2, W, H - GROUND, [196, 140, 90]);
  c.rect(0, GROUND + 2, W, 2, [226, 176, 120]);
  for (let x = 0; x < W; x += 12) c.rect(x, GROUND + 4, 1, H - GROUND, [170, 116, 72]);
  c.rect(92, 30, 22, 22, [190, 190, 200]); c.rect(94, 32, 18, 2, [90, 90, 100]);
  c.disc(98, 28, 3, [220, 60, 60]); c.disc(108, 28, 3, [220, 60, 60]);
  c.rect(94, 22, 18, 6, [250, 250, 250]); c.rect(97, 18, 12, 5, [250, 250, 250]);   // pot steam
  // hanging utensils
  for (const x of [46, 56, 66, 76]) { c.line(x, 4, x, 12, [160, 160, 170]); c.disc(x, 14, 2, [200, 200, 210]); }
  return c;
};

scenes.feed_restaurant = () => {
  const c = new Canvas();
  c.rect(0, 0, W, H, [118, 80, 64]);
  for (let x = 0; x < W; x += 10) c.rect(x, 0, 1, GROUND, [104, 70, 56]);
  c.rect(0, GROUND, W, H - GROUND, [160, 110, 76]);
  for (let x = 0; x < W; x += 14) c.rect(x, GROUND, 1, H - GROUND, [140, 94, 64]);
  // lanterns
  const r = rng(71);
  for (let i = 0; i < 6; i++) {
    const x = 10 + i * 20; c.line(x, 0, x, 8, [60, 40, 30]);
    c.disc(x, 12, 4, i % 2 ? [250, 190, 60] : [230, 70, 70]); c.disc(x - 1, 11, 2, [255, 236, 170]);
  }
  // framed picture
  c.rect(8, 24, 24, 16, [60, 40, 30]); c.rect(10, 26, 20, 12, [150, 200, 240]); c.disc(25, 30, 3, [255, 214, 90]); c.rect(10, 34, 20, 4, [90, 170, 100]);
  c.rect(88, 24, 24, 16, [60, 40, 30]); c.rect(90, 26, 20, 12, [250, 220, 180]); c.disc(100, 32, 4, [220, 90, 90]);
  // table with dishes
  c.rect(30, GROUND + 4, 60, 4, [230, 70, 90]); c.rect(30, GROUND + 8, 60, 2, [160, 40, 60]);
  for (const x of [42, 60, 78]) { c.disc(x, GROUND + 3, 4, [250, 250, 250]); c.disc(x, GROUND + 2, 2.4, r() < 0.5 ? [250, 190, 60] : [110, 190, 90]); }
  return c;
};

// ---------- HEAL ----------
scenes.heal_clinic = () => {
  const c = new Canvas();
  c.rect(0, 0, W, GROUND + 2, [226, 244, 248]);
  c.rect(0, GROUND + 2, W, H, [200, 220, 226]);
  for (let x = 0; x < W; x += 12) c.rect(x, GROUND + 2, 1, H, [184, 206, 214]);
  // big red cross sign
  c.rect(52, 6, 16, 16, [250, 250, 250]); c.rect(58, 8, 4, 12, [220, 50, 60]); c.rect(54, 12, 12, 4, [220, 50, 60]);
  // curtains and window
  c.rect(6, 14, 28, 24, [250, 250, 250]); c.rect(8, 16, 24, 20, [160, 214, 250]); c.rect(19, 16, 2, 20, [250, 250, 250]);
  c.rect(6, 12, 28, 3, [120, 190, 210]);
  // bed
  c.rect(84, 36, 30, 6, [250, 250, 250]); c.rect(84, 42, 30, 8, [120, 190, 210]); c.rect(84, 50, 2, 6, [140, 140, 150]); c.rect(112, 50, 2, 6, [140, 140, 150]);
  c.rect(86, 33, 10, 4, [250, 250, 250]);
  // cabinet
  c.rect(6, 40, 16, 14, [250, 250, 250]); c.rect(6, 40, 16, 1, [180, 200, 208]); c.rect(13, 44, 2, 6, [180, 200, 208]);
  c.rect(8, 36, 3, 4, [90, 170, 240]); c.rect(12, 35, 3, 5, [110, 200, 110]);
  return c;
};

scenes.heal_herbgarden = () => {
  const c = new Canvas(); sky(c, [150, 214, 240], [230, 246, 255]); cloud(c, 20, 12); cloud(c, 80, 14);
  hills(c, [150, 200, 140], 81); grass(c, [130, 206, 120], [170, 230, 140], 82);
  tree(c, 10, GROUND + 3, [80, 170, 100]); tree(c, 110, GROUND + 3, [80, 170, 100]);
  fence(c, GROUND - 4, [250, 244, 230]);
  const r = rng(83);
  // rows of herbs with little flowers
  for (let row = 0; row < 3; row++) {
    for (let x = 6; x < 114; x += 6) {
      if (x > 34 && x < 86 && row < 2) continue;   // pet's spot
      const y = GROUND + 7 + row * 5;
      c.disc(x, y, 2, [60, 150, 80]); c.set(x, y - 2, [90, 190, 110]);
      c.set(x - 1, y - 3, [250, 250, 250]); c.set(x + 1, y - 3, r() < 0.5 ? [190, 130, 240] : [250, 220, 90]);
    }
  }
  // watering can
  c.rect(100, GROUND + 2, 6, 4, [90, 170, 240]); c.line(106, GROUND + 3, 110, GROUND, [90, 170, 240]); c.line(100, GROUND + 3, 98, GROUND + 1, [60, 130, 200]);
  return c;
};

scenes.heal_spring = () => {
  const c = new Canvas(); sky(c, [255, 190, 170], [255, 232, 190]); cloud(c, 80, 10);
  hills(c, [140, 150, 170], 91, 40);
  c.rect(0, GROUND, W, H - GROUND, [150, 160, 170]);
  // rocks around a warm pool
  const r = rng(92);
  for (let y = -12; y <= 12; y++) for (let x = -36; x <= 36; x++) if ((x / 36) ** 2 + (y / 12) ** 2 <= 1) c.set(60 + x, GROUND + 14 + y, [110, 200, 220]);
  for (let i = 0; i < 12; i++) c.rect(34 + Math.floor(r() * 52), GROUND + 6 + Math.floor(r() * 16), 3, 1, [190, 240, 250]);
  for (let a = 0; a < 28; a++) {
    const t = a / 28 * Math.PI * 2; c.disc(60 + Math.cos(t) * 38, GROUND + 14 + Math.sin(t) * 13.5, 2.5, [120, 124, 140]);
  }
  for (const [x, y, rr] of [[8, GROUND + 6, 5], [16, GROUND + 10, 4], [108, GROUND + 6, 5], [100, GROUND + 11, 4]]) {
    c.disc(x, y, rr, [118, 122, 138]); c.disc(x - 1, y - 1, rr - 2, [140, 144, 160]);
  }
  // steam wisps + bamboo
  for (const x of [46, 60, 74]) for (let i = 0; i < 4; i++) c.disc(x + (i % 2) * 2, GROUND - 2 - i * 4, 2, [250, 250, 250]);
  for (const x of [5, 9, 112]) { c.rect(x, 20, 2, 36, [110, 180, 90]); for (const y of [28, 38, 48]) c.rect(x, y, 2, 1, [70, 130, 60]); }
  return c;
};

// ---------- more helpers ----------
const room = (c, wall, floor, line, seed = 1) => {
  c.rect(0, 0, W, GROUND + 2, wall);
  for (let x = 0; x < W; x += 8) c.rect(x, 0, 1, GROUND + 2, line);
  c.rect(0, GROUND + 2, W, H, floor); c.rect(0, GROUND + 2, W, 2, mix(floor, [255, 255, 255], 0.25));
  for (let x = seed % 12; x < W; x += 12) c.rect(x, GROUND + 4, 1, H, mix(floor, [0, 0, 0], 0.12));
};
const windowFrame = (c, x, y, w, h, view = [150, 210, 250]) => {
  c.rect(x, y, w, h, [250, 250, 250]); c.rect(x + 2, y + 2, w - 4, h - 4, view);
  c.rect(x + w / 2 - 1, y + 2, 2, h - 4, [250, 250, 250]); c.rect(x + 2, y + h / 2, w - 4, 2, [250, 250, 250]);
};
const pine = (c, x, y, leaf = [40, 120, 70], snow = false) => {
  c.rect(x - 1, y - 2, 3, 6, [100, 70, 44]);
  for (let i = 0; i < 4; i++) {
    const wd = 3 + i * 2; const yy = y - 3 - (3 - i) * 4;
    for (let k = 0; k < 5; k++) c.rect(x - wd + k / 2, yy + k, wd * 2 + 1 - k, 1, leaf);
    if (snow) c.rect(x - 1, yy, 3, 2, [250, 250, 255]);
  }
};
const stars = (c, seed, n = 30, limit = 40) => {
  const r = rng(seed);
  for (let i = 0; i < n; i++) c.set(Math.floor(r() * W), Math.floor(r() * limit), r() < 0.3 ? [255, 255, 255] : [190, 196, 230]);
};

// ---------- MORE FEED ----------
scenes.feed_bakery = () => {
  const c = new Canvas(); room(c, [255, 226, 200], [190, 130, 90], [250, 212, 184], 3);
  // awning
  for (let x = 0; x < W; x += 6) c.rect(x, 0, 6, 8, (x / 6) % 2 ? [250, 250, 250] : [230, 90, 100]);
  windowFrame(c, 8, 16, 26, 22, [255, 236, 190]);
  // shelf with bread
  c.rect(80, 22, 34, 2, [150, 100, 60]); c.rect(80, 36, 34, 2, [150, 100, 60]);
  for (let i = 0; i < 4; i++) { c.disc(85 + i * 8, 19, 3, [226, 170, 90]); c.disc(85 + i * 8, 33, 3, i % 2 ? [240, 200, 120] : [210, 150, 80]); }
  // counter with cake
  c.rect(0, GROUND + 4, 30, 10, [250, 244, 236]); c.rect(90, GROUND + 4, 30, 10, [250, 244, 236]);
  c.rect(8, GROUND, 14, 4, [250, 220, 230]); c.rect(8, GROUND - 3, 14, 3, [250, 250, 250]); c.disc(15, GROUND - 4, 2, [220, 50, 60]);
  c.disc(104, GROUND + 1, 4, [226, 170, 90]); c.disc(98, GROUND + 2, 3, [240, 200, 120]);
  return c;
};

scenes.feed_nightmarket = () => {
  const c = new Canvas(); c.gradient(0, GROUND, [20, 22, 56], [70, 50, 100]); stars(c, 5, 24, 20);
  c.rect(0, GROUND, W, H - GROUND, [86, 76, 100]);
  const r = rng(6);
  for (let i = 0; i < 40; i++) c.set(Math.floor(r() * W), GROUND + 2 + Math.floor(r() * 24), [110, 100, 126]);
  // string lights
  for (let x = 0; x < W; x += 6) { const y = 6 + Math.round(Math.sin(x * 0.25) * 2); c.set(x, y, [60, 50, 70]); c.disc(x + 2, y + 2, 1.4, [[255, 214, 90], [255, 120, 120], [130, 220, 255]][(x / 6) % 3]); }
  // stalls
  for (const [x, col] of [[4, [230, 70, 90]], [88, [250, 170, 50]]]) {
    c.rect(x, 22, 28, 30, [60, 44, 52]);
    for (let i = 0; i < 14; i++) c.rect(x + i * 2, 18, 2, 8, i % 2 ? [250, 250, 250] : col);
    c.rect(x + 2, 36, 24, 4, [140, 100, 70]); c.rect(x + 2, 40, 24, 12, [90, 64, 50]);
    for (let i = 0; i < 4; i++) c.disc(x + 6 + i * 6, 34, 2, [255, 230, 150]);
  }
  c.rect(14, 28, 4, 6, [255, 200, 90]);
  return c;
};

scenes.feed_campfire = () => {
  const c = new Canvas(); c.gradient(0, GROUND, [18, 20, 50], [60, 44, 92]); stars(c, 7, 34, 36);
  c.disc(20, 14, 5, [240, 238, 210]); c.disc(22.5, 12.5, 4.4, [34, 38, 80]);
  for (let x = 0; x < W; x++) c.rect(x, Math.round(40 + 3 * Math.sin(x * 0.09)), 1, GROUND - 40, [30, 44, 66]);
  pine(c, 10, GROUND, [24, 80, 60]); pine(c, 108, GROUND, [24, 80, 60]); pine(c, 96, GROUND - 2, [30, 92, 66]);
  c.rect(0, GROUND, W, H - GROUND, [58, 80, 60]);
  // fire + logs + marshmallow sticks
  for (const [dx, dy, rr, col] of [[0, 0, 5, [230, 90, 40]], [0, -3, 4, [250, 170, 50]], [0, -5, 2.4, [255, 236, 130]]]) c.disc(98 + dx, GROUND + 8 + dy, rr, col);
  c.rect(90, GROUND + 12, 16, 3, [110, 74, 44]);
  for (const [x, y] of [[96, GROUND + 4], [101, GROUND + 6]]) c.set(x, y, [255, 255, 255]);
  c.rect(14, GROUND + 8, 10, 3, [130, 90, 56]); c.rect(18, GROUND + 4, 10, 3, [150, 104, 64]);
  return c;
};

scenes.feed_strawberry = () => {
  const c = new Canvas(); sky(c, [130, 200, 245], [230, 244, 255]); cloud(c, 18, 12); cloud(c, 82, 16);
  hills(c, [130, 186, 120], 11); c.rect(0, GROUND, W, H - GROUND, [160, 110, 76]);
  const r = rng(12);
  for (const y of [GROUND + 3, GROUND + 11, GROUND + 19]) {
    c.rect(0, y, W, 4, [110, 76, 50]);
    for (let x = 3; x < W; x += 7) {
      if (x > 34 && x < 86 && y < GROUND + 12) continue;
      c.disc(x, y, 2.4, [60, 150, 70]); c.set(x - 1, y + 1, [230, 50, 70]); c.set(x + 1, y, [230, 50, 70]);
    }
  }
  // greenhouse tunnel + basket
  for (let i = 0; i < 30; i++) c.set(8 + Math.round(Math.sin(i / 29 * Math.PI) * -12) + 12, 40 + i * 0.4, [250, 250, 250]);
  c.rect(100, GROUND - 2, 12, 7, [186, 130, 70]); for (let i = 0; i < 4; i++) c.disc(102 + i * 3, GROUND - 3, 1.8, [230, 50, 70]);
  return c;
};

scenes.feed_icecream = () => {
  const c = new Canvas(); sky(c, [100, 190, 250], [220, 244, 255]); sun(c); cloud(c, 14, 12);
  hills(c, [120, 180, 130], 21); grass(c, [120, 200, 100], [160, 224, 120], 22); tree(c, 112, GROUND + 3); tree(c, 8, GROUND + 3);
  // cart
  c.rect(84, 34, 26, 4, [250, 250, 250]); for (let i = 0; i < 13; i++) c.rect(84 + i * 2, 30, 2, 5, i % 2 ? [250, 250, 250] : [250, 130, 170]);
  c.rect(86, 38, 22, 14, [120, 200, 240]); c.rect(86, 44, 22, 2, [250, 250, 250]); c.disc(90, GROUND + 3, 3, [60, 60, 70]); c.disc(104, GROUND + 3, 3, [60, 60, 70]);
  for (const [x, col] of [[90, [250, 160, 190]], [96, [250, 236, 160]], [102, [160, 220, 170]]]) { c.disc(x, 41, 2.5, col); c.set(x, 44, [226, 170, 90]); }
  // bench
  c.rect(10, GROUND + 4, 20, 2, [150, 100, 60]); c.rect(12, GROUND + 6, 2, 4, [110, 76, 44]); c.rect(26, GROUND + 6, 2, 4, [110, 76, 44]);
  flowers(c, 23, 10);
  return c;
};

scenes.feed_teahouse = () => {
  const c = new Canvas(); room(c, [244, 232, 200], [150, 110, 76], [226, 210, 172], 5);
  c.rect(0, 0, W, 6, [90, 60, 40]);
  // round window onto bamboo
  c.disc(22, 24, 14, [110, 80, 54]); c.disc(22, 24, 12, [170, 220, 170]);
  for (const x of [16, 22, 28]) { c.rect(x, 14, 2, 20, [90, 160, 90]); c.rect(x, 22, 2, 1, [60, 120, 60]); }
  // hanging scroll + lantern
  c.rect(88, 8, 14, 28, [250, 244, 230]); c.rect(88, 8, 14, 2, [150, 40, 50]); c.rect(88, 34, 14, 2, [150, 40, 50]); c.rect(93, 14, 4, 16, [60, 40, 30]);
  c.disc(70, 14, 4, [230, 70, 70]); c.rect(69, 6, 2, 4, [60, 40, 30]);
  // low table with teapot
  c.rect(84, GROUND + 3, 30, 3, [120, 80, 50]); c.rect(86, GROUND + 6, 3, 6, [90, 60, 40]); c.rect(109, GROUND + 6, 3, 6, [90, 60, 40]);
  c.disc(94, GROUND + 1, 3, [90, 150, 130]); c.rect(97, GROUND, 4, 1, [90, 150, 130]); c.disc(106, GROUND + 2, 2, [250, 250, 250]);
  return c;
};

// ---------- MORE PLAY ----------
scenes.play_snow = () => {
  const c = new Canvas(); sky(c, [150, 190, 230], [230, 240, 255]); cloud(c, 16, 12); cloud(c, 76, 8);
  for (let x = 0; x < W; x++) { const h = Math.round(12 + 10 * Math.abs(Math.sin(x * 0.05 + 2))); c.rect(x, GROUND - h - 4, 1, h, [190, 204, 226]); c.rect(x, GROUND - h - 4, 1, 3, [250, 250, 255]); }
  c.rect(0, GROUND - 4, W, H, [244, 248, 255]); c.rect(0, GROUND, W, 1, [214, 228, 248]);
  const r = rng(32);
  for (let i = 0; i < 50; i++) c.set(Math.floor(r() * W), GROUND + 1 + Math.floor(r() * 26), [210, 224, 245]);
  pine(c, 10, GROUND + 4, [40, 120, 80], true); pine(c, 22, GROUND + 1, [50, 130, 90], true);
  // snowman
  c.disc(100, GROUND + 6, 5, [252, 252, 255]); c.disc(100, GROUND, 4, [252, 252, 255]); c.disc(100, GROUND - 5, 3, [252, 252, 255]);
  c.set(99, GROUND - 6, [30, 30, 40]); c.set(101, GROUND - 6, [30, 30, 40]); c.rect(100, GROUND - 5, 3, 1, [250, 130, 40]);
  c.rect(97, GROUND - 9, 7, 1, [60, 60, 80]); c.rect(98, GROUND - 12, 5, 3, [60, 60, 80]);
  for (let i = 0; i < 40; i++) c.set(Math.floor(r() * W), Math.floor(r() * GROUND), [255, 255, 255]);
  return c;
};

scenes.play_forest = () => {
  const c = new Canvas(); c.gradient(0, GROUND, [150, 210, 190], [220, 244, 210]);
  for (const [x, rr] of [[14, 12], [34, 10], [90, 12], [108, 11]]) { c.rect(x - 2, 6, 4, GROUND, [96, 70, 46]); c.disc(x, 12, rr, [50, 130, 70]); c.disc(x - 3, 8, rr - 5, [70, 156, 86]); }
  hills(c, [60, 140, 80], 41, 44); grass(c, [96, 176, 92], [130, 204, 112], 42);
  // stream
  for (let y = GROUND + 6; y < H; y++) c.rect(Math.round(54 + (y - GROUND) * 0.6 + Math.sin(y) * 1), y, 14, 1, [110, 190, 230]);
  // rays + mushrooms
  for (let i = 0; i < 4; i++) c.line(60 + i * 8, 0, 40 + i * 8, GROUND, [240, 250, 200]);
  for (const x of [20, 100]) { c.rect(x, GROUND + 5, 2, 3, [240, 230, 210]); c.disc(x + 1, GROUND + 4, 3, [224, 64, 64]); c.set(x, GROUND + 3, [255, 255, 255]); }
  flowers(c, 43, 10);
  return c;
};

scenes.play_lake = () => {
  const c = new Canvas(); sky(c, [120, 190, 245], [250, 226, 190]); sun(c); cloud(c, 16, 10);
  for (let x = 0; x < W; x++) c.rect(x, Math.round(32 - 8 * Math.abs(Math.sin(x * 0.04 + 0.5))), 1, 22, [110, 150, 160]);
  c.rect(0, 34, W, H - 34, [90, 170, 220]);
  const r = rng(52);
  for (let i = 0; i < 40; i++) c.rect(Math.floor(r() * W), 36 + Math.floor(r() * 28), 4, 1, [180, 226, 250]);
  // boat
  c.rect(84, 40, 18, 3, [150, 100, 60]); c.rect(88, 43, 10, 2, [110, 76, 44]); c.rect(92, 28, 2, 12, [90, 60, 40]); for (let i = 0; i < 9; i++) c.rect(94, 29 + i, 9 - i, 1, [250, 250, 250]);
  // pier (the pet stands on it)
  c.rect(0, GROUND, W, 14, [186, 136, 84]);
  for (let x = 0; x < W; x += 10) c.rect(x, GROUND, 1, 14, [140, 96, 56]);
  c.rect(0, GROUND, W, 2, [210, 164, 110]);
  for (const x of [4, 50, 114]) c.rect(x, GROUND - 5, 2, 7, [110, 76, 44]);
  return c;
};

scenes.play_soccer = () => {
  const c = new Canvas(); sky(c); cloud(c, 14, 10); cloud(c, 84, 14);
  // stands
  c.rect(0, 28, W, 14, [150, 150, 170]); const r = rng(62);
  for (let x = 0; x < W; x += 3) c.rect(x, 30 + Math.floor(r() * 10), 2, 2, [[250, 90, 90], [90, 150, 250], [250, 210, 90], [250, 250, 250]][Math.floor(r() * 4)]);
  c.rect(0, 42, W, 10, [120, 120, 140]);
  for (let y = GROUND; y < H; y++) c.rect(0, y, W, 1, Math.floor((y - GROUND) / 4) % 2 ? [90, 170, 84] : [104, 184, 96]);
  c.rect(0, GROUND, W, 1, [250, 250, 250]); c.ring(60, GROUND + 12, 12, [250, 250, 250]);
  // goal + ball
  c.rect(4, GROUND - 12, 2, 14, [250, 250, 250]); c.rect(4, GROUND - 12, 18, 2, [250, 250, 250]); c.rect(20, GROUND - 12, 2, 14, [250, 250, 250]);
  for (let x = 6; x < 20; x += 3) c.rect(x, GROUND - 10, 1, 10, [210, 214, 226]);
  c.disc(98, GROUND + 8, 3, [250, 250, 250]); c.set(98, GROUND + 8, [40, 40, 50]); c.set(97, GROUND + 7, [40, 40, 50]);
  return c;
};

scenes.play_lantern = () => {
  const c = new Canvas(); c.gradient(0, GROUND, [30, 20, 70], [150, 60, 100]); stars(c, 8, 30, 28);
  c.rect(0, GROUND, W, H - GROUND, [70, 60, 90]);
  const r = rng(72); const cols = [[250, 90, 90], [255, 200, 80], [255, 140, 70], [250, 120, 170]];
  for (let i = 0; i < 12; i++) {
    const x = 6 + (i % 6) * 20 + r() * 6; const y = 6 + Math.floor(i / 6) * 16 + r() * 6;
    c.disc(x, y, 4, cols[i % 4]); c.disc(x - 1, y - 1, 2, mix(cols[i % 4], [255, 255, 255], 0.5)); c.rect(x - 1, y + 4, 2, 2, [90, 50, 40]);
  }
  for (let x = 0; x < W; x += 5) c.set(x, 30 + Math.round(Math.sin(x * 0.2) * 3), [250, 220, 140]);
  // paper-lantern stall
  c.rect(90, 40, 24, 12, [110, 50, 50]); c.rect(88, 38, 28, 3, [230, 70, 70]);
  for (let i = 0; i < 4; i++) c.disc(94 + i * 6, 46, 2.4, cols[i]);
  return c;
};

scenes.play_waterpark = () => {
  const c = new Canvas(); sky(c, [100, 190, 250], [200, 238, 255]); sun(c); cloud(c, 20, 12);
  c.rect(0, GROUND, W, H - GROUND, [244, 226, 170]);
  c.rect(24, GROUND + 8, 72, 14, [90, 190, 230]); c.rect(24, GROUND + 8, 72, 1, [190, 240, 255]); const r = rng(82);
  for (let i = 0; i < 12; i++) c.rect(26 + Math.floor(r() * 66), GROUND + 10 + Math.floor(r() * 10), 4, 1, [200, 244, 255]);
  // slide tower
  c.rect(92, 22, 4, 32, [230, 70, 90]); c.rect(88, 20, 12, 3, [250, 190, 60]);
  c.line(96, 24, 108, 50, [90, 170, 240]); c.line(97, 24, 109, 50, [60, 140, 220]); c.line(96, 25, 108, 51, [90, 170, 240]);
  c.rect(4, 36, 3, 18, [230, 70, 90]); c.disc(5, 34, 6, [250, 190, 60]); c.disc(5, 34, 4, [250, 90, 100]);   // beach umbrella
  c.disc(110, GROUND + 18, 3, [250, 90, 100]); c.disc(110, GROUND + 18, 1, [90, 190, 230]);   // float ring
  return c;
};

scenes.play_windmill = () => {
  const c = new Canvas(); sky(c, [120, 190, 245], [240, 240, 255]); cloud(c, 14, 10); cloud(c, 70, 14);
  hills(c, [140, 190, 120], 91, 44);
  const bands = [[230, 70, 90], [250, 190, 60], [250, 250, 250], [190, 110, 230]];
  for (let y = GROUND; y < H; y++) c.rect(0, y, W, 1, bands[Math.floor((y - GROUND) / 4) % 4].map(v => Math.round(v * 0.9)));
  const r = rng(92);
  for (let i = 0; i < 100; i++) c.set(Math.floor(r() * W), GROUND + 1 + Math.floor(r() * 26), [70, 150, 70]);
  // windmill
  c.rect(98, 24, 10, 28, [240, 230, 210]); for (let i = 0; i < 6; i++) c.rect(98 + i / 3, 24 - i, 10 - i * 0.6, 1, [200, 70, 70]);
  c.line(103, 28, 90, 18, [120, 80, 50]); c.line(103, 28, 116, 38, [120, 80, 50]); c.line(103, 28, 112, 16, [120, 80, 50]); c.line(103, 28, 94, 40, [120, 80, 50]);
  c.disc(103, 28, 2, [90, 60, 40]); c.rect(101, 44, 4, 8, [110, 70, 44]);
  return c;
};

scenes.play_balloons = () => {
  const c = new Canvas(); sky(c, [110, 180, 245], [255, 232, 200]); cloud(c, 8, 14); cloud(c, 96, 8);
  hills(c, [140, 190, 120], 141, 46); grass(c, [120, 200, 100], [160, 224, 120], 142);
  const cols = [[230, 70, 90], [250, 190, 60], [90, 170, 240], [110, 200, 110]];
  for (const [x, y, rr, k] of [[24, 20, 8, 0], [96, 14, 7, 1], [62, 8, 5, 2], [106, 34, 4, 3]]) {
    c.disc(x, y, rr, cols[k]); c.rect(x - rr, y - 1, rr * 2 + 1, 2, [250, 250, 250]);
    c.line(x - rr / 2, y + rr - 1, x - 2, y + rr + 4, [90, 60, 40]); c.line(x + rr / 2, y + rr - 1, x + 2, y + rr + 4, [90, 60, 40]);
    c.rect(x - 2, y + rr + 4, 5, 3, [150, 100, 60]);
  }
  tree(c, 8, GROUND + 3); tree(c, 112, GROUND + 3, [80, 160, 84]); flowers(c, 143, 14);
  return c;
};

// ---------- MORE HEAL ----------
scenes.heal_pharmacy = () => {
  const c = new Canvas(); room(c, [232, 246, 238], [200, 214, 206], [216, 236, 224], 2);
  c.rect(52, 6, 16, 16, [60, 170, 110]); c.rect(58, 8, 4, 12, [250, 250, 250]); c.rect(54, 12, 12, 4, [250, 250, 250]);
  for (const x of [4, 86]) { c.rect(x, 26, 30, 2, [140, 100, 64]); c.rect(x, 40, 30, 2, [140, 100, 64]); c.rect(x, 24, 1, 20, [140, 100, 64]); c.rect(x + 29, 24, 1, 20, [140, 100, 64]);
    for (let i = 0; i < 5; i++) { c.rect(x + 2 + i * 6, 20, 4, 6, [[230, 90, 90], [90, 160, 230], [250, 190, 60], [110, 190, 110], [190, 130, 230]][i]); c.rect(x + 2 + i * 6, 34, 4, 6, [[250, 190, 60], [110, 190, 110], [230, 90, 90], [190, 130, 230], [90, 160, 230]][i]); } }
  c.rect(0, GROUND + 4, 24, 10, [250, 250, 250]); c.rect(96, GROUND + 4, 24, 10, [250, 250, 250]);
  return c;
};

scenes.heal_greenhouse = () => {
  const c = new Canvas(); c.gradient(0, GROUND, [190, 236, 240], [236, 250, 244]);
  for (let x = 0; x < W; x += 12) { c.rect(x, 0, 1, GROUND, [250, 250, 250]); }
  for (let y = 8; y < GROUND; y += 12) c.rect(0, y, W, 1, [250, 250, 250]);
  c.rect(0, GROUND, W, H - GROUND, [176, 136, 96]); const r = rng(112);
  for (let i = 0; i < 60; i++) c.set(Math.floor(r() * W), GROUND + 1 + Math.floor(r() * 26), [140, 104, 70]);
  // pots with big leaves and flowers
  for (const [x, h] of [[8, 22], [22, 16], [96, 20], [110, 24]]) {
    c.rect(x - 3, GROUND - 2, 8, 6, [200, 110, 70]); c.rect(x, GROUND - 2 - h, 2, h, [60, 140, 70]);
    c.disc(x - 3, GROUND - h, 3, [70, 170, 90]); c.disc(x + 5, GROUND - h + 3, 3, [70, 170, 90]); c.disc(x + 1, GROUND - h - 3, 3, [250, 120, 170]);
  }
  c.rect(36, GROUND + 14, 48, 2, [140, 100, 60]);
  return c;
};

scenes.heal_bath = () => {
  const c = new Canvas(); room(c, [200, 232, 248], [226, 238, 244], [184, 218, 238], 4);
  for (let y = 4; y < GROUND; y += 8) for (let x = 0; x < W; x += 8) c.set(x, y, [230, 246, 252]);
  windowFrame(c, 8, 14, 22, 20, [255, 230, 200]);
  // tub with bubbles
  c.rect(30, GROUND + 2, 60, 14, [250, 250, 250]); c.rect(30, GROUND + 2, 60, 2, [190, 210, 224]); c.rect(32, GROUND + 4, 56, 8, [130, 210, 240]);
  for (const [x, y, rr] of [[40, GROUND + 3, 3], [50, GROUND + 1, 4], [70, GROUND + 2, 3.4], [80, GROUND + 3, 2.6], [58, GROUND - 2, 2]]) { c.disc(x, y, rr, [250, 250, 255]); c.set(x - 1, y - 1, [200, 230, 250]); }
  for (const [x, y] of [[20, 14], [60, 8], [96, 16], [104, 30]]) c.disc(x, y, 2, [250, 250, 255]);
  // duck
  c.disc(104, GROUND + 6, 3, [255, 220, 70]); c.disc(106, GROUND + 4, 2, [255, 220, 70]); c.set(108, GROUND + 4, [250, 140, 40]);
  return c;
};

scenes.heal_rainbowhill = () => {
  const c = new Canvas(); sky(c, [150, 200, 250], [255, 236, 230]); cloud(c, 10, 10); cloud(c, 88, 12);
  const cols = [[232, 70, 70], [245, 150, 60], [250, 220, 80], [100, 200, 100], [80, 150, 235], [150, 100, 220]];
  for (let y = 0; y < GROUND; y++) for (let x = 0; x < W; x++) { const band = Math.floor(44 - Math.hypot(x - 60, (y - 56) * 1.1)); if (band >= 0 && band < 6) c.set(x, y, cols[band]); }
  hills(c, [130, 200, 130], 121, 46); grass(c, [124, 204, 112], [160, 228, 132], 122);
  flowers(c, 123, 20); tree(c, 8, GROUND + 3, [90, 180, 100]); tree(c, 112, GROUND + 3, [90, 180, 100]);
  for (const [x, y] of [[26, 16], [96, 26], [74, 8]]) { c.set(x, y, [255, 255, 255]); c.set(x - 1, y, [255, 255, 200]); c.set(x + 1, y, [255, 255, 200]); c.set(x, y - 1, [255, 255, 200]); c.set(x, y + 1, [255, 255, 200]); }
  return c;
};

scenes.heal_nightroom = () => {
  const c = new Canvas(); room(c, [60, 70, 120], [96, 80, 110], [52, 62, 108], 6);
  windowFrame(c, 8, 10, 30, 28, [20, 24, 64]); stars(c, 130, 0, 0);
  const r = rng(131); for (let i = 0; i < 8; i++) c.set(11 + Math.floor(r() * 24), 13 + Math.floor(r() * 22), [255, 255, 220]);
  c.disc(30, 18, 3, [250, 246, 210]);
  // bed with blanket + bedside lamp glow
  c.rect(82, 36, 32, 6, [250, 250, 250]); c.rect(82, 42, 32, 9, [110, 140, 220]); c.rect(82, 51, 2, 6, [90, 70, 80]); c.rect(112, 51, 2, 6, [90, 70, 80]);
  c.rect(84, 32, 10, 5, [250, 250, 250]);
  c.disc(70, 36, 6, [120, 112, 130]); c.disc(70, 36, 4, [255, 226, 150]); c.rect(69, 41, 2, 10, [90, 70, 80]);
  for (const [x, y] of [[50, 10], [58, 22], [44, 28]]) c.disc(x, y, 1.2, [255, 240, 170]);
  return c;
};

scenes.heal_sunroom = () => {
  const c = new Canvas(); room(c, [255, 244, 214], [214, 176, 130], [250, 232, 190], 7);
  windowFrame(c, 6, 10, 40, 30, [180, 226, 255]); windowFrame(c, 74, 10, 40, 30, [180, 226, 255]);
  // sun rays across the floor
  for (let i = 0; i < 4; i++) { c.line(10 + i * 8, 40, 30 + i * 14, GROUND + 14, [255, 240, 170]); }
  c.disc(110, 6, 6, [255, 214, 90]);
  // armchair + plant + book stack
  c.rect(4, GROUND - 2, 20, 12, [200, 110, 100]); c.rect(4, GROUND - 8, 20, 8, [220, 130, 120]); c.rect(2, GROUND - 4, 4, 12, [180, 90, 84]); c.rect(22, GROUND - 4, 4, 12, [180, 90, 84]);
  c.rect(100, GROUND + 4, 8, 8, [200, 110, 70]); c.disc(102, GROUND - 2, 4, [70, 170, 90]); c.disc(107, GROUND, 3, [90, 190, 110]);
  c.rect(92, GROUND + 9, 8, 2, [90, 150, 220]); c.rect(93, GROUND + 7, 7, 2, [230, 120, 90]);
  return c;
};

for (const [name, draw] of Object.entries(scenes)) {
  await writeFile(join(out, `${name}.png`), await draw().png());
  console.log(`wrote ${name}.png`);
}
