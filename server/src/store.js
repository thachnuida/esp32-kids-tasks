import { DatabaseSync } from 'node:sqlite';
import { randomInt } from 'node:crypto';
import { addDays, localDate, weekStart, weekday } from './time.js';
import { DEFAULT_CROPS, DEFAULT_WATER_COST, DEFAULT_WEEKLY_CAP, PLOTS, plotView, sellPayout } from './farm.js';
import { animalForm, levelForExp, petStage, taskExp } from './progression.js';

const vietnamClockFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit',
  hourCycle: 'h23',
});

/** Refusal when the device tries to change a task a parent already approved. */
export const APPROVED_TASK_LOCKED = 'Ba mẹ đã duyệt việc này rồi.';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export class Store {
  constructor(filename, clock = () => new Date()) {
    this.clock = clock;
    this.db = new DatabaseSync(filename);
    this.db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS children (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
      );
      CREATE TABLE IF NOT EXISTS templates (
        id INTEGER PRIMARY KEY, child_id INTEGER NOT NULL REFERENCES children(id),
        title TEXT NOT NULL, stars INTEGER NOT NULL CHECK(stars BETWEEN 0 AND 1000),
        weekdays TEXT NOT NULL, time TEXT NOT NULL DEFAULT '',
        active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
      );
      CREATE TABLE IF NOT EXISTS generated_days (
        child_id INTEGER NOT NULL REFERENCES children(id), date TEXT NOT NULL,
        PRIMARY KEY(child_id,date)
      );
      CREATE TABLE IF NOT EXISTS tasks (
        id INTEGER PRIMARY KEY, child_id INTEGER NOT NULL REFERENCES children(id),
        date TEXT NOT NULL, template_id INTEGER REFERENCES templates(id) ON DELETE SET NULL,
        title TEXT NOT NULL, stars INTEGER NOT NULL CHECK(stars BETWEEN 0 AND 1000),
        time TEXT NOT NULL DEFAULT '', completed INTEGER NOT NULL DEFAULT 0 CHECK(completed IN (0,1)),
        deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),
        completed_at TEXT, updated_at TEXT NOT NULL, approved_at TEXT
      );
      CREATE INDEX IF NOT EXISTS tasks_child_date ON tasks(child_id,date);
      CREATE TABLE IF NOT EXISTS rewards (
        id INTEGER PRIMARY KEY, title TEXT NOT NULL,
        cost INTEGER NOT NULL CHECK(cost BETWEEN 1 AND 1000000),
        active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
      );
      CREATE TABLE IF NOT EXISTS ledger (
        id INTEGER PRIMARY KEY, child_id INTEGER NOT NULL REFERENCES children(id),
        amount INTEGER NOT NULL, kind TEXT NOT NULL, description TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS redemptions (
        id INTEGER PRIMARY KEY, child_id INTEGER NOT NULL REFERENCES children(id),
        reward_id INTEGER NOT NULL REFERENCES rewards(id), title TEXT NOT NULL,
        cost INTEGER NOT NULL, request_id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS star_bonuses (
        id INTEGER PRIMARY KEY, child_id INTEGER NOT NULL REFERENCES children(id),
        amount INTEGER NOT NULL CHECK(amount BETWEEN 1 AND 1000000),
        reason TEXT NOT NULL, request_id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS game_profiles (
        child_id INTEGER PRIMARY KEY REFERENCES children(id) ON DELETE CASCADE,
        exp INTEGER NOT NULL DEFAULT 0 CHECK(exp >= 0),
        level INTEGER NOT NULL DEFAULT 1 CHECK(level >= 1),
        heart INTEGER NOT NULL DEFAULT 100 CHECK(heart BETWEEN 0 AND 100),
        energy INTEGER NOT NULL DEFAULT 100 CHECK(energy BETWEEN 0 AND 100),
        gold INTEGER NOT NULL DEFAULT 0,
        streak INTEGER NOT NULL DEFAULT 0 CHECK(streak >= 0),
        last_streak_date TEXT,
        heart_updated_at TEXT NOT NULL,
        energy_updated_at TEXT NOT NULL,
        energy_day_ticks INTEGER NOT NULL DEFAULT 0,
        health INTEGER NOT NULL DEFAULT 100 CHECK(health BETWEEN 0 AND 100),
        health_updated_at TEXT
      );
      CREATE TABLE IF NOT EXISTS game_task_rewards (
        task_id INTEGER PRIMARY KEY REFERENCES tasks(id),
        child_id INTEGER NOT NULL REFERENCES children(id),
        exp INTEGER NOT NULL, gold INTEGER NOT NULL, created_at TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
      );
      CREATE TABLE IF NOT EXISTS farm_settings (
        id INTEGER PRIMARY KEY CHECK(id=1),
        water_cost INTEGER NOT NULL, weekly_cap INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS farm_crops (
        key TEXT PRIMARY KEY, name TEXT NOT NULL, seed INTEGER NOT NULL,
        days INTEGER NOT NULL, sell INTEGER NOT NULL, position INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS farm_plots (
        child_id INTEGER NOT NULL REFERENCES children(id),
        slot INTEGER NOT NULL CHECK(slot BETWEEN 0 AND 2),
        crop TEXT NOT NULL, crop_name TEXT NOT NULL, seed INTEGER NOT NULL,
        days INTEGER NOT NULL, sell INTEGER NOT NULL, water_cost INTEGER NOT NULL,
        planted_date TEXT NOT NULL, watered INTEGER NOT NULL,
        last_watered_date TEXT, last_care TEXT NOT NULL, cost_paid INTEGER NOT NULL,
        PRIMARY KEY(child_id, slot)
      );
      CREATE TABLE IF NOT EXISTS farm_sales (
        id INTEGER PRIMARY KEY, child_id INTEGER NOT NULL REFERENCES children(id),
        crop TEXT NOT NULL, sell INTEGER NOT NULL, cost INTEGER NOT NULL,
        profit INTEGER NOT NULL, payout INTEGER NOT NULL,
        week_start TEXT NOT NULL, created_at TEXT NOT NULL
      );
    `);
    this.seedFarm();
    this.migrateSettlements();
    this.transaction(() => {
      const schema = this.get("SELECT sql FROM sqlite_master WHERE name='game_profiles'").sql;
      if (/CHECK\s*\(\s*gold\s*>=\s*0\s*\)/i.test(schema)) {
        this.db.exec(`
          CREATE TABLE game_profiles_migrated (
            child_id INTEGER PRIMARY KEY REFERENCES children(id) ON DELETE CASCADE,
            exp INTEGER NOT NULL DEFAULT 0 CHECK(exp >= 0),
            level INTEGER NOT NULL DEFAULT 1 CHECK(level >= 1),
            heart INTEGER NOT NULL DEFAULT 100 CHECK(heart BETWEEN 0 AND 100),
            energy INTEGER NOT NULL DEFAULT 100 CHECK(energy BETWEEN 0 AND 100),
            gold INTEGER NOT NULL DEFAULT 0,
            streak INTEGER NOT NULL DEFAULT 0 CHECK(streak >= 0),
            last_streak_date TEXT,
            heart_updated_at TEXT NOT NULL,
            energy_updated_at TEXT NOT NULL,
            energy_day_ticks INTEGER NOT NULL DEFAULT 0
          );
          INSERT INTO game_profiles_migrated
            SELECT child_id,exp,level,heart,energy,gold,streak,last_streak_date,
              heart_updated_at,energy_updated_at,energy_day_ticks FROM game_profiles;
          DROP TABLE game_profiles;
          ALTER TABLE game_profiles_migrated RENAME TO game_profiles;
        `);
      }
      const profileColumns = this.all('PRAGMA table_info(game_profiles)').map(column => column.name);
      if (!profileColumns.includes('health')) {
        this.db.exec(`ALTER TABLE game_profiles ADD COLUMN health INTEGER NOT NULL DEFAULT 100
          CHECK(health BETWEEN 0 AND 100)`);
      }
      if (!profileColumns.includes('health_updated_at')) {
        this.db.exec('ALTER TABLE game_profiles ADD COLUMN health_updated_at TEXT');
      }
      // Levels follow the EXP curve in progression.js; recompute when the curve changes.
      for (const profile of this.all('SELECT child_id,exp,level FROM game_profiles')) {
        const level = levelForExp(profile.exp);
        if (level !== profile.level) this.run('UPDATE game_profiles SET level=? WHERE child_id=?', level, profile.child_id);
      }
      if (!this.all('PRAGMA table_info(game_task_rewards)').some(column => column.name === 'active')) {
        this.db.exec('ALTER TABLE game_task_rewards ADD COLUMN active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))');
      }
    });
  }

  // One-time move from weekly settlement to immediate parent approval.
  migrateSettlements() {
    this.transaction(() => {
      if (!this.all('PRAGMA table_info(tasks)').some(column => column.name === 'approved_at')) {
        this.db.exec('ALTER TABLE tasks ADD COLUMN approved_at TEXT');
      }
      if (!this.get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='settlements'")) return;
      const now = this.timestamp();
      // Settled weeks were already credited by the old weekly ledger rows.
      this.run(`UPDATE tasks SET approved_at=? WHERE completed=1 AND deleted=0 AND approved_at IS NULL
        AND EXISTS (SELECT 1 FROM settlements s WHERE s.child_id=tasks.child_id
          AND tasks.date>=s.week_start AND tasks.date<date(s.week_start,'+7 days'))`, now);
      const unsettled = this.all(`SELECT child_id,SUM(stars) AS total FROM tasks
        WHERE completed=1 AND deleted=0 AND approved_at IS NULL GROUP BY child_id`);
      for (const { child_id: childId, total } of unsettled) {
        this.credit(childId, total, 'migration', 'Chuyển sang duyệt ngay');
      }
      this.run('UPDATE tasks SET approved_at=? WHERE completed=1 AND deleted=0 AND approved_at IS NULL', now);
      this.db.exec('DROP TABLE settlements');
    });
  }

  all(sql, ...args) { return this.db.prepare(sql).all(...args); }
  get(sql, ...args) { return this.db.prepare(sql).get(...args); }
  run(sql, ...args) { return this.db.prepare(sql).run(...args); }
  timestamp() { return this.clock().toISOString(); }
  today() { return localDate(this.clock()); }

  seedFarm() {
    this.run('INSERT OR IGNORE INTO farm_settings(id,water_cost,weekly_cap) VALUES(1,?,?)',
      DEFAULT_WATER_COST, DEFAULT_WEEKLY_CAP);
    if (this.get('SELECT COUNT(*) AS n FROM farm_crops').n === 0) {
      DEFAULT_CROPS.forEach((c, i) => this.run(
        'INSERT INTO farm_crops(key,name,seed,days,sell,position) VALUES(?,?,?,?,?,?)',
        c.key, c.name, c.seed, c.days, c.sell, i));
    }
  }

  farmCrops() {
    return this.all('SELECT key,name,seed,days,sell FROM farm_crops ORDER BY position');
  }

  farmSettings() {
    const s = this.get('SELECT water_cost,weekly_cap FROM farm_settings WHERE id=1');
    return { water_cost: s.water_cost, weekly_cap: s.weekly_cap, crops: this.farmCrops() };
  }

  updateFarmSettings(data) {
    const bad = message => new HttpError(400, message);
    const intIn = (v, lo, hi, label) => {
      if (!Number.isInteger(v) || v < lo || v > hi) throw bad(`${label} phải là số nguyên từ ${lo} đến ${hi}.`);
      return v;
    };
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw bad('Dữ liệu không hợp lệ.');
    for (const k of Object.keys(data)) {
      if (!['water_cost', 'weekly_cap', 'crops'].includes(k)) throw bad(`Không có mục "${k}".`);
    }
    if (data.crops !== undefined && !Array.isArray(data.crops)) throw bad('Danh sách cây không hợp lệ.');
    return this.transaction(() => {
      if (data.water_cost !== undefined) {
        this.run('UPDATE farm_settings SET water_cost=? WHERE id=1', intIn(data.water_cost, 0, 100, 'Giá tưới'));
      }
      if (data.weekly_cap !== undefined) {
        this.run('UPDATE farm_settings SET weekly_cap=? WHERE id=1', intIn(data.weekly_cap, 0, 1000, 'Mức lời tối đa'));
      }
      for (const c of data.crops ?? []) {
        if (!c || typeof c !== 'object') throw bad('Cây không hợp lệ.');
        for (const k of Object.keys(c)) {
          if (!['key', 'seed', 'days', 'sell'].includes(k)) throw bad(`Không có mục "${k}".`);
        }
        if (typeof c.key !== 'string' || !this.get('SELECT 1 FROM farm_crops WHERE key=?', c.key)) throw bad('Không có loại cây này.');
        this.run('UPDATE farm_crops SET seed=?, days=?, sell=? WHERE key=?',
          intIn(c.seed, 0, 100, 'Giá hạt'), intIn(c.days, 1, 14, 'Số ngày'), intIn(c.sell, 0, 1000, 'Giá bán'), c.key);
      }
      return this.farmSettings();
    });
  }

  farmWeekProfit(childId, today) {
    return this.get('SELECT COALESCE(SUM(profit),0) AS p FROM farm_sales WHERE child_id=? AND week_start=?',
      childId, weekStart(today)).p;
  }

  farm(childId) {
    this.child(childId);
    const today = this.today();
    const rows = this.all('SELECT * FROM farm_plots WHERE child_id=?', childId);
    const settings = this.farmSettings();
    return {
      plots: Array.from({ length: PLOTS }, (_, slot) =>
        plotView(rows.find(r => r.slot === slot) ?? null, today)),
      week_profit: this.farmWeekProfit(childId, today),
      cap: settings.weekly_cap,
      water_cost: settings.water_cost,
      crops: settings.crops,
    };
  }

  farmAction(childId, input) {
    const bad = message => new HttpError(400, message);
    const { slot, action, crop } = input ?? {};
    if (!['plant', 'water', 'sell', 'clear'].includes(action)) throw bad('Hành động không hợp lệ.');
    if (slot !== undefined && (!Number.isInteger(slot) || slot < 0 || slot >= PLOTS)) throw bad('Ô đất không hợp lệ.');
    if (action !== 'plant' && slot === undefined) throw bad('Thiếu ô đất.');
    this.child(childId);
    if (action === 'plant' && (typeof crop !== 'string' || !this.get('SELECT 1 FROM farm_crops WHERE key=?', crop))) {
      throw bad('Không có loại cây này.');
    }
    const notice = this.transaction(() => {
      const today = this.today();
      const settings = this.farmSettings();
      if (action === 'plant') {
        const cropRow = this.get('SELECT * FROM farm_crops WHERE key=?', crop);
        let target = slot;
        if (target === undefined) {
          const used = new Set(this.all('SELECT slot FROM farm_plots WHERE child_id=?', childId).map(r => r.slot));
          target = [...Array(PLOTS).keys()].find(i => !used.has(i));
          if (target === undefined) return 'Vườn đầy rồi!';
        } else if (this.get('SELECT 1 FROM farm_plots WHERE child_id=? AND slot=?', childId, target)) {
          return 'Ô này đã có cây rồi!';
        }
        if (cropRow.seed > 0 && this.balance(childId) < cropRow.seed) return 'Cần thêm sao, làm việc nhà nhé!';
        this.run(`INSERT INTO farm_plots(child_id,slot,crop,crop_name,seed,days,sell,water_cost,planted_date,
          watered,last_watered_date,last_care,cost_paid) VALUES(?,?,?,?,?,?,?,?,?,0,NULL,?,?)`,
        childId, target, cropRow.key, cropRow.name, cropRow.seed, cropRow.days, cropRow.sell,
        settings.water_cost, today, today, cropRow.seed);
        if (cropRow.seed > 0) this.credit(childId, -cropRow.seed, 'farm_seed', `Gieo ${cropRow.name}`);
        return `Đã gieo ${cropRow.name}!`;
      }
      const plot = this.get('SELECT * FROM farm_plots WHERE child_id=? AND slot=?', childId, slot);
      if (!plot) return 'Ô này trống mà!';
      const view = plotView(plot, today);
      if (action === 'clear') {
        this.run('DELETE FROM farm_plots WHERE child_id=? AND slot=?', childId, slot);
        return 'Đã dọn ô đất.';
      }
      if (view.state === 'dead') return 'Cây đã chết rồi, hãy dọn ô đất nhé!';
      if (action === 'water') {
        if (view.state === 'ripe') return 'Cây chín rồi, thu hoạch thôi!';
        if (view.wateredToday) return 'Hôm nay cây đã được tưới rồi, mai tưới tiếp nhé!';
        if (plot.water_cost > 0 && this.balance(childId) < plot.water_cost) return 'Cần thêm sao, làm việc nhà nhé!';
        this.run(`UPDATE farm_plots SET watered=watered+1, last_watered_date=?, last_care=?,
          cost_paid=cost_paid+? WHERE child_id=? AND slot=?`, today, today, plot.water_cost, childId, slot);
        if (plot.water_cost > 0) this.credit(childId, -plot.water_cost, 'farm_water', `Tưới ${plot.crop_name}`);
        return 'Tưới xong! 💧';
      }
      if (view.state !== 'ripe') return 'Cây chưa chín đâu!';
      const week = weekStart(today);
      const { payout, profit } = sellPayout(plot.cost_paid, plot.sell,
        this.farmWeekProfit(childId, today), settings.weekly_cap);
      this.run(`INSERT INTO farm_sales(child_id,crop,sell,cost,profit,payout,week_start,created_at)
        VALUES(?,?,?,?,?,?,?,?)`, childId, plot.crop, plot.sell, plot.cost_paid, profit, payout, week, this.timestamp());
      this.run('DELETE FROM farm_plots WHERE child_id=? AND slot=?', childId, slot);
      if (payout > 0) this.credit(childId, payout, 'farm_sell', `Bán ${plot.crop_name}`);
      if (profit === 0 && plot.sell > plot.cost_paid) return `Tuần này vườn đã lời đủ ${settings.weekly_cap}⭐ rồi!`;
      return `Bán ${plot.crop_name} được ${payout}⭐!`;
    });
    return { notice, farm: this.farm(childId) };
  }

  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  child(id) {
    const child = this.get('SELECT * FROM children WHERE id=?', id);
    if (!child) throw new HttpError(404, 'Không tìm thấy trẻ.');
    return child;
  }

  balance(id) {
    return this.get('SELECT COALESCE(SUM(amount),0) AS balance FROM ledger WHERE child_id=?', id).balance;
  }

  credit(childId, amount, kind, description) {
    if (amount !== 0) {
      this.run('INSERT INTO ledger(child_id,amount,kind,description,created_at) VALUES(?,?,?,?,?)',
        childId, amount, kind, description, this.timestamp());
    }
  }

  awardBonus(childId, amount, reason, requestId) {
    return this.transaction(() => {
      this.child(childId);
      const existing = this.get('SELECT * FROM star_bonuses WHERE request_id=?', requestId);
      if (existing) {
        if (existing.child_id !== childId || existing.amount !== amount || existing.reason !== reason) {
          throw new HttpError(409, 'Mã yêu cầu đã được dùng cho lần cộng sao khác.');
        }
        return { bonus: existing, balance: this.balance(childId) };
      }
      const bonusId = Number(this.run(`INSERT INTO star_bonuses(child_id,amount,reason,request_id,created_at)
        VALUES(?,?,?,?,?)`, childId, amount, reason, requestId, this.timestamp()).lastInsertRowid);
      this.credit(childId, amount, 'bonus', `Thưởng đặc biệt: ${reason}`);
      return { bonus: this.get('SELECT * FROM star_bonuses WHERE id=?', bonusId), balance: this.balance(childId) };
    });
  }

  ensureDay(childId, date) {
    const inserted = this.run('INSERT OR IGNORE INTO generated_days(child_id,date) VALUES(?,?)', childId, date);
    if (!inserted.changes) return;
    this.createTemplateTasks(childId, date);
  }

  createTemplateTasks(childId, date) {
    const templates = this.all('SELECT * FROM templates WHERE child_id=? AND active=1 ORDER BY time,id', childId);
    let count = 0;
    for (const item of templates) {
      if (JSON.parse(item.weekdays).includes(weekday(date))) {
        this.run(`INSERT INTO tasks(child_id,date,template_id,title,stars,time,updated_at)
          VALUES(?,?,?,?,?,?,?)`, childId, date, item.id, item.title, item.stars, item.time, this.timestamp());
        count++;
      }
    }
    return count;
  }

  applyTemplates(childId, date) {
    return this.transaction(() => {
      this.child(childId);
      if (this.get('SELECT 1 FROM tasks WHERE child_id=? AND date=? AND deleted=0', childId, date)) {
        throw new HttpError(409, 'Ngày này đã có công việc. Không thể áp dụng các việc cố định.');
      }
      this.run('INSERT OR IGNORE INTO generated_days(child_id,date) VALUES(?,?)', childId, date);
      if (!this.createTemplateTasks(childId, date)) {
        throw new HttpError(409, 'Không có việc cố định đang áp dụng phù hợp với thứ của ngày đã chọn.');
      }
      return this.all('SELECT * FROM tasks WHERE child_id=? AND date=? AND deleted=0 ORDER BY time,id', childId, date);
    });
  }

  maintain() {
    this.transaction(() => {
      for (const child of this.all('SELECT id FROM children WHERE active=1')) {
        this.ensureDay(child.id, this.today());
      }
    });
  }

  day(childId, date) {
    this.child(childId);
    this.transaction(() => this.ensureDay(childId, date));
    return this.all('SELECT * FROM tasks WHERE child_id=? AND date=? AND deleted=0 ORDER BY time,id', childId, date);
  }

  addTask(childId, date, data) {
    return this.transaction(() => {
      this.child(childId);
      this.ensureDay(childId, date);
      const id = Number(this.run(`INSERT INTO tasks(child_id,date,title,stars,time,updated_at)
        VALUES(?,?,?,?,?,?)`, childId, date, data.title, data.stars, data.time, this.timestamp()).lastInsertRowid);
      return this.get('SELECT * FROM tasks WHERE id=?', id);
    });
  }

  approveTaskRow(task) {
    if (!task.completed) throw new HttpError(409, 'Việc chưa được đánh dấu xong.');
    if (task.approved_at) return false;
    this.run('UPDATE tasks SET approved_at=?,updated_at=? WHERE id=?', this.timestamp(), this.timestamp(), task.id);
    this.credit(task.child_id, task.stars, 'task', `Duyệt: ${task.title} (${task.date})`);
    return true;
  }

  liveTask(id) {
    const task = this.get('SELECT * FROM tasks WHERE id=? AND deleted=0', id);
    if (!task) throw new HttpError(404, 'Không tìm thấy công việc.');
    return task;
  }

  approveTask(id) {
    return this.transaction(() => {
      this.approveTaskRow(this.liveTask(id));
      return this.get('SELECT * FROM tasks WHERE id=?', id);
    });
  }

  unapproveTask(id) {
    return this.transaction(() => {
      const task = this.liveTask(id);
      if (task.approved_at) {
        this.run('UPDATE tasks SET approved_at=NULL,updated_at=? WHERE id=?', this.timestamp(), id);
        this.credit(task.child_id, -task.stars, 'task_reversal', `Hủy duyệt: ${task.title} (${task.date})`);
      }
      return this.get('SELECT * FROM tasks WHERE id=?', id);
    });
  }

  approveAll(childId) {
    return this.transaction(() => {
      this.child(childId);
      let approved = 0;
      for (const task of this.all(`SELECT * FROM tasks WHERE child_id=? AND completed=1 AND deleted=0
        AND approved_at IS NULL ORDER BY date,time,id`, childId)) {
        if (this.approveTaskRow(task)) approved++;
      }
      return approved;
    });
  }

  pendingTasks() {
    return this.all(`SELECT t.*,c.name AS child_name FROM tasks t JOIN children c ON c.id=t.child_id
      WHERE t.completed=1 AND t.deleted=0 AND t.approved_at IS NULL ORDER BY t.date,t.time,t.id`);
  }

  editTask(id, data, device = false) {
    return this.transaction(() => {
      const task = this.liveTask(id);
      const today = this.today();
      if (device && (task.date < addDays(today, -6) || task.date > today
        || !this.child(task.child_id).active)) {
        throw new HttpError(409, 'Thiết bị chỉ được sửa công việc trong 7 ngày gần nhất của trẻ đang hoạt động.');
      }
      const { approve, ...fields } = data;
      if (device && task.approved_at && fields.completed !== undefined
        && Number(fields.completed) !== task.completed) {
        throw new HttpError(409, APPROVED_TASK_LOCKED);
      }
      const next = { ...task, ...fields };
      const reversed = Boolean(task.approved_at) && !(next.completed && !next.deleted);
      if (task.approved_at) {
        const after = reversed ? 0 : next.stars;
        this.credit(task.child_id, after - task.stars, reversed ? 'task_reversal' : 'correction',
          `Điều chỉnh việc #${id} ngày ${task.date}`);
      }
      const completedAt = next.completed ? (task.completed_at || this.timestamp()) : null;
      this.run(`UPDATE tasks SET title=?,stars=?,time=?,completed=?,deleted=?,completed_at=?,updated_at=?,
        approved_at=? WHERE id=?`,
      next.title, next.stars, next.time, Number(next.completed), Number(next.deleted),
      completedAt, this.timestamp(), reversed ? null : task.approved_at, id);
      this.rewardGameTask({ ...task, ...next });
      if (approve && !next.deleted) {
        this.approveTaskRow(this.get('SELECT * FROM tasks WHERE id=?', id));
      }
      return this.get('SELECT * FROM tasks WHERE id=?', id);
    });
  }

  ensureGameProfile(childId) {
    const now = this.timestamp();
    this.run(`INSERT OR IGNORE INTO game_profiles(child_id,heart_updated_at,energy_updated_at,health_updated_at)
      VALUES(?,?,?,?)`, childId, now, now, now);
  }

  rewardGameTask(task) {
    const shouldReward = Boolean(task.completed && !task.deleted);
    let reward = this.get('SELECT * FROM game_task_rewards WHERE task_id=?', task.id);
    if (!reward && !shouldReward) return;
    this.ensureGameProfile(task.child_id);
    if (!reward) {
      this.run(`INSERT INTO game_task_rewards(task_id,child_id,exp,gold,created_at,active)
        VALUES(?,?,?,?,?,0)`, task.id, task.child_id, taskExp(task.stars), randomInt(10, 21), this.timestamp());
      reward = this.get('SELECT * FROM game_task_rewards WHERE task_id=?', task.id);
    }
    if (Boolean(reward.active) === shouldReward) return;
    const direction = shouldReward ? 1 : -1;
    const exp = reward.exp * direction;
    const gold = reward.gold * direction;
    const totalExp = this.get('SELECT exp FROM game_profiles WHERE child_id=?', task.child_id).exp + exp;
    this.run('UPDATE game_profiles SET exp=?,level=?,gold=gold+? WHERE child_id=?',
      totalExp, levelForExp(totalExp), gold, task.child_id);
    this.run('UPDATE game_task_rewards SET active=? WHERE task_id=?', Number(shouldReward), task.id);
    if (!shouldReward) return;
    const dayTasks = this.all(`SELECT completed,deleted FROM tasks WHERE child_id=? AND date=?
      AND deleted=0`, task.child_id, task.date);
    if (dayTasks.length && dayTasks.every(item => item.completed)) {
      const profile = this.get('SELECT streak,last_streak_date FROM game_profiles WHERE child_id=?', task.child_id);
      if (profile.last_streak_date !== task.date) {
        const previous = new Date(`${task.date}T00:00:00Z`);
        previous.setUTCDate(previous.getUTCDate() - 1);
        const streak = profile.last_streak_date === previous.toISOString().slice(0, 10)
          ? profile.streak + 1 : 1;
        this.run('UPDATE game_profiles SET streak=?,last_streak_date=? WHERE child_id=?',
          streak, task.date, task.child_id);
      }
    }
  }

  pet(childId) {
    this.child(childId);
    this.ensureGameProfile(childId);
    return this.transaction(() => {
      const profile = this.get('SELECT * FROM game_profiles WHERE child_id=?', childId);
      const nowMs = this.clock().getTime();
      let { heart, energy, health } = profile;
      let heartAt = Date.parse(profile.heart_updated_at);
      let energyAt = Date.parse(profile.energy_updated_at);
      // Profiles created before the health stat existed start counting from now.
      let healthAt = profile.health_updated_at ? Date.parse(profile.health_updated_at) : nowMs;
      let daytimeTicks = profile.energy_day_ticks;
      // Replay ticks in time order so each health check sees heart/energy as they were then.
      for (let count = 0; count < 40000; count++) {
        const next = Math.min(heartAt + TWO_HOURS, energyAt + HALF_HOUR, healthAt + TWO_HOURS);
        if (next > nowMs) break;
        if (energyAt + HALF_HOUR === next) {
          // Hunger: -5% per daytime hour (06:30-21:30 Vietnam); the pet sleeps at night.
          energyAt = next;
          const minutes = vietnamMinutes(new Date(next));
          if (minutes >= 390 && minutes < 1290 && ++daytimeTicks % 2 === 0) energy = Math.max(0, energy - 5);
        }
        if (heartAt + TWO_HOURS === next) {
          heartAt = next;
          heart = Math.max(0, heart - 5);
        }
        if (healthAt + TWO_HOURS === next) {
          healthAt = next;
          health = nextHealth(health, heart, energy);
        }
      }
      // Level always follows EXP (progression.js), even after manual database edits.
      const level = levelForExp(profile.exp);
      this.run(`UPDATE game_profiles SET heart=?,heart_updated_at=?,energy=?,energy_updated_at=?,
        energy_day_ticks=?,health=?,health_updated_at=?,level=? WHERE child_id=?`,
      heart, new Date(heartAt).toISOString(), energy, new Date(energyAt).toISOString(),
      daytimeTicks, health, new Date(healthAt).toISOString(), level, childId);
      return {
        exp: profile.exp, level, form: animalForm(level), stage: petStage(level),
        heart, energy, health, gold: profile.gold, streak: profile.streak,
      };
    });
  }

  // Parent override from the admin page. Settles elapsed decay first, then restarts the
  // timer of each edited stat so the new value is not immediately decayed.
  updatePet(childId, fields) {
    this.pet(childId);
    this.transaction(() => {
      const now = this.timestamp();
      const sets = [];
      const values = [];
      for (const stat of ['heart', 'energy', 'health']) {
        if (fields[stat] === undefined) continue;
        sets.push(`${stat}=?`, `${stat}_updated_at=?`);
        values.push(fields[stat], now);
        if (stat === 'energy') sets.push('energy_day_ticks=0');
      }
      if (fields.gold !== undefined) {
        sets.push('gold=?');
        values.push(fields.gold);
      }
      if (fields.exp !== undefined) {
        sets.push('exp=?', 'level=?');
        values.push(fields.exp, levelForExp(fields.exp));
      }
      if (sets.length) this.run(`UPDATE game_profiles SET ${sets.join(',')} WHERE child_id=?`, ...values, childId);
    });
    return this.pet(childId);
  }

  interact(childId, action) {
    const effect = INTERACTIONS[action];
    if (!effect) throw new HttpError(400, 'Hành động tương tác không hợp lệ.');
    this.pet(childId);
    this.transaction(() => {
      const profile = this.get('SELECT gold,exp FROM game_profiles WHERE child_id=?', childId);
      if (profile.gold < effect.cost) throw new HttpError(409, 'Bé chưa đủ vàng để thực hiện hành động này.');
      const exp = profile.exp + effect.exp;
      this.run(`UPDATE game_profiles SET gold=gold-?,heart=MIN(100,MAX(0,heart+?)),
        energy=MIN(100,MAX(0,energy+?)),health=MIN(100,MAX(0,health+?)),exp=?,level=? WHERE child_id=?`,
      effect.cost, effect.heart, effect.energy, effect.health, exp, levelForExp(exp), childId);
    });
    return this.pet(childId);
  }

  resolveChild(identifier) {
    const value = String(identifier ?? '').trim();
    if (!value) throw new HttpError(400, 'Cần chọn trẻ.');
    if (/^[1-9]\d*$/.test(value)) return this.child(Number(value));
    const normalize = input => input.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
    const needle = normalize(value).replace(/^be\s+/, '');
    const child = this.all('SELECT * FROM children WHERE active=1 ORDER BY id')
      .find(item => {
        const name = normalize(item.name).replace(/^be\s+/, '');
        return name === needle || name.split(' ').at(-1) === needle;
      });
    if (!child) throw new HttpError(404, 'Không tìm thấy trẻ đang hoạt động.');
    return child;
  }

  redeem(childId, rewardId, requestId) {
    return this.transaction(() => {
      this.child(childId);
      const existing = this.get('SELECT * FROM redemptions WHERE request_id=?', requestId);
      if (existing) {
        if (existing.child_id !== childId || existing.reward_id !== rewardId) {
          throw new HttpError(409, 'Mã yêu cầu đã được dùng cho lần đổi khác.');
        }
        return existing;
      }
      const reward = this.get('SELECT * FROM rewards WHERE id=? AND active=1', rewardId);
      if (!reward) throw new HttpError(404, 'Quà không tồn tại hoặc đã ngừng đổi.');
      if (this.balance(childId) < reward.cost) throw new HttpError(409, 'Chưa đủ sao để đổi quà.');
      const id = Number(this.run(`INSERT INTO redemptions(child_id,reward_id,title,cost,request_id,created_at)
        VALUES(?,?,?,?,?,?)`, childId, rewardId, reward.title, reward.cost, requestId, this.timestamp()).lastInsertRowid);
      this.credit(childId, -reward.cost, 'redemption', `Đổi quà: ${reward.title}`);
      return this.get('SELECT * FROM redemptions WHERE id=?', id);
    });
  }

  snapshot(includeInactive = false, selectedDate = this.today()) {
    const start = weekStart(selectedDate);
    return {
      date: selectedDate, timezone: 'Asia/Ho_Chi_Minh', week_start: start,
      children: this.all(`SELECT * FROM children ${includeInactive ? '' : 'WHERE active=1'} ORDER BY id`).map(child => ({
        ...child, balance: this.balance(child.id),
        pet: this.pet(child.id),
        farm: this.farm(child.id),
        awaiting_approval: this.get(`SELECT COALESCE(SUM(stars),0) AS total FROM tasks
          WHERE child_id=? AND completed=1 AND deleted=0 AND approved_at IS NULL`, child.id).total,
        tasks: this.day(child.id, selectedDate),
      })),
      rewards: this.all('SELECT * FROM rewards WHERE active=1 ORDER BY cost,id'),
    };
  }

  close() { this.db.close(); }
}

const HALF_HOUR = 30 * 60 * 1000;
const TWO_HOURS = 2 * 60 * 60 * 1000;

// Button effects (requirement.md): energy is hunger/fullness, so PLAY makes the pet a bit hungry.
// `exp` is a small reward for caring for the pet (a 1-star task is worth EXP_PER_STAR = 100).
export const INTERACTION_EXP = 10;
const INTERACTIONS = {
  FEED: { cost: 10, energy: 30, heart: 5, health: 0, exp: INTERACTION_EXP },
  PLAY: { cost: 10, energy: -5, heart: 15, health: 0, exp: INTERACTION_EXP },
  HEAL: { cost: 15, energy: 0, heart: 0, health: 30, exp: INTERACTION_EXP },
};

function vietnamMinutes(at) {
  const parts = vietnamClockFormatter.formatToParts(at);
  return Number(parts.find(part => part.type === 'hour').value) % 24 * 60
    + Number(parts.find(part => part.type === 'minute').value);
}

// Every 2 hours: starving -10%, very unhappy -5% (stacking); well fed and happy recovers +2%.
function nextHealth(health, heart, energy) {
  let change = 0;
  if (energy < 15) change -= 10;
  if (heart < 15) change -= 5;
  if (!change && energy >= 50 && heart >= 50) change = 2;
  return Math.min(100, Math.max(0, health + change));
}
