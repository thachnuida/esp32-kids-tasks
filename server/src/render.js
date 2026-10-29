import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, unlink, readdir } from 'node:fs/promises';
import { existsSync, lstatSync, unlinkSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { pickPetQuote } from './pet-quotes.js';
import { animalForm } from './progression.js';
import { renderScene, sceneRect } from './scene.js';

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

// Pet state priority from requirement.md: first matching row wins.
const PET_STATE_RULES = [
  ['sick', (pet, night) => pet.health < 30],
  ['sleep', (pet, night) => night],
  ['starving', pet => pet.energy < 15],
  ['hungry', pet => pet.energy < 35],
  ['sad', pet => pet.heart < 30],
  ['bored', pet => pet.heart < 55],
  ['ecstatic', pet => Math.min(pet.heart, pet.energy, pet.health) >= 85],
  ['happy', pet => Math.min(pet.heart, pet.energy, pet.health) >= 60],
];
export const REACTION_STATES = { FEED: 'eating', PLAY: 'playing', HEAL: 'healing' };
// How long a reaction (eating/playing/healing) stays before the device refreshes.
export const REACTION_DISPLAY_MS = 8000;
export const JPEG_QUALITY = 80;
// The firmware's JPEG buffer is 48 KB; busy scenes drop quality until the screen fits.
export const JPEG_MAX_BYTES = 47 * 1024;
const FALLBACK_QUALITIES = [JPEG_QUALITY, 74, 68, 60, 50];
// Pet animation: the device redraws each pet's region with these frame JPEGs in turn.
export const ANIMATION_INTERVAL_MS = 1000;
// Must fit the firmware's preallocated frame arena (kFrameArenaBytes in esp32/src/main.cpp).
export const ANIMATION_BYTES_LIMIT = 40 * 1024;
const ANIMATION_FRAMES = 3;
// Region each frame covers: the speech-bubble gap plus the 120x120 sprite, per screen half.
const petRegion = index => ({ x: index * 240 + 60, y: 64, w: 120, h: 128 });

function isNightInVietnam(now) {
  const local = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
  return minutes >= 21 * 60 + 30 || minutes < 6 * 60 + 30;
}

export function petState(pet, now = new Date()) {
  const stats = {
    heart: pet.heart ?? 100, energy: pet.energy ?? 100, health: pet.health ?? 100,
  };
  const night = isNightInVietnam(now);
  return PET_STATE_RULES.find(([, matches]) => matches(stats, night))?.[0] ?? 'normal';
}

/**
 * Sprite for the child shown in screen slot `slot` (0 = left, 1 = right):
 * static/assets/pets/kid<slot>/animal_lv<NN>_<state>.png, where NN is the animal form (1-20)
 * for the pet level (1-50), see progression.js.
 * Returns undefined when that animal set is missing.
 */
export function get_animal_sprite(slot, level, state) {
  const form = animalForm(level);
  const folder = join(serverDirectory, 'static', 'assets', 'pets', `kid${slot}`);
  const name = `animal_lv${String(form).padStart(2, '0')}`;
  return [`${name}_${state}.png`, `${name}_normal.png`, `${name}.png`]
    .map(file => join(folder, file)).find(path => existsSync(path));
}

/** Browser URL of the animal sprite (for the admin page), or undefined when the set is missing. */
export function animalSpriteUrl(slot, level, state) {
  const path = get_animal_sprite(slot, level, state);
  if (!path) return undefined;
  return `/static/${relative(join(serverDirectory, 'static'), path).split(sep).join('/')}`;
}

/**
 * Sprite files for each animation frame of a pet: [base, base_f1, base_f2], keeping only frames
 * that exist. The legacy bonba sprites have a single frame.
 */
async function petSpriteFrames(slot, pet, state) {
  const animal = get_animal_sprite(slot, pet.level, state);
  if (animal) {
    const frames = [animal];
    for (let frame = 1; frame < ANIMATION_FRAMES; frame++) {
      const path = animal.replace(/\.png$/, `_f${frame}.png`);
      if (!existsSync(path)) break;
      frames.push(path);
    }
    return frames;
  }
  const legacyState = ['sleep', 'sick', 'starving'].includes(state) ? 'sleep'
    : ['sad', 'bored', 'hungry'].includes(state) ? 'sad' : 'happy';
  return [await get_pet_sprite(pet.stage, legacyState)];
}

// Speech bubble in the gap between the level line and the pet's head, tail pointing down.
function speechBubble(centerX, text) {
  const textWidth = Math.min(212, Math.ceil([...text].length * 6.6) + 18);
  const x = Math.round(centerX - textWidth / 2);
  return `<g>
    <rect x="${x}" y="66" width="${textWidth}" height="19" rx="9" fill="#fffaf0" stroke="#5f4006" stroke-width="1.5"/>
    <path d="M${centerX - 5} 84.2 L${centerX} 90 L${centerX + 5} 84.2" fill="#fffaf0" stroke="#5f4006" stroke-width="1.5" stroke-linejoin="round"/>
    <rect x="${centerX - 4}" y="83" width="8" height="2" fill="#fffaf0"/>
    <text x="${centerX}" y="79.5" text-anchor="middle" style="font-family:Arial,sans-serif;font-size:12px;font-weight:bold;fill:#3b2a1a">${escapeXml(text)}</text>
  </g>`;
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

/**
 * @param {object} [options]
 * @param {{childId: number, action: string}} [options.reaction] Interaction that just succeeded;
 *   that child's pet shows the matching reaction sprite (eating/playing/healing) for this render only.
 * @param {Date} [options.now] Clock used for the night (sleep) check.
 */
export async function renderMainScreen(children, selectedDate, { reaction, now = new Date() } = {}) {
  // Convert Date to format "Thứ 2, <day>/<month>/<year>"
  const daysOfWeek = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
  selectedDate = new Date(selectedDate);
  const dayOfWeek = daysOfWeek[selectedDate.getDay()];
  const formattedDate = `${dayOfWeek}, ${selectedDate.getDate()}/${selectedDate.getMonth() + 1}/${selectedDate.getFullYear()}`;
  const background = await sharp(join(serverDirectory, 'static', 'assets', 'screens', 'main.jpg'))
    .resize(width, height, { fit: 'fill' }).jpeg().toBuffer();
  const visible = children.slice(0, 2);
  const reactionShown = visible.some(child => reaction && reaction.childId === child.id
    && REACTION_STATES[reaction.action]);
  const states = visible.map(child => (reaction && reaction.childId === child.id
    && REACTION_STATES[reaction.action]) || petState(child.pet, now));
  const spriteFrames = await Promise.all(visible.map((child, index) =>
    petSpriteFrames(index, child.pet, states[index])));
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
    return `
      ${centerText(kidContentBoxes[index].star, escapeXml(child.balance), { fontSize: 14, color: '#fff', fontWeight: 'bold' })}
      ${centerText(kidContentBoxes[index].name, escapeXml(child.name), { fontSize: 14, color: '#fff', fontWeight: 'bold' })}
      ${writeText(index == 0 ? 'right' : 'left', kidContentBoxes[index].gold, escapeXml(child.pet.gold), { fontSize: 14, color: '#facc00', fontWeight: 'bold' })}
      
      ${writeText(index == 0 ? 'left' : 'right', kidContentBoxes[index].level, 'Cấp độ: ' + pet.level + ' | Exp: ' + pet.exp, { fontSize: 14, color: '#facc00', fontWeight: 'bold' })}


      ${meter(kidContentBoxes[index].heart.x, kidContentBoxes[index].heart.y, 'Tim', pet.heart, '#ed7186', kidContentBoxes[index].heart.width)}
      ${meter(kidContentBoxes[index].energy.x, kidContentBoxes[index].energy.y, 'NL', pet.energy, '#54b990', kidContentBoxes[index].energy.width)}
      ${meter(kidContentBoxes[index].health.x, kidContentBoxes[index].health.y, 'HP', pet.health ?? 100, '#4caf50', kidContentBoxes[index].health.width)}


      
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
  // 80x80 pixel art scaled x1.5 (one 2px art pixel -> 3px), centred in each half between level text and meters.
  // Bubbles go on a separate layer above the sprites so props at the top of a sprite never hide them.
  const bubbles = visible.map((child, index) =>
    speechBubble(index * 240 + 120, pickPetQuote(states[index], child.id, now))).join('');
  const overlay = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${bubbles}</svg>`;

  // Scenery behind each pet (time of day + seeded randomness), then the pets once per animation
  // frame (pets without that frame keep frame 0).
  const scenes = await Promise.all(visible.map(async (child, index) => ({
    input: await renderScene(index, now), left: sceneRect(index).x, top: sceneRect(index).y,
  })));
  const base = await sharp(Buffer.from(svg)).resize(width, height).composite(scenes).png().toBuffer();
  const frameCount = Math.max(1, ...spriteFrames.map(frames => frames.length));
  const screens = [];
  for (let frame = 0; frame < frameCount; frame++) {
    screens.push(await composeScreen(base, spriteFrames.map((frames, index) => ({
      input: frames[frame] ?? frames[0], left: index * 240 + 60, top: 70, width: 120, height: 120,
    })), overlay));
  }
  const image = await saveJpeg(await jpegWithin(JPEG_MAX_BYTES, quality => sharp(screens[0]).jpeg({ quality })));

  const animations = await buildAnimations(screens, visible.map((child, index) => ({
    id: `PET_${child.id}`, region: petRegion(index), frameCount: spriteFrames[index].length,
  })));
  return { image, hotspots, screen_url: '/api/v1/screen/main', animations,
    ...(reactionShown ? { refresh_after_ms: REACTION_DISPLAY_MS } : {}) };

}

/**
 * Each animated region is cut from every full-screen frame as small JPEGs the device draws in turn.
 * `targets`: [{ id, region: {x,y,w,h}, frameCount }]; regions with fewer than two distinct frames are skipped.
 */
async function buildAnimations(screens, targets) {
  const animations = [];
  let animationBytes = 0;
  for (const { id, region, frameCount } of targets) {
    if (frameCount < 2) continue;
    let crops;
    let bytes = Infinity;
    // Lower the quality until this region's frames fit what is left of the device's frame arena.
    for (const quality of FALLBACK_QUALITIES) {
      crops = (await Promise.all(screens.slice(0, frameCount).map(screen =>
        sharp(screen).extract({ left: region.x, top: region.y, width: region.w, height: region.h })
          .jpeg({ quality }).toBuffer())))
        // Drop frames identical to the previous one (e.g. no blink for ^^ eyes); the cycle wraps to frame 0.
        .filter((crop, frame, all) => frame === 0 || !crop.equals(all[frame - 1]));
      if (crops.length > 2 && crops.at(-1).equals(crops[0])) crops.pop();
      bytes = crops.reduce((sum, crop) => sum + crop.length, 0);
      if (animationBytes + bytes <= ANIMATION_BYTES_LIMIT) break;
    }
    if (crops.length < 2 || animationBytes + bytes > ANIMATION_BYTES_LIMIT) continue;   // static pet
    animationBytes += bytes;
    animations.push({ id, ...region, interval_ms: ANIMATION_INTERVAL_MS,
      frames: await Promise.all(crops.map(saveJpeg)) });
  }
  return animations;
}

// Backgrounds come from static/assets/activities/gen_activities.mjs; one is picked at random per interaction.
export const ACTIVITY_DISPLAY_MS = 10000;
export const ACTIVITY_SCENES = {
  FEED: { verb: 'đang ăn', scenes: {
    picnic: 'buổi dã ngoại', orchard: 'vườn trái cây', kitchen: 'nhà bếp', restaurant: 'nhà hàng',
    bakery: 'tiệm bánh', nightmarket: 'chợ đêm', campfire: 'lửa trại', strawberry: 'vườn dâu', icecream: 'xe kem', teahouse: 'quán trà',
  } },
  PLAY: { verb: 'đang chơi', scenes: {
    park: 'công viên', ricefield: 'đồng ruộng', funfair: 'khu vui chơi', beach: 'bãi biển',
    snow: 'tuyết trắng', forest: 'khu rừng', lake: 'hồ nước', soccer: 'sân bóng', lantern: 'hội đèn lồng', waterpark: 'công viên nước', windmill: 'cánh đồng hoa', balloons: 'lễ hội khinh khí cầu',
  } },
  HEAL: { verb: 'đang được chăm sóc', scenes: {
    clinic: 'phòng khám', herbgarden: 'vườn thuốc', spring: 'suối nước nóng',
    pharmacy: 'hiệu thuốc', greenhouse: 'nhà kính', bath: 'phòng tắm', rainbowhill: 'đồi cầu vồng', nightroom: 'phòng nghỉ', sunroom: 'phòng đầy nắng',
  } },
};
const ACTIVITY_REGION = { x: 152, y: 88, w: 176, h: 176 };
const ACTIVITY_BACK = { x1: 140, y1: 270, x2: 340, y2: 308 };

/**
 * Full-screen reaction after FEED/PLAY/HEAL: the pet in a random place for that action, with a button
 * back to the main screen. The device also returns by itself after ACTIVITY_DISPLAY_MS (screen_url = main).
 * @param {object} child Child with `pet`; `slot` (0 left, 1 right) picks that child's animal set.
 * @param {string} action FEED | PLAY | HEAL
 * @param {number} expGained EXP earned by this interaction (shown as a badge when > 0)
 * @param {object} [options] `random` picks the scene (tests), `now` seeds the pet quote.
 */
export async function renderActivityScreen(child, slot, action, expGained,
  { random = Math.random, now = new Date() } = {}) {
  const activity = ACTIVITY_SCENES[action];
  const names = Object.keys(activity.scenes);
  const scene = names[Math.min(names.length - 1, Math.floor(random() * names.length))];
  const state = REACTION_STATES[action];
  const frames = await petSpriteFrames(slot, child.pet, state);
  const background = await sharp(join(serverDirectory, 'static', 'assets', 'activities',
    `${action.toLowerCase()}_${scene}.png`)).resize(width, height, { fit: 'fill' }).png().toBuffer();
  const title = `${child.name} ${activity.verb} ở ${activity.scenes[scene]}`;
  const backBox = { x: ACTIVITY_BACK.x1, y: ACTIVITY_BACK.y1,
    width: ACTIVITY_BACK.x2 - ACTIVITY_BACK.x1, height: ACTIVITY_BACK.y2 - ACTIVITY_BACK.y1 };
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <style>text{font-family:Arial,sans-serif}</style>
    <rect x="50" y="6" width="380" height="30" rx="12" fill="#3b2a1a" fill-opacity="0.78"/>
    ${centerText({ x: 50, y: 6, width: 380, height: 30 }, title, { fontSize: 16, color: '#ffffff', fontWeight: 'bold' })}
    <ellipse cx="240" cy="254" rx="52" ry="8" fill="#000" fill-opacity="0.22"/>
    <rect x="${backBox.x}" y="${backBox.y}" width="${backBox.width}" height="${backBox.height}" rx="12" fill="#f59e0b" stroke="#fff7e0" stroke-width="2"/>
    ${centerText(backBox, 'Trở về màn hình chính', { fontSize: 15, color: '#ffffff', fontWeight: 'bold' })}
    ${expGained > 0 ? `<rect x="396" y="44" width="76" height="22" rx="11" fill="#facc00" stroke="#5f4006" stroke-width="1.5"/>
    ${centerText({ x: 396, y: 44, width: 76, height: 22 }, `+${expGained} EXP`, { fontSize: 13, color: '#3b2a1a', fontWeight: 'bold' })}` : ''}
  </svg>`;
  const overlay = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${
    speechBubble(240, pickPetQuote(state, child.id, now))}</svg>`;
  const base = await sharp(background).composite([{ input: Buffer.from(svg) }]).png().toBuffer();
  const screens = [];
  for (const frame of frames) {
    screens.push(await composeScreen(base, [{ input: frame, left: 160, top: 96, width: 160, height: 160 }], overlay));
  }
  const image = await saveJpeg(await jpegWithin(JPEG_MAX_BYTES, quality => sharp(screens[0]).jpeg({ quality })));
  const animations = await buildAnimations(screens,
    [{ id: `PET_${child.id}`, region: ACTIVITY_REGION, frameCount: frames.length }]);
  return {
    image, animations, scene, screen_url: '/api/v1/screen/main', refresh_after_ms: ACTIVITY_DISPLAY_MS,
    hotspots: [{ id: 'BTN_BACK_HOME', ...ACTIVITY_BACK, api: '/api/v1/screen/main', method: 'GET' }],
  };
}

export async function renderTaskScreen(child, tasks, selectedDate) {
  console.log(tasks);
  const date = new Date(`${selectedDate}T00:00:00Z`);
  const day = new Intl.DateTimeFormat('vi-VN', {  weekday: 'short',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric' }).format(date);
  const background = await sharp(join(serverDirectory, 'static', 'assets', 'screens', 'tasks.jpg'))
  .resize(width, height, { fit: 'fill' }).jpeg().toBuffer();
  const entries = tasks.slice(0, 8).map((task, index) => {
    const column = index % 2;
    const row = Math.floor(index / 2);
    const x = 10 + column * 235;
    const y = 80 + row * 50;
    // ${task.completed ? `<path d="m${x + 12} ${y + 19} 4 4 7-8" fill="none" stroke="white" stroke-width="2"/>` : ''}
    // <rect x="${x + 9}" y="${y + 11}" width="16" height="16" rx="4" fill="${task.completed ? '#55ad75' : '#fff'}" stroke="#81a293"/>
      
    return `<rect x="${x}" y="${y}" width="225" height="38" rx="8" fill="${task.completed ? '#bcf8a0' : '#ffc89b'}" stroke="#5f4006be"/>
      
      <text x="${x + 33}" y="${y + 25}" class="task">${escapeXml(String(task.title).slice(0, 28))}</text>
      `;
  }).join('');
  const hotspots = [
    { id: 'BTN_PREV_DAY', x1: 72, y1: 16, x2: 129, y2: 50,
      api: `/api/v1/screen/tasks?child=${child.id}&date=prev&from=${selectedDate}`, method: 'GET' },
    { id: 'BTN_NEXT_DAY', x1: 349, y1: 16, x2: 406, y2: 50,
      api: `/api/v1/screen/tasks?child=${child.id}&date=next&from=${selectedDate}`, method: 'GET' },
    ...tasks.slice(0, 8).map((task, index) => {
      const column = index % 2;
      const row = Math.floor(index / 2);
      const x = 10 + column * 235;
      const y = 80 + row * 50;
      return { id: `TASK_${task.id}`, x1: x, y1: y, x2: x + 225, y2: y + 38, taskId: task.id,
        api: task.completed ? '/api/v1/action/uncomplete-task' : '/api/v1/action/complete-task', method: 'POST',
        body: { child: child.id, task_id: task.id, return_screen: 'tasks' } };
    }),
    { id: 'BTN_BACK_HOME', x1: 413, y1: 16, x2: 463, y2: 50,
      api: '/api/v1/screen/main', method: 'GET' },
  ];

  const isToday = selectedDate === new Date().toISOString().slice(0, 10);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 480 320">
    <style>
      text{font-family:Arial,sans-serif;fill:#283444}
      .title{font-size:15px;font-weight:bold;fill: #fff;}
      .title-today{font-size:15px;font-weight:bold;fill: #D5B301;}
      .small{font-size:11px}
      .task{font-size:16px;font-weight:bold}
      .reward{font-size:10px;fill:#54816c}
      </style>
    
    <image width="480" height="320" href="data:image/jpeg;base64,${background.toString('base64')}"/>

    <text x="42" y="31" text-anchor="middle" class="title">${escapeXml(child.name)}</text>
    <text x="240" y="33" text-anchor="middle" class="${isToday ? 'title-today' : 'title'}">${escapeXml(day)}</text>
    ${entries || '<text x="240" y="160" text-anchor="middle" class="small">Ngày này chưa có công việc</text>'}

  </svg>`;
  return { image: await writeJpeg(svg), hotspots,
    screen_url: `/api/v1/screen/tasks?child=${child.id}&date=${selectedDate}` };
}

/** Encode at the normal quality, stepping down until the JPEG is at most `maxBytes`. */
async function jpegWithin(maxBytes, encode) {
  let buffer;
  for (const quality of FALLBACK_QUALITIES) {
    buffer = await encode(quality).toBuffer();
    if (buffer.length <= maxBytes) break;
  }
  return buffer;
}

/** Composite sprites (scaled with nearest neighbour) and an SVG overlay onto a base image. */
async function composeScreen(base, sprites, overlaySvg) {
  const composites = await Promise.all(sprites.map(async sprite => ({
    input: sprite.width && sprite.height
      ? await sharp(await readFile(sprite.input))
        .resize(sprite.width, sprite.height, { kernel: 'nearest' }).png().toBuffer()
      : await readFile(sprite.input),
    left: sprite.left, top: sprite.top,
  })));
  if (overlaySvg) composites.push({ input: Buffer.from(overlaySvg), left: 0, top: 0 });
  return sharp(base).composite(composites).png({ compressionLevel: 0 }).toBuffer();
}

async function writeJpeg(svg) {
  return saveJpeg(await sharp(Buffer.from(svg)).resize(width, height).jpeg({ quality: JPEG_QUALITY }).toBuffer());
}

/** Store a JPEG under a content-hash name, so identical content reuses the same URL. */
async function saveJpeg(buffer) {
  await mkdir(renderDirectory, { recursive: true });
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
