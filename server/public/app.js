const $ = selector => document.querySelector(selector);
const esc = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const weekdayNames = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const petStateNames = {
  sick: 'Ốm', sleep: 'Đang ngủ', starving: 'Đói lả', hungry: 'Đói', sad: 'Buồn', bored: 'Chán',
  ecstatic: 'Siêu vui', happy: 'Vui', normal: 'Bình thường',
};
const petStages = { egg: 'Trứng', baby: 'Em bé', adult: 'Trưởng thành', ultimate: 'Tối thượng' };
const petStatFields = ['heart', 'energy', 'health', 'gold', 'exp'];
let dashboard;
let tasks = [];
let templates = [];
let ledger = [];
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

function render() {
  const child = dashboard.children.find(item => String(item.id) === selectedChild);
  $('#bonus-child-name').textContent = child?.name ?? 'trẻ đang chọn';
  $('#bonus-form').querySelectorAll('input,button').forEach(el => { el.disabled = !selectedChild; });
  const done = tasks.filter(task => task.completed).length;
  $('#stats').innerHTML = `<div class="stat gold"><strong>${child?.balance ?? '—'}</strong><span>Sao đã chốt / có thể đổi</span></div><div class="stat"><strong>${child?.pending_stars ?? '—'}</strong><span>Sao chờ trong tuần</span></div><div class="stat"><strong>${done}/${tasks.length}</strong><span>Việc xong ngày đang xem</span></div>`;
  $('#daily-date').textContent = $('#day-select').value;
  $('#apply-templates').hidden = !selectedChild || tasks.length !== 0;
  $('#task-list').innerHTML = tasks.map(task => row(task.title, `${task.time || 'Bất kỳ giờ nào'} · ${task.completed ? 'Đã hoàn thành' : 'Chưa hoàn thành'}`,
    action('toggle-task', task.id, task.completed ? 'Bỏ hoàn thành' : 'Hoàn thành')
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
  for (const formId of ['task-form', 'template-form']) {
    $(`#${formId}`).querySelectorAll('input,button').forEach(el => { el.disabled = !selectedChild; });
  }
  renderPet(child);
}

function bar(label, value, color) {
  const percent = Math.max(0, Math.min(100, value));
  return `<div class="bar"><span>${esc(label)}</span><span class="track"><span class="fill" data-percent="${percent}" data-color="${color}"></span></span><b>${percent}%</b></div>`;
}

function fillPetForm(pet) {
  const form = $('#pet-form');
  for (const key of petStatFields) form.elements[key].value = pet?.[key] ?? '';
  form.dataset.child = selectedChild;
  delete form.dataset.dirty;
}

function renderPet(child) {
  const pet = child?.pet;
  $('#pet-child-name').textContent = child?.name ?? 'trẻ đang chọn';
  const sprite = $('#pet-sprite');
  sprite.hidden = !pet?.sprite;
  if (pet?.sprite && sprite.getAttribute('src') !== pet.sprite) sprite.src = pet.sprite;
  sprite.alt = pet ? `${child.name}: ${petStateNames[pet.state] ?? pet.state}` : '';
  $('#pet-summary').innerHTML = pet ? `<div class="state">${esc(petStateNames[pet.state] ?? pet.state)}</div>
    <div class="meta">Cấp ${pet.level}/50 · Hình ${pet.form}/20 · ${esc(petStages[pet.stage] ?? pet.stage)} · ${pet.exp} EXP · ${pet.gold} vàng</div>
    ${bar('Tim', pet.heart, '#ed7186')}${bar('Năng lượng', pet.energy, '#54b990')}${bar('Sức khỏe', pet.health, '#4caf50')}
    ${pet.sprite ? '' : '<p class="note">Chỉ 2 trẻ đầu tiên đang hiển thị trên ESP32 mới có hình thú cưng.</p>'}`
    : empty('Chọn trẻ để xem thú cưng.');
  // CSP forbids inline style attributes, so size the bars through the CSSOM.
  $('#pet-summary').querySelectorAll('.fill').forEach(fill => {
    fill.style.width = `${fill.dataset.percent}%`;
    fill.style.background = fill.dataset.color;
  });
  const form = $('#pet-form');
  form.querySelectorAll('input,button').forEach(el => { el.disabled = !pet; });
  // Keep what the parent is typing; refresh the form only for a new child or untouched values.
  if (form.dataset.child !== selectedChild || !form.dataset.dirty) fillPetForm(pet);
}

function renderHistory(redemptions) {
  $('#ledger-list').innerHTML = ledger.map(item => row(item.description,
    new Date(item.created_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }), '',
    `${item.amount > 0 ? '+' : ''}${item.amount} sao`)).join('') || empty('Chưa có giao dịch sao.');
  if (redemptions) $('#redemption-list').innerHTML = redemptions.map(item => row(item.title,
    new Date(item.created_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }), '', `${item.cost} sao`)).join('') || empty('Chưa đổi quà.');
}

async function load() {
  const version = ++loadVersion;
  const data = await api('/dashboard');
  if (version !== loadVersion) return;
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
  }, `Đã cộng ${amount} sao vào sao đã chốt.`);
});
$('#pet-form').addEventListener('input', event => { event.currentTarget.dataset.dirty = '1'; });
$('#pet-reset').addEventListener('click', () => {
  fillPetForm(dashboard?.all_children.find(item => String(item.id) === selectedChild)?.pet);
});
$('#pet-form').addEventListener('submit', event => {
  event.preventDefault();
  if (busy || !selectedChild) return;
  const form = event.target;
  const childId = selectedChild;
  const data = Object.fromEntries(petStatFields.map(key => [key, Number(form.elements[key].value)]));
  perform(async () => {
    await api(`/children/${childId}/pet`, 'PUT', data);
    delete form.dataset.dirty;
  }, 'Đã cập nhật chỉ số thú cưng.');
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
  if (actionName === 'toggle-task') {
    const task = tasks.find(item => item.id === itemId);
    perform(() => api(`/tasks/${itemId}`, 'PATCH', { completed: !task.completed }), 'Đã cập nhật trạng thái.');
  } else if (actionName.startsWith('delete-')) {
    if (!confirm('Xóa công việc này? Việc của tuần đã chốt sẽ được điều chỉnh sao ngay.')) return;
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
