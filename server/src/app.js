import express from 'express';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { APPROVED_TASK_LOCKED, HttpError } from './store.js';
import { addDays, validDate } from './time.js';
import { animalSpriteUrl, petState, renderActivityScreen, renderMainScreen, renderPricesScreen, renderSeedsScreen,
  renderTaskScreen } from './render.js';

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
  if (partial && body.approve !== undefined) {
    if (typeof body.approve !== 'boolean') throw new HttpError(400, 'Trạng thái phải là boolean.');
    data.approve = body.approve;
  }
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

export function createApp({ store, parentPassword, deviceApiKey, cookieSecure = false,
  publicBaseUrl = '', logger = console }) {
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
      && !req.path.startsWith('/v1/')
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
    if (selectedDate < addDays(today, -6) || selectedDate > today) {
      throw new HttpError(400, 'Thiết bị chỉ xem được 7 ngày gần nhất, đến hôm nay.');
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

  app.use('/api/v1', (req, res, next) => {
    if (!equal(req.get('Authorization') ?? '', `Bearer ${deviceApiKey}`)) {
      throw new HttpError(401, 'Khóa API thiết bị không hợp lệ.');
    }
    store.maintain();
    next();
  });
  const imageBaseUrl = req => {
    if (publicBaseUrl) return publicBaseUrl.replace(/\/+$/, '');
    const host = req.get('host');
    if (!host || /[\s/\\]/.test(host)) throw new HttpError(400, 'Host yêu cầu không hợp lệ.');
    return `${req.protocol}://${host}`;
  };
  const screenResponse = (req, res, screenType, rendered, data = {}) => {
    res.json({
      screen_type: screenType,
      image_url: `${imageBaseUrl(req)}${rendered.image}`,
      hotspots: rendered.hotspots,
      screen_url: rendered.screen_url,
      // Short-lived screens (pet reactions) ask the device to refresh sooner than usual.
      ...(rendered.refresh_after_ms ? { refresh_after_ms: rendered.refresh_after_ms } : {}),
      // Pet animation frames, drawn by the device over image_url (frame 0 is already in it).
      ...(rendered.animations?.length ? { animations: rendered.animations.map(animation => ({
        ...animation, frames: animation.frames.map(frame => `${imageBaseUrl(req)}${frame}`),
      })) } : {}),
      ...data,
    });
  };
  const screenDate = (value, from) => {
    const base = from === undefined ? store.today() : date(from);
    if (value === 'prev' || value === 'previous') {
      const previous = new Date(`${base}T00:00:00Z`);
      previous.setUTCDate(previous.getUTCDate() - 1);
      return previous.toISOString().slice(0, 10);
    }
    if (value === 'next') {
      const next = new Date(`${base}T00:00:00Z`);
      next.setUTCDate(next.getUTCDate() + 1);
      return next.toISOString().slice(0, 10);
    }
    return value === undefined ? base : date(value);
  };
  app.get('/api/v1/screen/main', async (req, res) => {
    const dashboard = store.snapshot(false);
    const rendered = await renderMainScreen(dashboard.children, dashboard.date);
    screenResponse(req, res, 'MAIN_SCREEN', rendered, {
      date: dashboard.date, children: dashboard.children.map(child => ({
        id: child.id, name: child.name, pet: child.pet,
      })),
    });
  });
  app.get('/api/v1/screen/tasks', async (req, res) => {
    const child = store.resolveChild(req.query.child ?? store.all(
      'SELECT id FROM children WHERE active=1 ORDER BY id LIMIT 1')[0]?.id);
    const selectedDate = screenDate(req.query.date, req.query.from);
    const tasks = store.day(child.id, selectedDate);
    const rendered = await renderTaskScreen(child, tasks, selectedDate, { today: store.today() });
    screenResponse(req, res, 'TASK_SCREEN', rendered, {
      child: { id: child.id, name: child.name }, date: selectedDate,
    });
  });
  // Main screen after a farm step; `notice` is drawn over that child's garden (refresh after 4 s).
  const farmMainScreen = async (req, res, child, notice) => {
    const dashboard = store.snapshot(false);
    const rendered = await renderMainScreen(dashboard.children, dashboard.date,
      notice ? { notice: { childId: child.id, text: notice } } : {});
    screenResponse(req, res, 'MAIN_SCREEN', rendered, {
      date: dashboard.date, notice, child: { id: child.id, name: child.name },
      children: dashboard.children.map(item => ({ id: item.id, name: item.name, balance: item.balance })),
    });
  };
  const plotSlot = value => {
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || !/^[0-2]$/.test(value)) throw new HttpError(400, 'Ô đất không hợp lệ.');
    return Number(value);
  };
  app.get('/api/v1/screen/seeds', async (req, res) => {
    const child = store.resolveChild(req.query.child);
    const slot = plotSlot(req.query.slot);
    const farm = store.farm(child.id);
    if (slot === undefined && farm.plots.every(plot => plot.state !== 'empty')) {
      return farmMainScreen(req, res, child, 'Vườn đầy rồi!');
    }
    const rendered = await renderSeedsScreen({ ...child, balance: store.balance(child.id) }, farm, slot);
    screenResponse(req, res, 'SEEDS_SCREEN', rendered, { child: { id: child.id, name: child.name }, slot: slot ?? null });
  });
  app.get('/api/v1/screen/prices', async (req, res) => {
    const child = store.resolveChild(req.query.child);
    const farm = store.farm(child.id);
    const rendered = await renderPricesScreen({ ...child, balance: store.balance(child.id) }, farm);
    screenResponse(req, res, 'PRICES_SCREEN', rendered, {
      child: { id: child.id, name: child.name }, week_profit: farm.week_profit, cap: farm.cap,
    });
  });
  // Game refusals (no stars, already watered, garden full, ...) come back as a notice on the main
  // screen with HTTP 200 so the device can show them; only malformed input is a 400.
  app.post('/api/v1/action/farm', async (req, res) => {
    const child = store.resolveChild(req.body.child);
    const { notice } = store.farmAction(child.id,
      { slot: req.body.slot, action: req.body.action, crop: req.body.crop });
    await farmMainScreen(req, res, child, notice);
  });
  app.post('/api/v1/action/interact', async (req, res) => {
    const child = store.resolveChild(req.body.child);
    const action = text(req.body.action ?? req.body.act, 'Hành động', 16).toUpperCase();
    const before = store.pet(child.id);
    const pet = store.interact(child.id, action);
    const dashboard = store.snapshot(false);
    // The left/right half of the main screen decides which animal set the pet uses.
    const slot = Math.min(1, Math.max(0, dashboard.children.findIndex(item => item.id === child.id)));
    const rendered = await renderActivityScreen({ ...child, pet }, slot, action, pet.exp - before.exp);
    screenResponse(req, res, 'ACTIVITY_SCREEN', rendered, {
      child: { id: child.id, name: child.name }, pet, date: dashboard.date, scene: rendered.scene,
      screen: {
        screen_type: 'ACTIVITY_SCREEN',
        image_url: `${imageBaseUrl(req)}${rendered.image}`,
        hotspots: rendered.hotspots,
        screen_url: rendered.screen_url,
        refresh_after_ms: rendered.refresh_after_ms,
      },
    });
  });
  // complete-task marks a task done (waiting for a parent's approval); uncomplete-task undoes it.
  // An approved task cannot be unchecked from the device (409 from store.editTask).
  const taskAction = completed => async (req, res) => {
    const taskId = integer(req.body.task_id ?? req.body.taskId, 'ID công việc');
    const taskBefore = store.get('SELECT * FROM tasks WHERE id=? AND deleted=0', taskId);
    if (!taskBefore) throw new HttpError(404, 'Không tìm thấy công việc.');
    if (req.body.child !== undefined
      && store.resolveChild(req.body.child).id !== taskBefore.child_id) {
      throw new HttpError(409, 'Công việc không thuộc về trẻ đã chọn.');
    }
    if (req.body.return_screen !== undefined && req.body.return_screen !== 'tasks') {
      throw new HttpError(400, 'return_screen không hợp lệ.');
    }
    // A stale task screen may still offer a task a parent approved meanwhile: show the fresh task
    // screen (the task is now locked) with HTTP 200 instead of a 409 the device cannot display.
    let task;
    let notice;
    try {
      task = store.editTask(taskId, { completed }, true);
    } catch (error) {
      if (!(error instanceof HttpError && error.status === 409 && error.message === APPROVED_TASK_LOCKED)) throw error;
      task = store.get('SELECT * FROM tasks WHERE id=?', taskId);
      notice = APPROVED_TASK_LOCKED;
    }
    const child = store.child(task.child_id);
    const dashboard = store.snapshot(false);
    const returnTasks = req.body.return_screen === 'tasks';
    const rendered = returnTasks
      ? await renderTaskScreen(child, store.day(child.id, task.date), task.date, { today: store.today() })
      : await renderMainScreen(dashboard.children, dashboard.date);
    const screenType = returnTasks ? 'TASK_SCREEN' : 'MAIN_SCREEN';
    screenResponse(req, res, screenType, rendered, {
      task, child: { id: child.id, name: child.name }, ...(notice ? { notice } : {}),
      date: returnTasks ? task.date : dashboard.date,
      screen: {
        screen_type: screenType,
        image_url: `${imageBaseUrl(req)}${rendered.image}`,
        hotspots: rendered.hotspots,
        screen_url: rendered.screen_url,
      },
    });
  };
  app.post('/api/v1/action/complete-task', taskAction(1));
  app.post('/api/v1/action/uncomplete-task', taskAction(0));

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
    // The ESP32 shows the first two active children: left uses kid0's animal, right uses kid1's.
    const slots = snapshot.children.filter(child => child.active).slice(0, 2).map(child => child.id);
    const children = snapshot.children.map(child => {
      const state = petState(child.pet);
      const slot = slots.indexOf(child.id);
      return { ...child, pet: { ...child.pet, state, sprite: slot < 0 ? null
        : animalSpriteUrl(slot, child.pet.level, state) ?? null } };
    });
    res.json({
      ...snapshot, children, all_children: children,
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
  app.put('/api/children/:id/pet', (req, res) => {
    const childId = id(req.params.id);
    store.child(childId);
    const limits = { heart: [0, 100, 'Tim'], energy: [0, 100, 'Năng lượng'], health: [0, 100, 'Sức khỏe'],
      gold: [-1000000, 1000000, 'Vàng'], exp: [0, 10000000, 'EXP'] };
    const fields = {};
    for (const [key, [min, max, name]] of Object.entries(limits)) {
      if (req.body[key] !== undefined) fields[key] = integer(req.body[key], name, min, max);
    }
    if (!Object.keys(fields).length) throw new HttpError(400, 'Không có chỉ số thú cưng hợp lệ để cập nhật.');
    res.json(store.updatePet(childId, fields));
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
  app.get('/api/approvals', (req, res) => res.json({ tasks: store.pendingTasks() }));
  app.post('/api/tasks/:id/approve', (req, res) => res.json(store.approveTask(id(req.params.id))));
  app.post('/api/tasks/:id/unapprove', (req, res) => res.json(store.unapproveTask(id(req.params.id))));
  app.post('/api/children/:id/approve-all', (req, res) => {
    res.json({ approved: store.approveAll(id(req.params.id)) });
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
  app.get('/emulator', (req, res) => {
    res.sendFile(fileURLToPath(new URL('../public/emulator/index.html', import.meta.url)));
  });
  app.use('/static', express.static(fileURLToPath(new URL('../static', import.meta.url))));
  app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));
  app.use((error, req, res, next) => {
    const status = error instanceof HttpError ? error.status
      : error.type === 'entity.parse.failed' ? 400 : error.type === 'entity.too.large' ? 413 : 500;
    if (status >= 500) logger.error(error);
    res.status(status).json({ error: status === 500 ? 'Lỗi máy chủ. Vui lòng kiểm tra log.' : status === 400 && !(error instanceof HttpError) ? 'JSON không hợp lệ.' : status === 413 ? 'Dữ liệu gửi quá lớn.' : error.message });
  });
  return app;
}
