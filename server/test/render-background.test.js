import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { renderMainScreen } from '../src/render.js';

test('main screen uses local background while retaining dynamic content and API hotspots', async () => {
  const child = {
    id: 1, name: 'Bé An',
    pet: { stage: 'baby', level: 2, exp: 100, heart: 80, energy: 70, gold: 20, streak: 1 },
  };
  const rendered = await renderMainScreen([child], '2026-10-27');
  const output = fileURLToPath(new URL(`..${rendered.image}`, import.meta.url));
  const metadata = await sharp(output).metadata();
  assert.equal(metadata.width, 480);
  assert.equal(metadata.height, 320);
  assert.equal(metadata.format, 'jpeg');

  // The wooden divider between the halves: no scenery, sprite or bubble is drawn there.
  const region = { left: 230, top: 80, width: 20, height: 100 };
  const expected = await sharp(fileURLToPath(new URL('../static/assets/screens/main.jpg', import.meta.url)))
    .resize(480, 320, { fit: 'fill' }).extract(region).removeAlpha().raw().toBuffer();
  const actual = await sharp(output).extract(region).removeAlpha().raw().toBuffer();
  const averageDifference = actual.reduce((sum, value, index) =>
    sum + Math.abs(value - expected[index]), 0) / actual.length;
  assert.ok(averageDifference < 15, `Background pixel difference: ${averageDifference}`);
  assert.equal(rendered.hotspots.length, 4);
  assert.equal(rendered.hotspots.find(item => item.id === 'BTN_TASKS_1').api,
    '/api/v1/screen/tasks?child=1');
  const updated = await renderMainScreen([{ ...child, pet: { ...child.pet, heart: 10 } }], '2026-10-27');
  assert.notEqual(updated.image, rendered.image);
  assert.deepEqual(updated.hotspots, rendered.hotspots);
});

test('pet state follows requirement priority and Vietnam night time', async () => {
  const { petState } = await import('../src/render.js');
  const day = new Date('2026-10-27T03:00:00Z');   // 10:00 Vietnam
  const night = new Date('2026-10-27T15:00:00Z'); // 22:00 Vietnam
  const pet = (stats = {}) => ({ heart: 70, energy: 70, health: 70, ...stats });
  assert.equal(petState(pet({ health: 29 }), night), 'sick');
  assert.equal(petState(pet({ energy: 5 }), night), 'sleep');
  assert.equal(petState(pet({ energy: 14 }), day), 'starving');
  assert.equal(petState(pet({ energy: 34 }), day), 'hungry');
  assert.equal(petState(pet({ heart: 29 }), day), 'sad');
  assert.equal(petState(pet({ heart: 54 }), day), 'bored');
  assert.equal(petState(pet({ heart: 90, energy: 90, health: 90 }), day), 'ecstatic');
  assert.equal(petState(pet(), day), 'happy');
  assert.equal(petState(pet({ heart: 57 }), day), 'normal');
  assert.equal(petState({ heart: 90, energy: 90 }, day), 'ecstatic', 'missing health counts as 100%');
});

test('each screen slot uses its own animal set, mapping 50 levels to 20 pictures', async () => {
  const { get_animal_sprite } = await import('../src/render.js');
  const posix = path => path.replaceAll('\\', '/');
  assert.match(posix(get_animal_sprite(0, 12, 'hungry')), /kid0\/animal_lv05_hungry\.png$/);
  assert.match(posix(get_animal_sprite(1, 12, 'hungry')), /kid1\/animal_lv05_hungry\.png$/);
  assert.match(get_animal_sprite(1, 50, 'sleep'), /animal_lv20_sleep\.png$/);
  assert.match(get_animal_sprite(1, 99, 'sleep'), /animal_lv20_sleep\.png$/);
  assert.equal(get_animal_sprite(5, 1, 'normal'), undefined);
});

test('pet speech lines: 100-200 lines, at most 5 words, stable for 10 minutes', async () => {
  const { PET_QUOTES, TIME_GREETINGS, pickPetQuote } = await import('../src/pet-quotes.js');
  const lines = [...Object.values(PET_QUOTES).flat(), ...TIME_GREETINGS.flatMap(slot => slot.quotes)];
  assert.ok(lines.length >= 100 && lines.length <= 200, `${lines.length} lines`);
  for (const line of lines) assert.ok(line.trim().split(/\s+/).length <= 5, line);
  for (const state of ['sick', 'sleep', 'starving', 'hungry', 'sad', 'bored', 'ecstatic', 'happy',
    'normal', 'eating', 'playing', 'healing']) assert.ok(PET_QUOTES[state].length >= 10, state);

  const at = new Date('2026-10-27T03:01:00Z');
  const quote = pickPetQuote('hungry', 1, at);
  assert.ok(PET_QUOTES.hungry.includes(quote));
  assert.equal(pickPetQuote('hungry', 1, new Date('2026-10-27T03:09:59Z')), quote);
  const morning = new Set(Array.from({ length: 300 }, (_, i) =>
    pickPetQuote('normal', i, new Date('2026-10-27T01:00:00Z'))));
  assert.ok([...morning].some(line => TIME_GREETINGS[0].quotes.includes(line)), 'morning greetings appear');
});

