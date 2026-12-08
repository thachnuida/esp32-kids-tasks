import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile, rename, unlink, readdir } from 'node:fs/promises';
import { existsSync, lstatSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { renderScene } from './scene.js';
import { FONT_SIZE, FONT_SIZE_SMALL, gameText, loadFonts, textBaseline } from './fonts.js';
import { localDate, weekday } from './time.js';
import { addDays } from './farm.js';

// Register the game font before any SVG text is rendered in this process (see fonts.js).
await loadFonts();

const serverDirectory = fileURLToPath(new URL('../', import.meta.url));
const renderDirectory = join(serverDirectory, 'static', 'renders');
export const RENDER_RETENTION_MS = 24 * 60 * 60 * 1000;
const width = 480;
const height = 320;

export async function cleanupRenderedImages(directory = renderDirectory, now = Date.now()) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return 0;
    throw error;
  }
  let deleted = 0;
  for (const entry of entries) {
    if (!entry.isFile() || !/^screen_[a-f0-9]{20}\.jpg$/.test(entry.name)) continue;
    const path = join(directory, entry.name);
    // Keep the age check and deletion together so a render cannot refresh the file between them.
    const stats = lstatSync(path);
    if (stats.isFile() && now - stats.mtimeMs >= RENDER_RETENTION_MS) {
      unlinkSync(path);
      deleted++;
    }
  }
  return deleted;
}


export const JPEG_QUALITY = 80;
// The firmware's JPEG buffer is 48 KB; busy scenes drop quality until the screen fits.
export const JPEG_MAX_BYTES = 47 * 1024;
const FALLBACK_QUALITIES = [JPEG_QUALITY, 74, 68, 60, 50];

// ---------- Farm main screen (spec §6) ----------
// Composition follows the approved mock (static/assets/farm/gen_farm.mjs, preview_main.png):
// opaque gutter, top bar, per garden the scene.js sky under the garden frame, the "Lời tuần" pill,
// three plots (soil, plant sprite, plot frame with label plates), the button bar, then one SVG
// layer with all text. Garden g sits at x 2 / 244, y 24 (234x294).
const farmAsset = name => join(serverDirectory, 'static', 'assets', 'farm', `${name}.png`);
const GUTTER = { r: 43, g: 29, b: 18 };
const BROWN = '#5a3a1a';
const WATER_TEXT = '#a8dcff';
const GARDEN_Y = 24;
const PLOT_Y = 92;
const PLOT_W = 70;
const PLOT_H = 180;
const PLATE_TEXT_MAX = 66;          // text that fits a plot label plate
const SKY = { dx: 6, dy: 6, width: 222, height: 54 };
const NOTICE_REFRESH_MS = 4000;
const gardenX = slot => (slot ? 244 : 2);
const plotX = (slot, plot) => gardenX(slot) + 8 + plot * 74;
const buttonX = (slot, button) => gardenX(slot) + 8 + button * 74;
const BUTTONS = [
  { label: 'HẠT', id: 'SEEDS', icon: 'icon_seed', api: id => `/api/v1/screen/seeds?child=${id}` },
  { label: 'GIÁ', id: 'PRICES', icon: 'icon_price', api: id => `/api/v1/screen/prices?child=${id}` },
  { label: 'VIỆC', id: 'TASKS', icon: 'icon_tasks', api: id => `/api/v1/screen/tasks?child=${id}` },
];
// Short plate names for crops whose full name does not fit ("Rau cải 1/2" is too wide).
const CROP_SHORT_NAMES = { cai: 'Cải', carot: 'Cà rốt', bi: 'Bí' };
const DAYS_OF_WEEK = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];

