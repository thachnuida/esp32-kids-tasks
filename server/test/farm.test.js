import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.js';
import { addDays, plotView, sellPayout, DEFAULT_CROPS } from '../src/farm.js';

function fixture(t, stars = 10, start = '2026-12-07T05:00:00Z') {
  const clock = { now: new Date(start) };
  const store = new Store(':memory:', () => clock.now);
  t.after(() => store.close());
  store.run("INSERT INTO children(id,name) VALUES(1,'An'),(2,'Bình')");
  if (stars) store.awardBonus(1, stars, 'test', 'seed-1');
  const day = n => { clock.now = new Date(`${addDays('2026-12-07', n)}T05:00:00Z`); };
  const act = (a, c = 1) => store.farmAction(c, a);
  return { store, clock, day, act };
}

test('plotView day by day', () => {
  const plot = { crop: 'cai', days: 2, watered: 2, last_watered_date: '2026-12-08', last_care: '2026-12-08' };
  assert.equal(plotView(null, '2026-12-07').state, 'empty');
  assert.equal(plotView(plot, '2026-12-08').state, 'growing');
  assert.equal(plotView(plot, '2026-12-09').state, 'ripe');
  const missed = { crop: 'cai', days: 2, watered: 1, last_watered_date: '2026-12-07', last_care: '2026-12-07' };
  assert.deepEqual([8, 9, 10].map(d => { const v = plotView(missed, `2026-12-${String(d).padStart(2, '0')}`); return [v.state, v.wilted]; }),
    [['growing', false], ['growing', true], ['dead', false]]);
  assert.equal(plotView({ ...missed, watered: 0, last_watered_date: null }, '2026-12-07').stage, 'seed');
  assert.equal(plotView({ ...missed, days: 4 }, '2026-12-07').stage, 'sprout');
  assert.equal(plotView({ ...missed, days: 4, watered: 3 }, '2026-12-07').stage, 'young');
});

test('sellPayout', () => {
  assert.deepEqual(sellPayout(3, 4, 0, 10), { payout: 4, profit: 1 });
  assert.deepEqual(sellPayout(3, 4, 10, 10), { payout: 3, profit: 0 });
  assert.deepEqual(sellPayout(3, 10, 8, 10), { payout: 5, profit: 2 });
  assert.deepEqual(sellPayout(5, 3, 0, 10), { payout: 3, profit: 0 });
  assert.equal(DEFAULT_CROPS.length, 3);
});

test('full Rau cải cycle costs 3 and sells for 4', t => {
  const { store, day, act } = fixture(t);
  assert.equal(store.balance(1), 10);
  assert.equal(act({ action: 'plant', crop: 'cai', slot: 0 }).notice, 'Đã gieo Rau cải!');
  assert.equal(store.balance(1), 9);
  assert.equal(act({ action: 'water', slot: 0 }).notice, 'Tưới xong! 💧');
  assert.equal(store.balance(1), 8);
  day(1);
  act({ action: 'water', slot: 0 });
  assert.equal(store.balance(1), 7);
  day(2);
  const r = act({ action: 'sell', slot: 0 });
  assert.equal(r.notice, 'Bán Rau cải được 4⭐!');
  assert.equal(store.balance(1), 11);
  assert.equal(r.farm.plots[0].state, 'empty');
  assert.deepEqual(store.all("SELECT kind FROM ledger WHERE kind LIKE 'farm_%' ORDER BY id").map(r => r.kind),
    ['farm_seed', 'farm_water', 'farm_water', 'farm_sell']);
});

test('second water on the same VN day is a notice and charges nothing', t => {
  const { store, act } = fixture(t);
  act({ action: 'plant', crop: 'carot' });
  act({ action: 'water', slot: 0 });
  const before = store.balance(1);
  assert.equal(act({ action: 'water', slot: 0 }).notice, 'Hôm nay cây đã được tưới rồi, mai tưới tiếp nhé!');
  assert.equal(store.balance(1), before);
});

