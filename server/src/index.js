import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Store } from './store.js';
import { createApp } from './app.js';
import { nextMidnight } from './time.js';

const filename = resolve(process.env.DATABASE_PATH || './data/bonba.sqlite');
mkdirSync(dirname(filename), { recursive: true });
const store = new Store(filename);
const app = createApp({
  store, parentPassword: process.env.PARENT_PASSWORD,
  deviceApiKey: process.env.DEVICE_API_KEY,
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  publicBaseUrl: process.env.PUBLIC_BASE_URL || '',
});
store.maintain();
const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT không hợp lệ.');
const server = app.listen(port, process.env.HOST || '0.0.0.0', () => {
  console.log(`Bonba server listening on port ${port}; timezone Asia/Ho_Chi_Minh`);
});
server.on('error', error => {
  console.error('HTTP server failed:', error);
  clearTimeout(timer);
  store.close();
  process.exitCode = 1;
});

let timer;
function schedule() {
  const delay = Math.max(1, Math.min(60000, nextMidnight().getTime() - Date.now()));
  timer = setTimeout(() => {
    try {
      store.maintain();
    } catch (error) {
      console.error('Daily generation / weekly settlement failed; retrying next tick:', error);
    }
    schedule();
  }, delay);
}
schedule();

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    clearTimeout(timer);
    server.close(() => store.close());
  });
}
