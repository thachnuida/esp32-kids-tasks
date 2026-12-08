import { createHash } from 'node:crypto';
import sharp from 'sharp';

// Pixel-art scene behind each pet (main screen). Drawn at half resolution and scaled x2.
// It follows Vietnam time (sky, sun/moon, light) and adds seeded randomness: the weather
// changes per day, visitors (birds, butterflies, fireflies, shooting stars) per 10 minutes.
// Same inputs give the same picture, so the device can skip unchanged screens.

export const SCENE_SCALE = 2;
const W = 108;
const H = 62;
const HORIZON = 44;          // first ground row
const SCENE_WINDOW_MS = 10 * 60 * 1000;
const BORDER = [58, 38, 24];


function rng(seed) {
  let state = createHash('sha256').update(seed).digest().readUInt32BE(0);
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const mix = (a, b, t) => a.map((value, index) => Math.round(value + (b[index] - value) * t));
const shade = (color, factor) => color.map(value => Math.max(0, Math.min(255, Math.round(value * factor))));

// Art-pixel canvas. The full scene is W x H with ground from HORIZON down; the sky-only band
// (farm garden window) is any size, all sky and hills, with its horizon at the bottom row.
class Pixels {
  constructor(w = W, h = H, horizon = HORIZON) {
    this.w = w; this.h = h; this.horizon = horizon;
    this.data = new Uint8Array(w * h * 4);
  }

  set(x, y, color, alpha = 1) {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const index = (y * this.w + x) * 4;
    if (alpha < 1 && this.data[index + 3]) {
      const under = [this.data[index], this.data[index + 1], this.data[index + 2]];
      color = mix(under, color, alpha);
    }
    this.data.set([...color, 255], index);
  }

  get(x, y) {
    const index = (y * this.w + x) * 4;
    return [this.data[index], this.data[index + 1], this.data[index + 2]];
  }

  rect(x, y, w, h, color) {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.set(i, j, color);
  }

  disc(cx, cy, r, color) {
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
      for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) this.set(x, y, color);
      }
    }
  }
}

// Vietnam time of day decides the light. Colors are [top of sky, horizon].
const PHASES = [
  { name: 'night', from: 0, sky: [[14, 18, 46], [36, 42, 92]], light: 0.42 },
  { name: 'dawn', from: 300, sky: [[74, 86, 168], [250, 172, 140]], light: 0.75 },
  { name: 'day', from: 420, sky: [[84, 164, 238], [176, 224, 255]], light: 1 },
  { name: 'afternoon', from: 960, sky: [[104, 158, 228], [250, 212, 150]], light: 0.95 },
  { name: 'sunset', from: 1050, sky: [[92, 70, 152], [252, 132, 88]], light: 0.75 },
  { name: 'evening', from: 1140, sky: [[30, 34, 82], [86, 64, 124]], light: 0.55 },
  { name: 'night', from: 1260, sky: [[14, 18, 46], [36, 42, 92]], light: 0.42 },
];

// Rounded down to the 10-minute window so the picture (sun, light) only changes every 10 minutes.
function vietnamMinutes(now) {
  const local = new Date(Math.floor(now.getTime() / SCENE_WINDOW_MS) * SCENE_WINDOW_MS + 7 * 3600 * 1000);
  return { minutes: local.getUTCHours() * 60 + local.getUTCMinutes(), date: local.toISOString().slice(0, 10) };
}

/** Weather for a day, shared by both pets (they live in the same house). */
export function sceneWeather(date) {
  const roll = rng(`weather:${date}`)();
  return roll < 0.55 ? 'sunny' : roll < 0.8 ? 'cloudy' : roll < 0.93 ? 'rainy' : 'rainbow';
}

