import express from 'express';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { HttpError } from './store.js';
import { validDate, weekStart } from './time.js';

const hash = value => createHash('sha256').update(value).digest('hex');
const equal = (a, b) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

function integer(value, name, min = 1, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new HttpError(400, `${name} phải là số nguyên từ ${min} đến ${max}.`);
  }
  return value;
}

function id(value) {
  if (!/^[1-9]\d*$/.test(value)) throw new HttpError(400, 'ID không hợp lệ.');
  return integer(Number(value), 'ID');
}

function text(value, name, max = 160) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new HttpError(400, `${name} không được trống và tối đa ${max} ký tự.`);
  }
  return value.trim();
}

function flag(value) {
  if (typeof value !== 'boolean') throw new HttpError(400, 'Trạng thái phải là boolean.');
  return Number(value);
}

function date(value) {
  if (!validDate(value) || value < '2000-01-01' || value > '2100-12-31') {
    throw new HttpError(400, 'Ngày phải đúng định dạng YYYY-MM-DD (2000–2100).');
  }
  return value;
}

function taskFields(body, partial = false) {
  const data = {};
  if (!partial || body.title !== undefined) data.title = text(body.title, 'Tên công việc');
  if (!partial || body.stars !== undefined) data.stars = integer(body.stars, 'Số sao', 0, 1000);
  if (!partial || body.time !== undefined) {
    const time = body.time ?? '';
    if (typeof time !== 'string' || (time !== '' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))) {
      throw new HttpError(400, 'Giờ phải là HH:mm hoặc để trống.');
    }
    data.time = time;
  }
  if (body.completed !== undefined) data.completed = flag(body.completed);
  return data;
}

function templateFields(body) {
  const data = taskFields(body);
  if (!Array.isArray(body.weekdays) || body.weekdays.length < 1 || body.weekdays.length > 7
    || new Set(body.weekdays).size !== body.weekdays.length) {
    throw new HttpError(400, 'Chọn từ 1 đến 7 ngày trong tuần, không trùng.');
  }
  body.weekdays.forEach(day => integer(day, 'Thứ trong tuần', 0, 6));
  return { ...data, weekdays: JSON.stringify(body.weekdays), active: flag(body.active ?? true) };
}