test('main screen ships pet animation frames that fit the device buffers', async () => {
  const { renderMainScreen, ANIMATION_BYTES_LIMIT } = await import('../src/render.js');
  const kids = [
    { id: 1, name: 'An', balance: 1, pet: { level: 50, exp: 171500, heart: 95, energy: 95, health: 95, gold: 1 } },
    { id: 2, name: 'Bin', balance: 1, pet: { level: 49, exp: 168000, heart: 95, energy: 95, health: 95, gold: 1 } },
  ];
  const rendered = await renderMainScreen(kids, '2026-10-27', { now: new Date('2026-10-27T03:00:00Z') });
  const file = url => fileURLToPath(new URL(`..${url}`, import.meta.url));
  const { statSync } = await import('node:fs');
  assert.ok(statSync(file(rendered.image)).size <= 49152, 'full screen fits the 48 KB JPEG buffer');
  // Ecstatic pets have ^^ eyes: no blink frame, so base + breathe.
  assert.deepEqual(rendered.animations.map(item => [item.x, item.y, item.w, item.h, item.frames.length]),
    [[60, 64, 120, 128, 2], [300, 64, 120, 128, 2]]);
  let bytes = 0;
  for (const frame of rendered.animations.flatMap(item => item.frames)) {
    const metadata = await sharp(file(frame)).metadata();
    assert.deepEqual([metadata.format, metadata.width, metadata.height], ['jpeg', 120, 128]);
    bytes += statSync(file(frame)).size;
  }
  assert.ok(bytes <= ANIMATION_BYTES_LIMIT, `${bytes} frame bytes`);
  assert.equal(new Set(rendered.animations[0].frames).size, 2, 'no duplicate frames are sent');
  const open = await renderMainScreen([{ ...kids[0], pet: { ...kids[0].pet, heart: 57 } }], '2026-10-27',
    { now: new Date('2026-10-27T03:00:00Z') });
  assert.equal(open.animations[0].frames.length, 3, 'open eyes: base, breathe, blink');
});

test('pet scenery follows Vietnam time, daily weather and 10-minute visitors', async () => {
  const { renderScene, sceneWeather } = await import('../src/scene.js');
  const brightness = async png => {
    const { channels } = await sharp(png).stats();
    return channels.slice(0, 3).reduce((sum, channel) => sum + channel.mean, 0) / 3;
  };
  const noon = new Date('2026-10-27T05:00:00Z');       // 12:00 Vietnam
  const midnight = new Date('2026-10-27T17:00:00Z');   // 00:00 Vietnam
  const scene = await renderScene(0, noon, { weather: 'sunny' });
  const metadata = await sharp(scene).metadata();
  assert.deepEqual([metadata.width, metadata.height], [216, 124]);
  assert.ok(await brightness(scene) > await brightness(await renderScene(0, midnight, { weather: 'sunny' })) + 40,
    'night is much darker than noon');

  assert.ok(['sunny', 'cloudy', 'rainy', 'rainbow'].includes(sceneWeather('2026-10-27')));
  assert.equal(sceneWeather('2026-10-27'), sceneWeather('2026-10-27'), 'one weather per day');
  const days = new Set(Array.from({ length: 40 }, (_, day) =>
    sceneWeather(new Date(Date.UTC(2026, 0, 1 + day)).toISOString().slice(0, 10))));
  assert.ok(days.size >= 3, 'weather varies between days');

  // Stable inside a 10-minute window (cacheable), different between windows and pets.
  const same = await renderScene(0, new Date('2026-10-27T05:09:00Z'), { weather: 'sunny' });
  assert.ok(scene.equals(same));
  assert.ok(!scene.equals(await renderScene(0, new Date('2026-10-27T05:30:00Z'), { weather: 'sunny' })));
  assert.ok(!scene.equals(await renderScene(1, noon, { weather: 'sunny' })), 'each pet has its own scenery');
});
