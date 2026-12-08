import test from 'node:test';
import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { renderMainScreen, mainScreenSvg, JPEG_MAX_BYTES } from '../src/render.js';

const empty = { state: 'empty', wilted: false, wateredToday: false, stage: null, crop: null, watered: 0, days: 0,
  crop_name: null, sell: 0, water_cost: 0 };
const growing = (crop, crop_name, watered, days, extra = {}) => ({
  state: 'growing', wilted: false, wateredToday: false, stage: watered ? 'sprout' : 'seed', crop, crop_name,
  watered, days, sell: 7, water_cost: 1, ...extra,
});
const kids = () => [
  { id: 1, name: 'Bống', balance: 32, farm: { week_profit: 4, cap: 10, water_cost: 1, crops: [], plots: [
    empty,
    growing('carot', 'Cà rốt', 2, 3, { stage: 'young' }),
    { ...growing('bi', 'Bí ngô', 4, 4), state: 'ripe', stage: 'ripe', sell: 10 },
  ] } },
  { id: 2, name: 'Bắp', balance: 27, farm: { week_profit: 7, cap: 10, water_cost: 1, crops: [], plots: [
    { ...growing('cai', 'Rau cải', 1, 2), state: 'dead', stage: 'dead' },
    growing('cai', 'Rau cải', 1, 2, { wateredToday: true }),
    growing('carot', 'Cà rốt', 1, 3, { wilted: true, water_cost: 2 }),
  ] } },
];
const DAY = new Date('2026-12-08T03:00:00Z');     // 10:00 Vietnam
const NIGHT = new Date('2026-12-08T16:00:00Z');   // 23:00 Vietnam
const file = url => fileURLToPath(new URL(`..${url}`, import.meta.url));

test('main screen: 12 hotspots, all inside 480x320, plot actions follow plot state', async () => {
  const rendered = await renderMainScreen(kids(), '2026-12-08', { now: DAY });
  const metadata = await sharp(file(rendered.image)).metadata();
  assert.deepEqual([metadata.format, metadata.width, metadata.height], ['jpeg', 480, 320]);
  assert.equal(rendered.screen_url, '/api/v1/screen/main');
  assert.equal(rendered.animations, undefined, 'no pet animations');
  assert.equal(rendered.refresh_after_ms, undefined);
  assert.equal(rendered.hotspots.length, 12);
  for (const h of rendered.hotspots) {
    assert.ok(h.x1 >= 0 && h.y1 >= 0 && h.x2 <= 480 && h.y2 <= 320 && h.x1 < h.x2 && h.y1 < h.y2, h.id);
  }
  const byId = Object.fromEntries(rendered.hotspots.map(h => [h.id, h]));
  const action = (id, slot, act) => assert.deepEqual(
    [byId[id].method, byId[id].api, byId[id].body], ['POST', '/api/v1/action/farm', { child: Number(id.split('_')[1]), slot, action: act }]);
  assert.deepEqual([byId.PLOT_1_0.method, byId.PLOT_1_0.api], ['GET', '/api/v1/screen/seeds?child=1&slot=0']);
  action('PLOT_1_1', 1, 'water');
  action('PLOT_1_2', 2, 'sell');
  action('PLOT_2_0', 0, 'clear');
  action('PLOT_2_1', 1, 'water');
  action('PLOT_2_2', 2, 'water');
  for (const id of [1, 2]) {
    assert.deepEqual([byId[`BTN_SEEDS_${id}`].method, byId[`BTN_SEEDS_${id}`].api], ['GET', `/api/v1/screen/seeds?child=${id}`]);
    assert.equal(byId[`BTN_PRICES_${id}`].api, `/api/v1/screen/prices?child=${id}`);
    assert.equal(byId[`BTN_TASKS_${id}`].api, `/api/v1/screen/tasks?child=${id}`);
  }
  // Layout: left garden plots at x 10/84/158, y 92-272; right garden mirrors at x + 242; buttons y 276-318.
  assert.deepEqual([byId.PLOT_1_0.x1, byId.PLOT_1_0.y1, byId.PLOT_1_0.x2, byId.PLOT_1_0.y2], [10, 92, 80, 272]);
  assert.deepEqual([byId.PLOT_2_2.x1, byId.PLOT_2_2.x2], [400, 470]);
  assert.deepEqual([byId.BTN_TASKS_2.y1, byId.BTN_TASKS_2.y2], [276, 318]);
  assert.ok(byId.BTN_SEEDS_1.x2 <= byId.BTN_PRICES_1.x1 && byId.BTN_PRICES_1.x2 <= byId.BTN_TASKS_1.x1);
});

