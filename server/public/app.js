const $ = selector => document.querySelector(selector);
const esc = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const weekdayNames = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
let dashboard;
let tasks = [];
let templates = [];
let ledger = [];
let approvals = [];
let farmSettings;
let farmDirty = false;
const kindLabels = {
  task: 'Duyệt việc', task_reversal: 'Bỏ duyệt', correction: 'Điều chỉnh', migration: 'Chuyển đổi',
  farm_seed: 'Mua hạt', farm_water: 'Tưới cây', farm_sell: 'Bán nông sản', bonus: 'Thưởng',
  redemption: 'Đổi quà', weekly: 'Chốt tuần (cũ)',
};
const plotStates = { empty: 'Đất trống', growing: 'Đang lớn', ripe: 'Chín rồi', dead: 'Đã chết' };
let selectedChild = '';
let busy = false;
let loadVersion = 0;
const redemptionKeys = new Map();
const bonusKeys = new Map();
function requestKey() {
  return [...crypto.getRandomValues(new Uint8Array(24))].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function message(value = '', error = false) {
  $('#message').textContent = value;
  $('#message').classList.toggle('error', error);
}

function authenticated(value) {
  $('#login-panel').hidden = value;
  $('#workspace').hidden = !value;
  $('#logout').hidden = !value;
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

function empty(text) { return `<p class="empty">${esc(text)}</p>`; }
function action(name, id, label, extra = '') {
  return `<button type="button" data-action="${name}" data-id="${id}" ${extra}>${esc(label)}</button>`;
}
function row(title, detail, buttons, badge = '', className = '') {
  return `<div class="row ${className}"><div class="details"><strong>${esc(title)}</strong><small>${esc(detail)}</small></div>${badge ? `<span class="badge">${esc(badge)}</span>` : ''}<div class="actions">${buttons}</div></div>`;
}
function resetForm(formId) {
  const form = $(`#${formId}`);
  form.reset();
  form.elements.id.value = '';
  const title = {
    'task-form': 'Thêm việc riêng cho ngày này', 'template-form': 'Thêm công việc cố định',
    'reward-form': 'Thêm quà', 'child-form': 'Thêm trẻ',
  };
  $(`#${formId.replace('-form', '-heading')}`).textContent = title[formId];
}
function editForm(formId, item) {
  resetForm(formId);
  const form = $(`#${formId}`);
  for (const [key, value] of Object.entries(item)) {
    const element = form.elements.namedItem(key);
    if (element instanceof HTMLInputElement) {
      if (element.type === 'checkbox') element.checked = Boolean(value);
      else element.value = value ?? '';
    }
  }
  if (item.weekdays) form.querySelectorAll('[name=weekday]').forEach(el => { el.checked = item.weekdays.includes(Number(el.value)); });
  $(`#${formId.replace('-form', '-heading')}`).textContent = `Đang sửa: ${item.title ?? item.name}`;
  form.scrollIntoView({ behavior: 'smooth', block: 'center' });
  form.querySelector('input:not([type=hidden])').focus();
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

function taskState(task) {
  if (!task.completed) return 'Chưa xong';
  return task.approved_at ? 'Đã duyệt ⭐' : 'Chờ duyệt ⏳';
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
  $('#approval-list').innerHTML = [...groups].map(([childId, group]) =>
    `<div class="group-title"><h3>${esc(group.name)}</h3>${action('approve-all', childId, 'Duyệt tất cả')}</div>`
    + group.tasks.map(task => row(task.title, task.date, action('approve-task', task.id, 'Xác nhận'), `${task.stars} sao`)).join('')).join('')
    || empty('Không có việc nào đang chờ duyệt.');
}

function renderFarmForm() {
  if (!farmSettings) return;
  $('#farm-crops').innerHTML = farmSettings.crops.map(crop => `<div class="crop-row" data-key="${esc(crop.key)}"><strong>${esc(crop.name)}</strong>`
    + `<label>Giá hạt<input name="seed" type="number" min="0" max="100" step="1" value="${crop.seed}" required></label>`
    + `<label>Số ngày lớn<input name="days" type="number" min="1" max="14" step="1" value="${crop.days}" required></label>`
    + `<label>Giá bán<input name="sell" type="number" min="0" max="1000" step="1" value="${crop.sell}" required></label></div>`).join('');
  const form = $('#farm-form');
  form.elements.water_cost.value = farmSettings.water_cost;
  form.elements.weekly_cap.value = farmSettings.weekly_cap;
  farmDirty = false;
}

function renderFarm(child) {
  $('#farm-child-name').textContent = child?.name ?? 'trẻ đang chọn';
  const farm = child?.farm;
  $('#farm-profit').textContent = farm ? `Lời tuần này +${farm.week_profit}/${farm.cap}` : '';
  $('#plot-list').innerHTML = farm ? farm.plots.map((plot, index) => {
    const detail = plot.state === 'empty' ? 'Chưa gieo gì'
      : `${plot.crop_name} · ${plot.state === 'dead' ? 'Đã chết, cần dọn ô đất' : `tưới ${plot.watered}/${plot.days}`}${plot.wilted ? ' · đang héo' : ''}${plot.state === 'growing' && plot.wateredToday ? ' · hôm nay đã tưới' : ''}`;
    return row(`Ô ${index + 1}`, detail, '', plotStates[plot.state] ?? plot.state);
  }).join('') : empty('Chọn một bé để xem vườn.');
}

function render() {
  const child = dashboard.children.find(item => String(item.id) === selectedChild);
  $('#bonus-child-name').textContent = child?.name ?? 'trẻ đang chọn';
  $('#bonus-form').querySelectorAll('input,button').forEach(el => { el.disabled = !selectedChild; });
  const done = tasks.filter(task => task.completed).length;
  $('#stats').innerHTML = `<div class="stat gold"><strong>${child?.balance ?? '—'}</strong><span>Sao hiện có</span></div><div class="stat"><strong>${child?.awaiting_approval ?? '—'}</strong><span>Sao chờ duyệt</span></div><div class="stat"><strong>${done}/${tasks.length}</strong><span>Việc xong ngày đang xem</span></div>`;
  $('#daily-date').textContent = $('#day-select').value;
  $('#apply-templates').hidden = !selectedChild || tasks.length !== 0;
  $('#task-list').innerHTML = tasks.map(task => row(task.title, `${task.time || 'Bất kỳ giờ nào'} · ${taskState(task)}`,
    (!task.completed ? action('approve-done', task.id, 'Xong & duyệt')
      : task.approved_at ? action('unapprove-task', task.id, 'Bỏ duyệt')
        : action('approve-task', task.id, 'Xác nhận') + action('toggle-task', task.id, 'Bỏ hoàn thành'))
    + action('edit-task', task.id, 'Sửa') + action('delete-task', task.id, 'Xóa', 'class="danger"'),
    `${task.stars} sao`, task.completed ? 'done' : '')).join('') || empty('Chưa có việc. Áp dụng các việc cố định hoặc thêm việc riêng cho ngày này.');
  $('#template-list').innerHTML = templates.map(item => row(item.title,
    `${item.time || 'Không đặt giờ'} · ${item.weekdays.map(day => weekdayNames[day]).join(', ')} · ${item.active ? 'Đang áp dụng' : 'Tạm dừng'}`,
    action('edit-template', item.id, 'Sửa') + action('delete-template', item.id, 'Xóa', 'class="danger"'), `${item.stars} sao`)).join('') || empty('Chưa có công việc cố định.');
  $('#reward-list').innerHTML = dashboard.all_rewards.map(item => row(item.title, item.active ? 'Đang cho phép đổi' : 'Đã ẩn',
    action('redeem', item.id, 'Đổi cho con', !item.active || !child || child.balance < item.cost ? 'disabled' : '')
    + action('edit-reward', item.id, 'Sửa'), `${item.cost} sao`)).join('') || empty('Thêm món quà đầu tiên cho các con.');
  $('#child-list').innerHTML = dashboard.all_children.map(item => row(item.name,
    item.active ? 'Đang hiển thị trên ESP32' : 'Đã ẩn · giữ lại lịch sử', action('edit-child', item.id, 'Sửa'))).join('') || empty('Thêm trẻ để bắt đầu.');
  renderApprovals();
  renderFarm(child);
  if (!farmDirty) renderFarmForm();
  for (const formId of ['task-form', 'template-form']) {
    $(`#${formId}`).querySelectorAll('input,button').forEach(el => { el.disabled = !selectedChild; });
  }
}

function renderHistory(redemptions) {
  $('#ledger-list').innerHTML = ledger.map(item => row(item.description,
    `${kindLabels[item.kind] ?? item.kind} · ${new Date(item.created_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`, '',
    `${item.amount > 0 ? '+' : ''}${item.amount} sao`)).join('') || empty('Chưa có giao dịch sao.');
  if (redemptions) $('#redemption-list').innerHTML = redemptions.map(item => row(item.title,
    new Date(item.created_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }), '', `${item.cost} sao`)).join('') || empty('Chưa đổi quà.');
}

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
  $('#child-select').innerHTML = selectable.map(child => `<option value="${child.id}">${esc(child.name)}${child.active ? '' : ' (đã ẩn)'}</option>`).join('') || '<option value="">Chưa có trẻ</option>';
  $('#child-select').value = selectedChild;
  if (followToday) $('#day-select').value = dashboard.date;
  $('#today-label').textContent = `Hôm nay: ${dashboard.date} · giờ Việt Nam`;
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
$('#more-history').hidden = ledger.length < 100;
    renderHistory(history.redemptions);
  } else {
    tasks = []; templates = []; ledger = [];
    $('#more-history').hidden = true;
    renderHistory([]);
  }
  render();
}

