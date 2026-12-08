import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/store.js';
import { createApp } from '../src/app.js';
import { addDays } from '../src/farm.js';
import { localDate, nextMidnight, validDate, weekStart } from '../src/time.js';
import sharp from 'sharp';
import { pricesScreenSvg, taskScreenBadges } from '../src/render.js';

const password = 'test-parent-password-123';
const apiKey = 'test-device-key-at-least-24-characters';

async function fixture(t, initial = '2026-10-25T16:59:59Z') {
  let now = new Date(initial);
  const store = new Store(':memory:', () => now);
  const app = createApp({ store, parentPassword: password, deviceApiKey: apiKey,
    logger: { error: error => assert.fail(`Unexpected server error: ${error.stack}`) } });
  store.maintain();
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    store.close();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  async function request(path, { method = 'GET', body, device = false, auth = true, csrf = true } = {}) {
    const response = await fetch(`${base}/api${path}`, {
      method, headers: {
        'Content-Type': 'application/json',
        ...(csrf ? { 'X-Requested-With': 'Bonba' } : {}),
        ...(auth && cookie ? { Cookie: cookie } : {}),
        ...(device ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const json = await response.json();
    return { status: response.status, body: json, headers: response.headers };
  }
  const login = await request('/login', { method: 'POST', body: { password } });
  assert.equal(login.status, 200);
  cookie = login.headers.get('set-cookie').split(';')[0];
  async function child(name = 'Bé An') {
    const result = await request('/children', { method: 'POST', body: { name } });
    assert.equal(result.status, 201);
    return result.body.id;
  }
  async function task(childId, stars = 5, date = store.today()) {
    const result = await request(`/children/${childId}/tasks`, { method: 'POST', body: { title: 'Đọc sách', stars, date, time: '19:00' } });
    assert.equal(result.status, 201);
    return result.body;
  }
  return { store, request, child, task, base, setNow: value => { now = new Date(value); } };
}

test('Vietnam date, Monday boundary and midnight calculation', () => {
  assert.equal(localDate(new Date('2026-10-25T16:59:59Z')), '2026-10-25');
  assert.equal(localDate(new Date('2026-10-25T17:00:00Z')), '2026-10-26');
  assert.equal(weekStart('2026-10-25'), '2026-10-19');
  assert.equal(weekStart('2026-10-26'), '2026-10-26');
  assert.equal(nextMidnight(new Date('2026-10-25T16:59:59Z')).toISOString(), '2026-10-25T17:00:00.000Z');
  assert.equal(validDate('2026-02-30'), false);
  assert.equal(validDate('2028-02-29'), true);
});

test('bonus stars are immediately spendable, logged, and unaffected by task approval', async t => {
  const f = await fixture(t);
  const childId = await f.child();
  const task = await f.task(childId, 3);
  await f.request(`/tasks/${task.id}`, { method: 'PATCH', body: { completed: true } });
  const result = await f.request(`/children/${childId}/bonuses`, {
    method: 'POST', body: { amount: 10, reason: 'Giúp đỡ em', request_id: 'bonus-one' },
  });
  assert.equal(result.status, 201);
  assert.equal(result.body.balance, 10);
  assert.equal(result.body.bonus.amount, 10);
  const snapshot = (await f.request('/device/dashboard', { device: true })).body;
  assert.equal(snapshot.children[0].balance, 10);
  assert.equal(snapshot.children[0].awaiting_approval, 3);
  const history = (await f.request(`/children/${childId}/history`)).body;
  assert.equal(history.ledger[0].kind, 'bonus');
  assert.equal(history.ledger[0].description, 'Thưởng đặc biệt: Giúp đỡ em');
  assert.equal(history.ledger[0].amount, 10);
  assert.equal((await f.request(`/children/${childId}/redemptions`, {
    method: 'POST', body: { title: 'Quà', cost: 8, request_id: 'redeem-bonus' },
  })).status, 201);
  assert.equal(f.store.balance(childId), 2);
  f.store.maintain();
  assert.equal(f.store.balance(childId), 2);
});

test('bonus retries credit once and request IDs cannot be reused for different data', async t => {
  const f = await fixture(t);
  const childId = await f.child();
  const otherId = await f.child('Bé Bình');
  const body = { amount: 7, reason: 'Thưởng đặc biệt', request_id: 'bonus-retry' };
  const send = (data = body, target = childId) => f.request(`/children/${target}/bonuses`, { method: 'POST', body: data });
  const results = await Promise.all([send(), send()]);
  assert.deepEqual(results.map(result => result.status), [201, 201]);
  assert.equal(results[0].body.bonus.id, results[1].body.bonus.id);
  assert.equal(f.store.balance(childId), 7);
  assert.equal(f.store.get("SELECT COUNT(*) AS n FROM ledger WHERE kind='bonus'").n, 1);
  for (const changes of [{ amount: 8 }, { reason: 'Khác' }]) {
    assert.equal((await send({ ...body, ...changes })).status, 409);
  }
  assert.equal((await send(body, otherId)).status, 409);
  await f.request(`/children/${childId}`, { method: 'PUT', body: { name: 'An', active: false } });
  assert.equal((await send({ ...body, request_id: 'bonus-hidden-child' })).status, 201);
  assert.equal(f.store.balance(childId), 14);
});

test('bonus endpoint requires parent authentication and validates amount, reason and request ID', async t => {
  const f = await fixture(t);
  const childId = await f.child();
  const path = `/children/${childId}/bonuses`;
  const body = { amount: 5, reason: 'Ngoan', request_id: 'valid-bonus' };
  for (const amount of [0, -1, 1.5, '5', null, 1000001]) {
    assert.equal((await f.request(path, { method: 'POST', body: { ...body, amount } })).status, 400);
  }
  for (const changes of [{ reason: '' }, { reason: ' '.repeat(5) }, { reason: 'a'.repeat(161) }, { request_id: '' }]) {
    assert.equal((await f.request(path, { method: 'POST', body: { ...body, ...changes } })).status, 400);
  }
  assert.equal((await f.request(path, { method: 'POST', body, auth: false, device: true })).status, 401);
  assert.equal((await f.request(path, { method: 'POST', body, csrf: false })).status, 403);
  assert.equal((await f.request('/children/999999/bonuses', { method: 'POST', body })).status, 404);
  assert.equal(f.store.balance(childId), 0);
  assert.equal((await f.request(path, { method: 'POST', body: { ...body, amount: 1000000 } })).status, 201);
  assert.equal(f.store.balance(childId), 1000000);
});

test('parent applies current matching templates to an already-generated empty day without duplicates', async t => {
  const f = await fixture(t, '2026-10-26T01:00:00Z');
  const childId = await f.child();
  const otherChild = await f.child('Bé Bình');
  for (const [target, title, weekdays, active] of [
    [childId, 'Đọc sách', [1], true],
    [childId, 'Việc thứ Ba', [2], true],
    [childId, 'Mẫu tạm dừng', [1], false],
    [otherChild, 'Việc trẻ khác', [1], true],
  ]) {
    assert.equal((await f.request(`/children/${target}/templates`, {
      method: 'POST', body: { title, stars: 4, time: '19:00', weekdays, active },
    })).status, 201);
  }
  const path = `/children/${childId}/tasks/apply-templates`;
  const request = () => f.request(path, { method: 'POST', body: { date: '2026-10-26' } });
  assert.deepEqual((await f.request(`/children/${childId}/tasks?date=2026-10-26`)).body, []);
  const results = await Promise.all([request(), request()]);
  assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
  const created = results.find(result => result.status === 201).body;
  assert.equal(created.length, 1);
  assert.equal(created[0].title, 'Đọc sách');
  assert.equal(created[0].stars, 4);
  assert.equal(created[0].time, '19:00');
  assert.equal(created[0].completed, 0);
  assert.equal((await f.request('/device/dashboard', { device: true })).body.children[0].tasks.length, 1);
  await f.request(`/tasks/${created[0].id}`, { method: 'DELETE', body: {} });
  const reapplied = await request();
  assert.equal(reapplied.status, 201);
  assert.notEqual(reapplied.body[0].id, created[0].id);
  assert.equal(reapplied.body[0].completed, 0);
});

test('applying templates reports missing matches and validates date, child and parent authentication', async t => {
  const f = await fixture(t);
  const childId = await f.child();
  const path = `/children/${childId}/tasks/apply-templates`;
  assert.equal((await f.request(path, { method: 'POST', body: { date: '2026-10-25' } })).status, 409);
  assert.equal((await f.request(path, { method: 'POST', body: { date: '2026-02-30' } })).status, 400);
  assert.equal((await f.request(path, { method: 'POST', body: { date: '2026-10-25' }, auth: false, device: true })).status, 401);
  assert.equal((await f.request(path, { method: 'POST', body: { date: '2026-10-25' }, csrf: false })).status, 403);
  assert.equal((await f.request('/children/99999/tasks/apply-templates', {
    method: 'POST', body: { date: '2026-10-25' },
  })).status, 404);
  await f.task(childId);
  assert.equal((await f.request(path, { method: 'POST', body: { date: '2026-10-25' } })).status, 409);
});

test('applying templates to a past empty day starts incomplete and credits only after approval', async t => {
  const f = await fixture(t, '2026-11-02T01:00:00Z');
  const childId = await f.child();
  await f.request(`/children/${childId}/tasks?date=2026-10-26`);
  await f.request(`/children/${childId}/templates`, {
    method: 'POST', body: { title: 'Đọc sách', stars: 6, weekdays: [1] },
  });
  const applied = await f.request(`/children/${childId}/tasks/apply-templates`, {
    method: 'POST', body: { date: '2026-10-26' },
  });
  assert.equal(applied.status, 201);
  assert.equal(f.store.balance(childId), 0);
  const taskId = applied.body[0].id;
  assert.equal(applied.body[0].completed, 0);
  await f.request(`/tasks/${taskId}`, { method: 'PATCH', body: { completed: true } });
  assert.equal(f.store.balance(childId), 0);
  await f.request(`/tasks/${taskId}/approve`, { method: 'POST', body: {} });
  f.store.maintain();
  assert.equal(f.store.balance(childId), 6);
});

test('aggregate device API includes all active children, tasks and awaiting approval', async t => {
  const f = await fixture(t);
  const a = await f.child();
  const b = await f.child('Bé Bình');
  const task = await f.task(a, 7);
  await f.task(b, 3);
  const completed = await f.request(`/device/tasks/${task.id}`, { method: 'PATCH', device: true, body: { completed: true } });
  assert.equal(completed.status, 200);
  const result = await f.request('/device/dashboard', { device: true, auth: false });
  assert.equal(result.status, 200);
  assert.equal(result.body.date, '2026-10-25');
  assert.equal(result.body.children.length, 2);
  assert.equal(result.body.children[0].tasks.length, 1);
  assert.equal(result.body.children[1].tasks.length, 1);
  assert.equal(result.body.children[0].awaiting_approval, 7);
  assert.equal(result.body.children[0].balance, 0);
  assert.equal(result.body.rewards, undefined);
  assert.equal(result.body.next_settlement_at, undefined);
  assert.equal(result.body.children[0].pending_stars, undefined);
});

test('device can update tasks within the last 7 days, but not older or future days', async t => {
  const f = await fixture(t);
  const childId = await f.child();
  const thisWeek = '2026-10-20';
  const oldTask = await f.task(childId, 4, thisWeek);
  const previousWeekTask = await f.task(childId, 2, '2026-10-18');
  const futureTask = await f.task(childId, 3, '2026-10-26');

  const snapshot = await f.request(`/device/dashboard?date=${thisWeek}`, {
    device: true, auth: false,
  });
  assert.equal(snapshot.status, 200);
  assert.equal(snapshot.body.date, thisWeek);
  assert.equal(snapshot.body.children[0].tasks[0].id, oldTask.id);

  const update = await f.request(`/device/tasks/${oldTask.id}`, {
    method: 'PATCH', device: true, auth: false, body: { completed: true },
  });
  assert.equal(update.status, 200);

  const previousWeekUpdate = await f.request(`/device/tasks/${previousWeekTask.id}`, {
    method: 'PATCH', device: true, auth: false, body: { completed: true },
  });
  assert.equal(previousWeekUpdate.status, 409);

  const futureUpdate = await f.request(`/device/tasks/${futureTask.id}`, {
    method: 'PATCH', device: true, auth: false, body: { completed: true },
  });
  assert.equal(futureUpdate.status, 409);

  const futureSnapshot = await f.request('/device/dashboard?date=2026-10-26', {
    device: true, auth: false,
  });
  assert.equal(futureSnapshot.status, 400);

  const previousWeekSnapshot = await f.request('/device/dashboard?date=2026-10-18', {
    device: true, auth: false,
  });
  assert.equal(previousWeekSnapshot.status, 400);

  const invalidDate = await f.request('/device/dashboard?date=2026-02-30', {
    device: true, auth: false,
  });
  assert.equal(invalidDate.status, 400);
});

test('recurring tasks are generated once, use weekdays, preserve daily overrides and do not resurrect deleted tasks', async t => {
  const f = await fixture(t, '2026-10-25T10:00:00Z');
  const childId = await f.child();
  const result = await f.request(`/children/${childId}/templates`, {
    method: 'POST', body: { title: 'Đánh răng', stars: 2, weekdays: [1, 3, 5], time: '07:00' },
  });
  assert.equal(result.status, 201);
  f.setNow('2026-10-25T17:00:00Z');
  const monday = await f.request('/device/dashboard', { device: true });
  const task = monday.body.children[0].tasks[0];
  assert.equal(task.title, 'Đánh răng');
  await f.request(`/tasks/${task.id}`, { method: 'PATCH', body: { title: 'Đánh răng kỹ', stars: 3 } });
  await f.request(`/templates/${result.body.id}`, {
    method: 'PUT', body: { title: 'Mẫu mới', stars: 5, weekdays: [1, 3, 5], time: '08:00', active: true },
  });
  const sameDay = await f.request('/device/dashboard', { device: true });
  assert.equal(sameDay.body.children[0].tasks.length, 1);
  assert.equal(sameDay.body.children[0].tasks[0].title, 'Đánh răng kỹ');
  await f.request(`/tasks/${task.id}`, { method: 'DELETE', body: {} });
  const deleted = await f.request('/device/dashboard', { device: true });
  assert.equal(deleted.body.children[0].tasks.length, 0);
  f.setNow('2026-10-26T17:00:00Z');
  assert.equal((await f.request('/device/dashboard', { device: true })).body.children[0].tasks.length, 0);
  f.setNow('2026-10-27T17:00:00Z');
  const wednesday = await f.request('/device/dashboard', { device: true });
  assert.equal(wednesday.body.children[0].tasks[0].title, 'Mẫu mới');
  assert.equal(wednesday.body.children[0].tasks[0].stars, 5);
});

test('credentials, CSRF, logout and device write scope are enforced', async t => {
  const f = await fixture(t);
  const childId = await f.child();
  const old = await f.task(childId, 2, '2026-10-24');
  const today = await f.task(childId);
  assert.equal((await f.request('/dashboard', { auth: false })).status, 401);
  assert.equal((await f.request('/device/dashboard', { auth: false })).status, 401);
  assert.equal((await f.request('/children', { method: 'POST', body: { name: 'X' }, csrf: false })).status, 403);
  assert.equal((await f.request('/login', { method: 'POST', body: { password: 'wrong' }, auth: false })).status, 401);
  assert.equal((await f.request(`/device/tasks/${old.id}`, { method: 'PATCH', device: true, body: { completed: true } })).status, 200);
  assert.equal((await f.request(`/device/tasks/${today.id}`, { method: 'PATCH', device: true, body: { completed: true, stars: 100 } })).status, 400);
  assert.equal((await f.request('/children', { method: 'POST', device: true, auth: false, body: { name: 'X' } })).status, 401);
  assert.equal((await f.request('/logout', { method: 'POST', body: {} })).status, 200);
  assert.equal((await f.request('/dashboard')).status, 401);
});

test('invalid input is rejected, SQL values are bound, and archived children remain manageable', async t => {
  const f = await fixture(t);
  const childId = await f.child("An'); DROP TABLE tasks; --");
  const invalidBodies = [
    { title: '', stars: 1, date: '2026-10-25' },
    { title: 'X', stars: -1, date: '2026-10-25' },
    { title: 'X', stars: 1.5, date: '2026-10-25' },
    { title: 'X', stars: 1, date: '2026-02-30' },
    { title: 'X', stars: 1, date: '2026-10-25', time: '25:00' },
  ];
  for (const body of invalidBodies) {
    assert.equal((await f.request(`/children/${childId}/tasks`, { method: 'POST', body })).status, 400);
  }
  assert.equal((await f.request(`/children/${childId}/templates`, {
    method: 'POST', body: { title: 'X', stars: 1, weekdays: [1, 1] },
  })).status, 400);
  const task = await f.task(childId);
  assert.equal((await f.request(`/tasks/${task.id}`, { method: 'PATCH', body: { completed: 'true' } })).status, 400);
  await f.request(`/children/${childId}`, { method: 'PUT', body: { name: 'An', active: false } });
  assert.equal((await f.request('/device/dashboard', { device: true })).body.children.length, 0);
  assert.equal((await f.request('/dashboard')).body.all_children.length, 1);
  assert.equal((await f.request(`/device/tasks/${task.id}`, { method: 'PATCH', device: true, body: { completed: true } })).status, 409);
});

test('redemptions reject insufficient funds and conflicting request IDs', async t => {
  const f = await fixture(t);
  const childId = await f.child();
  const task = await f.task(childId, 10);
  await f.request(`/tasks/${task.id}`, { method: 'PATCH', body: { completed: true } });
  const redeem = (requestId, title = 'Sách', cost = 7) => f.request(`/children/${childId}/redemptions`, {
    method: 'POST', body: { title, cost, request_id: requestId },
  });
  const rejected = await redeem('one');
  assert.equal(rejected.status, 409);
  assert.equal(rejected.body.error, 'Chưa đủ sao để đổi quà.');
  await f.request(`/tasks/${task.id}/approve`, { method: 'POST', body: {} });
  const concurrent = await Promise.all([redeem('one'), redeem('two')]);
  assert.deepEqual(concurrent.map(item => item.status).sort(), [201, 409]);
  assert.equal(f.store.balance(childId), 3);
  const winner = concurrent.find(item => item.status === 201).body.request_id;
  const retry = await redeem(winner);
  assert.equal(retry.status, 201);
  assert.equal(f.store.balance(childId), 3);
  assert.equal((await redeem(winner, 'Bút', 7)).status, 409);
  assert.equal((await redeem(winner, 'Sách', 2)).status, 409);
  const another = await f.child('Bé B');
  const conflict = await f.request(`/children/${another}/redemptions`, {
    method: 'POST', body: { title: 'Sách', cost: 7, request_id: winner },
  });
  assert.equal(conflict.status, 409);
  for (const body of [{ title: '', cost: 1 }, { title: 'Quà', cost: 0 }, { title: 'Quà', cost: 1.5 }]) {
    const invalid = await f.request(`/children/${childId}/redemptions`, {
      method: 'POST', body: { ...body, request_id: 'invalid' },
    });
    assert.equal(invalid.status, 400);
  }
  const history = (await f.request(`/children/${childId}/history`)).body;
  assert.equal(history.redemptions[0].title, 'Sách');
  assert.equal(history.redemptions[0].cost, 7);
  assert.equal(history.ledger[0].description, 'Đổi quà: Sách');
});

test('database, sessions and approved balances survive reopening', () => {
  const folder = mkdtempSync(join(tmpdir(), 'bonba-test-'));
  const filename = join(folder, 'state.sqlite');
  let store;
  try {
    store = new Store(filename, () => new Date('2026-10-25T01:00:00Z'));
    store.run('INSERT INTO children(name) VALUES(?)', 'An');
    const task = store.addTask(1, '2026-10-25', { title: 'Đọc sách', stars: 9, time: '' });
    store.editTask(task.id, { completed: 1 });
    store.approveTask(task.id);
    store.run('INSERT INTO sessions(token_hash,expires_at) VALUES(?,?)', 'test-hash', Date.now() + 10000);
    store.close();
    store = new Store(filename, () => new Date('2026-10-26T01:00:00Z'));
    store.maintain();
    assert.equal(store.balance(1), 9);
    assert.equal(store.get('SELECT COUNT(*) AS n FROM sessions').n, 1);
    store.close();
    store = new Store(filename, () => new Date('2026-10-27T01:00:00Z'));
    store.maintain();
    assert.equal(store.balance(1), 9);
  } finally {
    store?.close();
    rmSync(folder, { recursive: true });
  }
});

const approve = (f, id) => f.request(`/tasks/${id}/approve`, { method: 'POST', body: {} });

test('approval credits once, unapproval reverses, device cannot uncheck approved', async t => {
  const f = await fixture(t);
  const childId = await f.child();
  const task = await f.task(childId, 5);
  const done = await f.request(`/device/tasks/${task.id}`, { method: 'PATCH', device: true, body: { completed: true } });
  assert.equal(done.status, 200);
  assert.equal(f.store.balance(childId), 0);
  assert.equal(done.body.dashboard.children[0].awaiting_approval, 5);
  assert.equal((await f.request('/approvals')).body.tasks[0].child_name, 'Bé An');
  assert.equal((await approve(f, task.id)).status, 200);
  assert.equal((await approve(f, task.id)).status, 200);
  assert.equal(f.store.balance(childId), 5);
  const ledger = f.store.get('SELECT * FROM ledger WHERE kind=?', 'task');
  assert.equal(ledger.description, `Duyệt: Đọc sách (${f.store.today()})`);
  const undo = await f.request(`/device/tasks/${task.id}`, { method: 'PATCH', device: true, body: { completed: false } });
  assert.equal(undo.status, 409);
  assert.equal(undo.body.error, 'Ba mẹ đã duyệt việc này rồi.');
  const unapproved = await f.request(`/tasks/${task.id}/unapprove`, { method: 'POST', body: {} });
  assert.equal(unapproved.body.approved_at, null);
  await f.request(`/tasks/${task.id}/unapprove`, { method: 'POST', body: {} });
  assert.equal(f.store.balance(childId), 0);
  assert.equal(f.store.get('SELECT COUNT(*) AS n FROM ledger WHERE kind=?', 'task_reversal').n, 1);
  assert.equal((await f.request('/approvals')).body.tasks.length, 1);
  const notDone = await f.task(childId, 2);
  const refused = await approve(f, notDone.id);
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error, 'Việc chưa được đánh dấu xong.');
  const combined = await f.request(`/tasks/${notDone.id}`, { method: 'PATCH', body: { completed: true, approve: true } });
  assert.equal(combined.status, 200);
  assert.equal(f.store.balance(childId), 2);
});

test('parent edits on approved task write corrections and delete reverses', async t => {
  const f = await fixture(t);
  const childId = await f.child();
  const task = await f.task(childId, 5);
  await f.request(`/tasks/${task.id}`, { method: 'PATCH', body: { completed: true, approve: true } });
  assert.equal(f.store.balance(childId), 5);
  await f.request(`/tasks/${task.id}`, { method: 'PATCH', body: { stars: 8 } });
  assert.equal(f.store.balance(childId), 8);
  const correction = f.store.get('SELECT * FROM ledger WHERE kind=?', 'correction');
  assert.equal(correction.amount, 3);
  await f.request(`/tasks/${task.id}`, { method: 'DELETE', body: {} });
  assert.equal(f.store.balance(childId), 0);
  assert.equal(f.store.get('SELECT COUNT(*) AS n FROM ledger WHERE kind=?', 'task_reversal').n, 1);
  assert.equal((await f.request('/approvals')).body.tasks.length, 0);
  const second = await f.task(childId, 4);
  await f.request(`/tasks/${second.id}`, { method: 'PATCH', body: { completed: true, approve: true } });
  await f.request(`/tasks/${second.id}`, { method: 'PATCH', body: { completed: false } });
  assert.equal(f.store.balance(childId), 0);
  assert.equal(f.store.get('SELECT approved_at FROM tasks WHERE id=?', second.id).approved_at, null);
});

test('approve-all approves only that child\'s pending tasks', async t => {
  const f = await fixture(t);
  const a = await f.child();
  const b = await f.child('Bé Bình');
  for (const stars of [1, 2]) {
    const item = await f.task(a, stars);
    await f.request(`/tasks/${item.id}`, { method: 'PATCH', body: { completed: true } });
  }
  await f.task(a, 9);
  const other = await f.task(b, 4);
  await f.request(`/tasks/${other.id}`, { method: 'PATCH', body: { completed: true } });
  const result = await f.request(`/children/${a}/approve-all`, { method: 'POST', body: {} });
  assert.deepEqual(result.body, { approved: 2 });
  assert.equal(f.store.balance(a), 3);
  assert.equal(f.store.balance(b), 0);
  assert.equal((await f.request(`/children/${a}/approve-all`, { method: 'POST', body: {} })).body.approved, 0);
  assert.equal((await f.request('/approvals')).body.tasks.length, 1);
});

test('device may edit the last 7 days only', async t => {
  const f = await fixture(t, '2026-10-28T03:00:00Z');
  const childId = await f.child();
  const patch = id => f.request(`/device/tasks/${id}`, { method: 'PATCH', device: true, body: { completed: true } });
  const ok = await f.task(childId, 1, '2026-10-22');
  const tooOld = await f.task(childId, 1, '2026-10-21');
  const future = await f.task(childId, 1, '2026-10-29');
  assert.equal((await patch(ok.id)).status, 200);
  assert.equal((await patch(tooOld.id)).status, 409);
  assert.equal((await patch(future.id)).status, 409);
});

test('negative balance allowed after unapprove when stars were spent', async t => {
  const f = await fixture(t);
  const childId = await f.child();
  const task = await f.task(childId, 10);
  await f.request(`/tasks/${task.id}`, { method: 'PATCH', body: { completed: true, approve: true } });
  assert.equal((await f.request(`/children/${childId}/redemptions`, {
    method: 'POST', body: { title: 'Quà', cost: 8, request_id: 'neg-1' },
  })).status, 201);
  assert.equal(f.store.balance(childId), 2);
  await f.request(`/tasks/${task.id}/unapprove`, { method: 'POST', body: {} });
  assert.equal(f.store.balance(childId), -8);
});

test('legacy settlement data migrates once', () => {
  const folder = mkdtempSync(join(tmpdir(), 'bonba-test-'));
  const filename = join(folder, 'state.sqlite');
  const clock = () => new Date('2026-10-22T01:00:00Z');
  let store;
  try {
    store = new Store(filename, clock);
    store.run('INSERT INTO children(name) VALUES(?)', 'An');
    const settled = store.addTask(1, '2026-10-14', { title: 'Cũ', stars: 6, time: '' });
    const current = store.addTask(1, '2026-10-21', { title: 'Mới', stars: 4, time: '' });
    store.run('UPDATE tasks SET completed=1 WHERE id IN (?,?)', settled.id, current.id);
    store.credit(1, 6, 'weekly', 'Chốt sao tuần 2026-10-12');
    store.close();
    const raw = new DatabaseSync(filename);
    raw.exec(`CREATE TABLE settlements (child_id INTEGER NOT NULL, week_start TEXT NOT NULL,
      created_at TEXT NOT NULL, PRIMARY KEY(child_id,week_start));
      INSERT INTO settlements VALUES (1,'2026-10-12','2026-10-19T00:00:00Z');`);
    raw.close();
    store = new Store(filename, clock);
    assert.equal(store.balance(1), 10);
    assert.equal(store.get('SELECT COUNT(*) AS n FROM tasks WHERE approved_at IS NULL').n, 0);
    assert.equal(store.get("SELECT COUNT(*) AS n FROM sqlite_master WHERE name='settlements'").n, 0);
    assert.equal(store.get('SELECT description FROM ledger WHERE kind=?', 'migration').description, 'Chuyển sang duyệt ngay');
    store.close();
    store = new Store(filename, clock);
    assert.equal(store.balance(1), 10);
  } finally {
    store?.close();
    rmSync(folder, { recursive: true });
  }
});

test('real legacy schema (no approved_at) upgrades once with exact balances', () => {
  const folder = mkdtempSync(join(tmpdir(), 'bonba-test-'));
  const filename = join(folder, 'state.sqlite');
  const clock = () => new Date('2026-10-22T01:00:00Z');
  let store;
  try {
    const raw = new DatabaseSync(filename);
    raw.exec(`
      CREATE TABLE children (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
      );
      CREATE TABLE tasks (
        id INTEGER PRIMARY KEY, child_id INTEGER NOT NULL REFERENCES children(id),
        date TEXT NOT NULL, template_id INTEGER,
        title TEXT NOT NULL, stars INTEGER NOT NULL CHECK(stars BETWEEN 0 AND 1000),
        time TEXT NOT NULL DEFAULT '', completed INTEGER NOT NULL DEFAULT 0 CHECK(completed IN (0,1)),
        deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),
        completed_at TEXT, updated_at TEXT NOT NULL
      );
      CREATE TABLE settlements (
        child_id INTEGER NOT NULL REFERENCES children(id), week_start TEXT NOT NULL,
        created_at TEXT NOT NULL, PRIMARY KEY(child_id,week_start)
      );
      CREATE TABLE ledger (
        id INTEGER PRIMARY KEY, child_id INTEGER NOT NULL REFERENCES children(id),
        amount INTEGER NOT NULL, kind TEXT NOT NULL, description TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE game_profiles (
        child_id INTEGER PRIMARY KEY REFERENCES children(id) ON DELETE CASCADE,
        exp INTEGER NOT NULL DEFAULT 0, level INTEGER NOT NULL DEFAULT 1,
        heart INTEGER NOT NULL DEFAULT 100, energy INTEGER NOT NULL DEFAULT 100,
        gold INTEGER NOT NULL DEFAULT 0, streak INTEGER NOT NULL DEFAULT 0, last_streak_date TEXT,
        heart_updated_at TEXT NOT NULL, energy_updated_at TEXT NOT NULL,
        energy_day_ticks INTEGER NOT NULL DEFAULT 0,
        health INTEGER NOT NULL DEFAULT 100, health_updated_at TEXT
      );
      CREATE TABLE game_task_rewards (
        task_id INTEGER PRIMARY KEY REFERENCES tasks(id),
        child_id INTEGER NOT NULL REFERENCES children(id),
        exp INTEGER NOT NULL, gold INTEGER NOT NULL, created_at TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
      );
      INSERT INTO children(id,name) VALUES (1,'An'),(2,'Bình');
      INSERT INTO tasks(id,child_id,date,title,stars,completed,completed_at,updated_at) VALUES
        (1,1,'2026-10-14','Tuần đã chốt',6,1,'2026-10-14T10:00:00Z','2026-10-14T10:00:00Z'),
        (2,1,'2026-10-05','Tuần cũ chưa chốt',3,1,'2026-10-05T10:00:00Z','2026-10-05T10:00:00Z'),
        (3,1,'2026-10-21','Tuần này',4,1,'2026-10-21T10:00:00Z','2026-10-21T10:00:00Z'),
        (4,1,'2026-10-23','Cuối tuần này',2,1,'2026-10-21T10:00:00Z','2026-10-21T10:00:00Z'),
        (5,1,'2026-10-20','Chưa xong',5,0,NULL,'2026-10-20T10:00:00Z');
      INSERT INTO settlements VALUES (1,'2026-10-12','2026-10-19T00:00:00Z');
      INSERT INTO ledger(child_id,amount,kind,description,created_at) VALUES
        (1,6,'weekly','Chốt sao tuần 2026-10-12','2026-10-19T00:00:00Z'),
        (1,-2,'correction','Điều chỉnh','2026-10-20T00:00:00Z');
      INSERT INTO game_profiles(child_id,exp,gold,heart_updated_at,energy_updated_at)
        VALUES (1,500,77,'2026-10-20T00:00:00Z','2026-10-20T00:00:00Z');
      INSERT INTO game_task_rewards VALUES (1,1,100,15,'2026-10-14T10:00:00Z',1);`);
    raw.close();
    store = new Store(filename, clock);
    assert.equal(store.balance(1), 4 + 3 + 4 + 2);
    assert.equal(store.balance(2), 0);
    const rows = store.all("SELECT child_id,amount FROM ledger WHERE kind='migration'");
    assert.deepEqual(rows.map(r => ({ ...r })), [{ child_id: 1, amount: 9 }]);
    assert.equal(store.get('SELECT COUNT(*) AS n FROM tasks WHERE completed=1 AND approved_at IS NULL').n, 0);
    assert.equal(store.get('SELECT approved_at FROM tasks WHERE id=5').approved_at, null);
    assert.equal(store.get("SELECT COUNT(*) AS n FROM sqlite_master WHERE name IN ('settlements','game_profiles','game_task_rewards')").n, 0);
    const ledgerCount = store.get('SELECT COUNT(*) AS n FROM ledger').n;
    store.close();
    store = new Store(filename, clock);
    assert.equal(store.balance(1), 13);
    assert.equal(store.get('SELECT COUNT(*) AS n FROM ledger').n, ledgerCount);
  } finally {
    store?.close();
    rmSync(folder, { recursive: true });
  }
});

test('task screen offers no task hotspots outside the device edit window', async t => {
  const f = await fixture(t);
  const childId = await f.child();
  const today = f.store.today();
  const old = addDays(today, -8);
  await f.task(childId, 2, old);
  await f.task(childId, 2, today);
  await f.task(childId, 2, addDays(today, -6));
  const hot = async date => (await f.request(`/v1/screen/tasks?child=${childId}&date=${date}`,
    { device: true, auth: false })).body.hotspots;
  assert.equal((await hot(old)).filter(h => h.taskId).length, 0);
  assert.deepEqual((await hot(old)).map(h => h.id), ['BTN_PREV_DAY', 'BTN_NEXT_DAY', 'BTN_BACK_HOME']);
  assert.equal((await hot(today)).filter(h => h.taskId).length, 1);
  assert.equal((await hot(addDays(today, -6))).filter(h => h.taskId).length, 1, 'the oldest editable day keeps its hotspot');
});

test('farm action requires an active child', async t => {
  const f = await fixture(t);
  const childId = await f.child();
  await f.request(`/children/${childId}`, { method: 'PUT', body: { name: 'An', active: false } });
  const res = await f.request('/v1/action/farm', { method: 'POST', device: true, auth: false,
    body: { child: childId, slot: 0, action: 'clear' } });
  assert.equal(res.status, 404);
  assert.equal(res.body.error ?? res.body.message, 'Không tìm thấy trẻ đang hoạt động.');
});

test('login throttling, cookie attributes and static UI headers', async t => {
  const f = await fixture(t);
  const login = await f.request('/login', { method: 'POST', body: { password } });
  assert.match(login.headers.get('set-cookie'), /HttpOnly/);
  assert.match(login.headers.get('set-cookie'), /SameSite=Strict/);
  for (let i = 0; i < 10; i++) {
    assert.equal((await f.request('/login', { method: 'POST', body: { password: 'wrong' } })).status, 401);
  }
  assert.equal((await f.request('/login', { method: 'POST', body: { password } })).status, 429);
  const page = await fetch(f.base);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(await page.text(), /Góc của cha mẹ/);
});

test('new inactive children stay hidden from devices', async t => {
  const f = await fixture(t);
  const child = await f.request('/children', { method: 'POST', body: { name: 'Bé An', active: false } });
  assert.equal(child.body.active, 0);
  const device = await f.request('/device/dashboard', { device: true });
  assert.deepEqual(device.body.children, []);
  const parent = await f.request('/dashboard');
  assert.equal((await f.request('/rewards', { method: 'POST', body: { title: 'Quà', cost: 5 } })).status, 404);
  assert.equal(parent.body.all_children[0].balance, 0);
});

test('emulator is served without exposing device credentials and uses same-origin static assets', async t => {
  const f = await fixture(t);
  for (const path of ['/emulator', '/emulator/']) {
    const response = await fetch(`${f.base}${path}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/html/);
    const html = await response.text();
    assert.match(html, /width="480" height="320"/);
    assert.match(html, /\/emulator\/app.js/);
    assert.ok(!html.includes(apiKey));
    assert.match(response.headers.get('content-security-policy'), /script-src 'self'/);
  }
  for (const path of ['/emulator/app.js', '/emulator/style.css']) {
    const response = await fetch(`${f.base}${path}`);
    assert.equal(response.status, 200);
    assert.ok(!(await response.text()).includes(apiKey));
  }
  const page = await fetch(f.base);
  assert.match(await page.text(), /href="\/emulator"/);
});

const SCREEN_IMAGE = /^http:\/\/.+\/static\/renders\/screen_[a-f0-9]{20}\.jpg$/;
function deviceExecutor(f) {
  return async hotspot => {
    assert.ok(hotspot, 'hotspot exists');
    assert.ok(hotspot.api.startsWith('/api/v1/'), hotspot.api);
    assert.equal(hotspot.action, undefined);
    const result = await f.request(hotspot.api.slice(4), {
      method: hotspot.method, body: hotspot.body, device: true, auth: false, csrf: false,
    });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.match(result.body.image_url, SCREEN_IMAGE);
    assert.ok(result.body.hotspots.length <= 12, `${result.body.screen_type}: ${result.body.hotspots.length} hotspots`);
    for (const item of result.body.hotspots) assert.ok(item.api.startsWith('/api/v1/'), item.api);
    return result;
  };
}
const bonus = (f, childId, amount, id) => f.request(`/children/${childId}/bonuses`, {
  method: 'POST', body: { amount, reason: 'Thưởng', request_id: id } });

test('all hotspot requests can be executed directly and return the next screen', async t => {
  const f = await fixture(t, '2026-10-27T03:00:00Z');
  const childId = await f.child('Bé An');
  const task = await f.task(childId);
  await bonus(f, childId, 10, 'walk');
  const execute = deviceExecutor(f);
  const plot = screen => screen.body.hotspots.find(item => item.id === `PLOT_${childId}_0`);
  // Farm cycle: main -> seeds -> plant -> water -> (next day) water -> (next day) sell.
  const main = await execute({ api: '/api/v1/screen/main', method: 'GET' });
  assert.equal(main.body.screen_url, '/api/v1/screen/main');
  const seeds = await execute(plot(main));
  assert.equal(seeds.body.screen_type, 'SEEDS_SCREEN');
  assert.equal(seeds.body.hotspots.length, 4);
  const balances = [f.store.balance(childId)];
  const planted = await execute(seeds.body.hotspots.find(item => item.body?.crop === 'cai'));
  assert.equal(planted.body.screen_type, 'MAIN_SCREEN');
  assert.equal(planted.body.notice, 'Đã gieo Rau cải!');
  balances.push(f.store.balance(childId));
  assert.deepEqual(plot(planted).body, { child: childId, slot: 0, action: 'water' }, 'water hotspot present');
  await execute(plot(planted));
  balances.push(f.store.balance(childId));
  f.setNow('2026-10-28T03:00:00Z');
  const nextDay = await execute({ api: '/api/v1/screen/main', method: 'GET' });
  await execute(plot(nextDay));
  balances.push(f.store.balance(childId));
  f.setNow('2026-10-29T03:00:00Z');
  const ripeDay = await execute({ api: '/api/v1/screen/main', method: 'GET' });
  assert.equal(plot(ripeDay).body.action, 'sell');
  const sold = await execute(plot(ripeDay));
  assert.equal(sold.body.notice, 'Bán Rau cải được 4⭐!');
  balances.push(f.store.balance(childId));
  assert.deepEqual(balances.slice(1).map((value, index) => value - balances[index]), [-1, -1, -1, 4]);
  // The other main-screen buttons.
  const prices = await execute(sold.body.hotspots.find(item => item.id === `BTN_PRICES_${childId}`));
  assert.equal(prices.body.screen_type, 'PRICES_SCREEN');
  const home = await execute(prices.body.hotspots.find(item => item.id === 'BTN_BACK_HOME'));
  assert.equal(home.body.screen_type, 'MAIN_SCREEN');
  const seedsButton = await execute(home.body.hotspots.find(item => item.id === `BTN_SEEDS_${childId}`));
  assert.equal(seedsButton.body.screen_type, 'SEEDS_SCREEN');
  assert.ok(seedsButton.body.hotspots.filter(item => item.body).every(item => item.body.slot === undefined),
    'the HẠT button plants into the first empty plot');
  await execute(seedsButton.body.hotspots.find(item => item.id === 'BTN_BACK_HOME'));
  // Task screen: day navigation, complete, reload, back.
  f.setNow('2026-10-27T03:00:00Z');
  const tasks = await execute(main.body.hotspots.find(item => item.id === `BTN_TASKS_${childId}`));
  assert.equal(tasks.body.screen_type, 'TASK_SCREEN');
  const next = await execute(tasks.body.hotspots.find(item => item.id === 'BTN_NEXT_DAY'));
  assert.equal(next.body.date, '2026-10-28');
  const previous = await execute(next.body.hotspots.find(item => item.id === 'BTN_PREV_DAY'));
  assert.equal(previous.body.date, '2026-10-27');
  const completed = await execute(previous.body.hotspots.find(item => item.taskId === task.id));
  assert.equal(completed.body.screen_type, 'TASK_SCREEN');
  assert.equal(completed.body.date, '2026-10-27');
  assert.equal(completed.body.pet, undefined, 'task actions no longer return the pet');
  assert.equal(completed.body.task.completed, 1);
  const reloaded = await f.request(completed.body.screen_url.slice(4), { device: true });
  assert.equal(reloaded.body.screen_type, 'TASK_SCREEN');
  const back = await execute(completed.body.hotspots.find(item => item.id === 'BTN_BACK_HOME'));
  assert.equal(back.body.screen_type, 'MAIN_SCREEN');
});

test('farm refusals return 200 with notice and refresh_after_ms 4000', async t => {
  const f = await fixture(t, '2026-10-27T03:00:00Z');
  const childId = await f.child('Bé An');
  const farm = body => f.request('/v1/action/farm', { method: 'POST', device: true, auth: false, csrf: false, body });
  const refused = async (result, notice) => {
    assert.equal(result.status, 200);
    assert.equal(result.body.screen_type, 'MAIN_SCREEN');
    assert.equal(result.body.notice, notice);
    assert.equal(result.body.refresh_after_ms, 4000);
    assert.equal(result.body.screen_url, '/api/v1/screen/main');
    assert.match(result.body.image_url, SCREEN_IMAGE);
  };
  await refused(await farm({ child: childId, slot: 0, action: 'plant', crop: 'cai' }), 'Cần thêm sao, làm việc nhà nhé!');
  await refused(await farm({ child: childId, slot: 1, action: 'water' }), 'Ô này trống mà!');
  await bonus(f, childId, 20, 'refusals');
  for (const slot of [0, 1, 2]) await farm({ child: 'AN', slot, action: 'plant', crop: 'cai' });
  await refused(await farm({ child: childId, slot: 0, action: 'water' }), 'Tưới xong! 💧');
  await refused(await farm({ child: childId, slot: 0, action: 'water' }), 'Hôm nay cây đã được tưới rồi, mai tưới tiếp nhé!');
  await refused(await farm({ child: childId, action: 'plant', crop: 'bi' }), 'Vườn đầy rồi!');
  const full = await f.request(`/v1/screen/seeds?child=${childId}`, { device: true, auth: false });
  await refused(full, 'Vườn đầy rồi!');
  const slotSeeds = await f.request(`/v1/screen/seeds?child=${childId}&slot=2`, { device: true, auth: false });
  assert.equal(slotSeeds.body.screen_type, 'SEEDS_SCREEN', 'a chosen plot still opens the seed list');
  assert.equal(f.store.balance(childId), 20 - 3 - 1);
});

test('stale task screen: unchecking a task the parent approved meanwhile returns 200 with the task screen', async t => {
  const f = await fixture(t, '2026-10-27T03:00:00Z');
  const childId = await f.child('Bé An');
  const task = await f.task(childId, 3);
  const device = { method: 'POST', device: true, auth: false, csrf: false };
  const done = await f.request('/v1/action/complete-task', { ...device,
    body: { child: childId, task_id: task.id, return_screen: 'tasks' } });
  const stale = done.body.hotspots.find(item => item.taskId === task.id);
  assert.equal(stale.api, '/api/v1/action/uncomplete-task');
  await approve(f, task.id);
  const balance = f.store.balance(childId);
  const result = await f.request(stale.api.slice(4), { ...device, body: stale.body });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.screen_type, 'TASK_SCREEN');
  assert.equal(result.body.notice, 'Ba mẹ đã duyệt việc này rồi.');
  assert.ok(result.body.task.approved_at, 'the task stays approved');
  assert.equal(result.body.task.completed, 1);
  assert.equal(result.body.hotspots.find(item => item.taskId === task.id), undefined, 'now locked');
  assert.equal(f.store.balance(childId), balance);
  const toMain = await f.request('/v1/action/uncomplete-task', { ...device, body: { task_id: task.id } });
  assert.equal(toMain.status, 200);
  assert.equal(toMain.body.screen_type, 'MAIN_SCREEN');
  const missing = await f.request('/v1/action/uncomplete-task', { ...device, body: { task_id: 99999 } });
  assert.equal(missing.status, 404, 'other errors still propagate');
});

test('stale seeds screen: planting into an occupied plot is a 200 notice and charges nothing', async t => {
  const f = await fixture(t, '2026-10-27T03:00:00Z');
  const childId = await f.child('Bé An');
  await bonus(f, childId, 10, 'stale-seeds');
  const seeds = await f.request(`/v1/screen/seeds?child=${childId}&slot=0`, { device: true, auth: false });
  const plant = crop => seeds.body.hotspots.find(item => item.body?.crop === crop);
  const device = { method: 'POST', device: true, auth: false, csrf: false };
  assert.equal((await f.request('/v1/action/farm', { ...device, body: plant('cai').body })).body.notice, 'Đã gieo Rau cải!');
  const balance = f.store.balance(childId);
  const ledgerRows = f.store.get('SELECT COUNT(*) AS n FROM ledger WHERE child_id=?', childId).n;
  const again = await f.request('/v1/action/farm', { ...device, body: plant('bi').body });
  assert.equal(again.status, 200);
  assert.equal(again.body.screen_type, 'MAIN_SCREEN');
  assert.equal(again.body.notice, 'Ô này đã có cây rồi!');
  assert.equal(again.body.refresh_after_ms, 4000);
  assert.equal(f.store.balance(childId), balance);
  assert.equal(f.store.get('SELECT COUNT(*) AS n FROM ledger WHERE child_id=?', childId).n, ledgerRows);
  assert.equal(f.store.farm(childId).plots[0].crop, 'cai');
});

test('farm action rejects bad input with 400', async t => {
  const f = await fixture(t, '2026-10-27T03:00:00Z');
  const childId = await f.child('Bé An');
  const farm = body => f.request('/v1/action/farm', { method: 'POST', device: true, auth: false, csrf: false, body });
  for (const body of [
    { child: childId, slot: 0, action: 'dance' },
    { child: childId, slot: 3, action: 'water' },
    { child: childId, slot: '0', action: 'water' },
    { child: childId, action: 'water' },
    { child: childId, slot: 0, action: 'plant', crop: 'durian' },
    { slot: 0, action: 'water' },
  ]) {
    const result = await farm(body);
    assert.equal(result.status, 400, JSON.stringify(body));
    assert.equal(typeof result.body.error, 'string');
  }
  assert.equal((await f.request(`/v1/screen/seeds?child=${childId}&slot=7`, { device: true, auth: false })).status, 400);
  assert.equal((await f.request('/v1/screen/prices', { device: true, auth: false })).status, 400);
  assert.equal((await f.request('/v1/action/farm', { method: 'POST', auth: false, csrf: false,
    body: { child: childId, slot: 0, action: 'water' } })).status, 401);
});

test('prices screen shows week profit', async t => {
  const f = await fixture(t, '2026-10-27T03:00:00Z');
  const childId = await f.child('Bé An');
  f.store.run(`INSERT INTO farm_sales(child_id,crop,sell,cost,profit,payout,week_start,created_at)
    VALUES(?,?,?,?,?,?,?,?)`, childId, 'bi', 10, 7, 3, 10, weekStart(f.store.today()), f.store.timestamp());
  const prices = await f.request(`/v1/screen/prices?child=${childId}`, { device: true, auth: false });
  assert.equal(prices.status, 200);
  assert.equal(prices.body.screen_type, 'PRICES_SCREEN');
  assert.match(prices.body.image_url, SCREEN_IMAGE);
  assert.equal(prices.body.week_profit, 3);
  assert.equal(prices.body.cap, 10);
  assert.deepEqual(prices.body.hotspots.map(item => [item.id, item.api, item.method]),
    [['BTN_BACK_HOME', '/api/v1/screen/main', 'GET']]);
  const svg = await pricesScreenSvg({ id: childId, name: 'Bé An', balance: 0 }, f.store.farm(childId));
  assert.ok(svg.includes('Lời tuần này: +3/10'), 'week profit line');
  // Rau cải: seed 1 + 2 days x 1 water = 3, sells for 4, profit 1.
  assert.ok(svg.includes('>Rau cải<'));
});

test('task screen: approved tasks have no hotspot, pending tasks keep the uncomplete hotspot', async t => {
  const f = await fixture(t, '2026-10-27T03:00:00Z');
  const childId = await f.child('Bé An');
  const open = await f.task(childId, 1);
  const pending = await f.task(childId, 2);
  const approved = await f.task(childId, 3);
  const device = { method: 'POST', device: true, auth: false, csrf: false };
  for (const item of [pending, approved]) {
    const done = await f.request('/v1/action/complete-task', { ...device, body: { child: childId, task_id: item.id } });
    assert.equal(done.status, 200);
    assert.equal(done.body.pet, undefined);
  }
  await approve(f, approved.id);
  const screen = await f.request(`/v1/screen/tasks?child=${childId}`, { device: true, auth: false });
  assert.equal(screen.status, 200);
  const byTask = id => screen.body.hotspots.find(item => item.taskId === id);
  assert.equal(byTask(open.id).api, '/api/v1/action/complete-task');
  assert.equal(byTask(pending.id).api, '/api/v1/action/uncomplete-task');
  assert.equal(byTask(approved.id), undefined, 'approved tasks are locked');
  assert.deepEqual(screen.body.hotspots.filter(item => !item.taskId).map(item => item.id),
    ['BTN_PREV_DAY', 'BTN_NEXT_DAY', 'BTN_BACK_HOME']);
  const badges = await taskScreenBadges(f.store.day(childId, f.store.today()));
  assert.deepEqual(badges, [null, 'badge_pending', 'badge_approved']);
  for (let index = 0; index < 9; index++) await f.task(childId, 1);
  const many = await f.request(`/v1/screen/tasks?child=${childId}`, { device: true, auth: false });
  assert.ok(many.body.hotspots.length <= 11);
  assert.equal(many.body.hotspots.filter(item => item.taskId).length, 7, '8 tasks shown, one approved');
});

test('pet game is gone', async t => {
  const f = await fixture(t);
  const childId = await f.child('Bé An');
  const interact = await f.request('/v1/action/interact', {
    method: 'POST', device: true, body: { child: childId, action: 'FEED' } });
  assert.equal(interact.status, 404);
  assert.equal((await f.request(`/children/${childId}/pet`, { method: 'PUT', body: { heart: 50 } })).status, 404);
  const dashboard = await f.request('/dashboard');
  assert.ok(dashboard.body.children.length >= 1);
  for (const item of dashboard.body.children) assert.equal('pet' in item, false);
  const device = await f.request('/device/dashboard', { device: true, auth: false });
  for (const item of device.body.children) assert.equal('pet' in item, false);
  const main = await f.request('/v1/screen/main', { device: true, auth: false });
  for (const item of main.body.children) assert.equal('pet' in item, false);
});

test('legacy game tables are dropped on open and ledger balances are unchanged', () => {
  const folder = mkdtempSync(join(tmpdir(), 'bonba-test-'));
  const filename = join(folder, 'state.sqlite');
  const clock = () => new Date('2026-10-25T01:00:00Z');
  let store;
  try {
    store = new Store(filename, clock);
    store.run('INSERT INTO children(name) VALUES(?)', 'An');
    const task = store.addTask(1, '2026-10-25', { title: 'Đọc sách', stars: 9, time: '' });
    store.editTask(task.id, { completed: 1 });
    store.approveTask(task.id);
    store.close();
    const raw = new DatabaseSync(filename);
    raw.exec(`CREATE TABLE game_profiles (child_id INTEGER PRIMARY KEY, exp INTEGER, gold INTEGER);
      INSERT INTO game_profiles VALUES (1, 500, 77);
      CREATE TABLE game_task_rewards (task_id INTEGER PRIMARY KEY, child_id INTEGER, exp INTEGER, gold INTEGER);
      INSERT INTO game_task_rewards VALUES (${task.id}, 1, 100, 15);`);
    raw.close();
    store = new Store(filename, clock);
    assert.equal(store.get("SELECT COUNT(*) AS n FROM sqlite_master WHERE name IN ('game_profiles','game_task_rewards')").n, 0);
    assert.equal(store.balance(1), 9);
  } finally {
    store?.close();
    rmSync(folder, { recursive: true });
  }
});

test('farm settings require auth, validate ranges and apply to new plantings only', async t => {
  const f = await fixture(t);
  assert.equal((await f.request('/farm/settings', { auth: false })).status, 401);
  assert.equal((await f.request('/farm/settings', { method: 'PUT', auth: false, body: { water_cost: 1 } })).status, 401);
  const settings = (await f.request('/farm/settings')).body;
  assert.equal(settings.crops.length > 0, true);
  const childId = await f.child();
  await f.request('/children/' + childId + '/bonuses', { method: 'POST',
    body: { amount: 50, reason: 'Thưởng', request_id: 'a'.repeat(32) } });
  const crop = settings.crops[0];
  const planted = f.store.farmAction(childId, { slot: 0, action: 'plant', crop: crop.key });
  assert.ok(planted.notice);
  const before = f.store.farm(childId).plots[0];
  const edited = settings.crops.map(c => ({ key: c.key, seed: c.seed + 1, days: c.days, sell: c.sell + 2 }));
  const saved = await f.request('/farm/settings', { method: 'PUT', body: { water_cost: 3, weekly_cap: 77, crops: edited } });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.water_cost, 3);
  assert.equal(saved.body.weekly_cap, 77);
  assert.equal(saved.body.crops[0].seed, crop.seed + 1);
  const after = f.store.farm(childId).plots[0];
  assert.equal(after.sell, before.sell);
  assert.equal(after.water_cost, before.water_cost);
  assert.equal(f.store.farm(childId).water_cost, 3);
  for (const body of [{ water_cost: 101 }, { water_cost: -1 }, { weekly_cap: 1001 }, { weekly_cap: 1.5 },
    { crops: [{ key: crop.key, seed: 5, days: 0, sell: 1 }] }, { crops: [{ key: 'nope', seed: 1, days: 1, sell: 1 }] }]) {
    assert.equal((await f.request('/farm/settings', { method: 'PUT', body })).status, 400);
  }
  assert.equal((await f.request('/farm/settings', { method: 'PUT', csrf: false, body: { water_cost: 1 } })).status, 403);
});

test('dashboard exposes pending_count, awaiting_approval and farm', async t => {
  const f = await fixture(t);
  const childId = await f.child();
  const task = await f.task(childId, 4);
  assert.equal((await f.request('/dashboard')).body.pending_count, 0);
  await f.request(`/tasks/${task.id}`, { method: 'PATCH', body: { completed: true } });
  const pending = (await f.request('/dashboard')).body;
  assert.equal(pending.pending_count, 1);
  assert.equal(pending.children[0].awaiting_approval, 4);
  assert.equal(pending.children[0].farm.plots.length, 3);
  await f.request(`/tasks/${task.id}/approve`, { method: 'POST', body: {} });
  const approved = (await f.request('/dashboard')).body;
  assert.equal(approved.pending_count, 0);
  assert.equal(approved.children[0].balance, 4);
});

test('legacy reward catalog is dropped and past redemptions are kept', () => {
  const folder = mkdtempSync(join(tmpdir(), 'bonba-test-'));
  const filename = join(folder, 'state.sqlite');
  const clock = () => new Date('2026-10-25T01:00:00Z');
  let store;
  try {
    store = new Store(filename, clock);
    store.run('INSERT INTO children(name) VALUES(?)', 'An');
    store.close();
    const raw = new DatabaseSync(filename);
    raw.exec(`DROP TABLE redemptions;
      CREATE TABLE rewards (id INTEGER PRIMARY KEY, title TEXT NOT NULL, cost INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE redemptions (
        id INTEGER PRIMARY KEY, child_id INTEGER NOT NULL REFERENCES children(id),
        reward_id INTEGER NOT NULL REFERENCES rewards(id), title TEXT NOT NULL,
        cost INTEGER NOT NULL, request_id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL
      );
      INSERT INTO rewards VALUES (1, 'Sách', 7, 1);
      INSERT INTO redemptions VALUES (5, 1, 1, 'Sách', 7, 'old-1', '2026-10-20T01:00:00Z');`);
    raw.close();
    store = new Store(filename, clock);
    assert.equal(store.get("SELECT COUNT(*) AS n FROM sqlite_master WHERE name='rewards'").n, 0);
    assert.deepEqual(store.all('PRAGMA table_info(redemptions)').map(column => column.name),
      ['id', 'child_id', 'title', 'cost', 'request_id', 'created_at']);
    assert.deepEqual({ ...store.get('SELECT * FROM redemptions') }, {
      id: 5, child_id: 1, title: 'Sách', cost: 7, request_id: 'old-1', created_at: '2026-10-20T01:00:00Z',
    });
    store.credit(1, 10, 'bonus', 'Thưởng');
    assert.equal(store.redeem(1, 'Bút màu', 4, 'new-1').id, 6);
    assert.equal(store.balance(1), 6);
  } finally {
    store?.close();
    rmSync(folder, { recursive: true });
  }
});
