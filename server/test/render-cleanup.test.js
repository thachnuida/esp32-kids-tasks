import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, utimes, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanupRenderedImages, RENDER_RETENTION_MS } from '../src/render.js';

test('render cleanup deletes only generated JPEGs at least 24 hours old', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'bonba-render-cleanup-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const now = Date.now();
  const files = [
    ['screen_00000000000000000001.jpg', RENDER_RETENTION_MS + 1000],
    ['screen_00000000000000000002.jpg', RENDER_RETENTION_MS],
    ['screen_00000000000000000003.jpg', RENDER_RETENTION_MS - 1000],
    ['screen_00000000000000000004.jpg', 0],
    ['screen_00000000000000000005.jpg', -1000],
    ['screen_00000000000000000006.jpg.pending.tmp', RENDER_RETENTION_MS + 1000],
    ['egg_happy.png', RENDER_RETENTION_MS + 1000],
    ['other.jpg', RENDER_RETENTION_MS + 1000],
  ];
  for (const [name, age] of files) {
    const path = join(directory, name);
    await writeFile(path, 'test');
    const modified = new Date(now - age);
    await utimes(path, modified, modified);
  }
  const subdirectory = join(directory, 'screen_00000000000000000007.jpg');
  await mkdir(subdirectory);
  await writeFile(join(subdirectory, 'keep.jpg'), 'test');
  assert.equal(await cleanupRenderedImages(directory, now), 2);
  assert.deepEqual((await readdir(directory)).sort(),
    [...files.slice(2).map(([name]) => name), 'screen_00000000000000000007.jpg'].sort());
  assert.equal(await cleanupRenderedImages(directory, now), 0);
});

test('render cleanup tolerates a directory not yet created and surfaces other errors', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'bonba-render-cleanup-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  assert.equal(await cleanupRenderedImages(join(directory, 'missing')), 0);
  const file = join(directory, 'not-a-directory');
  await writeFile(file, 'test');
  await assert.rejects(cleanupRenderedImages(file), { code: 'ENOTDIR' });
});