async function perform(fn, success = '') {
  if (busy) return;
  busy = true;
  for (const selector of ['#child-select', '#day-select', '#logout', '#refresh', '#apply-templates']) $(selector).disabled = true;
  message();
  try {
    await fn();
    await load();
    if (success) message(success);
  } catch (error) {
    message(error.message, true);
  } finally {
    busy = false;
    for (const selector of ['#child-select', '#day-select', '#logout', '#refresh', '#apply-templates']) $(selector).disabled = false;
  }
}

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
$('#refresh').addEventListener('click', () => perform(async () => {}));
$('#bonus-form').addEventListener('submit', event => {
  event.preventDefault();
  if (busy || !selectedChild) return;
  const form = event.target;
  const childId = selectedChild;
  const amount = Number(form.elements.amount.value);
  const reason = form.elements.reason.value.trim();
  const key = JSON.stringify([childId, amount, reason]);
  if (!bonusKeys.has(key)) bonusKeys.set(key, requestKey());
  perform(async () => {
    await api(`/children/${childId}/bonuses`, 'POST', { amount, reason, request_id: bonusKeys.get(key) });
    bonusKeys.delete(key);
    form.reset();
  }, `Đã cộng ${amount} sao vào số sao hiện có.`);
});
$('#apply-templates').addEventListener('click', () => {
  const childId = selectedChild;
  const day = $('#day-select').value;
  perform(async () => {
    await api(`/children/${childId}/tasks/apply-templates`, 'POST', { date: day });
    resetForm('task-form');
  }, 'Đã áp dụng các việc cố định cho ngày đã chọn.');
});
$('#child-select').addEventListener('change', event => {
  if (busy) { event.target.value = selectedChild; return; }
  selectedChild = event.target.value;
  resetForm('task-form'); resetForm('template-form');
  perform(async () => {});
});
$('#day-select').addEventListener('change', () => {
  resetForm('task-form');
  perform(async () => {});
});
document.querySelectorAll('[data-tab]').forEach(button => button.addEventListener('click', () => {
  document.querySelectorAll('.tab-panel').forEach(panel => { panel.hidden = panel.id !== button.dataset.tab; });
  document.querySelectorAll('[data-tab]').forEach(tab => tab.classList.toggle('active', tab === button));
}));
document.querySelectorAll('[data-reset]').forEach(button => button.addEventListener('click', () => resetForm(button.dataset.reset)));

