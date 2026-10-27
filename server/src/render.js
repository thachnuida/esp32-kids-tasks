import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const serverDirectory = fileURLToPath(new URL('../', import.meta.url));
const renderDirectory = join(serverDirectory, 'static', 'renders');
const width = 480;
const height = 320;
const spriteJobs = new Map();
let defaultAssetsJob;

const escapeXml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
})[character]);

export async function get_pet_sprite(stage, state, petType = 'bonba') {
  const stages = new Set(['egg', 'baby', 'adult', 'ultimate']);
  const states = new Set(['happy', 'sad', 'sleep']);
  const safeType = /^[a-z0-9_-]+$/i.test(petType) ? petType : 'bonba';
  const safeStage = stages.has(stage) ? stage : 'egg';
  const safeState = states.has(state) ? state : 'happy';
  const path = join(serverDirectory, 'static', 'assets', 'pets', safeType,
    `${safeStage}_${safeState}.png`);
  if (existsSync(path)) return path;
  if (!spriteJobs.has(path)) {
    spriteJobs.set(path, createPixelSprite(safeStage, safeState, path)
      .finally(() => spriteJobs.delete(path)));
  }
  await spriteJobs.get(path);
  return path;
}

async function createPixelSprite(stage, state, path) {
  const rows = {
    egg: ['00011100', '00111110', '01111111', '01111111', '01111111', '00111110', '00011100'],
    baby: ['00100100', '01111110', '11111111', '11111111', '11111111', '01111110', '00111100'],
    adult: ['10000001', '11000011', '11111111', '11111111', '11111111', '01111110', '00111100'],
    ultimate: ['10100101', '11111111', '11111111', '11111111', '11111111', '01111110', '00111100'],
  }[stage];
  const fill = { egg: '#ffda82', baby: '#9de2d1', adult: '#a8c7ff', ultimate: '#d4adff' }[stage];
  const shade = { egg: '#f4a941', baby: '#43aa91', adult: '#6485db', ultimate: '#9d68d1' }[stage];
  let pixels = '';
  rows.forEach((row, rowIndex) => {
    [...row].forEach((value, columnIndex) => {
      if (value === '1') pixels += `<rect x="${18 + columnIndex * 8}" y="${20 + rowIndex * 8}" width="8" height="8" fill="${fill}" stroke="${shade}" stroke-width="1"/>`;
    });
  });
  const face = state === 'sleep'
    ? '<rect x="34" y="46" width="8" height="3" fill="#413951"/><rect x="58" y="46" width="8" height="3" fill="#413951"/>'
    : '<rect x="36" y="45" width="5" height="7" fill="#413951"/><rect x="59" y="45" width="5" height="7" fill="#413951"/>';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100" shape-rendering="crispEdges">
    ${pixels}<rect x="27" y="53" width="8" height="5" fill="#ff9e9e"/><rect x="65" y="53" width="8" height="5" fill="#ff9e9e"/>
    ${face}<rect x="47" y="60" width="8" height="3" fill="${state === 'sad' ? '#413951' : '#413951'}"/>
  </svg>`;
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.tmp`;
  await writeFile(temporary, await sharp(Buffer.from(svg)).png().toBuffer());
  await rename(temporary, path);
}

function ensureDefaultAssets() {
  if (!defaultAssetsJob) {
    defaultAssetsJob = Promise.all(['egg', 'baby', 'adult', 'ultimate'].flatMap(stage =>
      ['happy', 'sad', 'sleep'].map(state => get_pet_sprite(stage, state))))
      .catch(error => {
        defaultAssetsJob = undefined;
        throw error;
      });
  }
  return defaultAssetsJob;
}

function spriteMarkup(pet, x, y) {
  const colors = {
    egg: ['#ffda82', '#f4a941'],
    baby: ['#9de2d1', '#43aa91'],
    adult: ['#a8c7ff', '#6485db'],
    ultimate: ['#d4adff', '#9d68d1'],
  };
  const [fill, shade] = colors[pet.stage] ?? colors.egg;
  const face = pet.state === 'sleep'
    ? '<path d="M-15 2q5-6 10 0m8 0q5-6 10 0" fill="none" stroke="#413951" stroke-width="3"/><path d="M-4 14q4 3 8 0" fill="none" stroke="#413951" stroke-width="2"/>'
    : '<circle cx="-10" cy="0" r="2.5" fill="#413951"/><circle cx="10" cy="0" r="2.5" fill="#413951"/><path d="M-5 10q5 6 10 0" fill="none" stroke="#413951" stroke-width="2"/>';
  return `<g transform="translate(${x} ${y})"><ellipse cx="0" cy="40" rx="38" ry="7" fill="#293d4d" opacity=".12"/>
    <path d="M-27 21Q-42 6-29-12l13 6 9-14h17l10 14 13-6Q45 7 28 22q-9 13-28 13t-27-14Z" fill="${fill}" stroke="${shade}" stroke-width="4"/>
    <path d="M-18-13q-4-10-6-12m43 12q4-10 6-12" fill="none" stroke="${shade}" stroke-width="5" stroke-linecap="round"/>
    ${face}<circle cx="-19" cy="8" r="4" fill="#ff9e9e" opacity=".7"/><circle cx="19" cy="8" r="4" fill="#ff9e9e" opacity=".7"/></g>`;
}