test('watering at 23:59 and 00:01 Vietnam time counts as two days', t => {
  const { store, clock, act } = fixture(t, 10, '2026-12-07T16:59:00Z');
  act({ action: 'plant', crop: 'cai' });
  act({ action: 'water', slot: 0 });
  clock.now = new Date('2026-12-07T17:01:00Z');
  assert.equal(act({ action: 'water', slot: 0 }).notice, 'Tưới xong! 💧');
  assert.equal(store.farm(1).plots[0].watered, 2);
});

test('wilted plant recovers when watered and the missed day does not count', t => {
  const { store, day, act } = fixture(t);
  act({ action: 'plant', crop: 'cai' });
  act({ action: 'water', slot: 0 });
  day(2);
  assert.equal(store.farm(1).plots[0].wilted, true);
  act({ action: 'water', slot: 0 });
  let p = store.farm(1).plots[0];
  assert.deepEqual([p.wilted, p.watered, p.state], [false, 2, 'growing']);
  day(3);
  assert.equal(store.farm(1).plots[0].state, 'ripe');
});

test('dead plot: sell refused, clear frees it, money is lost', t => {
  const { store, day, act } = fixture(t);
  act({ action: 'plant', crop: 'cai' });
  day(3);
  assert.equal(store.farm(1).plots[0].state, 'dead');
  const before = store.balance(1);
  assert.equal(act({ action: 'sell', slot: 0 }).notice, 'Cây đã chết rồi, hãy dọn ô đất nhé!');
  assert.equal(act({ action: 'water', slot: 0 }).notice, 'Cây đã chết rồi, hãy dọn ô đất nhé!');
  assert.equal(store.balance(1), before);
  assert.equal(act({ action: 'clear', slot: 0 }).notice, 'Đã dọn ô đất.');
  assert.equal(store.farm(1).plots[0].state, 'empty');
  assert.equal(store.balance(1), before);
});

test('weekly cap: profits 3,3,3 then 1, 5th returns cost with cap notice, Monday resets', t => {
  const { store, day, act } = fixture(t, 100);
  store.updateFarmSettings({ water_cost: 0, crops: [{ key: 'cai', seed: 3, days: 1, sell: 6 }] });
  const sale = d => {
    act({ action: 'plant', crop: 'cai', slot: 0 });
    act({ action: 'water', slot: 0 });
    day(d + 1);
    return act({ action: 'sell', slot: 0 });
  };
  // Mon 7 .. sells on Tue 8, Wed 9 (plant on 8), Thu 10, Fri 11
  const r1 = sale(0);
  assert.equal(r1.notice, 'Bán Rau cải được 6⭐!');
  sale(1);
  sale(2);
  assert.equal(store.farm(1).week_profit, 9);
  const r4 = sale(3);
  assert.equal(r4.notice, 'Bán Rau cải được 4⭐!');
  assert.equal(store.farm(1).week_profit, 10);
  const before = store.balance(1);
  const r5 = sale(4);
  assert.equal(r5.notice, 'Tuần này vườn đã lời đủ 10⭐ rồi!');
  assert.equal(store.balance(1) - before, 0); // cost 3 repaid, no profit
  day(7); // Monday 14th
  assert.equal(store.farm(1).week_profit, 0);
});

test('cap is per child', t => {
  const { store, day, act } = fixture(t, 100);
  store.awardBonus(2, 100, 'test', 'seed-2');
  store.updateFarmSettings({ weekly_cap: 1, water_cost: 0 });
  for (const c of [1, 2]) {
    act({ action: 'plant', crop: 'cai', slot: 0 }, c);
    act({ action: 'water', slot: 0 }, c);
  }
  day(1);
  for (const c of [1, 2]) act({ action: 'water', slot: 0 }, c);
  day(2);
  assert.equal(act({ action: 'sell', slot: 0 }, 1).notice, 'Bán Rau cải được 2⭐!');
  assert.equal(act({ action: 'sell', slot: 0 }, 2).notice, 'Bán Rau cải được 2⭐!');
  assert.equal(store.farm(2).week_profit, 1);
});