export function createApp({ store, parentPassword, deviceApiKey, cookieSecure = false, logger = console }) {
  // if (typeof parentPassword !== 'string' || parentPassword.length < 12
  //   || typeof deviceApiKey !== 'string' || deviceApiKey.length < 24
  //   || parentPassword.startsWith('replace-') || deviceApiKey.startsWith('replace-')) {
  //   throw new Error('Cấu hình PARENT_PASSWORD >= 12 ký tự và DEVICE_API_KEY >= 24 ký tự; không dùng giá trị mẫu.');
  // }
  const app = express();
  app.disable('x-powered-by');
  const passwordSalt = randomBytes(16);
  const passwordHash = scryptSync(parentPassword, passwordSalt, 64);
  const attempts = new Map();
  const cookieName = 'bonba_session';
  const cookieOptions = { httpOnly: true, sameSite: 'strict', secure: cookieSecure, path: '/' };

  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    });
    if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '32kb' }));
  app.use('/api', (req, res, next) => {
    if (!['GET', 'HEAD'].includes(req.method) && !req.path.startsWith('/device/')
      && req.get('X-Requested-With') !== 'Bonba') {
      throw new HttpError(403, 'Thiếu header bảo vệ yêu cầu.');
    }
    if (!['GET', 'HEAD'].includes(req.method) && (!req.body || typeof req.body !== 'object' || Array.isArray(req.body))) {
      throw new HttpError(400, 'Cần gửi JSON object.');
    }
    next();
  });

  app.post('/api/login', (req, res) => {
    const now = Date.now();
    for (const [key, value] of attempts) if (value.until <= now) attempts.delete(key);
    const key = req.ip;
    const attempt = attempts.get(key);
    if (attempt?.count >= 10) throw new HttpError(429, 'Thử sai quá nhiều. Vui lòng đợi 15 phút.');
    const password = req.body.password;
    if (typeof password !== 'string' || password.length > 1024
      || !timingSafeEqual(scryptSync(password, passwordSalt, 64), passwordHash)) {
      if (!attempt && attempts.size >= 10000) throw new HttpError(429, 'Quá nhiều yêu cầu đăng nhập.');
      attempts.set(key, { count: (attempt?.count ?? 0) + 1, until: attempt?.until ?? now + 900000 });
      throw new HttpError(401, 'Mật khẩu không đúng.');
    }
    attempts.delete(key);
    const token = randomBytes(32).toString('hex');
    store.run('DELETE FROM sessions WHERE expires_at<=?', now);
    store.run('INSERT INTO sessions(token_hash,expires_at) VALUES(?,?)', hash(token), now + 7 * 86400000);
    res.cookie(cookieName, token, { ...cookieOptions, maxAge: 7 * 86400000 }).json({ ok: true });
  });

  app.use('/api/device', (req, res, next) => {
    if (!equal(req.get('Authorization') ?? '', `Bearer ${deviceApiKey}`)) {
      throw new HttpError(401, 'Khóa API thiết bị không hợp lệ.');
    }
    store.maintain();
    next();
  });
  app.get('/api/device/dashboard', (req, res) => {
    const today = store.today();
    const selectedDate = req.query.date === undefined ? today : date(req.query.date);
    if (selectedDate < weekStart(today) || selectedDate > today) {
      throw new HttpError(400, 'Thiết bị chỉ xem được ngày trong tuần hiện tại đến hôm nay.');
    }
    res.json(store.snapshot(false, selectedDate));
  });
  app.patch('/api/device/tasks/:id', (req, res) => {
    if (Object.keys(req.body).some(key => key !== 'completed') || req.body.completed === undefined) {
      throw new HttpError(400, 'Thiết bị chỉ được gửi trường completed.');
    }
    const task = store.editTask(id(req.params.id), { completed: flag(req.body.completed) }, true);
    res.json({ task, dashboard: store.snapshot() });
  });

  app.use('/api', (req, res, next) => {
    const cookie = req.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(`${cookieName}=`));
    const token = cookie?.slice(cookieName.length + 1) ?? '';
    if (!/^[a-f0-9]{64}$/.test(token)
      || !store.get('SELECT 1 FROM sessions WHERE token_hash=? AND expires_at>?', hash(token), Date.now())) {
      throw new HttpError(401, 'Vui lòng đăng nhập.');
    }
    req.sessionHash = hash(token);
    store.maintain();
    next();
  });
  app.post('/api/logout', (req, res) => {
    store.run('DELETE FROM sessions WHERE token_hash=?', req.sessionHash);
    res.clearCookie(cookieName, cookieOptions).json({ ok: true });
  });
  app.get('/api/dashboard', (req, res) => {
    const snapshot = store.snapshot(true);
    res.json({
      ...snapshot, all_children: snapshot.children,
      all_rewards: store.all('SELECT * FROM rewards ORDER BY id'),
    });
  });
  app.post('/api/children', (req, res) => {
    const name = text(req.body.name, 'Tên trẻ', 80);
    const active = flag(req.body.active ?? true);
    const childId = Number(store.run('INSERT INTO children(name,active) VALUES(?,?)', name, active).lastInsertRowid);
    store.maintain();
    res.status(201).json(store.child(childId));
  });
  app.put('/api/children/:id', (req, res) => {
    const childId = id(req.params.id);
    store.child(childId);
    store.run('UPDATE children SET name=?,active=? WHERE id=?',
      text(req.body.name, 'Tên trẻ', 80), flag(req.body.active), childId);
    store.maintain();
    res.json(store.child(childId));
  });
  app.get('/api/children/:id/templates', (req, res) => {
    const childId = id(req.params.id);
    store.child(childId);
    res.json(store.all('SELECT * FROM templates WHERE child_id=? ORDER BY time,id', childId)
      .map(item => ({ ...item, weekdays: JSON.parse(item.weekdays) })));
  });
  app.post('/api/children/:id/templates', (req, res) => {
    const childId = id(req.params.id);
    store.child(childId);
    const data = templateFields(req.body);
    const templateId = Number(store.run(`INSERT INTO templates(child_id,title,stars,weekdays,time,active)
      VALUES(?,?,?,?,?,?)`, childId, data.title, data.stars, data.weekdays, data.time, data.active).lastInsertRowid);
    res.status(201).json({ id: templateId });
  });
  app.put('/api/templates/:id', (req, res) => {
    const templateId = id(req.params.id);
    const data = templateFields(req.body);
    const result = store.run('UPDATE templates SET title=?,stars=?,weekdays=?,time=?,active=? WHERE id=?',
      data.title, data.stars, data.weekdays, data.time, data.active, templateId);
    if (!result.changes) throw new HttpError(404, 'Không tìm thấy công việc cố định.');
    res.json({ id: templateId });
  });
  app.delete('/api/templates/:id', (req, res) => {
    const result = store.run('DELETE FROM templates WHERE id=?', id(req.params.id));
    if (!result.changes) throw new HttpError(404, 'Không tìm thấy công việc cố định.');
    res.json({ ok: true });
  });
  app.get('/api/children/:id/tasks', (req, res) => res.json(
    store.day(id(req.params.id), date(req.query.date ?? store.today()))));
  app.post('/api/children/:id/tasks', (req, res) => {
    if (req.body.completed !== undefined) throw new HttpError(400, 'Tạo việc trước, sau đó cập nhật trạng thái.');
    res.status(201).json(store.addTask(id(req.params.id), date(req.body.date), taskFields(req.body)));
  });
  app.post('/api/children/:id/tasks/apply-templates', (req, res) => {
    res.status(201).json(store.applyTemplates(id(req.params.id), date(req.body.date)));
  });
  app.patch('/api/tasks/:id', (req, res) => {
    const data = taskFields(req.body, true);
    if (!Object.keys(data).length) throw new HttpError(400, 'Không có trường cập nhật hợp lệ.');
    res.json(store.editTask(id(req.params.id), data));
  });
  app.delete('/api/tasks/:id', (req, res) => res.json(store.editTask(id(req.params.id), { deleted: 1 })));
  app.post('/api/rewards', (req, res) => {
    const rewardId = Number(store.run('INSERT INTO rewards(title,cost,active) VALUES(?,?,?)',
      text(req.body.title, 'Tên quà'), integer(req.body.cost, 'Sao đổi quà', 1, 1000000),
      flag(req.body.active ?? true)).lastInsertRowid);
    res.status(201).json({ id: rewardId });
  });
  app.put('/api/rewards/:id', (req, res) => {
    const rewardId = id(req.params.id);
    const result = store.run('UPDATE rewards SET title=?,cost=?,active=? WHERE id=?',
      text(req.body.title, 'Tên quà'), integer(req.body.cost, 'Sao đổi quà', 1, 1000000),
      flag(req.body.active), rewardId);
    if (!result.changes) throw new HttpError(404, 'Không tìm thấy quà.');
    res.json({ id: rewardId });
  });
  app.post('/api/children/:id/bonuses', (req, res) => {
    res.status(201).json(store.awardBonus(
      id(req.params.id), integer(req.body.amount, 'Số sao thưởng', 1, 1000000),
      text(req.body.reason, 'Lý do thưởng'), text(req.body.request_id, 'Mã yêu cầu', 100),
    ));
  });
  app.post('/api/children/:id/redemptions', (req, res) => {
    const requestId = text(req.body.request_id, 'Mã yêu cầu', 100);
    res.status(201).json(store.redeem(id(req.params.id), integer(req.body.reward_id, 'ID quà'), requestId));
  });
  app.get('/api/children/:id/history', (req, res) => {
    const childId = id(req.params.id);
    store.child(childId);
    const before = req.query.before === undefined ? Number.MAX_SAFE_INTEGER : id(req.query.before);
    res.json({
      balance: store.balance(childId),
      ledger: store.all('SELECT * FROM ledger WHERE child_id=? AND id<? ORDER BY id DESC LIMIT 100', childId, before),
      redemptions: store.all('SELECT * FROM redemptions WHERE child_id=? ORDER BY id DESC LIMIT 100', childId),
    });
  });
  app.use('/api', (req, res) => { throw new HttpError(404, 'API không tồn tại.'); });
  app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));
  app.use((error, req, res, next) => {
    const status = error instanceof HttpError ? error.status
      : error.type === 'entity.parse.failed' ? 400 : error.type === 'entity.too.large' ? 413 : 500;
    if (status >= 500) logger.error(error);
    res.status(status).json({ error: status === 500 ? 'Lỗi máy chủ. Vui lòng kiểm tra log.' : status === 400 && !(error instanceof HttpError) ? 'JSON không hợp lệ.' : status === 413 ? 'Dữ liệu gửi quá lớn.' : error.message });
  });
  return app;
}