const textWidths = new Map();
/** Width in pixels of one line of game text (trimmed render), cached per text and size. */
async function textWidth(text, size = FONT_SIZE) {
  const key = `${size}|${text}`;
  if (!textWidths.has(key)) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="60"><rect width="480" height="60" fill="#fff"/>`
      + `${gameText(10, 40, text, { size, fill: '#000', anchor: 'start' })}</svg>`;
    textWidths.set(key, sharp(Buffer.from(svg)).trim({ background: '#fff' }).toBuffer({ resolveWithObject: true })
      .then(({ info }) => info.width));
  }
  return textWidths.get(key);
}

let icons12;
/** 12px inline icons (the 24px icons halved with nearest neighbour). */
function smallIcons() {
  icons12 ??= Promise.all(['icon_star', 'icon_drop'].map(name =>
    sharp(farmAsset(name)).resize(12, 12, { kernel: 'nearest' }).png().toBuffer()))
    .then(([star, drop]) => ({ star, drop }));
  return icons12;
}

function formatScreenDate(selectedDate) {
  const day = String(selectedDate).slice(0, 10);
  const [year, month, date] = day.split('-');
  return `${DAYS_OF_WEEK[weekday(day)]}, ${date}/${month}/${year}`;
}

/** Labels, sprites and tap target of one plot, from its store.farm plot view. */
function plotLook(plot, childId, slot) {
  const crop = plot.crop;
  const tap = action => ({ api: '/api/v1/action/farm', method: 'POST', body: { child: childId, slot, action } });
  const water = { text: `Tưới -${plot.water_cost}`, star: true };
  switch (plot.state) {
    case 'ripe':
      return { soil: 'wet', sprite: `crop_${crop}_ripe`, top: 'Chín!', bottom: { text: `Bán ${plot.sell}`, star: true },
        hotspot: tap('sell') };
    case 'dead':
      return { soil: 'dry', sprite: 'dead', top: 'Chết', bottom: { text: 'Dọn ô' }, hotspot: tap('clear') };
    case 'growing': {
      const sprite = plot.wilted ? `crop_${crop}_wilted` : plot.stage === 'seed' ? 'seed' : `crop_${crop}_${plot.stage}`;
      return { soil: plot.wateredToday ? 'wet' : 'dry', sprite, top: plot.wilted ? 'Héo!' : null,
        bottom: plot.wateredToday ? { text: 'Đã tưới', drop: true } : water, hotspot: tap('water') };
    }
    default:
      return { soil: 'dry', sprite: null, top: 'Trống', bottom: { text: 'Gieo hạt' },
        hotspot: { api: `/api/v1/screen/seeds?child=${childId}&slot=${slot}`, method: 'GET' } };
  }
}

async function growingLabel(plot) {
  const progress = `${plot.watered}/${plot.days}`;
  const full = `${plot.crop_name ?? CROP_SHORT_NAMES[plot.crop] ?? plot.crop} ${progress}`;
  if (await textWidth(full, FONT_SIZE_SMALL) <= PLATE_TEXT_MAX) return full;
  const short = CROP_SHORT_NAMES[plot.crop] ?? String(plot.crop_name ?? plot.crop).split(' ')[0];
  return `${short} ${progress}`;
}

const INLINE_ICONS = { '⭐': 'star', '💧': 'drop' };
const SPACE_WIDTH = 4;

/**
 * One centred line of text where ⭐ and 💧 are drawn as the 12px pixel icons (the font has no such
 * glyphs and the fallback emoji clash with the pixel art). Returns { texts, layers }.
 */
async function iconLine(centerX, baseline, line, { size = FONT_SIZE, fill = BROWN } = {}) {
  const icons = await smallIcons();
  const parts = String(line).split(/(⭐|💧)/u).filter(Boolean);
  const pieces = await Promise.all(parts.map(async part => {
    if (INLINE_ICONS[part]) return { icon: icons[INLINE_ICONS[part]], width: 14 };
    const trimmed = part.trim();
    // textWidth trims the render, so spaces at the edges of a piece are added back by hand.
    const lead = part !== part.trimStart() ? SPACE_WIDTH : 0;
    const trail = part !== part.trimEnd() ? SPACE_WIDTH : 0;
    return { text: trimmed, lead, width: lead + (trimmed ? await textWidth(trimmed, size) : 0) + trail };
  }));
  let x = Math.round(centerX - pieces.reduce((sum, piece) => sum + piece.width, 0) / 2);
  const texts = [];
  const layers = [];
  for (const piece of pieces) {
    if (piece.icon) layers.push({ input: piece.icon, left: x + 1, top: Math.round(baseline - size * 0.36 - 6) });
    else if (piece.text) texts.push(gameText(x + piece.lead, baseline, piece.text, { size, fill, anchor: 'start' }));
    x += piece.width;
  }
  return { texts, layers };
}

/** Notice lines: one line if it fits the box, otherwise split into two balanced lines. */
async function noticeLines(text) {
  if (await textWidth(text) <= 196) return [text];
  const words = text.split(' ');
  let best = [text];
  let bestWidth = Infinity;
  for (let cut = 1; cut < words.length; cut++) {
    const lines = [words.slice(0, cut).join(' '), words.slice(cut).join(' ')];
    const widest = Math.max(...await Promise.all(lines.map(line => textWidth(line))));
    if (widest < bestWidth) { best = lines; bestWidth = widest; }
  }
  return best;
}

/**
 * Builds the main screen: image layers (sharp composite inputs, before the text), the SVG text
 * overlay and the hotspots. Children beyond two are not shown.
 */
async function mainScreenPlan(children, selectedDate, { now = new Date(), notice } = {}) {
  await loadFonts();
  const { star, drop } = await smallIcons();
  const visible = children.slice(0, 2);
  const layers = [{ input: farmAsset('topbar'), left: 0, top: 0 }];
  const texts = [gameText(240, textBaseline(2, 20), formatScreenDate(selectedDate), { outline: true })];
  const hotspots = [];
  const skies = await Promise.all([0, 1].map(slot =>
    renderScene(slot, now, { skyOnly: true, width: SKY.width, height: SKY.height })));
  for (const slot of [0, 1]) {
    const gx = gardenX(slot);
    layers.push({ input: skies[slot], left: gx + SKY.dx, top: GARDEN_Y + SKY.dy },
      { input: farmAsset('garden_frame'), left: gx, top: GARDEN_Y });
    const child = visible[slot];
    if (!child) continue;
    const farm = child.farm ?? {};
    // Top bar: star balance at the outer edge, name next to it.
    texts.push(gameText(slot ? 457 : 31, textBaseline(2, 20), String(child.balance ?? 0), { outline: true }),
      gameText(slot ? 390 : 90, textBaseline(2, 20), String(child.name), { outline: true }));
    layers.push({ input: star, left: slot ? 432 : 6, top: 6 });
    // "Lời tuần +x/cap ⭐" pill centred on the sky.
    const pill = `Lời tuần +${farm.week_profit ?? 0}/${farm.cap ?? 0}`;
    const pillWidth = await textWidth(pill, FONT_SIZE - 1);
    const pillX = gx + 117 - Math.round((pillWidth + 14) / 2);
    layers.push({ input: farmAsset('pill'), left: gx + 47, top: GARDEN_Y + 6 },
      { input: star, left: pillX + pillWidth + 2, top: GARDEN_Y + 11 });
    texts.push(gameText(pillX, textBaseline(GARDEN_Y + 6, 22, FONT_SIZE - 1), pill,
      { size: FONT_SIZE - 1, fill: BROWN, anchor: 'start' }));
    for (let plotSlot = 0; plotSlot < 3; plotSlot++) {
      const plot = farm.plots?.[plotSlot] ?? { state: 'empty' };
      const look = plotLook(plot, child.id, plotSlot);
      const px = plotX(slot, plotSlot);
      layers.push({ input: farmAsset(`soil_${look.soil}`), left: px, top: PLOT_Y });
      if (look.sprite) layers.push({ input: farmAsset(look.sprite), left: px + 3, top: PLOT_Y + 70 });
      layers.push({ input: farmAsset('plot_frame'), left: px, top: PLOT_Y });
      const top = look.top ?? await growingLabel(plot);
      texts.push(gameText(px + 35, textBaseline(PLOT_Y, 22, FONT_SIZE_SMALL), top, { size: FONT_SIZE_SMALL, outline: true }));
      const { text, star: withStar, drop: withDrop } = look.bottom;
      const width = await textWidth(text, FONT_SIZE_SMALL);
      const bx = px + 35 - Math.round((width + (withStar || withDrop ? 14 : 0)) / 2);
      const baseline = textBaseline(PLOT_Y + 158, 22, FONT_SIZE_SMALL);
      if (withDrop) {
        layers.push({ input: drop, left: bx, top: PLOT_Y + 163 });
        texts.push(gameText(bx + 14, baseline, text, { size: FONT_SIZE_SMALL, fill: WATER_TEXT, anchor: 'start', outline: true }));
      } else {
        texts.push(gameText(bx, baseline, text, { size: FONT_SIZE_SMALL, anchor: 'start', outline: true }));
        if (withStar) layers.push({ input: star, left: bx + width + 2, top: PLOT_Y + 163 });
      }
      hotspots.push({ id: `PLOT_${child.id}_${plotSlot}`, x1: px, y1: PLOT_Y, x2: px + PLOT_W, y2: PLOT_Y + PLOT_H,
        ...look.hotspot });
    }
    layers.push({ input: farmAsset('button_bar'), left: gx + 6, top: GARDEN_Y + 250 });
    BUTTONS.forEach((button, index) => {
      const bx = buttonX(slot, index);
      layers.push({ input: farmAsset(button.icon), left: bx + 4, top: GARDEN_Y + 254 });
      texts.push(gameText(bx + 48, textBaseline(GARDEN_Y + 251, 32), button.label, { fill: BROWN }));
      hotspots.push({ id: `BTN_${button.id}_${child.id}`, x1: bx, y1: 276, x2: bx + 70, y2: 318,
        api: button.api(child.id), method: 'GET' });
    });
    if (notice && notice.childId === child.id && notice.text) {
      const top = 154;
      layers.push({ input: farmAsset('notice_box'), left: gx + 9, top });
      const lines = await noticeLines(String(notice.text));
      for (const [index, line] of lines.entries()) {
        const drawn = await iconLine(gx + 117,
          textBaseline(top + (lines.length === 1 ? 0 : 6 + index * 22), lines.length === 1 ? 56 : 22), line);
        texts.push(...drawn.texts);
        layers.push(...drawn.layers);
      }
    }
  }
  if (!visible.length) texts.push(gameText(240, 170, 'Chưa có hồ sơ trẻ', { outline: true }));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${texts.join('')}</svg>`;
  return { layers, svg, hotspots };
}

