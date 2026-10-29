import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { ACTIVITY_SCENES, renderActivityScreen } from '../src/render.js';

const child = { id: 1, name: 'Bé An', pet: { level: 1, stage: 'egg', heart: 80, energy: 80, health: 80 } };

test('every activity scene has a 480x320 background and every scene can be picked', async () => {
  for (const [action, { scenes }] of Object.entries(ACTIVITY_SCENES)) {
    const names = Object.keys(scenes);
    for (const [index, name] of names.entries()) {
      const file = fileURLToPath(new URL(`../static/assets/activities/${action.toLowerCase()}_${name}.png`, import.meta.url));
      assert.ok(existsSync(file), file);
      const meta = await sharp(file).metadata();
      assert.deepEqual([meta.width, meta.height], [480, 320]);
      const rendered = await renderActivityScreen(child, 0, action, 10, { random: () => (index + 0.5) / names.length });
      assert.equal(rendered.scene, name);
    }
  }
});

test('activity screen has a back button and returns to main after 10 seconds', async () => {
  const rendered = await renderActivityScreen(child, 0, 'PLAY', 10, { random: () => 0 });
  assert.equal(rendered.refresh_after_ms, 10000);
  assert.equal(rendered.screen_url, '/api/v1/screen/main');
  const [back] = rendered.hotspots;
  assert.equal(back.id, 'BTN_BACK_HOME');
  assert.ok(back.x1 >= 0 && back.y1 >= 0 && back.x2 <= 480 && back.y2 <= 320);
});