function drawSky(px, phase, weather, minutes, random) {
  const { w: W, horizon: HORIZON } = px;
  let [top, bottom] = phase.sky;
  if (weather === 'rainy') {
    top = mix(top, [96, 102, 116], 0.55);
    bottom = mix(bottom, [150, 156, 166], 0.55);
  } else if (weather === 'cloudy') {
    top = mix(top, [140, 150, 170], 0.2);
  }
  // Banded gradient; the last row of each band is checkered with the next one, pixel-art style.
  const bands = 6;
  const bandHeight = HORIZON / bands;
  for (let y = 0; y < HORIZON; y++) {
    const band = Math.min(bands - 1, Math.floor(y / bandHeight));
    const seam = band < bands - 1 && Math.floor((y + 1) / bandHeight) > band;
    for (let x = 0; x < W; x++) {
      const step = band + (seam && x % 2 === 0 ? 1 : 0);
      px.set(x, y, mix(top, bottom, step / (bands - 1)));
    }
  }
  const dark = phase.name === 'night' || phase.name === 'evening';
  if (dark && weather !== 'rainy') {
    for (let i = 0; i < 26; i++) {
      const x = Math.floor(random() * W);
      const y = Math.floor(random() * (HORIZON - 12));
      px.set(x, y, random() < 0.3 ? [255, 255, 255] : [190, 196, 230]);
    }
  }
  // Sun 06:00-18:30 and moon 18:30-06:00 travel along an arc.
  const sunUp = minutes >= 360 && minutes < 1110;
  const t = sunUp ? (minutes - 360) / 750 : ((minutes - 1110 + 1440) % 1440) / 690;
  const cx = 8 + t * (W - 16);
  // Arc from HORIZON - 14 (30 in the full scene) up by HORIZON - 22 (22), lower in a shorter sky.
  const cy = HORIZON - 14 - Math.sin(Math.PI * t) * Math.max(4, HORIZON - 22);
  if (weather !== 'rainy') {
    if (sunUp) {
      px.disc(cx, cy, 4.6, [255, 214, 90]);
      px.disc(cx - 0.6, cy - 0.6, 3, [255, 244, 170]);
    } else {
      px.disc(cx, cy, 4, [240, 238, 210]);
      px.disc(cx + 1.8, cy - 1.2, 3.4, mix(phase.sky[0], phase.sky[1], cy / HORIZON));   // crescent
    }
  }
}

function drawRainbow(px) {
  const { w: W, horizon: HORIZON } = px;
  const radius = 34 * (HORIZON + 2) / 46;
  const colors = [[232, 70, 70], [245, 150, 60], [250, 220, 80], [100, 200, 100], [80, 150, 235], [150, 100, 220]];
  for (let y = 0; y < HORIZON; y++) {
    for (let x = 0; x < W; x++) {
      const distance = Math.hypot(x - W / 2, (y - HORIZON - 2) * 1.15);
      const band = Math.floor(radius - distance);
      if (band >= 0 && band < colors.length) px.set(x, y, colors[band], 0.55);
    }
  }
}

function drawHills(px, light, theme, random) {
  const { w: W, horizon: HORIZON } = px;
  const far = shade(theme === 'savanna' ? [150, 140, 96] : [104, 156, 120], light);
  const near = shade(theme === 'savanna' ? [170, 152, 84] : [88, 170, 100], light);
  const phase = random() * 6;
  for (let x = 0; x < W; x++) {
    const farTop = Math.round(HORIZON - 9 + 3 * Math.sin(x * 0.08 + phase) + 1.5 * Math.sin(x * 0.21 + phase * 2));
    for (let y = farTop; y < HORIZON; y++) px.set(x, y, far);
    const nearTop = Math.round(HORIZON - 4 + 2 * Math.sin(x * 0.12 + phase * 3));
    for (let y = nearTop; y < HORIZON; y++) px.set(x, y, near);
  }
}

function drawClouds(px, phase, weather, window, random) {
  const { w: W, horizon: HORIZON } = px;
  const count = weather === 'rainy' ? 6 : weather === 'cloudy' ? 5 : 3;
  const color = weather === 'rainy' ? [128, 132, 146]
    : phase.name === 'night' || phase.name === 'evening' ? [70, 74, 110]
    : phase.name === 'sunset' || phase.name === 'dawn' ? [250, 196, 196] : [252, 252, 255];
  const shadow = shade(color, 0.86);
  for (let i = 0; i < count; i++) {
    const width = 10 + random() * 10;
    // Clouds drift one pixel to the right every 10 minutes and wrap around.
    const x = ((random() * (W + 30) + window) % (W + 30)) - 15;
    const y = 4 + random() * (HORIZON * 18 / 44);
    for (const [dx, dy, r] of [[0, 2, 3], [width * 0.35, 0, 4], [width * 0.7, 1.5, 3.2], [width, 2.5, 2.4]]) {
      px.disc(x + dx, y + dy + 0.8, r, shadow);
      px.disc(x + dx, y + dy, r, color);
    }
  }
}