/** The main screen's text overlay (SVG), for tests. */
export async function mainScreenSvg(children, selectedDate, options = {}) {
  return (await mainScreenPlan(children, selectedDate, options)).svg;
}

/**
 * Farm main screen for up to two children. Each child carries `farm` (store.farm) and `balance`.
 * @param {object} [options]
 * @param {Date} [options.now] Clock for the sky (time of day, weather, visitors).
 * @param {{childId: number, text: string}} [options.notice] Short message drawn over that child's
 *   garden; the device refreshes after 4 s to clear it.
 */
export async function renderMainScreen(children, selectedDate, { now = new Date(), notice } = {}) {
  const { layers, svg, hotspots } = await mainScreenPlan(children, selectedDate, { now, notice });
  const screen = await sharp({ create: { width, height, channels: 3, background: GUTTER } })
    .composite([...layers, { input: Buffer.from(svg), left: 0, top: 0 }]).png().toBuffer();
  const image = await saveJpeg(await jpegWithin(JPEG_MAX_BYTES, quality => sharp(screen).jpeg({ quality })));
  const noticeShown = Boolean(notice?.text) && children.slice(0, 2).some(child => child.id === notice.childId);
  return { image, hotspots, screen_url: '/api/v1/screen/main',
    ...(noticeShown ? { refresh_after_ms: NOTICE_REFRESH_MS } : {}) };
}

