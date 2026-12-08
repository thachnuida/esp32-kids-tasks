import { DatabaseSync } from 'node:sqlite';
import { addDays, localDate, weekStart, weekday } from './time.js';
import { DEFAULT_CROPS, DEFAULT_WATER_COST, DEFAULT_WEEKLY_CAP, PLOTS, plotView, sellPayout } from './farm.js';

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
      CREATE TABLE IF NOT EXISTS ledger (
        id INTEGER PRIMARY KEY, child_id INTEGER NOT NULL REFERENCES children(id),
        amount INTEGER NOT NULL, kind TEXT NOT NULL, description TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS redemptions (
        id INTEGER PRIMARY KEY, child_id INTEGER NOT NULL REFERENCES children(id),
        title TEXT NOT NULL, cost INTEGER NOT NULL, request_id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS star_bonuses (
        id INTEGER PRIMARY KEY, child_id INTEGER NOT NULL REFERENCES children(id),
        amount INTEGER NOT NULL CHECK(amount BETWEEN 1 AND 1000000),
        reason TEXT NOT NULL, request_id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL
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
    this.migrateRewardCatalog();
    // The pet game (profiles, EXP, gold) was replaced by the farm; its tables carried no ledger data.
    this.db.exec('DROP TABLE IF EXISTS game_task_rewards; DROP TABLE IF EXISTS game_profiles;');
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

  // The reward catalog was dropped: parents now record each redemption with its own title and cost.
  migrateRewardCatalog() {
    this.transaction(() => {
      if (this.all('PRAGMA table_info(redemptions)').some(column => column.name === 'reward_id')) {
        this.db.exec(`
          CREATE TABLE redemptions_new (
            id INTEGER PRIMARY KEY, child_id INTEGER NOT NULL REFERENCES children(id),
            title TEXT NOT NULL, cost INTEGER NOT NULL, request_id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL
          );
          INSERT INTO redemptions_new(id,child_id,title,cost,request_id,created_at)
            SELECT id,child_id,title,cost,request_id,created_at FROM redemptions;
          DROP TABLE redemptions;
          ALTER TABLE redemptions_new RENAME TO redemptions;
        `);
      }
      this.db.exec('DROP TABLE IF EXISTS rewards');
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
        if (view.state !== 'dead') return 'Chỉ dọn được ô có cây chết.';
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
      if (approve && !next.deleted) {
        this.approveTaskRow(this.get('SELECT * FROM tasks WHERE id=?', id));
      }
      return this.get('SELECT * FROM tasks WHERE id=?', id);
    });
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

  redeem(childId, title, cost, requestId) {
    return this.transaction(() => {
      this.child(childId);
      const existing = this.get('SELECT * FROM redemptions WHERE request_id=?', requestId);
      if (existing) {
        if (existing.child_id !== childId || existing.title !== title || existing.cost !== cost) {
          throw new HttpError(409, 'Mã yêu cầu đã được dùng cho lần đổi khác.');
        }
        return existing;
      }
      if (this.balance(childId) < cost) throw new HttpError(409, 'Chưa đủ sao để đổi quà.');
      const id = Number(this.run(`INSERT INTO redemptions(child_id,title,cost,request_id,created_at)
        VALUES(?,?,?,?,?)`, childId, title, cost, requestId, this.timestamp()).lastInsertRowid);
      this.credit(childId, -cost, 'redemption', `Đổi quà: ${title}`);
      return this.get('SELECT * FROM redemptions WHERE id=?', id);
    });
  }

  snapshot(includeInactive = false, selectedDate = this.today()) {
    const start = weekStart(selectedDate);
    return {
      date: selectedDate, timezone: 'Asia/Ho_Chi_Minh', week_start: start,
      children: this.all(`SELECT * FROM children ${includeInactive ? '' : 'WHERE active=1'} ORDER BY id`).map(child => ({
        ...child, balance: this.balance(child.id),
        farm: this.farm(child.id),
        awaiting_approval: this.get(`SELECT COALESCE(SUM(stars),0) AS total FROM tasks
          WHERE child_id=? AND completed=1 AND deleted=0 AND approved_at IS NULL`, child.id).total,
        tasks: this.day(child.id, selectedDate),
      })),
    };
  }

  close() { this.db.close(); }
}
