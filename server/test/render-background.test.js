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

  const region = { left: 5, top: 80, width: 40, height: 40 };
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

test('each screen slot uses its own animal set, clamped to level 20', async () => {
  const { get_animal_sprite } = await import('../src/render.js');
  const posix = path => path.replaceAll('\\', '/');
  assert.match(posix(get_animal_sprite(0, 3, 'hungry')), /kid0\/animal_lv03_hungry\.png$/);
  assert.match(posix(get_animal_sprite(1, 3, 'hungry')), /kid1\/animal_lv03_hungry\.png$/);
  assert.match(get_animal_sprite(1, 37, 'sleep'), /animal_lv20_sleep\.png$/);
  assert.equal(get_animal_sprite(5, 1, 'normal'), undefined);
});