test('price change does not affect growing plants', t => {
  const { store, day, act } = fixture(t);
  act({ action: 'plant', crop: 'cai', slot: 0 });
  store.updateFarmSettings({ water_cost: 5, crops: [{ key: 'cai', seed: 9, days: 5, sell: 50 }] });
  act({ action: 'water', slot: 0 });
  assert.equal(store.balance(1), 8); // seed 1 + old water 1
  day(1);
  act({ action: 'water', slot: 0 });
  day(2);
  assert.equal(act({ action: 'sell', slot: 0 }).notice, 'Bán Rau cải được 4⭐!');
  assert.equal(store.farm(1).water_cost, 5);
});

test('not enough stars and negative balance', t => {
  const { store, day, act } = fixture(t, 3);
  act({ action: 'plant', crop: 'cai', slot: 0 });
  act({ action: 'water', slot: 0 });
  assert.equal(store.balance(1), 1);
  assert.equal(act({ action: 'plant', crop: 'bi' }).notice, 'Cần thêm sao, làm việc nhà nhé!');
  store.credit(1, -5, 'adjust', 'test');
  assert.equal(store.balance(1), -4);
  day(1);
  assert.equal(act({ action: 'water', slot: 0 }).notice, 'Cần thêm sao, làm việc nhà nhé!');
  assert.equal(store.farm(1).plots[0].watered, 1);
  store.credit(1, 10, 'adjust', 'test');
  act({ action: 'water', slot: 0 });
  day(2);
  store.credit(1, -100, 'adjust', 'test');
  const before = store.balance(1);
  assert.equal(act({ action: 'sell', slot: 0 }).notice, 'Bán Rau cải được 4⭐!');
  assert.equal(store.balance(1), before + 4);
});

test('stale action', t => {
  const { store, day, act } = fixture(t);
  assert.equal(act({ action: 'sell', slot: 1 }).notice, 'Ô này trống mà!');
  assert.equal(act({ action: 'water', slot: 1 }).notice, 'Ô này trống mà!');
  act({ action: 'plant', crop: 'cai', slot: 1 });
  assert.equal(act({ action: 'plant', crop: 'cai', slot: 1 }).notice, 'Ô này đã có cây rồi!');
  assert.equal(act({ action: 'sell', slot: 1 }).notice, 'Cây chưa chín đâu!');
  act({ action: 'water', slot: 1 });
  day(1);
  act({ action: 'water', slot: 1 });
  day(2);
  const mid = store.balance(1);
  assert.equal(act({ action: 'water', slot: 1 }).notice, 'Cây chín rồi, thu hoạch thôi!');
  assert.equal(store.balance(1), mid);
});

test('plant without slot uses first empty slot; full garden gives notice', t => {
  const { store, act } = fixture(t, 20);
  act({ action: 'plant', crop: 'cai', slot: 1 });
  act({ action: 'plant', crop: 'cai' });
  assert.deepEqual(store.farm(1).plots.map(p => p.state), ['growing', 'growing', 'empty']);
  act({ action: 'plant', crop: 'cai' });
  const before = store.balance(1);
  assert.equal(act({ action: 'plant', crop: 'cai' }).notice, 'Vườn đầy rồi!');
  assert.equal(store.balance(1), before);
});

test('invalid action/crop/slot throws 400', t => {
  const { store, act } = fixture(t);
  for (const bad of [{ action: 'dance', slot: 0 }, { action: 'plant', crop: 'xyz' }, { action: 'plant' },
    { action: 'water', slot: 3 }, { action: 'water', slot: -1 }, { action: 'water', slot: 1.5 }, { action: 'water' }]) {
    assert.throws(() => act(bad), { status: 400 }, JSON.stringify(bad));
  }
  assert.throws(() => store.updateFarmSettings({ nope: 1 }), { status: 400 });
  assert.throws(() => store.updateFarmSettings({ water_cost: 101 }), { status: 400 });
  assert.throws(() => store.updateFarmSettings({ crops: [{ key: 'zzz', seed: 1, days: 1, sell: 1 }] }), { status: 400 });
  assert.throws(() => store.updateFarmSettings({ crops: [{ key: 'cai', seed: 1, days: 0, sell: 1 }] }), { status: 400 });
  assert.equal(store.farmSettings().crops.length, 3);
});

