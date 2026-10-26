import { DatabaseSync } from 'node:sqlite';
import { localDate, weekStart, weekday } from './time.js';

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
        completed_at TEXT, updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS tasks_child_date ON tasks(child_id,date);
      CREATE TABLE IF NOT EXISTS settlements (
        child_id INTEGER NOT NULL REFERENCES children(id), week_start TEXT NOT NULL,
        created_at TEXT NOT NULL, PRIMARY KEY(child_id,week_start)
      );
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
    `);
  }

  all(sql, ...args) { return this.db.prepare(sql).all(...args); }
  get(sql, ...args) { return this.db.prepare(sql).get(...args); }
  run(sql, ...args) { return this.db.prepare(sql).run(...args); }
  timestamp() { return this.clock().toISOString(); }
  today() { return localDate(this.clock()); }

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

  settleWeeks() {
    const cutoff = weekStart(this.today());
    const periods = this.all(`SELECT g.child_id,g.date FROM generated_days g WHERE g.date < ?
      AND NOT EXISTS (SELECT 1 FROM settlements s WHERE s.child_id=g.child_id
        AND g.date>=s.week_start AND g.date<date(s.week_start, '+7 days'))`, cutoff);
    for (const { child_id: childId, date } of periods) {
      const start = weekStart(date);
      const result = this.run('INSERT OR IGNORE INTO settlements(child_id,week_start,created_at) VALUES(?,?,?)',
        childId, start, this.timestamp());
      if (!result.changes) continue;
      const total = this.get(`SELECT COALESCE(SUM(stars),0) AS total FROM tasks
        WHERE child_id=? AND date>=? AND date<date(?, '+7 days') AND completed=1 AND deleted=0`,
      childId, start, start).total;
      this.credit(childId, total, 'weekly', `Chốt sao tuần ${start}`);
    }
  }

  maintain() {
    this.transaction(() => {
      this.settleWeeks();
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

  editTask(id, data, device = false) {
    return this.transaction(() => {
      const task = this.get('SELECT * FROM tasks WHERE id=? AND deleted=0', id);
      if (!task) throw new HttpError(404, 'Không tìm thấy công việc.');
      const today = this.today();
      if (device && (task.date < weekStart(today) || task.date > today
        || !this.child(task.child_id).active)) {
        throw new HttpError(409, 'Thiết bị chỉ được sửa công việc trong tuần hiện tại đến hôm nay của trẻ đang hoạt động.');
      }
      const next = { ...task, ...data };
      const settled = this.get('SELECT 1 FROM settlements WHERE child_id=? AND week_start=?',
        task.child_id, weekStart(task.date));
      if (settled) {
        const before = task.completed && !task.deleted ? task.stars : 0;
        const after = next.completed && !next.deleted ? next.stars : 0;
        this.credit(task.child_id, after - before, 'correction', `Điều chỉnh việc #${id} ngày ${task.date}`);
      }
      const completedAt = next.completed ? (task.completed_at || this.timestamp()) : null;
      this.run(`UPDATE tasks SET title=?,stars=?,time=?,completed=?,deleted=?,completed_at=?,updated_at=? WHERE id=?`,
        next.title, next.stars, next.time, Number(next.completed), Number(next.deleted),
        completedAt, this.timestamp(), id);
      return this.get('SELECT * FROM tasks WHERE id=?', id);
    });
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
      if (this.balance(childId) < reward.cost) throw new HttpError(409, 'Chưa đủ sao đã chốt để đổi quà.');
      const id = Number(this.run(`INSERT INTO redemptions(child_id,reward_id,title,cost,request_id,created_at)
        VALUES(?,?,?,?,?,?)`, childId, rewardId, reward.title, reward.cost, requestId, this.timestamp()).lastInsertRowid);
      this.credit(childId, -reward.cost, 'redemption', `Đổi quà: ${reward.title}`);
      return this.get('SELECT * FROM redemptions WHERE id=?', id);
    });
  }

  snapshot(includeInactive = false, selectedDate = this.today()) {
    const today = this.today();
    const start = weekStart(selectedDate);
    return {
      date: selectedDate, timezone: 'Asia/Ho_Chi_Minh', week_start: start,
      next_settlement_at: new Date(new Date(`${start}T00:00:00+07:00`).getTime() + 7 * 86400000).toISOString(),
      children: this.all(`SELECT * FROM children ${includeInactive ? '' : 'WHERE active=1'} ORDER BY id`).map(child => ({
        ...child, balance: this.balance(child.id),
        pending_stars: this.get(`SELECT COALESCE(SUM(stars),0) AS total FROM tasks
          WHERE child_id=? AND date>=? AND date<=? AND completed=1 AND deleted=0`, child.id, start, selectedDate).total,
        tasks: this.day(child.id, selectedDate),
      })),
      rewards: this.all('SELECT * FROM rewards WHERE active=1 ORDER BY cost,id'),
    };
  }

  close() { this.db.close(); }
}