function meter(x, y, label, value, color, width = 86) {
  return `<text x="${x}" y="${y}" class="small">${label}</text><rect x="${x}" y="${y + 5}" width="${width}" height="8" rx="4" fill="#e8e7e1"/>
    <rect x="${x}" y="${y + 5}" width="${Math.round(width * Math.max(0, Math.min(100, value)) / 100)}" height="8" rx="4" fill="${color}"/>`;
}

function button(x, y, label, fill, textColor = '#fff', w = 51) {
  return `<rect x="${x}" y="${y}" width="${w}" height="31" rx="9" fill="${fill}"/>
    <text x="${x + w / 2}" y="${y + 20}" text-anchor="middle" class="button" fill="${textColor}">${escapeXml(label)}</text>`;
}

export async function renderMainScreen(children, selectedDate) {
  await ensureDefaultAssets();
  const visible = children.slice(0, 2);
  const spritePaths = await Promise.all(visible.map(child => {
    const state = child.pet.energy < 15 ? 'sleep'
      : child.pet.heart < 30 ? 'sad' : 'happy';
    return get_pet_sprite(child.pet.stage, state);
  }));
  const content = visible.map((child, index) => {
    const left = index * 240;
    const pet = child.pet;
    const state = pet.energy < 15 ? 'sleep' : pet.heart < 30 ? 'sad' : 'happy';
    return `<rect x="${left + 5}" y="48" width="230" height="215" rx="15" fill="${index ? '#eff1ff' : '#f3f8f2'}"/>
      <text x="${left + 16}" y="70" class="name">${escapeXml(child.name)}</text>
      <text x="${left + 224}" y="70" text-anchor="end" class="small">Lv.${pet.level} · ${escapeXml(pet.stage.toUpperCase())}</text>
      <path d="M${left + 12} 184h216v67H${left + 12}z" fill="#cfe5df"/>
      <path d="M${left + 12} 207h216v44H${left + 12}z" fill="#b9d8d0"/>
      <path d="M${left + 12} 184v-22l24-17 26 17v22m132 0v-22l20-15 22 15v22" fill="#fff5df"/>
      ${spriteMarkup({ ...pet, state }, left + 120, 157)}
      <text x="${left + 16}" y="214" class="small">EXP ${pet.exp} · Chuỗi ${pet.streak} ngày</text>
      ${meter(left + 16, 233, 'Tim', pet.heart, '#ed7186', 86)}
      ${meter(left + 115, 233, 'NL', pet.energy, '#54b990', 46)}
      <text x="${left + 222}" y="246" text-anchor="end" class="small">🟡 ${pet.gold}</text>
      ${button(left + 7, 274, 'ĂN', '#e9a43c')}
      ${button(left + 64, 274, 'CHƠI', '#55ad8c')}
      ${button(left + 121, 274, 'Y TẾ', '#7889d9')}
      ${button(left + 178, 274, 'VIỆC', '#536c83')}`;
  }).join('');

  const hotspots = [];
  visible.forEach((child, index) => {
    const left = index * 240;
    const suffix = child.id;
    const buttons = [
      ['FEED', left + 7], ['PLAY', left + 64],
      ['HEAL', left + 121], ['TASKS', left + 178],
    ];
    for (const [name, x] of buttons) {
      hotspots.push({ id: `BTN_${name}_${suffix}`, x1: x, y1: 274, x2: x + 51, y2: 305,
        ...(name === 'TASKS'
          ? { api: `/api/v1/screen/tasks?child=${child.id}`, method: 'GET' }
          : { api: '/api/v1/action/interact', method: 'POST', body: { child: child.id, action: name } }),
      });
    }
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <style>text{font-family:Arial,sans-serif;fill:#283444}.small{font-size:10px;fill:#586674}.name{font-size:17px;font-weight:bold}.button{font-size:10px;font-weight:bold}</style>
    <rect width="480" height="320" fill="#f8f7f1"/><rect width="480" height="39" fill="#30495c"/>
    <text x="14" y="25" fill="white" style="fill:white;font-size:15px;font-weight:bold">BONBA · ${escapeXml(selectedDate)}</text>
    ${content || '<text x="240" y="165" text-anchor="middle">Chưa có hồ sơ trẻ</text>'}
  </svg>`;
  const sprites = spritePaths.map((input, index) => ({
    input, left: index * 240 + 78, top: 105, width: 84, height: 84,
  }));
  const image = await writeJpeg(svg, sprites);
  return { image, hotspots, screen_url: '/api/v1/screen/main' };
}

export async function renderTaskScreen(child, tasks, selectedDate) {
  const date = new Date(`${selectedDate}T00:00:00Z`);
  const day = new Intl.DateTimeFormat('vi-VN', { timeZone: 'UTC', weekday: 'long' }).format(date);
  const entries = tasks.slice(0, 8).map((task, index) => {
    const column = index % 2;
    const row = Math.floor(index / 2);
    const x = 10 + column * 235;
    const y = 77 + row * 43;
    return `<rect x="${x}" y="${y}" width="225" height="38" rx="8" fill="${task.completed ? '#dff3e5' : '#fff'}" stroke="#d7ddd9"/>
      <rect x="${x + 9}" y="${y + 11}" width="16" height="16" rx="4" fill="${task.completed ? '#55ad75' : '#fff'}" stroke="#81a293"/>
      ${task.completed ? `<path d="m${x + 12} ${y + 19} 4 4 7-8" fill="none" stroke="white" stroke-width="2"/>` : ''}
      <text x="${x + 33}" y="${y + 16}" class="task">${escapeXml(String(task.title).slice(0, 28))}</text>
      <text x="${x + 33}" y="${y + 30}" class="reward">+${task.stars} vàng</text>`;
  }).join('');
  const hotspots = [
    { id: 'BTN_PREV_DAY', x1: 10, y1: 35, x2: 110, y2: 68,
      api: `/api/v1/screen/tasks?child=${child.id}&date=prev&from=${selectedDate}`, method: 'GET' },
    { id: 'BTN_NEXT_DAY', x1: 370, y1: 35, x2: 470, y2: 68,
      api: `/api/v1/screen/tasks?child=${child.id}&date=next&from=${selectedDate}`, method: 'GET' },
    ...tasks.slice(0, 8).map((task, index) => {
      const column = index % 2;
      const row = Math.floor(index / 2);
      const x = 10 + column * 235;
      const y = 77 + row * 43;
      return { id: `TASK_${task.id}`, x1: x, y1: y, x2: x + 225, y2: y + 38, taskId: task.id,
        api: '/api/v1/action/complete-task', method: 'POST',
        body: { child: child.id, task_id: task.id, return_screen: 'tasks' } };
    }),
    { id: 'BTN_BACK_HOME', x1: 100, y1: 275, x2: 380, y2: 312,
      api: '/api/v1/screen/main', method: 'GET' },
  ];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 480 320">
    <style>text{font-family:Arial,sans-serif;fill:#283444}.title{font-size:15px;font-weight:bold}.small{font-size:11px}.task{font-size:12px;font-weight:bold}.reward{font-size:10px;fill:#54816c}</style>
    <rect width="480" height="320" fill="#f6f7f2"/><rect width="480" height="29" fill="#30495c"/>
    <text x="14" y="20" style="fill:white;font-size:13px;font-weight:bold">${escapeXml(child.name)} · DANH SÁCH VIỆC</text>
    <rect x="10" y="35" width="100" height="33" rx="8" fill="#536c83"/><text x="60" y="56" text-anchor="middle" style="fill:white" class="small">HÔM QUA</text>
    <rect x="370" y="35" width="100" height="33" rx="8" fill="#536c83"/><text x="420" y="56" text-anchor="middle" style="fill:white" class="small">NGÀY MAI</text>
    <text x="240" y="56" text-anchor="middle" class="title">${escapeXml(day)} ${escapeXml(selectedDate)}</text>
    ${entries || '<text x="240" y="160" text-anchor="middle" class="small">Ngày này chưa có công việc</text>'}
    <rect x="100" y="275" width="280" height="37" rx="9" fill="#d95f57"/>
    <text x="240" y="298" text-anchor="middle" style="fill:white;font-size:13px;font-weight:bold">TRỞ VỀ MÀN HÌNH CHÍNH</text>
  </svg>`;
  return { image: await writeJpeg(svg), hotspots,
    screen_url: `/api/v1/screen/tasks?child=${child.id}&date=${selectedDate}` };
}

async function writeJpeg(svg, sprites = []) {
  await mkdir(renderDirectory, { recursive: true });
  let pipeline = sharp(Buffer.from(svg)).resize(width, height);
  if (sprites.length) {
    const composites = await Promise.all(sprites.map(async sprite => ({
      input: await readFile(sprite.input),
      left: sprite.left, top: sprite.top,
      width: sprite.width, height: sprite.height,
    })));
    pipeline = pipeline.composite(composites);
  }
  const buffer = await pipeline.jpeg({ quality: 88 }).toBuffer();
  const digest = createHash('sha256').update(buffer).digest('hex').slice(0, 20);
  const filename = `screen_${digest}.jpg`;
  const destination = join(renderDirectory, filename);
  const temporary = join(renderDirectory, `${filename}.${randomUUID()}.tmp`);
  await writeFile(temporary, buffer);
  try {
    await rename(temporary, destination);
  } catch (error) {
    if (!existsSync(destination)) throw error;
    await unlink(temporary);
  }
  return `/static/renders/${filename}`;
}