test('weekly cap resets across the Sunday/Monday Vietnam boundary', t => {
  const { store, clock, act } = fixture(t, 100, '2026-12-12T05:00:00Z'); // Sat noon VN
  store.updateFarmSettings({ water_cost: 0, weekly_cap: 3, crops: [{ key: 'cai', seed: 1, days: 1, sell: 6 }] });
  for (const slot of [0, 1]) {
    act({ action: 'plant', crop: 'cai', slot });
    act({ action: 'water', slot });
  }
  clock.now = new Date('2026-12-13T16:59:00Z'); // Sunday 23:59 VN
  assert.equal(act({ action: 'sell', slot: 0 }).notice, 'Bán Rau cải được 4⭐!');
  assert.equal(act({ action: 'sell', slot: 1 }).notice, 'Tuần này vườn đã lời đủ 3⭐ rồi!');
  act({ action: 'plant', crop: 'cai', slot: 0 });
  act({ action: 'water', slot: 0 });
  clock.now = new Date('2026-12-13T17:01:00Z'); // Monday 00:01 VN
  assert.equal(store.farm(1).week_profit, 0);
  assert.equal(act({ action: 'sell', slot: 0 }).notice, 'Bán Rau cải được 4⭐!');
  assert.equal(store.farm(1).week_profit, 3);
});

test('double sell: second call is a notice and changes nothing', t => {
  const { store, day, act } = fixture(t);
  act({ action: 'plant', crop: 'cai', slot: 0 });
  act({ action: 'water', slot: 0 });
  day(1);
  act({ action: 'water', slot: 0 });
  day(2);
  act({ action: 'sell', slot: 0 });
  const balance = store.balance(1);
  const rows = store.get('SELECT COUNT(*) AS n FROM ledger').n;
  assert.equal(act({ action: 'sell', slot: 0 }).notice, 'Ô này trống mà!');
  assert.equal(store.balance(1), balance);
  assert.equal(store.get('SELECT COUNT(*) AS n FROM ledger').n, rows);
});

test('zero-price seed and water are allowed on a negative balance', t => {
  const { store, act } = fixture(t, 0);
  store.credit(1, -5, 'adjust', 'test');
  store.updateFarmSettings({ water_cost: 0, crops: [{ key: 'cai', seed: 0, days: 2, sell: 4 }] });
  assert.equal(act({ action: 'plant', crop: 'cai' }).notice, 'Đã gieo Rau cải!');
  assert.equal(act({ action: 'water', slot: 0 }).notice, 'Tưới xong! 💧');
  assert.equal(store.balance(1), -5);
});

test('plot views carry the planted snapshot for screen labels; snapshot children carry the farm', t => {
  const { store } = fixture(t);
  assert.deepEqual(['crop_name', 'sell', 'water_cost'].map(k => plotView(null, '2026-12-07')[k]), [null, 0, 0]);
  store.farmAction(1, { action: 'plant', crop: 'carot' });
  store.updateFarmSettings({ water_cost: 3, crops: [{ key: 'carot', seed: 2, days: 3, sell: 9 }] });
  const plot = store.farm(1).plots[0];
  assert.deepEqual([plot.crop_name, plot.sell, plot.water_cost], ['Cà rốt', 7, 1], 'prices from the plot snapshot');
  const child = store.snapshot().children.find(c => c.id === 1);
  assert.equal(child.farm.plots[0].crop, 'carot');
  assert.equal(child.farm.cap, 10);
});

test('clear is refused unless the plot is dead', t => {
  const { store, act } = fixture(t);
  act({ action: 'plant', crop: 'cai' });
  assert.equal(act({ action: 'clear', slot: 0 }).notice, 'Chỉ dọn được ô có cây chết.');
  assert.equal(store.farm(1).plots[0].state, 'growing');
});