test('week profit pill text and plot labels', async () => {
  const svg = await mainScreenSvg(kids(), '2026-12-08');
  for (const label of ['Lời tuần +4/10', 'Lời tuần +7/10', 'Thứ 3, 08/12/2026', 'Bống', 'Bắp', '32', '27',
    'Trống', 'Gieo hạt', 'Cà rốt 2/3', 'Tưới -1', 'Chín!', 'Bán 10', 'Chết', 'Dọn ô', 'Cải 1/2', 'Đã tưới',
    'Héo!', 'Tưới -2', 'HẠT', 'GIÁ', 'VIỆC']) {
    assert.ok(svg.includes(`>${label}</text>`), label);
  }
});

test('JPEG ≤ 47 KB at day and night', async () => {
  for (const now of [DAY, NIGHT]) {
    const rendered = await renderMainScreen(kids(), '2026-12-08', { now });
    const size = statSync(file(rendered.image)).size;
    assert.ok(size <= JPEG_MAX_BYTES, `${now.toISOString()}: ${size} bytes`);
  }
  const day = await renderMainScreen(kids(), '2026-12-08', { now: DAY });
  const night = await renderMainScreen(kids(), '2026-12-08', { now: NIGHT });
  const skyBrightness = async url => (await sharp(await sharp(file(url)).extract({ left: 12, top: 54, width: 30, height: 10 }).toBuffer())
    .stats()).channels.slice(0, 3).reduce((sum, c) => sum + c.mean, 0) / 3;
  assert.ok(await skyBrightness(day.image) > await skyBrightness(night.image) + 40, 'the sky follows the time of day');
});

test('notice adds refresh_after_ms 4000', async () => {
  const plain = await renderMainScreen(kids(), '2026-12-08', { now: DAY });
  const rendered = await renderMainScreen(kids(), '2026-12-08',
    { now: DAY, notice: { childId: 2, text: 'Cần thêm sao, làm việc nhà nhé!' } });
  assert.equal(rendered.refresh_after_ms, 4000);
  assert.notEqual(rendered.image, plain.image);
  assert.deepEqual(rendered.hotspots, plain.hotspots);
  const svg = await mainScreenSvg(kids(), '2026-12-08', { notice: { childId: 2, text: 'Vườn đầy rồi' } });
  assert.ok(svg.includes('>Vườn đầy rồi</text>'));
});

test('notice draws ⭐ and 💧 as the pixel icons, not emoji glyphs', async () => {
  for (const [text, words] of [['Bán Rau cải được 4⭐!', ['>Bán Rau cải được 4</text>', '>!</text>']],
    ['Tưới xong! 💧', ['>Tưới xong!</text>']]]) {
    const svg = await mainScreenSvg(kids(), '2026-12-08', { notice: { childId: 2, text } });
    assert.ok(!svg.includes('⭐') && !svg.includes('💧'), text);
    for (const word of words) assert.ok(svg.includes(word), `${text}: ${word}`);
  }
});

test('scenery follows Vietnam time, daily weather and 10-minute visitors; skyOnly draws the garden sky', async () => {
  const { renderScene, sceneWeather } = await import('../src/scene.js');
  const brightness = async png => {
    const { channels } = await sharp(png).stats();
    return channels.slice(0, 3).reduce((sum, channel) => sum + channel.mean, 0) / 3;
  };
  const noon = new Date('2026-10-27T05:00:00Z');       // 12:00 Vietnam
  const midnight = new Date('2026-10-27T17:00:00Z');   // 00:00 Vietnam
  const sky = { skyOnly: true, width: 222, height: 54, weather: 'sunny' };
  const scene = await renderScene(0, noon, sky);
  const metadata = await sharp(scene).metadata();
  assert.deepEqual([metadata.width, metadata.height], [222, 54]);
  assert.deepEqual((await sharp(await renderScene(0, noon, { weather: 'sunny' })).metadata()).width, 216,
    'the full scene keeps its size');
  assert.ok(await brightness(scene) > await brightness(await renderScene(0, midnight, sky)) + 40,
    'night is much darker than noon');

  assert.ok(['sunny', 'cloudy', 'rainy', 'rainbow'].includes(sceneWeather('2026-10-27')));
  assert.equal(sceneWeather('2026-10-27'), sceneWeather('2026-10-27'), 'one weather per day');
  const days = new Set(Array.from({ length: 40 }, (_, day) =>
    sceneWeather(new Date(Date.UTC(2026, 0, 1 + day)).toISOString().slice(0, 10))));
  assert.ok(days.size >= 3, 'weather varies between days');

  // Stable inside a 10-minute window (cacheable), different between windows and gardens.
  const same = await renderScene(0, new Date('2026-10-27T05:09:00Z'), sky);
  assert.ok(scene.equals(same));
  assert.ok(!scene.equals(await renderScene(0, new Date('2026-10-27T05:30:00Z'), sky)));
  assert.ok(!scene.equals(await renderScene(1, noon, sky)), 'each garden has its own sky');
});
