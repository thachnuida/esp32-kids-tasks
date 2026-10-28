import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source = readFileSync(new URL('../public/emulator/app.js', import.meta.url), 'utf8');

function fixture() {
  const elements = new Map();
  const paints = [];
  const requests = [];
  const mainScreen = {
    screen_type: 'MAIN_SCREEN', image_url: '/static/renders/screen_abcd.jpg',
    screen_url: '/api/v1/screen/main',
    date: '2026-10-27',
    hotspots: [{ id: 'TASKS', api: '/api/v1/screen/tasks?child=1', method: 'GET',
      x1: 178, y1: 274, x2: 229, y2: 305 }],
  };
  const taskScreen = {
    screen_type: 'TASK_SCREEN', image_url: '/static/renders/screen_abcd.jpg',
    screen_url: '/api/v1/screen/tasks?child=1&date=2026-10-27',
    date: '2026-10-27', child: { id: 1 },
    hotspots: [{ id: 'TASK_101', taskId: 101,
      api: '/api/v1/action/complete-task', method: 'POST', body: { task_id: 101 },
      x1: 10, y1: 77, x2: 235, y2: 115 }],
  };
  const draws = [];
  const paint = {
    fillRect: (...args) => paints.push(args),
    drawImage: (image, ...args) => draws.push({ src: image.src, args }),
    fillText() {}, strokeRect() {},
  };
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, {
      value: '', textContent: '', checked: true, disabled: false,
      dataset: {}, listeners: new Map(), width: 480, height: 320,
      addEventListener(name, callback) { this.listeners.set(name, callback); },
      setAttribute() {}, getContext: () => paint,
      getBoundingClientRect: () => ({ left: 100, top: 50, width: 240, height: 160 }),
    });
    return elements.get(selector);
  };
  let handler = async path => ({ status: 200, body: path.includes('/screen/tasks') ? taskScreen : mainScreen });
  // Fake timers: tests fire them explicitly instead of waiting minutes.
  const timers = new Map();
  let nextTimer = 1;
  let imageLoads = 0;
  const context = createContext({
    document: { querySelector: element },
    location: { href: 'http://localhost/emulator' },
    performance, URL, URLSearchParams, AbortSignal,
    setTimeout: (callback, delay) => { timers.set(nextTimer, { callback, delay }); return nextTimer++; },
    clearTimeout: id => { timers.delete(id); },
    Image: class {
      naturalWidth = 480;
      naturalHeight = 320;
      get src() { return this.path; }
      set src(value) {
        this.path = value;
        // Frame JPEGs in the tests are named frame_<w>x<h>_<n>.jpg.
        const size = /frame_(\d+)x(\d+)_/.exec(value ?? '');
        if (size) { this.naturalWidth = Number(size[1]); this.naturalHeight = Number(size[2]); }
        if (value) { imageLoads++; queueMicrotask(() => this.onload()); }
      }
    },
    fetch: async (path, options) => {
      requests.push({ path, options });
      const response = await handler(path, options);
      return { status: response.status, ok: response.status >= 200 && response.status < 300,
        json: async () => response.body };
    },
  });
  runInContext(source, context);
  const settle = async () => {
    for (let index = 0; index < 20; index++) await Promise.resolve();
  };
  const dispatch = (selector, event, details = {}) =>
    element(selector).listeners.get(event)({ preventDefault() {}, ...details });
  const connect = async () => {
    element('#api-key').value = 'test-device-key';
    dispatch('#connect-form', 'submit');
    await settle();
  };
  const touch = (x, y) => dispatch('#screen', 'pointerdown', {
    clientX: 100 + x / 2, clientY: 50 + y / 2,
  });
  // The only long-lived timer is the auto refresh (JPEG load timeouts are cleared on load).
  const refreshTimers = () => [...timers.values()];
  const fireRefresh = async () => {
    const [id, timer] = [...timers.entries()].at(-1);
    timers.delete(id);
    timer.callback();
    await settle();
  };
  const fireTimer = async delay => {
    const [id, timer] = [...timers.entries()].find(([, item]) => item.delay === delay);
    timers.delete(id);
    timer.callback();
    await settle();
  };
  return {
    element, requests, paints, draws, mainScreen, taskScreen, connect, dispatch, touch, settle,
    setHandler: value => { handler = value; }, refreshTimers, fireRefresh, fireTimer,
    imageLoads: () => imageLoads,
  };
}

