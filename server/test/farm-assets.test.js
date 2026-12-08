import test from 'node:test';
import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { loadFonts, FONT_FAMILY, FONT_FILE } from '../src/fonts.js';

const farm = join(dirname(fileURLToPath(import.meta.url)), '..', 'static', 'assets', 'farm');
const CROPS = ['cai', 'carot', 'bi'];
const STAGES = ['sprout', 'young', 'ripe', 'wilted', 'icon'];
const cropFiles = CROPS.flatMap(key => STAGES.map(stage => `crop_${key}_${stage}.png`));
const sharedFiles = [
  'seed.png', 'dead.png', 'soil_dry.png', 'soil_wet.png', 'plot_frame.png', 'garden_frame.png', 'topbar.png',
  'button_bar.png', 'icon_seed.png', 'icon_price.png', 'icon_tasks.png', 'icon_drop.png', 'icon_star.png',
  'icon_coin_up.png', 'notice_box.png', 'card.png', 'badge_pending.png', 'badge_approved.png', 'tasks_bg.png',
  'panel_bg.png',
];

test('farm assets: every PNG later tasks load exists', async () => {
  for (const name of [...cropFiles, ...sharedFiles, 'preview.html', 'preview_main.png']) {
    await assert.doesNotReject(access(join(farm, name)), name);
  }
});

test('farm assets: full-screen backgrounds are 480x320', async () => {
  for (const name of ['tasks_bg.png', 'panel_bg.png', 'preview_main.png']) {
    const { width, height } = await sharp(join(farm, name)).metadata();
    assert.deepEqual([width, height], [480, 320], name);
  }
});

test('farm assets: crop sprites have an alpha channel and are 64x64', async () => {
  for (const name of cropFiles) {
    const { width, height, hasAlpha } = await sharp(join(farm, name)).metadata();
    assert.ok(hasAlpha, `${name} has alpha`);
    assert.deepEqual([width, height], [64, 64], name);
  }
});

test('farm assets: plot pieces fit a 70x180 plot', async () => {
  for (const name of ['soil_dry.png', 'soil_wet.png', 'plot_frame.png']) {
    const { width, height } = await sharp(join(farm, name)).metadata();
    assert.deepEqual([width, height], [70, 180], name);
  }
});

test('pixel font is registered and renders Vietnamese', async () => {
  await access(FONT_FILE);
  const render = family => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="32">
    <text x="4" y="24" font-family="${family}" font-size="16">Lời tuần Bí ngô Cà rốt Đọc sách Ữ ỹ ặ</text></svg>`)).raw().toBuffer();
  const before = await render(FONT_FAMILY);   // fontconfig does not know Tiny5 yet: a fallback face
  await loadFonts();
  const after = await render(FONT_FAMILY);
  assert.ok(after.some(value => value > 0), 'text is drawn');
  assert.ok(!after.equals(before), 'loadFonts() makes Tiny5 available');
  assert.ok(!after.equals(await render('Arial')), 'Tiny5 is not Arial');
});
