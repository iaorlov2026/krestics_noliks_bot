'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');
const { WebSocketServer } = require('ws');

const { createAuthenticator } = require('./src/auth');
const { createRoomManager } = require('./src/rooms');
const { createBot } = require('./src/bot');

function loadEnvFile() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const rawLine of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadEnvFile();

const config = {
  botToken: (process.env.BOT_TOKEN || '').trim(),
  webappUrl: (process.env.WEBAPP_URL || '').trim(),
  port: Number(process.env.PORT) || 3000,
  host: process.env.HOST || '0.0.0.0',
  maxAgeSec: Number(process.env.INIT_DATA_MAX_AGE) || 86400,
};

const auth = createAuthenticator({
  botToken: config.botToken,
  maxAgeSec: config.maxAgeSec,
});
const rooms = createRoomManager();
const bot = createBot(config);
/** @type {Map<string, object>} userId -> текущий WebSocket (нужен, чтобы привязать сокет после входа в комнату через HTTP) */
const userSockets = new Map();

const app = express();
app.use(express.json({ limit: '16kb' }));

function asyncRoute(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
}

app.get('/api/health', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, mode: auth.devMode ? 'dev' : 'telegram', rooms: rooms.roomCount() });
});

// API-ответы (состояние комнаты, список комнат) не должны кэшироваться прокси/браузером.
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

function requireAuth(req, res, next) {
  const result = auth.authenticate(req);
  if (!result) {
    return res.status(401).json({ error: 'Требуется авторизация через Telegram', code: 'UNAUTHORIZED' });
  }
  req.user = result.user;
  next();
}

/** Привязывает уже подключённый WebSocket пользователя к только что созданной/входной комнате. */
function attachCurrentSocket(user) {
  const ws = userSockets.get(user.id);
  if (ws) rooms.attachSocket(user, ws);
}

app.use('/api', requireAuth);

app.get('/api/me', (req, res) => {
  res.json({ user: req.user, devMode: auth.devMode });
});

app.get('/api/rooms', (req, res) => {
  res.json({ rooms: rooms.searchRooms(req.query.q) });
});

app.post('/api/rooms', asyncRoute((req, res) => {
  const room = rooms.createRoom(req.user, req.body || {});
  attachCurrentSocket(req.user);
  res.status(201).json({ room });
}));

app.post('/api/rooms/join', asyncRoute((req, res) => {
  const room = rooms.joinRoom(req.user, req.body || {});
  attachCurrentSocket(req.user);
  res.json({ room });
}));

app.post('/api/rooms/leave', (req, res) => {
  rooms.leaveRoom(req.user.id);
  res.json({ ok: true });
});

/*
 * HTTP-эндпоинты синхронизации. Основной канал — WebSocket, но если хостинг
 * режет/теряет WebSocket-соединения, клиент опрашивает состояние комнаты и
 * отправляет ходы через эти маршруты, поэтому партия всё равно синхронизируется.
 */
app.get('/api/roomState', (req, res) => {
  const room = rooms.getRoomByUser(req.user.id);
  res.json({ room: room ? rooms.publicState(room, req.user.id) : null });
});

app.post('/api/move', (req, res) => {
  const room = rooms.makeMove(req.user.id, req.body || {});
  res.json({ room });
});

app.post('/api/rematch', (req, res) => {
  const room = rooms.requestRematch(req.user.id);
  res.json({ room });
});

app.get('/game.js', (req, res) => {
  res.type('application/javascript').sendFile(path.join(__dirname, 'src', 'game.js'));
});
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders(res, filePath) {
    // Telegram WebView aggressively caches static files; always revalidate so
    // updates to app.js / styles.css reach users without reinstalling the app.
    if (/\.(?:html|js|css)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    }
  },
}));

app.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status >= 500) console.error('[server]', err);
  res.status(status).json({
    error: status >= 500 ? 'Внутренняя ошибка сервера' : err.message,
    code: err.code || 'INTERNAL_ERROR',
  });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  let user = null;
  const authTimeout = setTimeout(() => {
    if (!user) ws.close(4001, 'Auth required');
  }, 8000);

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'auth') {
      if (user) return;
      const result = auth.authenticateSocket(msg);
      if (!result) {
        clearTimeout(authTimeout);
        ws.close(4001, 'Invalid Telegram initData');
        return;
      }
      clearTimeout(authTimeout);
      user = result.user;
      userSockets.set(user.id, ws);
      const room = rooms.attachSocket(user, ws);
      ws.send(JSON.stringify({ type: 'auth_ok', user, room }));
      return;
    }

    if (!user) {
      clearTimeout(authTimeout);
      ws.close(4001, 'Auth required');
      return;
    }

    try {
      switch (msg.type) {
        case 'move':
          rooms.makeMove(user.id, msg.action ? msg : { index: msg.index });
          break;
        case 'attack':
          rooms.makeMove(user.id, { action: 'attack', from: msg.from, to: msg.to });
          break;
        case 'endTurn':
          rooms.makeMove(user.id, { action: 'endTurn' });
          break;
        case 'rematch':
          rooms.requestRematch(user.id);
          break;
        case 'leave':
          rooms.leaveRoom(user.id);
          rooms.send(ws, { type: 'room_state', room: null });
          break;
        case 'ping':
          rooms.send(ws, { type: 'pong' });
          break;
        default:
          break;
      }
    } catch (err) {
      rooms.send(ws, {
        type: 'error',
        message: err.message || 'Ошибка',
        code: err.code || 'ERROR',
      });
    }
  });

  ws.on('close', () => {
    clearTimeout(authTimeout);
    if (user) {
      if (userSockets.get(user.id) === ws) userSockets.delete(user.id);
      rooms.detachSocket(user.id, ws);
    }
  });

  ws.on('error', () => {
    // закрытие обработается в close
  });
});

server.listen(config.port, config.host, () => {
  console.log(`[server] Крестики-нолики: http://${config.host}:${config.port}`);
  console.log(`[server] Режим авторизации: ${auth.devMode ? 'DEV (без BOT_TOKEN)' : 'Telegram initData'}`);
  bot.start();
});

function shutdown() {
  bot.stop();
  wss.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
