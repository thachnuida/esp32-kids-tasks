import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.js';

function fixture(t) {
  const store = new Store(':memory:', () => new Date('2026-10-27T03:00:00Z'));
  t.after(() => store.close());
  store.run("INSERT INTO children(id,name) VALUES(1,'An')");
  const task = store.addTask(1, store.today(), { title: 'Đọc sách', stars: 5, time: '' });
  return { store, task };
}

test('complete/uncomplete reverses exact rewards, supports negative gold and retries safely', t => {
  const { store, task } = fixture(t);
  store.editTask(task.id, { completed: 0 }, true);
  assert.equal(store.get('SELECT COUNT(*) AS n FROM game_task_rewards').n, 0);
  store.editTask(task.id, { completed: 1 }, true);
  const reward = store.get('SELECT * FROM game_task_rewards WHERE task_id=?', task.id);
  assert.ok(reward.gold >= 10 && reward.gold <= 20);
  store.interact(1, 'FEED');
  for (let cycle = 0; cycle < 3; cycle++) {
    store.editTask(task.id, { completed: 1 }, true);
    assert.equal(store.pet(1).gold, reward.gold - 10);
    assert.equal(store.pet(1).exp, 100);
    store.editTask(task.id, { completed: 0 }, true);
    store.editTask(task.id, { completed: 0 }, true);
    assert.equal(store.pet(1).gold, -10);
    assert.equal(store.pet(1).exp, 0);
    assert.equal(store.pet(1).level, 1);
    assert.equal(store.pet(1).stage, 'egg');
    assert.throws(() => store.interact(1, 'FEED'), { status: 409 });
    store.editTask(task.id, { completed: 1 }, true);
    assert.equal(store.pet(1).level, 2);
    assert.equal(store.pet(1).stage, 'baby');
    assert.equal(store.get('SELECT gold FROM game_task_rewards WHERE task_id=?', task.id).gold, reward.gold);
  }
  store.editTask(task.id, { title: 'Việc mới', stars: 9 });
  assert.equal(store.pet(1).exp, 100);
  store.editTask(task.id, { deleted: 1 });
  assert.equal(store.pet(1).exp, 0);
  assert.equal(store.pet(1).gold, -10);
});

test('legacy database migrates without losing profiles or rewards and persists reversed rewards', t => {
  const directory = mkdtempSync(join(tmpdir(), 'bonba-task-rewards-'));
  const filename = join(directory, 'test.sqlite');
  let store = new Store(filename);
  t.after(() => {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  store.run("INSERT INTO children(id,name) VALUES(1,'An')");
  const task = store.addTask(1, store.today(), { title: 'Đọc sách', stars: 5, time: '' });
  store.editTask(task.id, { completed: 1 });
  const before = store.pet(1);
  const schema = store.get("SELECT sql FROM sqlite_master WHERE name='game_profiles'").sql;
  store.db.exec(`
    ALTER TABLE game_profiles RENAME TO old_profiles;
    ${schema.replace('gold INTEGER NOT NULL DEFAULT 0', 'gold INTEGER NOT NULL DEFAULT 0 CHECK(gold >= 0)')};
    INSERT INTO game_profiles SELECT * FROM old_profiles;
    DROP TABLE old_profiles;
    ALTER TABLE game_task_rewards DROP COLUMN active;
  `);
  store.close();
  store = new Store(filename);
  assert.deepEqual(store.pet(1), before);
  store.interact(1, 'FEED');
  store.editTask(task.id, { completed: 0 });
  assert.equal(store.pet(1).gold, -10);
  assert.equal(store.pet(1).exp, 0);
  store.close();
  store = new Store(filename);
  assert.equal(store.pet(1).gold, -10);
  assert.equal(store.get('SELECT active FROM game_task_rewards WHERE task_id=?', task.id).active, 0);
  store.editTask(task.id, { completed: 1 });
  assert.equal(store.pet(1).gold, before.gold - 10);
  assert.equal(store.pet(1).exp, before.exp);
});

test('reward reversal recalculates evolution and leaves other tasks rewards intact', t => {
  const { store, task } = fixture(t);
  store.ensureGameProfile(1);
  store.run('UPDATE game_profiles SET exp=800,level=9 WHERE child_id=1');
  store.editTask(task.id, { completed: 1 });
  const gold = store.pet(1).gold;
  assert.equal(store.pet(1).stage, 'ultimate');
  const other = store.addTask(1, store.today(), { title: 'Dọn phòng', stars: 2, time: '' });
  store.editTask(other.id, { completed: 1 });
  const total = store.pet(1).gold;
  store.editTask(task.id, { completed: 0 });
  assert.equal(store.pet(1).exp, 900);
  assert.equal(store.pet(1).gold, total - gold);
  store.editTask(other.id, { completed: 0 });
  assert.equal(store.pet(1).exp, 800);
  assert.equal(store.pet(1).level, 9);
  assert.equal(store.pet(1).stage, 'adult');
  assert.equal(store.pet(1).gold, 0);
});