test('emulator maps scaled touch coordinates and posts task completion once while pending', async () => {
  const f = fixture();
  await f.connect();
  assert.match(f.element('#status').textContent, /MAIN_SCREEN/);
  assert.equal(f.element('#api-key').value, '');
  f.touch(204, 290);
  await f.settle();
  assert.equal(f.requests.at(-1).path, '/api/v1/screen/tasks?child=1');
  assert.match(f.element('#log').textContent, /HIT id=TASKS/);

  let release;
  f.setHandler(path => path.includes('/action/')
    ? new Promise(resolve => { release = () => resolve({ status: 200, body: f.taskScreen }); })
    : Promise.resolve({ status: 200, body: f.taskScreen }));
  f.touch(120, 95);
  f.touch(120, 95);
  assert.equal(f.requests.filter(item => item.options.method === 'POST').length, 1);
  const request = f.requests.at(-1);
  assert.equal(request.path, '/api/v1/action/complete-task');
  assert.deepEqual(JSON.parse(request.options.body), { task_id: 101 });
  assert.match(f.element('#log').textContent, /Ignored: request pending/);
  assert.ok(f.paints.some(args => args[0] === 19 && args[1] === 88));
  release();
  await f.settle();
  assert.equal(f.requests.at(-1).path, '/api/v1/action/complete-task');
  assert.equal(f.requests.length, 3);
  assert.equal(f.element('#refresh').disabled, false);
  assert.ok(!f.element('#log').textContent.includes('test-device-key'));
});

test('emulator follows arbitrary server-provided API requests without action mapping', async () => {
  const f = fixture();
  f.mainScreen.hotspots[0] = {
    ...f.mainScreen.hotspots[0], api: '/api/v1/new-feature?mode=custom',
    method: 'POST', body: { selection: 42, nested: { enabled: true } },
  };
  await f.connect();
  f.setHandler(async () => ({
    status: 200,
    body: { ...f.mainScreen, screen_type: 'CUSTOM_SCREEN',
      screen_url: '/api/v1/new-feature?mode=refresh' },
  }));
  f.touch(204, 290);
  await f.settle();
  assert.equal(f.requests.at(-1).path, '/api/v1/new-feature?mode=custom');
  assert.equal(f.requests.at(-1).options.method, 'POST');
  assert.deepEqual(JSON.parse(f.requests.at(-1).options.body),
    { selection: 42, nested: { enabled: true } });
  assert.match(f.element('#status').textContent, /CUSTOM_SCREEN/);
  f.dispatch('#refresh', 'click');
  await f.settle();
  assert.equal(f.requests.at(-1).path, '/api/v1/new-feature?mode=refresh');
});

test('emulator auto-refreshes like the ESP32: 5 min default, server delay, skip unchanged image', async () => {
  const f = fixture();
  await f.connect();
  assert.deepEqual(f.refreshTimers().map(timer => timer.delay), [300000]);

  // A reaction screen asks for an 8 s refresh.
  const reaction = { ...f.mainScreen, image_url: '/static/renders/screen_eat1.jpg', refresh_after_ms: 8000 };
  f.setHandler(async () => ({ status: 200, body: reaction }));
  f.touch(204, 290);
  await f.settle();
  assert.deepEqual(f.refreshTimers().map(timer => timer.delay), [8000]);
  assert.match(f.element('#log').textContent, /Next refresh in 8000 ms/);

  // Refresh returns a new image: downloaded, then back to the 5 minute default.
  f.setHandler(async () => ({ status: 200, body: f.mainScreen }));
  let loads = f.imageLoads();
  await f.fireRefresh();
  assert.equal(f.requests.at(-1).path, '/api/v1/screen/main');
  assert.equal(f.imageLoads(), loads + 1);
  assert.deepEqual(f.refreshTimers().map(timer => timer.delay), [300000]);

  // Same image URL on the next refresh: no JPEG download.
  loads = f.imageLoads();
  await f.fireRefresh();
  assert.equal(f.imageLoads(), loads);
  assert.match(f.element('#log').textContent, /image unchanged, skipped download/);

  // A failed refresh retries no sooner than 10 s.
  f.setHandler(async () => ({ status: 500, body: { error: 'boom' } }));
  await f.fireRefresh();
  assert.match(f.element('#status').textContent, /boom/);
  assert.ok(f.refreshTimers().every(timer => timer.delay >= 10000));

  f.dispatch('#disconnect', 'click');
  assert.equal(f.refreshTimers().length, 0);
});

