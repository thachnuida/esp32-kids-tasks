const $ = selector => document.querySelector(selector);
const canvas = $('#screen');
const context = canvas.getContext('2d');
let apiKey = '';
let currentScreen;
let currentImage;
let busy = false;
let optimisticHotspot;
const logLines = [];
// Same refresh policy as the firmware (esp32/src/main.cpp).
const DEFAULT_REFRESH_MS = 5 * 60 * 1000;
const MIN_SERVER_REFRESH_MS = 3000;
const RETRY_AFTER_ERROR_MS = 10000;
let refreshTimer;
let refreshIntervalMs = DEFAULT_REFRESH_MS;
let lastFetchAt = 0;

function log(message) {
  logLines.push(`${new Date().toLocaleTimeString('vi-VN')} ${message}`);
  if (logLines.length > 150) logLines.shift();
  $('#log').textContent = logLines.join('\n');
  $('#log').scrollTop = $('#log').scrollHeight;
}

function status(message, error = false) {
  $('#status').textContent = message;
  $('#status').dataset.error = String(error);
}

function updateControls() {
  $('#connect').disabled = busy || Boolean(apiKey);
  $('#api-key').disabled = busy || Boolean(apiKey);
  $('#disconnect').disabled = busy || !apiKey;
  $('#home').disabled = busy || !apiKey;
  $('#refresh').disabled = busy || !apiKey;
  canvas.setAttribute('aria-busy', String(busy));
}

function draw() {
  context.fillStyle = '#172c3c';
  context.fillRect(0, 0, canvas.width, canvas.height);
  if (!currentImage) {
    context.fillStyle = '#d4e5ef';
    context.font = '16px sans-serif';
    context.textAlign = 'center';
    context.fillText('ESP32 · Chưa kết nối', 240, 160);
    return;
  }
  context.drawImage(currentImage, 0, 0, 480, 320);
  if (optimisticHotspot) {
    context.fillStyle = '#55ad75';
    context.fillRect(optimisticHotspot.x1 + 9, optimisticHotspot.y1 + 11, 16, 16);
  }
  if (!$('#show-hotspots').checked) return;
  for (const hotspot of currentScreen.hotspots) {
    context.strokeStyle = '#f900df';
    context.lineWidth = 1;
    context.strokeRect(hotspot.x1, hotspot.y1, hotspot.x2 - hotspot.x1, hotspot.y2 - hotspot.y1);
  }
}

async function request(path, method = 'GET', body) {
  validateRequest(path, method, body);
  const started = performance.now();
  log(`[API] ${method} ${path}${body ? ` ${JSON.stringify(body)}` : ''}`);
  const response = await fetch(path, {
    method,
    credentials: 'omit',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(20000),
  });
  log(`[API] HTTP ${response.status} · ${Math.round(performance.now() - started)} ms`);
  const result = await response.json();
  $('#response').textContent = JSON.stringify(result, null, 2);
  if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
  return result;
}

function validateRequest(path, method, body) {
  if (typeof path !== 'string' || !path.startsWith('/api/v1/')
    || /[\\\s#]/.test(path) || path.includes('..')
    || !['GET', 'POST'].includes(method)
    || (method === 'GET' && body !== undefined)
    || (method === 'POST' && (!body || typeof body !== 'object' || Array.isArray(body)))) {
    throw new Error('API path, method hoặc body không hợp lệ.');
  }
}

function currentPath() {
  return currentScreen?.screen_url ?? '/api/v1/screen/main';
}

function scheduleRefresh(delay) {
  clearTimeout(refreshTimer);
  refreshTimer = undefined;
  if (!apiKey || !currentScreen) return;
  refreshTimer = setTimeout(autoRefresh, Math.max(0, delay));
}

function autoRefresh() {
  refreshTimer = undefined;
  if (!apiKey || !currentScreen) return;
  // The device only refreshes when no request is pending; check again shortly.
  if (busy) { scheduleRefresh(500); return; }
  log('[Screen] Auto refresh');
  run(() => loadScreen(currentPath(), 'GET', undefined, { skipUnchanged: true }));
}

function applyRefreshInterval(screen) {
  const requested = Number(screen.refresh_after_ms);
  refreshIntervalMs = Number.isFinite(requested) && requested > 0
    ? Math.min(DEFAULT_REFRESH_MS, Math.max(MIN_SERVER_REFRESH_MS, requested))
    : DEFAULT_REFRESH_MS;
  lastFetchAt = Date.now();
  if (requested > 0) log(`[Screen] Next refresh in ${refreshIntervalMs} ms (server request)`);
  scheduleRefresh(refreshIntervalMs);
}

async function loadScreen(path, method = 'GET', body, { skipUnchanged = false } = {}) {
  const screen = await request(path, method, body);
  if (typeof screen.screen_type !== 'string'
    || !Array.isArray(screen.hotspots)
    || typeof screen.image_url !== 'string') {
    throw new Error('JSON màn hình thiếu screen_type, image_url hoặc hotspots.');
  }
  validateRequest(screen.screen_url, 'GET');
  if (screen.hotspots.length > 12) throw new Error('Màn hình có quá 12 hotspots.');
  for (const hotspot of screen.hotspots) {
    if (![hotspot.x1, hotspot.y1, hotspot.x2, hotspot.y2].every(Number.isFinite)
      || hotspot.x1 < 0 || hotspot.y1 < 0 || hotspot.x2 > 480 || hotspot.y2 > 320
      || hotspot.x2 <= hotspot.x1 || hotspot.y2 <= hotspot.y1) {
      throw new Error('Tọa độ hotspot không hợp lệ.');
    }
    validateRequest(hotspot.api, hotspot.method, hotspot.body);
  }
  if (skipUnchanged && currentScreen && currentImage && screen.image_url === currentScreen.image_url) {
    // Image names are content hashes: same URL means the same picture, so keep it.
    currentScreen = screen;
    draw();
    applyRefreshInterval(screen);
    log('[Screen] Refresh: image unchanged, skipped download/redraw');
    status(`Sẵn sàng · ${screen.screen_type}${screen.date ? ` · ${screen.date}` : ''}`);
    return;
  }
  const imageUrl = new URL(screen.image_url, location.href);
  // Render files belong to this server, even when PUBLIC_BASE_URL uses its LAN address.
  // if (!/^\/static\/renders\/screen_[a-f0-9]+\.jpg$/.test(imageUrl.pathname)) {
  //   throw new Error('URL ảnh không thuộc thư mục render.');
  // }
  const image = new Image();
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      image.src = '';
      reject(new Error('Hết thời gian tải JPEG (15 giây).'));
    }, 15000);
    image.onload = () => { clearTimeout(timer); resolve(); };
    image.onerror = () => { clearTimeout(timer); reject(new Error('Không tải được JPEG.')); };
    image.src = imageUrl.pathname;
  });
  if (image.naturalWidth !== 480 || image.naturalHeight !== 320) {
    throw new Error(`JPEG sai kích thước: ${image.naturalWidth}×${image.naturalHeight}.`);
  }
  currentScreen = screen;
  currentImage = image;
  optimisticHotspot = undefined;
  draw();
  applyRefreshInterval(screen);
  log(`[Screen] ${screen.screen_type} · ${screen.hotspots.length} hotspots · 480×320`);
  status(`Sẵn sàng · ${screen.screen_type}${screen.date ? ` · ${screen.date}` : ''}`);
}