function drawGround(px, light, theme, random) {
  const grass = shade(theme === 'savanna' ? [196, 178, 92] : [108, 190, 96], light);
  const edge = shade(theme === 'savanna' ? [222, 204, 120] : [146, 214, 120], light);
  const tuft = shade(theme === 'savanna' ? [150, 132, 64] : [70, 150, 72], light);
  px.rect(0, HORIZON, W, H - HORIZON, grass);
  for (let x = 0; x < W; x++) px.set(x, HORIZON, edge);
  for (let i = 0; i < 40; i++) {
    const x = Math.floor(random() * W);
    const y = HORIZON + 2 + Math.floor(random() * (H - HORIZON - 3));
    px.set(x, y, tuft);
    px.set(x + 1, y - 1, tuft);
  }
}

function drawMeadowProps(px, light, random) {
  const petals = [[250, 120, 160], [255, 220, 90], [250, 250, 250], [190, 130, 240]];
  for (let i = 0; i < 12; i++) {
    const x = Math.floor(random() * W);
    const y = HORIZON + 3 + Math.floor(random() * 13);
    px.set(x, y + 1, shade([60, 140, 60], light));
    px.set(x, y, shade(petals[Math.floor(random() * petals.length)], light));
  }
  // Bush on the left, mushroom on the right (the pet stands in the middle).
  const bush = shade([60, 140, 74], light);
  px.disc(7, HORIZON + 2, 5, bush);
  px.disc(12, HORIZON + 3, 4, bush);
  px.set(6, HORIZON - 1, shade([250, 120, 160], light));
  px.set(11, HORIZON + 1, shade([255, 220, 90], light));
  px.rect(96, HORIZON + 5, 2, 3, shade([240, 230, 210], light));
  px.disc(96.5, HORIZON + 4, 2.6, shade([224, 64, 64], light));
  px.set(95, HORIZON + 3, shade([255, 255, 255], light));
  px.set(98, HORIZON + 4, shade([255, 255, 255], light));
}

function drawSavannaProps(px, light, random) {
  // Acacia tree on the left: thin trunk, flat wide canopy.
  const trunk = shade([110, 74, 44], light);
  const leaves = shade([84, 120, 54], light);
  px.rect(10, 26, 2, HORIZON - 24, trunk);
  px.set(9, 30, trunk); px.set(8, 29, trunk); px.set(13, 29, trunk); px.set(14, 28, trunk);
  for (const [x, y, r] of [[5, 26, 4], [11, 24, 5], [17, 26, 4], [22, 27, 3]]) px.disc(x, y, r, leaves);
  for (let x = 1; x < 26; x++) px.set(x, 29, shade(leaves, 0.85));
  // Rocks on the right and tall grass tufts.
  const rock = shade([150, 140, 130], light);
  px.disc(95, HORIZON + 4, 3.4, rock);
  px.disc(100, HORIZON + 5, 2.4, shade(rock, 0.9));
  const tall = shade([170, 150, 70], light);
  for (let i = 0; i < 8; i++) {
    const x = Math.floor(random() * W);
    const y = HORIZON + 4 + Math.floor(random() * 12);
    px.set(x, y, tall); px.set(x, y - 1, tall); px.set(x - 1, y - 2, tall); px.set(x + 1, y - 2, tall);
  }
}

