'use strict';

// Собирает статическую часть Mini App в dist/ для деплоя на Telegram Serverless.
// Локальный сервер (server.js) по-прежнему раздаёт public/ и src/game.js напрямую.

const fs = require('fs');
const path = require('path');

const root = __dirname;
const dist = path.join(root, 'dist');

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

for (const file of ['index.html', 'styles.css', 'app.js']) {
  fs.copyFileSync(path.join(root, 'public', file), path.join(dist, file));
}
fs.copyFileSync(path.join(root, 'src', 'game.js'), path.join(dist, 'game.js'));

console.log('[build] Статика собрана в dist/ (index.html, styles.css, app.js, game.js)');
