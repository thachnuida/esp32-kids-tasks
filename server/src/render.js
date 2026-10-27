import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, unlink, readdir } from 'node:fs/promises';
import { existsSync, lstatSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const serverDirectory = fileURLToPath(new URL('../', import.meta.url));
const renderDirectory = join(serverDirectory, 'static', 'renders');
export const RENDER_RETENTION_MS = 24 * 60 * 60 * 1000;
const width = 480;
const height = 320;
const spriteJobs = new Map();
let defaultAssetsJob;

export async function cleanupRenderedImages(directory = renderDirectory, now = Date.now()) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return 0;
    throw error;
  }
  let deleted = 0;
  for (const entry of entries) {
    if (!entry.isFile() || !/^screen_[a-f0-9]{20}\.jpg$/.test(entry.name)) continue;
    const path = join(directory, entry.name);
    // Keep the age check and deletion together so a render cannot refresh the file between them.
    const stats = lstatSync(path);
    if (stats.isFile() && now - stats.mtimeMs >= RENDER_RETENTION_MS) {
      unlinkSync(path);
      deleted++;
    }
  }
  return deleted;
}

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
  return `  
    <rect x="${x}" y="${y + 5}" width="${width}" height="8" rx="4" fill="#e8e7e1"/>
    <rect x="${x}" y="${y + 5}" width="${Math.round(width * Math.max(0, Math.min(100, value)) / 100)}" height="8" rx="4" fill="${color}"/>
    
    `;
}

function button(x, y, label, fill, textColor = '#fff', w = 51) {
  return `<rect x="${x}" y="${y}" width="${w}" height="31" rx="9" fill="${fill}"/>
    <text x="${x + w / 2}" y="${y + 20}" text-anchor="middle" class="button" fill="${textColor}">${escapeXml(label)}</text>`;
}

/**
 * Write text at center of the box in vertical and horizontal alignment
 * @param {*} box The bounding box to center the text within
 * @param {*} text
 * @param {*} options Additional options for text rendering (e.g., font size, color)
 * @returns 
 */
function centerText(box, text, options = {}) {
  const { fontSize = 16, color = '#000', fontWeight = 'normal' } = options;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2 + fontSize / 2;
  const result = `<text x="${x}" y="${y}" text-anchor="middle" style="fill:${color};font-size:${fontSize}px;font-weight:${fontWeight}">${escapeXml(text)}</text>`;
  // console.log(result);
  return result;
}

function rightText(box, text, options = {}) {
  const { fontSize = 16, color = '#000', fontWeight = 'normal' } = options;
  const x = box.x + box.width;
  const y = box.y + box.height / 2 + fontSize / 2;
  const result = `<text x="${x}" y="${y}" text-anchor="end" style="fill:${color};font-size:${fontSize}px;font-weight:${fontWeight}">${escapeXml(text)}</text>`;
  return result;
}

function leftText(box, text, options = {}) {
  const { fontSize = 16, color = '#000', fontWeight = 'normal' } = options;
  const x = box.x;
  const y = box.y + box.height / 2 + fontSize / 2;
  const result = `<text x="${x}" y="${y}" text-anchor="start" style="fill:${color};font-size:${fontSize}px;font-weight:${fontWeight}">${escapeXml(text)}</text>`;
  return result;
}

function writeText(position = 'right' | 'left' | 'center', box, text, options = {}) {
  if (position === 'right') {
    return rightText(box, text, options);
  } else if (position === 'left') {
    return leftText(box, text, options);
  } else {
    return centerText(box, text, options);
  }
}

