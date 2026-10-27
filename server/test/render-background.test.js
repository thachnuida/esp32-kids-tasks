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