// ---------- Panel screens: seeds, prices, tasks (spec §6) ----------
// Backgrounds from gen_farm.mjs. panel_bg: plaques (y 10-44) x 12-112 (balance), 136-344 (title),
// green back button 364-468; cream panel x 8-472, y 50-312. tasks_bg: plaques x 12-68 (name),
// 72-130 (prev), 136-346 (date), 348-406 (next), 412-464 (home); dark panel x 8-472, y 50-312.
const PLAQUE = { top: 10, height: 34 };
const PANEL_BACK = { id: 'BTN_BACK_HOME', x1: 364, y1: 6, x2: 472, y2: 48, api: '/api/v1/screen/main', method: 'GET' };
const LOSS_TEXT = '#b03a2e';
const PROFIT_TEXT = '#2f7a2a';

/** Shortens text with "…" until it is at most maxWidth pixels wide. */
async function fitText(text, maxWidth, size = FONT_SIZE) {
  let value = String(text);
  if (await textWidth(value, size) <= maxWidth) return value;
  let characters = [...value];
  while (characters.length > 1) {
    characters = characters.slice(0, -1);
    value = `${characters.join('').trimEnd()}…`;
    if (await textWidth(value, size) <= maxWidth) return value;
  }
  return value;
}

/**
 * Text followed by a 12px star icon, as one unit placed by `anchor` (start | middle | end) at x.
 * Returns { text, layer } for the SVG text and the sharp composite input of the star.
 */