function drawVisitors(px, phase, weather, theme, random) {
  const { w: W, h: H, horizon: HORIZON } = px;
  const daylight = ['dawn', 'day', 'afternoon', 'sunset'].includes(phase.name);
  if (daylight && weather !== 'rainy' && random() < 0.6) {          // birds
    const birds = 2 + Math.floor(random() * 3);
    const bx = 30 + random() * 50;
    const by = 6 + random() * (HORIZON * 12 / 44);
    for (let i = 0; i < birds; i++) {
      const x = bx + i * 4 + random() * 2;
      const y = by + (i % 2) * 2;
      for (const [dx, dy] of [[0, 0], [1, 1], [2, 0], [3, -1], [-1, -1]]) px.set(x + dx, y + dy, [52, 48, 64]);
    }
  }
  if (daylight && weather !== 'rainy' && theme === 'meadow' && random() < 0.6) {   // butterflies
    for (let i = 0; i < 2; i++) {
      const x = random() < 0.5 ? 4 + random() * 18 : W - 22 + random() * 18;
      const y = HORIZON - 8 + random() * 8;
      const wing = [[250, 160, 60], [120, 190, 250], [250, 120, 200]][Math.floor(random() * 3)];
      px.set(x - 1, y, wing); px.set(x + 1, y, wing); px.set(x, y, [60, 40, 40]);
      px.set(x - 1, y - 1, wing); px.set(x + 1, y - 1, wing);
    }
  }
  if ((phase.name === 'evening' || phase.name === 'night') && weather !== 'rainy' && random() < 0.75) {
    for (let i = 0; i < 7; i++) {                                    // fireflies
      px.set(random() * W, HORIZON - 6 + random() * 14, [230, 255, 120]);
    }
  }
  if (phase.name === 'night' && weather !== 'rainy' && random() < 0.3) {   // shooting star
    const x = 20 + random() * (W - 48);
    const y = 4 + random() * 10;
    for (let i = 0; i < 7; i++) px.set(x - i, y + i * 0.5, [255, 255, 255], 1 - i / 8);
  }
  if (weather === 'rainy') {
    for (let i = 0; i < 46; i++) {
      const x = random() * W;
      const y = random() * (H - 4);
      px.set(x, y, [190, 210, 240], 0.75);
      px.set(x - 1, y + 1, [170, 190, 230], 0.6);
    }
  }
}

function drawFrame(px) {
  for (let x = 0; x < W; x++) { px.set(x, 0, BORDER); px.set(x, H - 1, BORDER); }
  for (let y = 0; y < H; y++) { px.set(0, y, BORDER); px.set(W - 1, y, BORDER); }
  for (const [x, y] of [[0, 0], [W - 1, 0], [0, H - 1], [W - 1, H - 1]]) {
    px.data[(y * W + x) * 4 + 3] = 0;   // rounded corners
  }
}

/**
 * Scene PNG (W*2 x H*2) for a screen half. `slot` 0 is a flower meadow (Cortis),
 * 1 a savanna with an acacia tree (leopard).
 * `skyOnly: true` draws just the sky band (sky, clouds, hills, visitors; no ground, props or frame)
 * at exactly `width` x `height` screen pixels (default 216 x 54), for the farm garden window. The
 * art is drawn at that size (half resolution, scaled x2), never stretched.
 */
export async function renderScene(slot, now = new Date(),
  { weather: forcedWeather, skyOnly = false, width = W * SCENE_SCALE, height = 54 } = {}) {
  const { minutes, date } = vietnamMinutes(now);
  const phase = [...PHASES].reverse().find(item => minutes >= item.from);
  const weather = forcedWeather ?? sceneWeather(date);
  const window = Math.floor(now.getTime() / SCENE_WINDOW_MS);
  const theme = slot === 1 ? 'savanna' : 'meadow';
  const light = weather === 'rainy' ? phase.light * 0.85 : phase.light;
  const artW = skyOnly ? Math.ceil(width / SCENE_SCALE) : W;
  const artH = skyOnly ? Math.ceil(height / SCENE_SCALE) : H;
  const px = skyOnly ? new Pixels(artW, artH, artH) : new Pixels();
  // Layout (stars, hills, clouds, props) stays fixed for the day; visitors change every 10 minutes.
  const daily = rng(`scene:${date}:${slot}`);
  drawSky(px, phase, weather, minutes, daily);
  if (weather === 'rainbow' && ['day', 'afternoon'].includes(phase.name)) drawRainbow(px);
  drawHills(px, light, theme, daily);
  drawClouds(px, phase, weather, window % (artW + 30), daily);
  if (!skyOnly) {
    drawGround(px, light, theme, daily);
    if (theme === 'savanna') drawSavannaProps(px, light, daily);
    else drawMeadowProps(px, light, daily);
  }
  drawVisitors(px, phase, weather, theme, rng(`visitors:${window}:${slot}`));
  if (!skyOnly) drawFrame(px);
  const image = sharp(Buffer.from(px.data), { raw: { width: artW, height: artH, channels: 4 } })
    .resize(artW * SCENE_SCALE, artH * SCENE_SCALE, { kernel: 'nearest' });
  if (!skyOnly || (width === artW * SCENE_SCALE && height === artH * SCENE_SCALE)) return image.png().toBuffer();
  return sharp(await image.png().toBuffer()).extract({ left: 0, top: 0, width, height }).png().toBuffer();
}
