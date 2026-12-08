const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const esc = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const weekdayNames = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const weekdayLong = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
const kindLabels = {
  task: 'Duyệt việc', task_reversal: 'Bỏ duyệt', correction: 'Điều chỉnh', migration: 'Chuyển đổi',
  farm_seed: 'Mua hạt', farm_water: 'Tưới cây', farm_sell: 'Bán nông sản', bonus: 'Thưởng',
  redemption: 'Đổi quà', weekly: 'Chốt tuần (cũ)',
};
const plotStates = {
  empty: ['Đất trống', ''], growing: ['Đang lớn', 'ok'], ripe: ['Chín rồi', 'wait'], dead: ['Đã chết', 'bad'],
};
const formTitles = {
  'task-form': 'Thêm việc cho ngày này', 'template-form': 'Thêm việc cố định', 'child-form': 'Thêm trẻ',
};
const childTabs = new Set(['stars', 'tasks', 'farm']);

let dashboard;
let tasks = [];
let templates = [];
let ledger = [];
let approvals = [];
let farmSettings;
let farmDirty = false;
let selectedChild = '';
let busy = false;
let loadVersion = 0;
let toastTimer;
const redemptionKeys = new Map();
const bonusKeys = new Map();

function requestKey() {
  return [...crypto.getRandomValues(new Uint8Array(24))].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function message(value = '', error = false) {
  clearTimeout(toastTimer);
  $('#message').textContent = value;
  $('#message').classList.toggle('error', error);
  if (value) toastTimer = setTimeout(() => { $('#message').textContent = ''; }, error ? 7000 : 3500);
}

function authenticated(value) {
  $('#login-panel').hidden = value;
  $('#workspace').hidden = !value;
  $('#logout').hidden = !value;
  $('#refresh').hidden = !value;
  document.body.classList.toggle('signed-out', !value);
}

async function api(path, method = 'GET', body) {
  const response = await fetch(`/api${path}`, {
    method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'Bonba' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401) authenticated(false);
    throw new Error(result.error || `HTTP ${response.status}`);
  }
  return result;
}

/* ---------- small view helpers ---------- */

const icon = name => `<svg><use href="#i-${name}"/></svg>`;
function stars(amount, sign = false) {
  const cls = sign ? (amount < 0 ? ' minus' : ' plus') : '';
  const text = sign && amount > 0 ? `+${amount}` : amount;
  return `<span class="stars${cls}">${icon('star')}${text}</span>`;
}
const pill = (text, cls = '') => `<span class="pill ${cls}">${esc(text)}</span>`;
function action(name, id, label, cls = '') {
  return `<button type="button" class="${cls}" data-action="${name}" data-id="${id}">${esc(label)}</button>`;
}
function editButton(type, id, title) {
  return `<button type="button" class="icon-btn" data-action="edit-${type}" data-id="${id}" aria-label="Sửa ${esc(title)}" title="Sửa">${icon('edit')}</button>`;
}
function item({ title, meta = '', trailing = '', actions = '', cls = '' }) {
  return `<div class="item ${cls}"><div class="item-main"><strong>${esc(title)}</strong>${meta ? `<small>${meta}</small>` : ''}</div>`
    + `${trailing}${actions ? `<div class="item-actions">${actions}</div>` : ''}</div>`;
}
function empty(title, text = '') {
  return `<div class="empty"><strong>${esc(title)}</strong>${esc(text)}</div>`;
}

function parseDay(day) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
function shiftDay(day, delta) {
  const date = parseDay(day);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}
function friendlyDay(day, long = false) {
  const today = dashboard?.date;
  const date = parseDay(day);
  const dm = `${date.getUTCDate()}/${date.getUTCMonth() + 1}`;
  const relative = day === today ? 'Hôm nay'
    : today && day === shiftDay(today, -1) ? 'Hôm qua'
      : today && day === shiftDay(today, 1) ? 'Ngày mai' : '';
  if (long) return relative ? `${relative}, ${weekdayNames[date.getUTCDay()]} ${dm}` : `${weekdayLong[date.getUTCDay()]}, ${dm}`;
  return relative || `${weekdayNames[date.getUTCDay()]} ${dm}`;
}
function friendlyTime(iso) {
  const local = new Date(iso);
  const day = local.toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
  const time = local.toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' });
  return `${friendlyDay(day)} · ${time}`;
}
function weekdaySummary(days) {
  const set = new Set(days);
  if (set.size === 7) return 'Hằng ngày';
  if (set.size === 5 && [1, 2, 3, 4, 5].every(day => set.has(day))) return 'T2–T6';
  if (set.size === 2 && set.has(6) && set.has(0)) return 'Cuối tuần';
  return [1, 2, 3, 4, 5, 6, 0].filter(day => set.has(day)).map(day => weekdayNames[day]).join(', ');
}
const currentChild = () => dashboard?.all_children.find(child => String(child.id) === selectedChild);

/* ---------- forms ---------- */

function resetForm(formId, keepOpen = false) {
  const form = $(`#${formId}`);
  form.reset();
  form.elements.id.value = '';
  $(`#${formId.replace('-form', '-heading')}`).textContent = formTitles[formId];
  form.querySelector('[data-delete]')?.setAttribute('hidden', '');
  if (!keepOpen) form.closest('details').open = false;
}
function editForm(formId, entry) {
  resetForm(formId);
  const form = $(`#${formId}`);
  for (const [key, value] of Object.entries(entry)) {
    const element = form.elements.namedItem(key);
    if (element instanceof HTMLInputElement) {
      if (element.type === 'checkbox') element.checked = Boolean(value);
      else element.value = value ?? '';
    }
  }
  if (entry.weekdays) form.querySelectorAll('[name=weekday]').forEach(el => { el.checked = entry.weekdays.includes(Number(el.value)); });
  $(`#${formId.replace('-form', '-heading')}`).textContent = `Sửa: ${entry.title ?? entry.name}`;
  form.querySelector('[data-delete]')?.removeAttribute('hidden');
  form.closest('details').open = true;
  form.closest('details').scrollIntoView({ behavior: 'smooth', block: 'center' });
  form.querySelector('input:not([type=hidden])').focus({ preventScroll: true });
}
function formData(form) {
  const data = Object.fromEntries(new FormData(form));
  for (const key of ['stars', 'cost']) if (key in data) data[key] = Number(data[key]);
  if (form.elements.active) data.active = form.elements.active.checked;
  if (form.getAttribute('id') === 'template-form') data.weekdays = [...form.querySelectorAll('[name=weekday]:checked')].map(el => Number(el.value));
  delete data.weekday;
  delete data.id;
  return data;
}

/* ---------- rendering ---------- */

function renderChildTabs() {
  const children = dashboard.all_children;
  $('#child-tabs').innerHTML = children.map(child => `<button type="button" class="child-chip${child.active ? '' : ' inactive'}" data-child="${child.id}" aria-pressed="${String(child.id) === selectedChild}">`
    + `<span class="who"><strong>${esc(child.name)}</strong><small>${child.active ? (child.awaiting_approval ? `${child.awaiting_approval} sao chờ duyệt` : 'Không có việc chờ') : 'Đã ẩn'}</small></span>`
    + `<span class="bal${child.balance < 0 ? ' neg' : ''}">${icon('star')}${child.balance}</span></button>`).join('');
}

function renderApprovals() {
  const count = dashboard.pending_count ?? approvals.length;
  $('#pending-badge').textContent = count;
  $('#pending-badge').hidden = !count;
  const groups = new Map();
  for (const task of approvals) {
    if (!groups.has(task.child_id)) groups.set(task.child_id, { name: task.child_name, tasks: [] });
    groups.get(task.child_id).tasks.push(task);
  }
  $('#approval-list').innerHTML = [...groups].map(([childId, group]) => {
    const total = group.tasks.reduce((sum, task) => sum + task.stars, 0);
    const balance = dashboard.all_children.find(child => child.id === childId)?.balance;
    return `<div class="group"><div class="group-head"><h3>${esc(group.name)}<small>${group.tasks.length} việc · +${total} sao${balance === undefined ? '' : ` · đang có ${balance}`}</small></h3>`
      + (group.tasks.length > 1 ? action('approve-all', childId, 'Duyệt tất cả', 'primary') : '') + '</div>'
      + group.tasks.map(task => item({
        title: task.title,
        meta: esc([friendlyDay(task.date), task.time].filter(Boolean).join(' · ')),
        trailing: stars(task.stars),
        actions: action('approve-task', task.id, 'Duyệt', group.tasks.length > 1 ? '' : 'primary'),
      })).join('') + '</div>';
  }).join('') || `<div class="card">${empty('Đã duyệt hết', 'Khi bé đánh dấu xong việc trên máy, việc sẽ hiện ở đây.')}</div>`;
}

function updateStarForms() {
  const child = currentChild();
  const name = child?.name ?? 'bé';
  for (const form of [$('#bonus-form'), $('#redeem-form')]) {
    const input = form.elements.amount ?? form.elements.cost;
    const value = Number(input.value);
    form.querySelectorAll('.chip').forEach(chip => chip.setAttribute('aria-pressed', String(Number(chip.dataset.amount) === value)));
  }
  const amount = Number($('#bonus-form').elements.amount.value) || 0;
  $('#bonus-form [data-submit-label]').textContent = amount > 0 ? `Cộng ${amount} sao cho ${name}` : 'Cộng sao';
  const cost = Number($('#redeem-form').elements.cost.value) || 0;
  const hint = $('#redeem-hint');
  const short = child && cost > child.balance;
  hint.classList.toggle('bad', Boolean(short));
  hint.textContent = !child ? '' : short
    ? `Chưa đủ sao: ${name} mới có ${child.balance} sao.`
    : `${name} đang có ${child.balance} sao${cost > 0 ? `, đổi xong còn ${child.balance - cost}` : ''}.`;
  const submit = $('#redeem-form [data-submit-label]');
  submit.textContent = cost > 0 ? `Đổi quà · trừ ${cost} sao` : 'Đổi quà';
  submit.disabled = !selectedChild || Boolean(short);
}

function taskRow(task) {
  let status;
  let actions;
  if (!task.completed) {
    status = pill('Chưa xong');
    actions = action('approve-done', task.id, 'Xong & duyệt');
  } else if (!task.approved_at) {
    status = pill('Chờ duyệt', 'wait');
    actions = action('approve-task', task.id, 'Duyệt', 'primary') + action('toggle-task', task.id, 'Chưa xong');
  } else {
    status = pill('Đã duyệt', 'ok');
    actions = action('unapprove-task', task.id, 'Bỏ duyệt');
  }
  return item({
    title: task.title, cls: `stacked${task.approved_at ? ' done' : ''}`,
    meta: `${status}${task.time ? esc(task.time) : ''}`,
    trailing: stars(task.stars), actions: actions + editButton('task', task.id, task.title),
  });
}

function renderTasks() {
  const day = $('#day-select').value;
  $('#daily-date').textContent = day ? friendlyDay(day, true) : '';
  $('#day-today').hidden = day === dashboard.date;
  const done = tasks.filter(task => task.completed).length;
  const earned = tasks.filter(task => task.approved_at).reduce((sum, task) => sum + task.stars, 0);
  $('#day-progress').textContent = tasks.length ? `Xong ${done}/${tasks.length} việc · đã duyệt ${earned} sao` : '';
  $('#day-progress').hidden = !tasks.length;
  $('#apply-templates').hidden = !selectedChild || tasks.length !== 0;
  $('#task-list').innerHTML = !selectedChild ? empty('Chưa có trẻ', 'Thêm trẻ ở tab Các con.')
    : tasks.map(taskRow).join('') || empty('Ngày này chưa có việc', 'Áp dụng việc cố định hoặc thêm việc riêng bên dưới.');
  $('#template-list').innerHTML = templates.map(entry => item({
    title: entry.title, cls: entry.active ? '' : 'done',
    meta: `${entry.active ? '' : pill('Tạm dừng', 'off')}${esc([entry.time, weekdaySummary(entry.weekdays)].filter(Boolean).join(' · '))}`,
    trailing: stars(entry.stars), actions: editButton('template', entry.id, entry.title),
  })).join('') || empty('Chưa có việc cố định', 'Thêm các thói quen lặp lại như đánh răng, đọc sách.');
}

function renderFarmForm() {
  if (!farmSettings) return;
  $('#farm-crops').innerHTML = farmSettings.crops.map(crop => `<div class="crop-row" data-key="${esc(crop.key)}"><strong>${esc(crop.name)}</strong>`
    + `<label>Giá hạt<input name="seed" type="number" inputmode="numeric" min="0" max="100" step="1" value="${crop.seed}" required></label>`
    + `<label>Số ngày lớn<input name="days" type="number" inputmode="numeric" min="1" max="14" step="1" value="${crop.days}" required></label>`
    + `<label>Giá bán<input name="sell" type="number" inputmode="numeric" min="0" max="1000" step="1" value="${crop.sell}" required></label></div>`).join('');
  const form = $('#farm-form');
  form.elements.water_cost.value = farmSettings.water_cost;
  form.elements.weekly_cap.value = farmSettings.weekly_cap;
  farmDirty = false;
}

function renderFarm(child) {
  $('#farm-child-name').textContent = child?.name ?? 'bé';
  const farm = child?.farm;
  $('#farm-profit').textContent = farm ? `Lời tuần này ${farm.week_profit}/${farm.cap} sao` : '';
  $('#farm-profit').hidden = !farm;
  $('#plot-list').innerHTML = farm ? farm.plots.map((plot, index) => {
    const detail = plot.state === 'empty' ? 'Chưa gieo gì'
      : [plot.crop_name, plot.state === 'dead' ? 'cần dọn ô đất' : `tưới ${plot.watered}/${plot.days}`,
        plot.wilted && 'đang héo', plot.state === 'growing' && plot.wateredToday && 'hôm nay đã tưới'].filter(Boolean).join(' · ');
    const [label, cls] = plotStates[plot.state] ?? [plot.state, ''];
    return item({ title: `Ô ${index + 1}`, meta: esc(detail), trailing: pill(label, cls) });
  }).join('') : empty('Chưa có vườn', 'Chọn một bé để xem vườn.');
}

function renderFamily() {
  $('#child-list').innerHTML = dashboard.all_children.map(child => item({
    title: child.name,
    meta: child.active ? pill('Hiện trên ESP32', 'ok') : pill('Đã ẩn · giữ lịch sử', 'off'),
    trailing: stars(child.balance), actions: editButton('child', child.id, child.name),
  })).join('') || empty('Chưa có trẻ', 'Thêm trẻ để bắt đầu.');
}

function renderHistory() {
  $('#ledger-list').innerHTML = ledger.map(entry => item({
    title: entry.description,
    meta: esc(`${kindLabels[entry.kind] ?? entry.kind} · ${friendlyTime(entry.created_at)}`),
    trailing: stars(entry.amount, true),
  })).join('') || empty('Chưa có giao dịch', 'Sao được cộng khi duyệt việc hoặc thưởng.');
}

function render() {
  const child = currentChild();
  renderChildTabs();
  renderApprovals();
  updateStarForms();
  renderTasks();
  renderFarm(child);
  renderFamily();
  if (!farmDirty) renderFarmForm();
  for (const formId of ['bonus-form', 'redeem-form', 'task-form', 'template-form']) {
    $(`#${formId}`).querySelectorAll('input,button:not([data-submit-label])').forEach(el => { el.disabled = !selectedChild; });
  }
  $('#bonus-form [data-submit-label]').disabled = !selectedChild;
}

/* ---------- data ---------- */

async function load() {
  const version = ++loadVersion;
  const [data, approvalData, settings] = await Promise.all([api('/dashboard'), api('/approvals'), api('/farm/settings')]);
  if (version !== loadVersion) return;
  approvals = approvalData.tasks;
  farmSettings = settings;
  const followToday = !$('#day-select').value || $('#day-select').value === dashboard?.date;
  if (followToday && $('#day-select').value && $('#day-select').value !== data.date) resetForm('task-form');
  dashboard = data;
  authenticated(true);
  const selectable = dashboard.all_children;
  if (!selectable.some(child => String(child.id) === selectedChild)) selectedChild = String(selectable[0]?.id ?? '');
  if (followToday) $('#day-select').value = dashboard.date;
  if (selectedChild) {
    const day = $('#day-select').value;
    const [newTasks, newTemplates, history] = await Promise.all([
      api(`/children/${selectedChild}/tasks?date=${encodeURIComponent(day)}`),
      api(`/children/${selectedChild}/templates`), api(`/children/${selectedChild}/history`),
    ]);
    if (version !== loadVersion) return;
    tasks = newTasks;
    templates = newTemplates;
    ledger = history.ledger;
    $('#more-history').hidden = ledger.length < 100;
  } else {
    tasks = []; templates = []; ledger = [];
    $('#more-history').hidden = true;
  }
  renderHistory();
  render();
}

const lockable = ['#day-select', '#day-prev', '#day-next', '#day-today', '#logout', '#refresh', '#apply-templates'];
function setBusy(value) {
  busy = value;
  document.body.classList.toggle('busy', value);
  for (const selector of lockable) $(selector).disabled = value;
  $$('.child-chip').forEach(chip => { chip.disabled = value; });
}

async function perform(fn, success = '', { quiet = false } = {}) {
  if (busy) return;
  setBusy(true);
  if (!quiet) message();
  try {
    await fn();
    await load();
    if (success) message(success);
  } catch (error) {
    message(error.message, true);
  } finally {
    setBusy(false);
  }
}

/* ---------- navigation ---------- */

function showTab(name) {
  if (!$(`#${name}.panel`)) name = 'approvals';
  $$('.panel').forEach(panel => { panel.hidden = panel.id !== name; });
  $$('[data-tab]').forEach(tab => {
    if (tab.dataset.tab === name) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  });
  $('#child-tabs').hidden = !childTabs.has(name);
  try { localStorage.setItem('bonba-tab', name); } catch { /* private mode */ }
}
function pressSegment(group, attr, value) {
  group.querySelectorAll(`[data-${attr}]`).forEach(button => button.setAttribute('aria-pressed', String(button.dataset[attr] === value)));
}
$$('[data-tab]').forEach(button => button.addEventListener('click', () => {
  showTab(button.dataset.tab);
  window.scrollTo({ top: 0 });
}));
$$('[data-mode]').forEach(button => button.addEventListener('click', () => {
  pressSegment(button.parentElement, 'mode', button.dataset.mode);
  $$('[data-mode-panel]').forEach(panel => { panel.hidden = panel.dataset.modePanel !== button.dataset.mode; });
}));
$$('[data-view]').forEach(button => button.addEventListener('click', () => {
  pressSegment(button.parentElement, 'view', button.dataset.view);
  $$('[data-view-panel]').forEach(panel => { panel.hidden = panel.dataset.viewPanel !== button.dataset.view; });
}));
$('#child-tabs').addEventListener('click', event => {
  const chip = event.target.closest('[data-child]');
  if (!chip || busy || chip.dataset.child === selectedChild) return;
  selectedChild = chip.dataset.child;
  resetForm('task-form'); resetForm('template-form');
  perform(async () => {});
});

/* ---------- events ---------- */

$('#login-form').addEventListener('submit', event => {
  event.preventDefault();
  perform(async () => {
    await api('/login', 'POST', { password: event.target.elements.password.value });
    event.target.reset();
  });
});
$('#logout').addEventListener('click', async () => {
  if (busy) return;
  try {
    await api('/logout', 'POST', {});
    ++loadVersion;
    dashboard = undefined;
    selectedChild = '';
    document.querySelectorAll('form').forEach(form => form.reset());
    authenticated(false);
    message();
  } catch (error) { message(error.message, true); }
});
$('#refresh').addEventListener('click', () => perform(async () => {}, 'Đã cập nhật.'));

$$('.chip').forEach(chip => chip.addEventListener('click', () => {
  const form = chip.closest('form');
  const input = form.elements.amount ?? form.elements.cost;
  input.value = chip.dataset.amount;
  updateStarForms();
}));
$('#bonus-form').addEventListener('input', updateStarForms);
$('#redeem-form').addEventListener('input', updateStarForms);

$('#bonus-form').addEventListener('submit', event => {
  event.preventDefault();
  if (busy || !selectedChild) return;
  const form = event.target;
  const childId = selectedChild;
  const amount = Number(form.elements.amount.value);
  const reason = form.elements.reason.value.trim();
  const name = currentChild()?.name ?? 'bé';
  const key = JSON.stringify([childId, amount, reason]);
  if (!bonusKeys.has(key)) bonusKeys.set(key, requestKey());
  perform(async () => {
    await api(`/children/${childId}/bonuses`, 'POST', { amount, reason, request_id: bonusKeys.get(key) });
    bonusKeys.delete(key);
    form.reset();
  }, `Đã cộng ${amount} sao cho ${name}.`);
});
$('#redeem-form').addEventListener('submit', event => {
  event.preventDefault();
  if (busy || !selectedChild) return;
  const form = event.target;
  const childId = selectedChild;
  const child = currentChild();
  const title = form.elements.title.value.trim();
  const cost = Number(form.elements.cost.value);
  if (!confirm(`Đổi "${title}" cho ${child.name}, trừ ${cost} sao?`)) return;
  const key = JSON.stringify([childId, title, cost]);
  if (!redemptionKeys.has(key)) redemptionKeys.set(key, requestKey());
  perform(async () => {
    await api(`/children/${childId}/redemptions`, 'POST', { title, cost, request_id: redemptionKeys.get(key) });
    redemptionKeys.delete(key);
    form.reset();
  }, `Đã đổi "${title}", trừ ${cost} sao.`);
});

$('#apply-templates').addEventListener('click', () => {
  const childId = selectedChild;
  const day = $('#day-select').value;
  perform(async () => {
    await api(`/children/${childId}/tasks/apply-templates`, 'POST', { date: day });
    resetForm('task-form');
  }, 'Đã thêm các việc cố định cho ngày này.');
});
function goToDay(day) {
  if (busy || !day) return;
  $('#day-select').value = day;
  resetForm('task-form');
  perform(async () => {});
}
$('#day-select').addEventListener('change', event => goToDay(event.target.value));
$('#day-prev').addEventListener('click', () => goToDay(shiftDay($('#day-select').value, -1)));
$('#day-next').addEventListener('click', () => goToDay(shiftDay($('#day-select').value, 1)));
$('#day-today').addEventListener('click', () => goToDay(dashboard?.date));

$$('[data-reset]').forEach(button => button.addEventListener('click', () => resetForm(button.dataset.reset)));
$$('[data-delete]').forEach(button => button.addEventListener('click', () => {
  const type = button.dataset.delete;
  const form = button.closest('form');
  const itemId = form.elements.id.value;
  if (busy || !itemId) return;
  const text = type === 'task'
    ? 'Xóa việc này? Nếu việc đã duyệt, số sao sẽ được trừ lại ngay.'
    : 'Xóa việc cố định này? Các việc đã tạo cho những ngày trước vẫn giữ nguyên.';
  if (!confirm(text)) return;
  perform(async () => {
    await api(`/${type === 'task' ? 'tasks' : 'templates'}/${itemId}`, 'DELETE', {});
    resetForm(`${type}-form`);
  }, 'Đã xóa.');
}));

for (const formId of ['child-form', 'task-form', 'template-form']) {
  $(`#${formId}`).addEventListener('submit', event => {
    event.preventDefault();
    const form = event.target;
    const itemId = form.elements.id.value;
    const data = formData(form);
    const childId = selectedChild;
    const day = $('#day-select').value;
    perform(async () => {
      if (formId === 'child-form') {
        const result = await api(itemId ? `/children/${itemId}` : '/children', itemId ? 'PUT' : 'POST', data);
        if (!itemId) {
          selectedChild = String(result.id);
          resetForm('task-form');
          resetForm('template-form');
        }
      } else if (formId === 'task-form') {
        await api(itemId ? `/tasks/${itemId}` : `/children/${childId}/tasks`, itemId ? 'PATCH' : 'POST',
          itemId ? data : { ...data, date: day });
      } else {
        await api(itemId ? `/templates/${itemId}` : `/children/${childId}/templates`, itemId ? 'PUT' : 'POST', data);
      }
      // Adding a new task keeps the editor open so several can be entered in a row.
      const keepOpen = !itemId && formId === 'task-form';
      resetForm(formId, keepOpen);
      if (keepOpen) form.elements.title.focus();
    }, itemId ? 'Đã lưu thay đổi.' : 'Đã thêm.');
  });
}

$('#workspace').addEventListener('click', event => {
  const button = event.target.closest('[data-action]');
  if (!button || busy) return;
  const itemId = Number(button.dataset.id);
  const actionName = button.dataset.action;
  if (actionName.startsWith('edit-')) {
    const type = actionName.slice(5);
    const items = { task: tasks, template: templates, child: dashboard.all_children }[type];
    editForm(`${type}-form`, items.find(entry => entry.id === itemId));
    return;
  }
  if (actionName === 'approve-task') {
    perform(() => api(`/tasks/${itemId}/approve`, 'POST', {}), 'Đã duyệt, sao đã được cộng.');
  } else if (actionName === 'unapprove-task') {
    perform(() => api(`/tasks/${itemId}/unapprove`, 'POST', {}), 'Đã bỏ duyệt, sao đã được trừ lại.');
  } else if (actionName === 'approve-done') {
    perform(() => api(`/tasks/${itemId}`, 'PATCH', { completed: true, approve: true }), 'Đã xong và duyệt.');
  } else if (actionName === 'approve-all') {
    perform(() => api(`/children/${itemId}/approve-all`, 'POST', {}), 'Đã duyệt tất cả việc đang chờ.');
  } else if (actionName === 'toggle-task') {
    const task = tasks.find(entry => entry.id === itemId);
    perform(() => api(`/tasks/${itemId}`, 'PATCH', { completed: !task.completed }), 'Đã chuyển về chưa xong.');
  }
});

$('#farm-form').addEventListener('input', () => { farmDirty = true; });
$('#farm-form').addEventListener('submit', event => {
  event.preventDefault();
  const form = event.target;
  const body = {
    water_cost: Number(form.elements.water_cost.value), weekly_cap: Number(form.elements.weekly_cap.value),
    crops: [...form.querySelectorAll('.crop-row')].map(rowEl => ({
      key: rowEl.dataset.key, seed: Number(rowEl.querySelector('[name=seed]').value),
      days: Number(rowEl.querySelector('[name=days]').value), sell: Number(rowEl.querySelector('[name=sell]').value),
    })),
  };
  perform(async () => {
    await api('/farm/settings', 'PUT', body);
    farmDirty = false;
  }, 'Đã lưu cài đặt nông trại.');
});
$('#more-history').addEventListener('click', () => {
  if (busy || !ledger.length) return;
  setBusy(true);
  api(`/children/${selectedChild}/history?before=${ledger.at(-1).id}`)
    .then(history => {
      ledger.push(...history.ledger);
      $('#more-history').hidden = history.ledger.length < 100;
      renderHistory();
    }).catch(error => message(error.message, true)).finally(() => setBusy(false));
});

let savedTab = 'approvals';
try { savedTab = localStorage.getItem('bonba-tab') || savedTab; } catch { /* private mode */ }
showTab(savedTab);
load().catch(error => {
  if (error.message !== 'Vui lòng đăng nhập.') message(error.message, true);
  authenticated(Boolean(dashboard));
});

function backgroundRefresh() {
  if (!busy && !document.hidden && dashboard && !$('#workspace').hidden
    && !document.activeElement?.closest('form')) {
    perform(async () => {}, '', { quiet: true });
  }
}
setInterval(backgroundRefresh, 30000);
document.addEventListener('visibilitychange', backgroundRefresh);