test('emulator animates pet regions with server frames and pauses while a request is pending', async () => {
  const f = fixture();
  const frames = [0, 1, 2].map(n => `http://192.168.1.5:3000/static/renders/frame_120x128_${n}.jpg`);
  f.mainScreen.animations = [
    { id: 'PET_1', x: 60, y: 64, w: 120, h: 128, interval_ms: 1000, frames },
    { id: 'BAD', x: 470, y: 64, w: 120, h: 128, interval_ms: 1000, frames },
  ];
  await f.connect();
  assert.match(f.element('#log').textContent, /Ignored invalid animation/);
  assert.match(f.element('#log').textContent, /Animation frames ready: 3/);
  assert.deepEqual(f.refreshTimers().map(timer => timer.delay).sort((a, b) => a - b), [1000, 300000]);

  f.draws.length = 0;
  await f.fireTimer(1000);
  assert.deepEqual(f.draws.at(-1), { src: '/static/renders/frame_120x128_1.jpg', args: [60, 64, 120, 128] });
  await f.fireTimer(1000);
  assert.equal(f.draws.at(-1).src, '/static/renders/frame_120x128_2.jpg');
  await f.fireTimer(1000);
  assert.equal(f.draws.at(-1).src, '/static/renders/screen_abcd.jpg', 'back to frame 0 = full image');

  // While a request is pending the animation does not advance.
  let release;
  f.setHandler(() => new Promise(resolve => { release = () => resolve({ status: 200, body: f.mainScreen }); }));
  f.dispatch('#refresh', 'click');
  const before = f.draws.length;
  await f.fireTimer(1000);
  assert.equal(f.draws.length, before);
  release();
  await f.settle();

  f.dispatch('#disconnect', 'click');
  assert.equal(f.refreshTimers().length, 0);
});

test('emulator rejects external, legacy and invalid request descriptors', async () => {
  for (const descriptor of [
    { api: 'https://other.invalid/api/v1/test', method: 'GET' },
    { api: '//other.invalid/api/v1/test', method: 'GET' },
    { action: 'NEXT_DAY' },
    { api: '/api/v1/test', method: 'DELETE' },
    { api: '/api/v1/test', method: 'POST', body: [] },
    { api: '/api/v1/test', method: 'GET', body: {} },
  ]) {
    const f = fixture();
    f.mainScreen.hotspots[0] = { x1: 0, y1: 0, x2: 20, y2: 20, ...descriptor };
    await f.connect();
    assert.equal(f.element('#status').dataset.error, 'true');
    assert.equal(f.requests.length, 1);
  }
});

test('emulator reports auth errors and allows retry without storing the key', async () => {
  const f = fixture();
  f.setHandler(async () => ({ status: 401, body: { error: 'API key sai' } }));
  await f.connect();
  assert.equal(f.element('#status').dataset.error, 'true');
  assert.equal(f.element('#status').textContent, 'API key sai');
  assert.equal(f.element('#connect').disabled, false);
  assert.equal(f.element('#api-key').value, '');
  assert.equal(f.element('#disconnect').disabled, true);
});

test('emulator rolls back optimistic check on action failure and disconnect clears screen', async () => {
  const f = fixture();
  await f.connect();
  f.touch(204, 290);
  await f.settle();
  f.setHandler(async () => ({ status: 409, body: { error: 'Không thể hoàn thành' } }));
  f.touch(120, 95);
  await f.settle();
  assert.equal(f.element('#status').textContent, 'Không thể hoàn thành');
  assert.equal(f.element('#refresh').disabled, false);
  f.dispatch('#disconnect', 'click');
  assert.match(f.element('#status').textContent, /Đã ngắt/);
  assert.equal(f.element('#response').textContent, 'Chưa có dữ liệu.');
  const count = f.requests.length;
  f.touch(120, 95);
  assert.equal(f.requests.length, count);
});

test('emulator rejects malformed hotspots and logs touch misses without requests', async () => {
  const f = fixture();
  await f.connect();
  const count = f.requests.length;
  f.touch(240, 100);
  assert.equal(f.requests.length, count);
  assert.match(f.element('#log').textContent, /MISS/);
  f.setHandler(async () => ({
    status: 200, body: { ...f.mainScreen, hotspots: [{ x1: -1, y1: 0, x2: 500, y2: 320 }] },
  }));
  f.dispatch('#refresh', 'click');
  await f.settle();
  assert.equal(f.element('#status').textContent, 'Tọa độ hotspot không hợp lệ.');
  assert.equal(f.element('#refresh').disabled, false);
});