async function run(operation) {
  if (busy) { log('[Touch] Ignored: request pending'); return; }
  busy = true;
  updateControls();
  status('Đang chờ API / JPEG…');
  try {
    await operation();
  } catch (error) {
    optimisticHotspot = undefined;
    draw();
    status(error.message, true);
    log(`[Error] ${error.message}`);
    // Like the device: keep the normal schedule, but wait at least 10 s after a failure.
    scheduleRefresh(Math.max(lastFetchAt + refreshIntervalMs - Date.now(), RETRY_AFTER_ERROR_MS));
  } finally {
    busy = false;
    updateControls();
  }
}

async function interact(hotspot) {
  if (hotspot.taskId) {
    optimisticHotspot = hotspot;
    draw();
  }
  await loadScreen(hotspot.api, hotspot.method, hotspot.body);
}

canvas.addEventListener('pointerdown', event => {
  event.preventDefault();
  const bounds = canvas.getBoundingClientRect();
  const x = Math.min(479, Math.max(0, Math.floor((event.clientX - bounds.left) * 480 / bounds.width)));
  const y = Math.min(319, Math.max(0, Math.floor((event.clientY - bounds.top) * 320 / bounds.height)));
  $('#coordinates').textContent = `Touch: X=${x}, Y=${y}`;
  log(`[Touch] DOWN mapped=(${x},${y}) pending=${Number(busy)}`);
  if (busy) { log('[Touch] Ignored: request pending'); return; }
  if (!apiKey || !currentScreen) { log('[Touch] Ignored: chưa tải màn hình'); return; }
  const hotspot = currentScreen.hotspots.find(item =>
    x >= item.x1 && x <= item.x2 && y >= item.y1 && y <= item.y2);
  if (!hotspot) { log('[Touch] MISS'); return; }
  log(`[Touch] HIT id=${hotspot.id} method=${hotspot.method} api=${hotspot.api} taskId=${hotspot.taskId ?? 0}`);
  run(() => interact(hotspot));
});

$('#connect-form').addEventListener('submit', event => {
  event.preventDefault();
  if (busy) return;
  apiKey = $('#api-key').value.trim();
  $('#api-key').value = '';
  run(async () => {
    try { await loadScreen('/api/v1/screen/main'); }
    catch (error) { apiKey = ''; throw error; }
  });
});
$('#disconnect').addEventListener('click', () => {
  apiKey = '';
  clearTimeout(refreshTimer);
  refreshTimer = undefined;
  currentScreen = undefined;
  currentImage = undefined;
  optimisticHotspot = undefined;
  $('#response').textContent = 'Chưa có dữ liệu.';
  draw();
  updateControls();
  status('Đã ngắt kết nối và xóa API key khỏi bộ nhớ.');
  log('[Device] Disconnected');
});
$('#home').addEventListener('click', () => run(() => loadScreen('/api/v1/screen/main')));
$('#refresh').addEventListener('click', () => run(() => loadScreen(currentPath())));
$('#show-hotspots').addEventListener('change', draw);
$('#clear-log').addEventListener('click', () => { logLines.length = 0; $('#log').textContent = ''; });
draw();