export async function renderMainScreen(children, selectedDate) {
  console.log(children);
  // Convert Date to format "Thứ 2, <day>/<month>/<year>"
  const daysOfWeek = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
  selectedDate = new Date(selectedDate);
  const dayOfWeek = daysOfWeek[selectedDate.getDay()];
  const formattedDate = `${dayOfWeek}, ${selectedDate.getDate()}/${selectedDate.getMonth() + 1}/${selectedDate.getFullYear()}`;
  const background = await sharp(join(serverDirectory, 'static', 'assets', 'screens', 'main.jpg'))
    .resize(width, height, { fit: 'fill' }).jpeg().toBuffer();
  await ensureDefaultAssets();
  const visible = children.slice(0, 2);
  const spritePaths = await Promise.all(visible.map(child => {
    const state = child.pet.energy < 15 ? 'sleep'
      : child.pet.heart < 30 ? 'sad' : 'happy';
    return get_pet_sprite(child.pet.stage, state);
  }));
  const kidContentBoxes = [
    // Kid 1
    {
      name: { x: 74, y: 14, width: 55, height: 19 },
      star: { x: 33, y: 14, width: 32, height: 19 },
      gold: { x: 186, y: 47, width: 30, height: 14 },
      level: { x: 15, y: 49, width: 176, height: 14 },
      heart: { x: 45, y: 195, width: 171, height: 17 },
      energy: { x: 45, y: 217, width: 171, height: 17 },
      health: { x: 45, y: 238, width: 171, height: 17 }
    },
    // Kid 2
    {
      name: { x: 351, y: 14, width: 55, height: 19 },
      star: { x: 416, y: 14, width: 32, height: 19 },
      gold: { x: 261, y: 47, width: 30, height: 14 },
      level: { x: 289, y: 49, width: 176, height: 14 },
      heart: { x: 282, y: 195, width: 171, height: 17 },
      energy: { x: 282, y: 217, width: 171, height: 17 },
      health: { x: 282, y: 238, width: 171, height: 17 }
    }

  ];

  const content = visible.map((child, index) => {
    const left = index * 240;
    const pet = child.pet;
    const state = pet.energy < 15 ? 'sleep' : pet.heart < 30 ? 'sad' : 'happy';
      //     ${meter(left + 16, 233, 'Tim', pet.heart, '#ed7186', 86)}
      // ${meter(left + 115, 233, 'NL', pet.energy, '#54b990', 46)}
    return `
      ${centerText(kidContentBoxes[index].star, escapeXml(child.balance), { fontSize: 14, color: '#fff', fontWeight: 'bold' })}
      ${centerText(kidContentBoxes[index].name, escapeXml(child.name), { fontSize: 14, color: '#fff', fontWeight: 'bold' })}
      ${writeText(index == 0 ? 'right' : 'left', kidContentBoxes[index].gold, escapeXml(child.pet.gold), { fontSize: 14, color: '#facc00', fontWeight: 'bold' })}
      
      ${writeText(index == 0 ? 'left' : 'right', kidContentBoxes[index].level, 'Cấp độ: ' + pet.level + ' | Exp: ' + pet.exp, { fontSize: 14, color: '#facc00', fontWeight: 'bold' })}

      
      ${spriteMarkup({ ...pet, state }, left + 120, 157)}

      ${meter(kidContentBoxes[index].heart.x, kidContentBoxes[index].heart.y, 'Tim', pet.heart, '#ed7186', kidContentBoxes[index].heart.width)}
      ${meter(kidContentBoxes[index].energy.x, kidContentBoxes[index].energy.y, 'NL', pet.energy, '#54b990', kidContentBoxes[index].energy.width)}
      ${meter(kidContentBoxes[index].health.x, kidContentBoxes[index].health.y, 'HP', pet.health, '#4caf50', kidContentBoxes[index].health.width)}


      
      `;
  }).join('');

  const hotspots = [];
  visible.forEach((child, index) => {
    const left = index == 0 ? 23 : 261;
    const suffix = child.id;
    const buttons = [
      ['FEED', left], ['PLAY', left + 51],
      ['HEAL', left + 100], ['TASKS', left + 152],
    ];
    for (const [name, x] of buttons) {
      hotspots.push({ id: `BTN_${name}_${suffix}`, x1: x, y1: 260, x2: x + 43, y2: 307,
        ...(name === 'TASKS'
          ? { api: `/api/v1/screen/tasks?child=${child.id}`, method: 'GET' }
          : { api: '/api/v1/action/interact', method: 'POST', body: { child: child.id, action: name } }),
      });
    }
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <style>text{font-family:Arial,sans-serif;fill:#283444}.small{font-size:10px;fill:#586674}.name{font-size:17px;font-weight:bold}.button{font-size:10px;font-weight:bold}</style>

    <image width="480" height="320" href="data:image/jpeg;base64,${background.toString('base64')}"/>
    
    ${centerText({ x: 146, y: 16, width: 186, height: 19 }, formattedDate, { fontSize: 15, color: '#FFFFFF', fontWeight: 'bold' })}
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