for (const formId of ['child-form', 'task-form', 'template-form', 'reward-form']) {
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
      } else if (formId === 'template-form') {
        await api(itemId ? `/templates/${itemId}` : `/children/${childId}/templates`, itemId ? 'PUT' : 'POST', data);
      } else {
        await api(itemId ? `/rewards/${itemId}` : '/rewards', itemId ? 'PUT' : 'POST', data);
      }
      resetForm(formId);
    }, 'Đã lưu.');
  });
}

$('#workspace').addEventListener('click', event => {
  const button = event.target.closest('[data-action]');
  if (!button || busy) return;
  const itemId = Number(button.dataset.id);
  const actionName = button.dataset.action;
  if (actionName.startsWith('edit-')) {
    const type = actionName.slice(5);
    const items = { task: tasks, template: templates, reward: dashboard.all_rewards, child: dashboard.all_children }[type];
    editForm(`${type}-form`, items.find(item => item.id === itemId));
    return;
  }
  if (actionName === 'approve-task') {
    perform(() => api(`/tasks/${itemId}/approve`, 'POST', {}), 'Đã duyệt, sao đã được cộng.');
  } else if (actionName === 'unapprove-task') {
    perform(() => api(`/tasks/${itemId}/unapprove`, 'POST', {}), 'Đã bỏ duyệt, sao đã được trừ lại.');
  } else if (actionName === 'approve-done') {
    perform(() => api(`/tasks/${itemId}`, 'PATCH', { completed: true, approve: true }), 'Đã xong và duyệt.');
  } else if (actionName === 'approve-all') {
    perform(async () => { await api(`/children/${itemId}/approve-all`, 'POST', {}); }, 'Đã duyệt tất cả việc đang chờ.');
  } else if (actionName === 'toggle-task') {
    const task = tasks.find(item => item.id === itemId);
    perform(() => api(`/tasks/${itemId}`, 'PATCH', { completed: !task.completed }), 'Đã cập nhật trạng thái.');
  } else if (actionName.startsWith('delete-')) {
    if (!confirm('Xóa công việc này? Nếu việc đã duyệt, số sao sẽ được điều chỉnh ngay.')) return;
    const type = actionName.slice(7);
    perform(async () => {
      await api(`/${type === 'task' ? 'tasks' : 'templates'}/${itemId}`, 'DELETE', {});
      resetForm(`${type}-form`);
    }, 'Đã xóa.');
  } else if (actionName === 'redeem') {
    const reward = dashboard.all_rewards.find(item => item.id === itemId);
    const childId = selectedChild;
    const child = dashboard.all_children.find(item => String(item.id) === childId);
    if (!confirm(`Đổi "${reward.title}" cho ${child.name}, trừ ${reward.cost} sao?`)) return;
    const key = `${childId}:${itemId}`;
    if (!redemptionKeys.has(key)) redemptionKeys.set(key, requestKey());
    perform(async () => {
      await api(`/children/${childId}/redemptions`, 'POST', { reward_id: itemId, request_id: redemptionKeys.get(key) });
      redemptionKeys.delete(key);
    }, 'Đã đổi quà và trừ sao.');
  }
});
$('#more-history').addEventListener('click', () => {
  if (busy || !ledger.length) return;
  busy = true;
  api(`/children/${selectedChild}/history?before=${ledger.at(-1).id}`)
    .then(history => {
      ledger.push(...history.ledger);
      $('#more-history').hidden = history.ledger.length < 100;
      renderHistory();
    }).catch(error => message(error.message, true)).finally(() => { busy = false; });
});
load().catch(error => {
  if (error.message !== 'Vui lòng đăng nhập.') message(error.message, true);
});
setInterval(() => {
  if (!busy && !document.hidden && dashboard && !$('#workspace').hidden
    && !document.activeElement?.closest('form')) {
    perform(async () => {});
  }
}, 30000);