async function starText(x, baseline, text, { size = FONT_SIZE, fill = BROWN, anchor = 'middle', outline = false } = {}) {
  const { star } = await smallIcons();
  const total = await textWidth(text, size) + 14;
  const left = Math.round(anchor === 'start' ? x : anchor === 'end' ? x - total : x - total / 2);
  return {
    text: gameText(left, baseline, text, { size, fill, anchor: 'start', outline }),
    layer: { input: star, left: left + total - 12, top: Math.round(baseline - size * 0.36 - 6) },
  };
}

/** Balance plaque (left) and title plaque shared by the seeds and prices screens. */
async function panelHeader(child, title) {
  const balance = await starText(62, textBaseline(PLAQUE.top, PLAQUE.height), String(child.balance ?? 0),
    { fill: '#fff8e6', outline: true });
  return {
    layers: [balance.layer],
    texts: [balance.text,
      gameText(240, textBaseline(PLAQUE.top, PLAQUE.height), await fitText(title, 196), { outline: true }),
      gameText(428, textBaseline(PLAQUE.top, PLAQUE.height), 'Về', { outline: true })],
  };
}

async function renderPanel(background, layers, texts) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${texts.join('')}</svg>`;
  const screen = await sharp(farmAsset(background))
    .composite([...layers, { input: Buffer.from(svg), left: 0, top: 0 }]).png().toBuffer();
  return saveJpeg(await jpegWithin(JPEG_MAX_BYTES, quality => sharp(screen).jpeg({ quality })));
}

const SEED_CARD = { width: 144, height: 200, top: 82, x: index => 16 + index * 152 };

/**
 * Seed picker: three seed cards (icon, name, seed price, days, sell price) and a back button.
 * Tapping a card plants that crop into `slot`, or into the first empty plot when slot is undefined.
 * @param {{id:number,name:string,balance:number}} child
 * @param {object} farm store.farm(child.id)
 */
export async function renderSeedsScreen(child, farm, slot) {
  await loadFonts();
  const header = await panelHeader(child, slot === undefined ? 'Chọn hạt giống' : `Chọn hạt cho ô ${slot + 1}`);
  const layers = [...header.layers];
  const texts = [...header.texts];
  const hotspots = [];
  const crops = (farm.crops ?? []).slice(0, 3);
  for (const [index, crop] of crops.entries()) {
    const x = SEED_CARD.x(index);
    const y = SEED_CARD.top;
    const center = x + SEED_CARD.width / 2;
    layers.push({ input: farmAsset('card_seed'), left: x, top: y });
    if (existsSync(farmAsset(`crop_${crop.key}_icon`))) {
      layers.push({ input: farmAsset(`crop_${crop.key}_icon`), left: center - 32, top: y + 22 });
    }
    texts.push(gameText(center, y + 116, await fitText(crop.name, 128), { fill: BROWN }));
    const seed = await starText(center, y + 140, `Hạt ${crop.seed}`,
      { fill: (child.balance ?? 0) < crop.seed ? LOSS_TEXT : BROWN });
    const sell = await starText(center, y + 186, `Bán ${crop.sell}`, { fill: PROFIT_TEXT });
    layers.push(seed.layer, sell.layer);
    texts.push(seed.text, gameText(center, y + 163, `${crop.days} ngày`, { fill: BROWN }), sell.text);
    hotspots.push({ id: `SEED_${crop.key}`, x1: x, y1: y, x2: x + SEED_CARD.width, y2: y + SEED_CARD.height,
      api: '/api/v1/action/farm', method: 'POST',
      body: { child: child.id, ...(slot === undefined ? {} : { slot }), action: 'plant', crop: crop.key } });
  }
  hotspots.push({ ...PANEL_BACK });
  return { image: await renderPanel('panel_bg', layers, texts), hotspots,
    screen_url: `/api/v1/screen/seeds?child=${child.id}${slot === undefined ? '' : `&slot=${slot}`}` };
}

// Prices table columns (centre x); the crop column is icon + name from x 18.
const PRICE_COLUMNS = [
  { key: 'seed', label: 'Hạt', x: 168 }, { key: 'days', label: 'Ngày', x: 218, plain: true },
  { key: 'water', label: 'Tưới', x: 270 }, { key: 'cost', label: 'Vốn', x: 324 },
  { key: 'sell', label: 'Bán', x: 378 }, { key: 'profit', label: 'Lời', x: 436 },
];

/** Price rows: seed, days, water for the whole crop, total cost, sell price and profit. */
export function priceRows(farm) {
  return (farm.crops ?? []).slice(0, 3).map(crop => {
    const water = crop.days * (farm.water_cost ?? 0);
    const cost = crop.seed + water;
    return { ...crop, water, cost, profit: crop.sell - cost };
  });
}

async function pricesScreenPlan(child, farm) {
  await loadFonts();
  const header = await panelHeader(child, `Bảng giá của ${child.name}`);
  const layers = [...header.layers];
  const texts = [...header.texts];
  const headerBaseline = textBaseline(56, 26, FONT_SIZE_SMALL);
  texts.push(gameText(52, headerBaseline, 'Cây', { size: FONT_SIZE_SMALL, fill: '#8a6a44', anchor: 'start' }));
  for (const column of PRICE_COLUMNS) {
    if (column.plain) {
      texts.push(gameText(column.x, headerBaseline, column.label, { size: FONT_SIZE_SMALL, fill: '#8a6a44' }));
      continue;
    }
    const label = await starText(column.x, headerBaseline, column.label, { size: FONT_SIZE_SMALL, fill: '#8a6a44' });
    layers.push(label.layer);
    texts.push(label.text);
  }
  const rule = y => `<rect x="16" y="${y}" width="448" height="2" fill="#dcc596"/>`;
  texts.push(rule(84));
  for (const [index, row] of priceRows(farm).entries()) {
    const top = 88 + index * 48;
    const icon = farmAsset(`crop_${row.key}_icon`);
    if (existsSync(icon)) {
      layers.push({ input: await sharp(icon).resize(32, 32, { kernel: 'nearest' }).png().toBuffer(), left: 16, top: top + 6 });
    }
    const baseline = textBaseline(top, 44);
    texts.push(gameText(52, baseline, await fitText(row.name, 84), { fill: BROWN, anchor: 'start' }));
    for (const column of PRICE_COLUMNS) {
      const value = row[column.key];
      const fill = column.key === 'profit' ? (value > 0 ? PROFIT_TEXT : LOSS_TEXT) : BROWN;
      texts.push(gameText(column.x, baseline, column.key === 'profit' && value > 0 ? `+${value}` : String(value), { fill }));
    }
    texts.push(rule(top + 46));
  }
  const week = await starText(240, 260, `Lời tuần này: +${farm.week_profit ?? 0}/${farm.cap ?? 0}`, { fill: PROFIT_TEXT });
  layers.push(week.layer);
  texts.push(week.text,
    gameText(240, 286, `Tưới mỗi ngày ${farm.water_cost ?? 0} sao. Lời tối đa ${farm.cap ?? 0} sao mỗi tuần.`,
      { size: FONT_SIZE_SMALL, fill: '#8a6a44' }));
  return { layers, texts };
}

/** The prices screen's text overlay (SVG), for tests. */
export async function pricesScreenSvg(child, farm) {
  const { texts } = await pricesScreenPlan(child, farm);
  return texts.join('');
}

/**
 * Price list: per crop the seed price, days, water for the whole crop, total cost, sell price and
 * profit, then this week's profit against the weekly cap. One hotspot: back to the main screen.
 */
export async function renderPricesScreen(child, farm) {
  const { layers, texts } = await pricesScreenPlan(child, farm);
  return { image: await renderPanel('panel_bg', layers, texts), hotspots: [{ ...PANEL_BACK }],
    screen_url: `/api/v1/screen/prices?child=${child.id}` };
}

const TASK_CARD = { width: 226, height: 40, x: column => 12 + column * 230, y: row => 64 + row * 62 };
const MAX_TASKS = 8;
const taskBadge = task => (!task.completed ? null : task.approved_at ? 'badge_approved' : 'badge_pending');

/** Badge asset per shown task (null when not done), for tests. */
export async function taskScreenBadges(tasks) {
  return tasks.slice(0, MAX_TASKS).map(taskBadge);
}

/**
 * Task list for one day: up to 8 task cards (pending tasks get the hourglass badge, approved tasks
 * the star badge and no hotspot), previous/next day and home buttons.
 */
export async function renderTaskScreen(child, tasks, selectedDate, { today = localDate() } = {}) {
  await loadFonts();
  const { star } = await smallIcons();
  const layers = [];
  const plaqueBaseline = textBaseline(PLAQUE.top, PLAQUE.height);
  const nameSize = await textWidth(child.name) <= 50 ? FONT_SIZE : FONT_SIZE_SMALL;
  const texts = [
    gameText(40, textBaseline(PLAQUE.top, PLAQUE.height, nameSize), await fitText(child.name, 50, nameSize),
      { size: nameSize, outline: true }),
    gameText(241, plaqueBaseline, formatScreenDate(selectedDate),
      { fill: selectedDate === today ? '#ffd23f' : '#fff8e6', outline: true }),
  ];
  // The store refuses device edits outside today-6..today, so such days get no task hotspots.
  const editable = selectedDate >= addDays(today, -6) && selectedDate <= today;
  const hotspots = [
    { id: 'BTN_PREV_DAY', x1: 70, y1: 6, x2: 132, y2: 48,
      api: `/api/v1/screen/tasks?child=${child.id}&date=prev&from=${selectedDate}`, method: 'GET' },
    { id: 'BTN_NEXT_DAY', x1: 346, y1: 6, x2: 408, y2: 48,
      api: `/api/v1/screen/tasks?child=${child.id}&date=next&from=${selectedDate}`, method: 'GET' },
  ];
  for (const [index, task] of tasks.slice(0, MAX_TASKS).entries()) {
    const x = TASK_CARD.x(index % 2);
    const y = TASK_CARD.y(Math.floor(index / 2));
    const baseline = textBaseline(y, 36);
    const badge = taskBadge(task);
    layers.push({ input: farmAsset('card'), left: x, top: y });
    // Stars at the right, left of the badge spot; the title fills the rest.
    const starsRight = x + 190;
    const starsWidth = await textWidth(String(task.stars));
    texts.push(gameText(starsRight - 14, baseline, String(task.stars), { fill: BROWN, anchor: 'end' }));
    layers.push({ input: star, left: starsRight - 12, top: y + 12 });
    const titleWidth = starsRight - 14 - starsWidth - 8 - (x + 10);
    texts.push(gameText(x + 10, baseline, await fitText(task.title, titleWidth),
      { fill: task.approved_at ? '#8a6a44' : BROWN, anchor: 'start' }));
    if (badge) layers.push({ input: farmAsset(badge), left: x + 194, top: y + 4 });
    if (task.approved_at || !editable) continue;   // approved, or outside the device edit window: no tap
    hotspots.push({ id: `TASK_${task.id}`, x1: x, y1: y, x2: x + TASK_CARD.width, y2: y + TASK_CARD.height,
      taskId: task.id, api: task.completed ? '/api/v1/action/uncomplete-task' : '/api/v1/action/complete-task',
      method: 'POST', body: { child: child.id, task_id: task.id, return_screen: 'tasks' } });
  }
  if (!tasks.length) texts.push(gameText(240, 186, 'Ngày này chưa có công việc', { outline: true }));
  hotspots.push({ id: 'BTN_BACK_HOME', x1: 410, y1: 6, x2: 470, y2: 48, api: '/api/v1/screen/main', method: 'GET' });
  return { image: await renderPanel('tasks_bg', layers, texts), hotspots,
    screen_url: `/api/v1/screen/tasks?child=${child.id}&date=${selectedDate}` };
}

/** Encode at the normal quality, stepping down until the JPEG is at most `maxBytes`. */
async function jpegWithin(maxBytes, encode) {
  let buffer;
  for (const quality of FALLBACK_QUALITIES) {
    buffer = await encode(quality).toBuffer();
    if (buffer.length <= maxBytes) break;
  }
  return buffer;
}

/** Store a JPEG under a content-hash name, so identical content reuses the same URL. */
async function saveJpeg(buffer) {
  await mkdir(renderDirectory, { recursive: true });
  const digest = createHash('sha256').update(buffer).digest('hex').slice(0, 20);
  const filename = `screen_${digest}.jpg`;
  const destination = join(renderDirectory, filename);
  const temporary = join(renderDirectory, `${filename}.${randomUUID()}.tmp`);
  await writeFile(temporary, buffer);
  try {
    await rename(temporary, destination);
  } catch (error) {
    if (!existsSync(destination)) throw error;
    await unlink(temporary);
  }
  return `/static/renders/${filename}`;
}
