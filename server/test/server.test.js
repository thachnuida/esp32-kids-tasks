import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/store.js';
import { createApp } from '../src/app.js';
import { localDate, nextMidnight, validDate, weekStart } from '../src/time.js';
import sharp from 'sharp';
import { ACTIVITY_SCENES, get_pet_sprite, pricesScreenSvg, taskScreenBadges } from '../src/render.js';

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
  const rewardId = (await f.request('/rewards', { method: 'POST', body: { title: 'Quà', cost: 8 } })).body.id;
  assert.equal((await f.request(`/children/${childId}/redemptions`, {
    method: 'POST', body: { reward_id: rewardId, request_id: 'redeem-bonus' },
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

test('aggregate device API includes all active children, tasks, rewards and awaiting approval', async t => {
  const f = await fixture(t);
  const a = await f.child();
  const b = await f.child('Bé Bình');
  const task = await f.task(a, 7);
  await f.task(b, 3);
  await f.request('/rewards', { method: 'POST', body: { title: 'Đi công viên', cost: 10 } });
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
  assert.equal(result.body.rewards[0].cost, 10);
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
  const reward = (await f.request('/rewards', { method: 'POST', body: { title: 'Sách', cost: 7 } })).body.id;
  const redeem = requestId => f.request(`/children/${childId}/redemptions`, {
    method: 'POST', body: { reward_id: reward, request_id: requestId },
  });
  const rejected = await redeem('one');
  assert.equal(rejected.status, 409);
  assert.equal(rejected.body.error, 'Chưa đủ sao để đổi quà.');
  await f.request(`/tasks/${task.id}/approve`, { method: 'POST', body: {} });
  const concurrent = await Promise.all([redeem('one'), redeem('two')]);
  assert.deepEqual(concurrent.map(item => item.status).sort(), [201, 409]);
  assert.equal(f.store.balance(childId), 3);
  const another = await f.child('Bé B');
  const conflict = await f.request(`/children/${another}/redemptions`, {
    method: 'POST', body: { reward_id: reward, request_id: 'one' },
  });
  assert.equal(conflict.status, 409);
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
  const reward = (await f.request('/rewards', { method: 'POST', body: { title: 'Quà', cost: 8 } })).body.id;
  assert.equal((await f.request(`/children/${childId}/redemptions`, {
    method: 'POST', body: { reward_id: reward, request_id: 'neg-1' },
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

test('new inactive children and rewards stay hidden from devices', async t => {
  const f = await fixture(t);
  const child = await f.request('/children', { method: 'POST', body: { name: 'Bé An', active: false } });
  assert.equal(child.body.active, 0);
  await f.request('/rewards', { method: 'POST', body: { title: 'Quà chưa mở', cost: 5, active: false } });
  const device = await f.request('/device/dashboard', { device: true });
  assert.deepEqual(device.body.children, []);
  assert.deepEqual(device.body.rewards, []);
  const parent = await f.request('/dashboard');
  assert.equal(parent.body.all_rewards.length, 1);
  assert.equal(parent.body.all_children[0].balance, 0);
});

test('game task completion grants EXP and game gold once, and returns a rendered JPEG screen', async t => {
  const f = await fixture(t);
  const childId = await f.child('Bé An');
  const task = await f.task(childId, 5);
  const completed = await f.request('/v1/action/complete-task', {
    method: 'POST', device: true, auth: false,
    body: { child: 'AN', task_id: task.id },
  });
  assert.equal(completed.status, 200);
  assert.equal(completed.body.pet, undefined, 'task actions no longer return the pet');
  // 5 stars x 100 EXP; level 3 starts at 420 EXP and is still the first (egg) picture.
  const petAfter = f.store.pet(childId);
  assert.equal(petAfter.exp, 500);
  assert.equal(petAfter.level, 3);
  assert.equal(petAfter.form, 1);
  assert.equal(petAfter.stage, 'egg');
  assert.ok(petAfter.gold >= 10 && petAfter.gold <= 20);
  assert.equal(completed.body.task.completed, 1);
  assert.equal(completed.body.screen.screen_type, 'MAIN_SCREEN');
  assert.ok(completed.body.screen.hotspots.some(item => item.id === `PLOT_${childId}_0`
    && item.api === `/api/v1/screen/seeds?child=${childId}&slot=0` && item.method === 'GET'), 'farm plot hotspots');

  const image = await fetch(completed.body.screen.image_url);
  assert.equal(image.status, 200);
  const bytes = Buffer.from(await image.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 3)], [0xff, 0xd8, 0xff]);
  const imageMetadata = await sharp(bytes).metadata();
  assert.equal(imageMetadata.width, 480);
  assert.equal(imageMetadata.height, 320);
  const sprite = await get_pet_sprite('ultimate', 'sleep');
  const spriteMetadata = await sharp(sprite).metadata();
  assert.equal(spriteMetadata.width, 100);
  assert.equal(spriteMetadata.height, 100);
  for (let retry = 0; retry < 2; retry++) {
    const undone = await f.request('/v1/action/uncomplete-task', {
      method: 'POST', device: true, auth: false,
      body: { child: childId, task_id: task.id, return_screen: 'tasks' },
    });
    assert.equal(undone.status, 200);
    assert.equal(f.store.pet(childId).exp, 0);
    assert.equal(f.store.pet(childId).gold, 0);
    assert.equal(f.store.pet(childId).level, 1);
    assert.equal(undone.body.screen_type, 'TASK_SCREEN');
  }
  const replay = await f.request(`/tasks/${task.id}`, {
    method: 'PATCH', body: { completed: false },
  });
  assert.equal(replay.status, 200);
  assert.equal(f.store.pet(childId).gold, 0);
  assert.equal(f.store.pet(childId).exp, 0);
  const secondCompletion = await f.request('/v1/action/complete-task', {
    method: 'POST', device: true, auth: false, body: { taskId: task.id },
  });
  assert.equal(secondCompletion.status, 200);
  assert.equal(f.store.pet(childId).exp, 500);
  assert.equal(f.store.pet(childId).gold, petAfter.gold);
});

test('game interactions validate actions, charge game gold and render task hotspots', async t => {
  const f = await fixture(t);
  const childId = await f.child('Bé An');
  assert.equal((await f.request('/v1/screen/main', { auth: false })).status, 401);
  const task = await f.task(childId);
  await f.request('/v1/action/complete-task', {
    method: 'POST', device: true, auth: false, body: { task_id: task.id },
  });
  f.store.run('UPDATE game_profiles SET heart=50,energy=40 WHERE child_id=?', childId);

  const fed = await f.request('/v1/action/interact', {
    method: 'POST', device: true, auth: false,
    body: { child: 'AN', action: 'FEED' },
  });
  assert.equal(fed.status, 200);
  assert.equal(fed.body.pet.heart, 55);
  assert.equal(fed.body.pet.energy, 70);
  assert.equal(fed.body.screen_type, 'ACTIVITY_SCREEN');
  assert.equal(fed.body.pet.exp, 510, 'caring for the pet adds a little EXP on top of the task reward');
  assert.ok(Object.keys(ACTIVITY_SCENES.FEED.scenes).includes(fed.body.scene));
  assert.equal(fed.body.refresh_after_ms, 10000, 'activity screen returns to the main screen after 10 s');
  assert.equal(fed.body.screen.refresh_after_ms, 10000);
  assert.equal(fed.body.screen_url, '/api/v1/screen/main', 'the refresh goes back to the main screen');
  assert.deepEqual(fed.body.hotspots.map(item => [item.id, item.api, item.method]),
    [['BTN_BACK_HOME', '/api/v1/screen/main', 'GET']]);
  assert.ok(fed.body.animations.length >= 1, 'pet animation frames are sent');
  assert.ok(fed.body.animations[0].frames.every(frame => /^http:\/\/.+\/static\/renders\/screen_[a-f0-9]{20}\.jpg$/.test(frame)),
    'frame URLs are absolute like image_url');
  const main = await f.request('/v1/screen/main', { device: true, auth: false });
  assert.equal(main.status, 200);
  assert.equal(main.body.refresh_after_ms, undefined, 'normal screens keep the device default');
  assert.ok(fed.body.pet.gold >= 0);
  const invalid = await f.request('/v1/action/interact', {
    method: 'POST', device: true, auth: false, body: { child: childId, action: 'DANCE' },
  });
  assert.equal(invalid.status, 400);

  const screen = await f.request(`/v1/screen/tasks?child=${childId}`, {
    device: true, auth: false,
  });
  assert.equal(screen.status, 200);
  assert.equal(screen.body.screen_type, 'TASK_SCREEN');
  assert.ok(screen.body.hotspots.some(item => item.taskId === task.id));
  assert.ok(screen.body.hotspots.some(item => item.id === 'BTN_BACK_HOME'));
  const next = await f.request('/v1/screen/tasks?child=AN&date=next', {
    device: true, auth: false,
  });
  assert.equal(next.body.date, '2026-10-26');
});

test('pet stats decay over elapsed time and reaching level 25 evolves to ultimate', async t => {
  const f = await fixture(t);
  const childId = await f.child();
  f.store.pet(childId);
  f.store.run(`UPDATE game_profiles SET heart=100,energy=100,exp=41500,level=24,
    heart_updated_at=?,energy_updated_at=? WHERE child_id=?`,
  f.store.timestamp(), f.store.timestamp(), childId);
  f.setNow('2026-10-25T18:59:59Z');
  const decayed = f.store.pet(childId);
  assert.equal(decayed.heart, 95);
  assert.equal(decayed.stage, 'adult');

  const task = await f.task(childId);
  f.store.run('UPDATE game_profiles SET heart_updated_at=?,energy_updated_at=? WHERE child_id=?',
    f.store.timestamp(), f.store.timestamp(), childId);
  f.store.editTask(task.id, { completed: 1 }, true);
  const evolved = f.store.pet(childId);
  assert.equal(evolved.exp, 42000);
  assert.equal(evolved.level, 25);
  assert.equal(evolved.form, 10);
  assert.equal(evolved.stage, 'ultimate');
  f.store.run('UPDATE game_profiles SET exp=999999 WHERE child_id=?', childId);
  assert.equal(f.store.pet(childId).level, 50, 'level is capped at 50');
  assert.equal(f.store.pet(childId).form, 20);
});

test('energy is hunger: drops 5%/hour by day only and bedtime no longer refills it', async t => {
  const f = await fixture(t);
  const childId = await f.child();
  const bedtime = await f.task(childId, 0);
  f.store.editTask(bedtime.id, { title: 'Đi ngủ đúng giờ', completed: 1 });
  f.setNow('2026-10-26T03:00:00Z'); // 10:00 Vietnam
  f.store.pet(childId);
  f.store.run('UPDATE game_profiles SET energy=60,energy_updated_at=?,energy_day_ticks=0 WHERE child_id=?',
    f.store.timestamp(), childId);
  f.setNow('2026-10-26T07:00:00Z'); // 14:00, four daytime hours later
  assert.equal(f.store.pet(childId).energy, 40);

  f.store.run('UPDATE game_profiles SET energy=50,energy_updated_at=?,energy_day_ticks=0 WHERE child_id=?',
    '2026-10-26T15:00:00.000Z', childId); // 22:00
  f.setNow('2026-10-26T23:00:00Z'); // 06:00 next day: whole night asleep
  assert.equal(f.store.pet(childId).energy, 50);
});

test('health drops while starving or very sad, recovers when cared for, and buttons hit their own stat', async t => {
  const f = await fixture(t);
  const childId = await f.child();
  f.setNow('2026-10-26T03:00:00Z');
  f.store.pet(childId);
  const reset = (stats, at = f.store.timestamp()) => f.store.run(`UPDATE game_profiles SET heart=?,energy=?,health=?,
    heart_updated_at=?,energy_updated_at=?,health_updated_at=?,energy_day_ticks=0,gold=100 WHERE child_id=?`,
  stats.heart, stats.energy, stats.health, at, at, at, childId);

  reset({ heart: 10, energy: 5, health: 80 });
  f.setNow('2026-10-26T05:00:00Z'); // one 2-hour health tick
  assert.equal(f.store.pet(childId).health, 65);

  reset({ heart: 90, energy: 90, health: 50 });
  f.setNow('2026-10-26T07:00:00Z');
  assert.equal(f.store.pet(childId).health, 52);

  reset({ heart: 40, energy: 40, health: 40 });
  assert.deepEqual((({ heart, energy, health, gold }) => ({ heart, energy, health, gold }))(
    f.store.interact(childId, 'HEAL')), { heart: 40, energy: 40, health: 70, gold: 85 });
  const played = f.store.interact(childId, 'PLAY');
  assert.equal(played.heart, 55);
  assert.equal(played.energy, 35);
  const fed = f.store.interact(childId, 'FEED');
  assert.equal(fed.energy, 65);
  assert.equal(fed.heart, 60);
});

test('parents can view and edit pet stats from the admin API', async t => {
  const f = await fixture(t);
  const first = await f.child('Bé An');
  const second = await f.child('Bé Bình');
  const hidden = await f.child('Bé Cúc');
  await f.request(`/children/${hidden}`, { method: 'PUT', body: { name: 'Bé Cúc', active: false } });

  const dashboard = (await f.request('/dashboard')).body;
  const pets = Object.fromEntries(dashboard.all_children.map(child => [child.id, child.pet]));
  assert.equal(pets[first].health, 100);
  assert.match(pets[first].sprite, /^\/static\/assets\/pets\/kid0\/animal_lv01_\w+\.png$/);
  assert.match(pets[second].sprite, /^\/static\/assets\/pets\/kid1\//);
  assert.equal(pets[hidden].sprite, null);
  assert.equal((await fetch(`${f.base}${pets[first].sprite}`)).status, 200);

  const updated = await f.request(`/children/${first}/pet`, {
    method: 'PUT', body: { heart: 20, energy: 10, health: 25, gold: 99, exp: 9240 },
  });
  assert.equal(updated.status, 200);
  assert.deepEqual((({ heart, energy, health, gold, exp, level, stage }) =>
    ({ heart, energy, health, gold, exp, level, stage }))(updated.body),
  { heart: 20, energy: 10, health: 25, gold: 99, exp: 9240, level: 12, stage: 'adult' });
  const after = (await f.request('/dashboard')).body.all_children.find(child => child.id === first).pet;
  assert.equal(after.state, 'sick');
  assert.match(after.sprite, /kid0\/animal_lv05_sick\.png$/, 'level 12 uses picture 5');

  const partial = await f.request(`/children/${first}/pet`, { method: 'PUT', body: { health: 90 } });
  assert.equal(partial.body.health, 90);
  assert.equal(partial.body.heart, 20);
  for (const body of [{}, { heart: 101 }, { energy: -1 }, { gold: 1.5 }, { exp: '5' }]) {
    assert.equal((await f.request(`/children/${first}/pet`, { method: 'PUT', body })).status, 400, JSON.stringify(body));
  }
  assert.equal((await f.request(`/children/${first}/pet`, { method: 'PUT', body: { heart: 50 }, auth: false })).status, 401);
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

test('play and heal render an activity scene with the matching place and EXP', async t => {
  const f = await fixture(t);
  const childId = await f.child('Bé An');
  const task = await f.task(childId);
  await f.request('/v1/action/complete-task', { method: 'POST', device: true, auth: false, body: { task_id: task.id } });
  f.store.run('UPDATE game_profiles SET gold=100 WHERE child_id=?', childId);
  const scenes = new Set();
  for (const action of ['PLAY', 'HEAL']) {
    const places = Object.keys(ACTIVITY_SCENES[action].scenes);
    const before = f.store.pet(childId).exp;
    const result = await f.request('/v1/action/interact', {
      method: 'POST', device: true, auth: false, body: { child: childId, action } });
    assert.equal(result.status, 200);
    assert.equal(result.body.screen_type, 'ACTIVITY_SCREEN');
    assert.ok(places.includes(result.body.scene), `${action} scene ${result.body.scene}`);
    assert.equal(result.body.pet.exp, before + 10);
    scenes.add(result.body.scene);
  }
  assert.ok(scenes.size >= 1);
});
