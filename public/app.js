(function () {
  'use strict';

  const G = window.TicTacToe;
  const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
  const $ = (id) => document.getElementById(id);

  const state = {
    mode: 'dev',
    user: null,
    devId: 'dev1',
    devName: 'Игрок',
    theme: 'auto',
    screen: 'menu',
    ws: null,
    authed: false,
    authFailed: false,
    reconnectDelay: 600,
    reconnectTimer: null,
    pollTimer: null,
    room: null,
    onlineTab: 'create',
    selectedRoom: null,
    createSymbol: 'X',
    solo: {
      board: G.createBoard(),
      human: 'X',
      difficulty: 'medium',
      last: -1,
      thinking: false,
      over: false,
      result: null,
      scores: { win: 0, draw: 0, loss: 0 },
    },
    aiTimer: null,
  };

  /* ---------- Утилиты ---------- */

  function escapeHTML(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toast(message) {
    if (tg && typeof tg.showToast === 'function') {
      tg.showToast(message);
      return;
    }
    const el = $('toast');
    el.textContent = message;
    el.classList.remove('hidden');
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.add('hidden'), 2800);
  }

  function haptic(type, style) {
    try {
      if (tg && tg.HapticFeedback) {
        if (type === 'notification') tg.HapticFeedback.notificationOccurred(style);
        else tg.HapticFeedback.impactOccurred(style || 'light');
      }
    } catch { /* игнорируем */ }
  }

  function setConnectionLabel(text) {
    $('connection-label').textContent = text;
  }

  function setUser(user) {
    state.user = user;
    const full = `${user.first_name || 'Игрок'}${user.last_name ? ' ' + user.last_name : ''}`;
    $('user-name').textContent = full;
    $('user-avatar').textContent = (user.first_name || 'И')[0].toUpperCase();
  }

  const THEME_MAP = {
    bg_color: '--bg',
    text_color: '--text',
    hint_color: '--hint',
    secondary_bg_color: '--secondary-bg',
    button_color: '--button',
    button_text_color: '--button-text',
    link_color: '--link',
    header_bg_color: '--header-bg',
  };

  function loadTheme() {
    try {
      const saved = localStorage.getItem('ttt-theme');
      if (saved === 'light' || saved === 'dark') return saved;
    } catch { /* хранилище недоступно */ }
    return 'auto';
  }

  function isDarkTheme() {
    if (state.theme === 'dark') return true;
    if (state.theme === 'light') return false;
    return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }

  function applyTheme() {
    const rootEl = document.documentElement;
    const root = rootEl.style;
    const p = (tg && tg.themeParams) || {};

    if (state.theme === 'auto') {
      rootEl.removeAttribute('data-theme');
      for (const [key, cssVar] of Object.entries(THEME_MAP)) {
        if (p[key]) root.setProperty(cssVar, p[key]);
        else root.removeProperty(cssVar);
      }
    } else {
      rootEl.setAttribute('data-theme', state.theme);
      for (const cssVar of Object.values(THEME_MAP)) root.removeProperty(cssVar);
    }

    const bg = state.theme === 'dark' ? '#17212b' : (state.theme === 'light' ? '#ffffff' : (p.bg_color || (isDarkTheme() ? '#17212b' : '#ffffff')));
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', bg);
    $('btn-theme').textContent = isDarkTheme() ? '☀️' : '🌙';
    $('btn-theme').title = isDarkTheme() ? 'Включить светлую тему' : 'Включить тёмную тему';
  }

  function toggleTheme() {
    state.theme = isDarkTheme() ? 'light' : 'dark';
    try { localStorage.setItem('ttt-theme', state.theme); } catch { /* игнорируем */ }
    applyTheme();
    haptic('impact', 'light');
  }

  function initTelegram() {
    applyTheme();
    if (!tg) return;
    tg.ready();
    tg.expand();
    applyTheme();
    tg.onEvent('themeChanged', applyTheme);
    if (tg.BackButton) {
      tg.BackButton.onClick(() => {
        if (state.screen !== 'menu') showScreen('menu');
      });
    }
  }

  const SERVERLESS_ROUTES = {
    'GET /api/me': 'me',
    'GET /api/rooms': 'listRooms',
    'POST /api/rooms': 'createRoom',
    'POST /api/rooms/join': 'joinRoom',
    'POST /api/rooms/leave': 'leaveRoom',
    'GET /api/roomState': 'roomState',
    'POST /api/move': 'makeMove',
    'POST /api/rematch': 'rematch',
  };

  function serverlessCall(name, input) {
    return new Promise((resolve, reject) => {
      if (!tg || !tg.Serverless || typeof tg.Serverless.call !== 'function') {
        reject(new Error('Серверная часть недоступна'));
        return;
      }
      tg.Serverless.call(name, input || {}, (err, result) => {
        if (err) reject(new Error(err.message || `Ошибка сервера (${err.status || ''})`));
        else resolve(result);
      });
    });
  }

  async function api(url, options) {
    const opts = options || {};

    // В Telegram Serverless нет Express и WebSocket: запросы идут через
    // Telegram.WebApp.Serverless.call, а initData проверяется самой платформой.
    if (state.mode === 'serverless') {
      const path = url.split('?')[0];
      const name = SERVERLESS_ROUTES[(opts.method || 'GET') + ' ' + path];
      if (!name) throw new Error('Неизвестный запрос: ' + path);
      let input = {};
      if (opts.body) {
        try { input = JSON.parse(opts.body); } catch { input = {}; }
      } else if (url.includes('?')) {
        const q = new URLSearchParams(url.slice(url.indexOf('?') + 1)).get('q');
        if (q) input.q = q;
      }
      return serverlessCall(name, input);
    }

    const headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    if (state.mode === 'dev') {
      headers['X-Dev-User-Id'] = state.devId;
      headers['X-Dev-User-Name'] = encodeURIComponent(state.devName);
    } else if (tg && tg.initData) {
      headers['X-Telegram-Init-Data'] = tg.initData;
    }
    const res = await fetch(url, Object.assign({}, opts, { headers }));
    let data = {};
    try { data = await res.json(); } catch { /* пустой ответ */ }
    if (!res.ok) throw new Error(data.error || `Ошибка сервера (${res.status})`);
    return data;
  }

  /* ---------- Игровое поле ---------- */

  function markSVG(symbol) {
    if (symbol === 'X') {
      return '<svg class="mark mark-x" viewBox="0 0 100 100" aria-hidden="true">' +
        '<line x1="23" y1="23" x2="77" y2="77"/><line x1="77" y1="23" x2="23" y2="77"/></svg>';
    }
    return '<svg class="mark mark-o" viewBox="0 0 100 100" aria-hidden="true">' +
      '<circle cx="50" cy="50" r="28"/></svg>';
  }

  function drawWinLine(boardEl, svgEl, line) {
    if (!line || line.length !== 3) {
      svgEl.classList.add('hidden');
      return;
    }
    const rect = boardEl.getBoundingClientRect();
    if (!rect.width || !rect.height) {
      svgEl.classList.add('hidden');
      return;
    }
    const centers = line.map((i) => {
      const cell = boardEl.children[i];
      const c = cell.getBoundingClientRect();
      return { x: c.left - rect.left + c.width / 2, y: c.top - rect.top + c.height / 2 };
    });
    svgEl.setAttribute('viewBox', `0 0 ${rect.width} ${rect.height}`);
    const lineEl = svgEl.querySelector('line');
    lineEl.setAttribute('x1', String(centers[0].x));
    lineEl.setAttribute('y1', String(centers[0].y));
    lineEl.setAttribute('x2', String(centers[2].x));
    lineEl.setAttribute('y2', String(centers[2].y));
    svgEl.classList.remove('hidden');
    lineEl.style.animation = 'none';
    void lineEl.getBoundingClientRect();
    lineEl.style.animation = '';
  }

  function renderBoard(boardEl, svgEl, board, winLine, lastIndex, interactive, onCell) {
    boardEl.innerHTML = '';
    for (let i = 0; i < 9; i++) {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'cell' + (board[i] ? ' ' + board[i].toLowerCase() : '') + (i === lastIndex ? ' last' : '');
      cell.dataset.index = String(i);
      cell.setAttribute('role', 'gridcell');
      if (board[i]) cell.innerHTML = markSVG(board[i]);
      cell.disabled = !interactive || Boolean(board[i]);
      cell.addEventListener('click', () => onCell(i));
      boardEl.appendChild(cell);
    }
    requestAnimationFrame(() => drawWinLine(boardEl, svgEl, winLine));
  }

  /* ---------- Навигация ---------- */

  function updateResumeButton() {
    const btn = $('btn-back-to-room');
    if (state.room) {
      btn.classList.remove('hidden');
      $('resume-room-name').textContent = state.room.name;
    } else {
      btn.classList.add('hidden');
    }
  }

  function showScreen(name) {
    state.screen = name;
    for (const el of document.querySelectorAll('.screen')) {
      el.classList.toggle('hidden', el.id !== `screen-${name}`);
    }
    $('btn-home').classList.toggle('hidden', name === 'menu');
    if (tg && tg.BackButton) {
      if (name === 'menu') tg.BackButton.hide();
      else tg.BackButton.show();
    }
    if (name === 'menu') updateResumeButton();
    if (name === 'solo') renderSolo();
    if (name === 'room' && state.room) renderRoom(state.room);
    if (name === 'online' && state.onlineTab === 'join') loadRooms($('search-query').value);
  }

  /* ---------- Игра с компьютером ---------- */

  function soloTurn() {
    const b = state.solo.board;
    const x = b.filter((v) => v === 'X').length;
    const o = b.filter((v) => v === 'O').length;
    return x === o ? 'X' : 'O';
  }

  function setSoloStatus(text, cls) {
    const el = $('solo-status');
    el.textContent = text;
    el.className = 'status-bar' + (cls ? ' ' + cls : '');
  }

  function renderSoloStatus() {
    const s = state.solo;
    if (s.result) {
      if (s.result.winner === 'draw') setSoloStatus('Ничья', 'draw');
      else if (s.result.winner === s.human) setSoloStatus('Вы победили! 🎉', 'win');
      else setSoloStatus('Победил компьютер', 'lose');
    } else if (s.thinking) {
      setSoloStatus('Компьютер думает…');
    } else {
      setSoloStatus('Ваш ход');
    }
  }

  function renderSolo() {
    const s = state.solo;
    $('score-win').textContent = String(s.scores.win);
    $('score-draw').textContent = String(s.scores.draw);
    $('score-loss').textContent = String(s.scores.loss);
    renderSoloStatus();
    renderBoard(
      $('solo-board'),
      $('solo-win-line'),
      s.board,
      s.result ? s.result.line : null,
      s.last,
      !s.over && !s.thinking && soloTurn() === s.human,
      onSoloCell
    );
  }

  function finishSoloOrContinue() {
    const s = state.solo;
    const result = G.getResult(s.board);
    if (result) {
      s.over = true;
      s.result = result;
      s.thinking = false;
      if (result.winner === 'draw') s.scores.draw++;
      else if (result.winner === s.human) s.scores.win++;
      else s.scores.loss++;
      haptic('notification', result.winner === s.human ? 'success' : (result.winner === 'draw' ? 'warning' : 'error'));
      renderSolo();
      return;
    }
    if (soloTurn() === s.human) {
      s.thinking = false;
      renderSolo();
    } else {
      s.thinking = true;
      renderSolo();
      clearTimeout(state.aiTimer);
      state.aiTimer = setTimeout(aiSoloMove, 340);
    }
  }

  function onSoloCell(index) {
    const s = state.solo;
    if (s.over || s.thinking || s.board[index] || soloTurn() !== s.human) return;
    s.board = G.applyMove(s.board, index, s.human);
    s.last = index;
    haptic('impact', 'light');
    finishSoloOrContinue();
  }

  function aiSoloMove() {
    const s = state.solo;
    s.thinking = false;
    if (s.over) return;
    const ai = G.other(s.human);
    const index = G.chooseAIMove(s.board, ai, s.difficulty);
    if (index < 0) return;
    s.board = G.applyMove(s.board, index, ai);
    s.last = index;
    haptic('impact', 'light');
    finishSoloOrContinue();
  }

  function startSolo() {
    const s = state.solo;
    clearTimeout(state.aiTimer);
    s.board = G.createBoard();
    s.last = -1;
    s.over = false;
    s.result = null;
    s.thinking = s.human === 'O';
    renderSolo();
    if (s.thinking) {
      state.aiTimer = setTimeout(aiSoloMove, 380);
    }
  }

  /* ---------- Онлайн-лобби ---------- */

  function setOnlineTab(tab) {
    state.onlineTab = tab;
    document.querySelectorAll('#online-tabs .tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });
    $('panel-create').classList.toggle('hidden', tab !== 'create');
    $('panel-join').classList.toggle('hidden', tab !== 'join');
    if (tab === 'join') {
      loadRooms($('search-query').value);
      $('join-box').classList.add('hidden');
      state.selectedRoom = null;
    }
  }

  function statusBadge(status) {
    if (status === 'waiting') return { text: 'Ждёт игрока', cls: 'waiting' };
    if (status === 'playing') return { text: 'Игра идёт', cls: 'playing' };
    return { text: 'Завершена', cls: 'finished' };
  }

  function selectRoom(room) {
    state.selectedRoom = room;
    $('selected-room-name').textContent = room.name;
    $('join-box').classList.remove('hidden');
    $('join-password').value = '';
    document.querySelectorAll('.room-item').forEach((el) => {
      el.classList.toggle('selected', el.dataset.roomId === room.id);
    });
    setTimeout(() => $('join-password').focus(), 50);
  }

  function renderRooms(list) {
    const container = $('rooms-list');
    container.innerHTML = '';
    if (!list.length) {
      container.innerHTML = '<div class="empty-list">Комнаты не найдены. Проверьте название или создайте свою комнату.</div>';
      return;
    }
    for (const room of list) {
      const badge = statusBadge(room.status);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'room-item' + (state.selectedRoom && state.selectedRoom.id === room.id ? ' selected' : '');
      btn.dataset.roomId = room.id;
      btn.innerHTML =
        '<div><div class="room-item-name">' + escapeHTML(room.name) + '</div>' +
        '<div class="room-item-meta">Игроков: ' + room.playersCount + ' из 2</div></div>' +
        '<span class="badge ' + badge.cls + '">' + badge.text + '</span>';
      btn.addEventListener('click', () => selectRoom(room));
      container.appendChild(btn);
    }
  }

  async function loadRooms(query) {
    try {
      const data = await api('/api/rooms?q=' + encodeURIComponent(query || ''));
      renderRooms(data.rooms);
      return data.rooms;
    } catch (err) {
      toast(err.message);
      return [];
    }
  }

  async function createRoom() {
    const name = $('create-name').value.trim();
    const password = $('create-password').value;
    if (name.length < 2) return toast('Название комнаты должно быть не короче 2 символов');
    if (password.length < 4) return toast('Пароль должен быть не короче 4 символов');
    try {
      const data = await api('/api/rooms', {
        method: 'POST',
        body: JSON.stringify({ name, password, symbol: state.createSymbol }),
      });
      $('create-password').value = '';
      enterRoom(data.room);
      haptic('notification', 'success');
      toast('Комната создана! Передайте другу название и пароль');
    } catch (err) {
      haptic('notification', 'error');
      toast(err.message);
    }
  }

  async function joinRoom() {
    if (!state.selectedRoom) return toast('Сначала выберите комнату из списка');
    const password = $('join-password').value;
    if (!password) return toast('Введите пароль комнаты');
    try {
      const data = await api('/api/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ name: state.selectedRoom.name, password }),
      });
      $('join-password').value = '';
      enterRoom(data.room);
      haptic('notification', 'success');
      const onlyYou = data.room.players.length === 1 && data.room.you;
      toast(onlyYou
        ? 'Это ваша комната: для теста откройте вторую вкладку с другим ID игрока'
        : 'Вы вошли в комнату');
    } catch (err) {
      haptic('notification', 'error');
      toast(err.message);
    }
  }

  /* ---------- Экран комнаты ---------- */

  function playerCard(room, symbol) {
    const player = room.players.find((p) => p.symbol === symbol);
    const active = room.status === 'playing' && room.turn === symbol;
    if (!player) {
      return '<div class="player-card"><div class="player-top"><span class="player-symbol ' + symbol + '">' +
        symbol + '</span></div><div class="player-name">Ожидание соперника…</div></div>';
    }
    const dot = '<span class="player-dot' + (player.connected ? '' : ' offline') + '"></span>';
    const tag = player.you ? 'вы' : (player.connected ? '' : 'не в сети');
    const name = `${player.name}${player.username ? ' (@' + player.username + ')' : ''}`;
    return '<div class="player-card' + (active ? ' active' : '') + '">' +
      '<div class="player-top"><span class="player-symbol ' + symbol + '">' + symbol + '</span>' +
      '<span class="player-tag">' + dot + escapeHTML(tag) + '</span></div>' +
      '<div class="player-name">' + escapeHTML(name) + '</div></div>';
  }

  function roomStatusText(room) {
    if (room.status === 'waiting') {
      return { text: 'Ждём соперника…', cls: '' };
    }
    if (room.status === 'finished') {
      const opponentVoted = room.rematchVotes.some((id) => room.you && id !== room.you.id);
      let text;
      let cls;
      if (room.winner === 'draw') {
        text = 'Ничья';
        cls = 'draw';
      } else if (room.you && room.winner === room.you.symbol) {
        text = 'Вы победили! 🎉';
        cls = 'win';
      } else {
        text = 'Победил соперник';
        cls = 'lose';
      }
      if (opponentVoted) text += ' · соперник предложил реванш';
      return { text, cls };
    }
    const opponent = room.players.find((p) => !p.you);
    if (opponent && !opponent.connected) {
      return { text: 'Оппонент отключился, ждём его возвращения…', cls: '' };
    }
    if (room.you && room.turn === room.you.symbol) {
      return { text: 'Ваш ход', cls: '' };
    }
    return { text: 'Ход соперника', cls: '' };
  }

  function renderRoom(room) {
    $('room-name').textContent = room.name;
    $('room-players').innerHTML = playerCard(room, 'X') + playerCard(room, 'O');

    const status = roomStatusText(room);
    const statusEl = $('room-status');
    statusEl.textContent = status.text;
    statusEl.className = 'status-bar' + (status.cls ? ' ' + status.cls : '');

    if (room.status === 'waiting') {
      $('room-hint').textContent = `Сообщите другу название «${room.name}» и пароль, чтобы он нашёл комнату`;
    } else {
      $('room-hint').textContent = 'Скопируйте название комнаты и отправьте другу вместе с паролем';
    }

    const youVoted = room.you && room.rematchVotes.includes(room.you.id);
    const opponentVoted = room.rematchVotes.some((id) => !room.you || id !== room.you.id);
    const rematchBtn = $('btn-rematch');
    rematchBtn.classList.toggle('hidden', room.status !== 'finished');
    rematchBtn.disabled = Boolean(youVoted);
    rematchBtn.textContent = youVoted
      ? 'Реванш предложен · ждём ответа'
      : (opponentVoted ? 'Принять реванш' : 'Реванш');

    const interactive = room.status === 'playing' && Boolean(room.you) && room.turn === room.you.symbol;
    renderBoard(
      $('room-board'),
      $('room-win-line'),
      room.board,
      room.winLine,
      room.lastMove,
      interactive,
      (index) => {
        haptic('impact', 'light');
        submitMove(index);
      }
    );
    updateResumeButton();
  }

  function enterRoom(room) {
    const wasWaiting = state.room && state.room.status === 'waiting';
    state.room = room;
    if (wasWaiting && room.status === 'playing') {
      haptic('notification', 'success');
    }
    if (state.screen === 'menu' && !(wasWaiting && room.status === 'playing')) {
      // Если пользователь отошёл в меню, не дёргаем экран на каждый ход,
      // но при начале партии возвращаем к доске.
      updateResumeButton();
      return;
    }
    showScreen('room');
  }

  async function leaveRoom() {
    try {
      await api('/api/rooms/leave', { method: 'POST' });
    } catch { /* сервер и так отключит при закрытии */ }
    state.room = null;
    $('join-box').classList.add('hidden');
    state.selectedRoom = null;
    showScreen('online');
    toast('Вы покинули комнату');
  }

  async function submitMove(index) {
    if (state.mode === 'serverless') {
      try {
        const data = await api('/api/move', {
          method: 'POST',
          body: JSON.stringify({ index }),
        });
        if (data.room) enterRoom(data.room);
      } catch (err) {
        toast(err.message);
        haptic('notification', 'error');
        syncRoomState(true);
      }
      return;
    }
    if (!state.authed || !state.ws || state.ws.readyState !== 1) {
      toast('Нет соединения с сервером, подождите…');
      return;
    }
    state.ws.send(JSON.stringify({ type: 'move', index }));
  }

  async function submitRematch() {
    if (state.mode === 'serverless') {
      try {
        const data = await api('/api/rematch', { method: 'POST' });
        if (data.room) enterRoom(data.room);
      } catch (err) {
        toast(err.message);
      }
      return;
    }
    if (state.ws && state.ws.readyState === 1) {
      state.ws.send(JSON.stringify({ type: 'rematch' }));
    } else {
      toast('Нет соединения с сервером');
    }
  }

  /* ---------- Синхронизация (WebSocket локально / опрос на Telegram Serverless) ---------- */

  function authPayload() {
    if (state.mode === 'dev') {
      return { type: 'auth', devId: state.devId, devName: state.devName };
    }
    return { type: 'auth', initData: (tg && tg.initData) || '' };
  }

  function scheduleReconnect() {
    if (state.authFailed || state.mode === 'serverless') return;
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = setTimeout(connectWS, state.reconnectDelay);
    state.reconnectDelay = Math.min(state.reconnectDelay * 1.6, 8000);
  }

  function handleWSMessage(msg) {
    switch (msg.type) {
      case 'auth_ok':
        state.authed = true;
        if (msg.user) setUser(msg.user);
        setConnectionLabel(state.mode === 'dev' ? `Dev-режим · ${state.devId}` : 'Онлайн');
        if (msg.room) enterRoom(msg.room);
        break;
      case 'room_state':
        if (msg.room) enterRoom(msg.room);
        else {
          state.room = null;
          $('join-box').classList.add('hidden');
          state.selectedRoom = null;
          if (state.screen === 'room') {
            showScreen('online');
            toast('Вы покинули комнату');
          } else {
            updateResumeButton();
          }
        }
        break;
      case 'error':
        toast(msg.message || 'Ошибка');
        haptic('notification', 'error');
        break;
      default:
        break;
    }
  }

  function connectWS() {
    if (state.mode === 'serverless' || state.authFailed) return;
    if (state.ws && (state.ws.readyState === 0 || state.ws.readyState === 1)) return;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    let ws;
    try {
      ws = new WebSocket(`${proto}//${location.host}/ws`);
    } catch {
      scheduleReconnect();
      return;
    }
    state.ws = ws;
    setConnectionLabel('Подключение…');

    ws.onopen = () => {
      state.reconnectDelay = 600;
      ws.send(JSON.stringify(authPayload()));
    };
    ws.onmessage = (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      handleWSMessage(msg);
    };
    ws.onclose = (event) => {
      state.authed = false;
      if (event.code === 4001) {
        state.authFailed = true;
        setConnectionLabel('Нет авторизации');
        toast('Откройте приложение через Telegram, чтобы играть онлайн');
        return;
      }
      setConnectionLabel('Переподключение…');
      scheduleReconnect();
    };
  }

  async function syncRoomState(silent) {
    if (state.mode !== 'serverless' || !state.authed) return;
    try {
      const data = await api('/api/roomState');
      const room = data.room || null;
      if (room) {
        enterRoom(room);
      } else if (state.room) {
        state.room = null;
        $('join-box').classList.add('hidden');
        state.selectedRoom = null;
        if (state.screen === 'room') {
          showScreen('online');
          toast('Комната недоступна');
        } else {
          updateResumeButton();
        }
      }
    } catch (err) {
      if (!silent) toast(err.message);
    }
  }

  function startPolling() {
    if (state.mode !== 'serverless' || state.pollTimer) return;
    state.pollTimer = setInterval(() => {
      syncRoomState(true);
      if (state.screen === 'online' && state.onlineTab === 'join') {
        loadRooms($('search-query').value).catch(() => {});
      }
    }, 1500);
  }

  /* ---------- Привязка событий и запуск ---------- */

  function bindEvents() {
    $('btn-theme').addEventListener('click', toggleTheme);
    const goMenu = () => showScreen('menu');
    $('btn-home').addEventListener('click', goMenu);
    document.querySelectorAll('.btn-to-menu').forEach((btn) => btn.addEventListener('click', goMenu));

    $('btn-solo').addEventListener('click', () => { startSolo(); showScreen('solo'); });
    $('btn-online').addEventListener('click', () => showScreen('online'));
    $('btn-back-to-room').addEventListener('click', () => {
      if (state.room) showScreen('room');
    });

    $('solo-difficulty').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-difficulty]');
      if (!btn) return;
      state.solo.difficulty = btn.dataset.difficulty;
      $('solo-difficulty').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
      startSolo();
    });
    $('solo-symbol').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-symbol]');
      if (!btn) return;
      state.solo.human = btn.dataset.symbol;
      $('solo-symbol').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
      startSolo();
    });
    $('btn-solo-new').addEventListener('click', startSolo);
    $('btn-solo-reset-score').addEventListener('click', () => {
      state.solo.scores = { win: 0, draw: 0, loss: 0 };
      startSolo();
    });

    $('online-tabs').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-tab]');
      if (btn) setOnlineTab(btn.dataset.tab);
    });
    $('create-symbol').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-symbol]');
      if (!btn) return;
      state.createSymbol = btn.dataset.symbol;
      $('create-symbol').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
    });
    $('btn-create-room').addEventListener('click', createRoom);
    $('btn-join-room').addEventListener('click', joinRoom);
    $('btn-search').addEventListener('click', () => loadRooms($('search-query').value));
    $('btn-refresh').addEventListener('click', () => loadRooms($('search-query').value));
    $('search-query').addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      loadRooms($('search-query').value).then((list) => {
        if (list.length === 1) selectRoom(list[0]);
      });
    });
    $('create-password').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') createRoom();
    });
    $('join-password').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') joinRoom();
    });

    document.querySelectorAll('[data-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = document.querySelector(btn.dataset.toggle);
        if (!input) return;
        input.type = input.type === 'password' ? 'text' : 'password';
        btn.textContent = input.type === 'password' ? '👁' : '🙈';
      });
    });

    $('btn-copy-name').addEventListener('click', async () => {
      if (!state.room) return;
      const name = state.room.name;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(name);
        } else {
          const tmp = document.createElement('textarea');
          tmp.value = name;
          tmp.style.position = 'fixed';
          tmp.style.opacity = '0';
          document.body.appendChild(tmp);
          tmp.select();
          document.execCommand('copy');
          tmp.remove();
        }
        toast('Название комнаты скопировано');
        haptic('impact', 'light');
      } catch {
        toast(`Название комнаты: ${name}`);
      }
    });

    $('btn-rematch').addEventListener('click', () => {
      submitRematch();
    });
    $('btn-leave').addEventListener('click', leaveRoom);

    window.addEventListener('resize', () => {
      if (state.screen === 'solo') {
        drawWinLine($('solo-board'), $('solo-win-line'), state.solo.result && state.solo.result.line);
      } else if (state.screen === 'room' && state.room) {
        drawWinLine($('room-board'), $('room-win-line'), state.room.winLine);
      }
    });
  }

  function randomDevId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return 'dev-' + window.crypto.randomUUID().slice(0, 8);
    }
    return 'dev' + Math.floor(Math.random() * 900000 + 100000);
  }

  async function init() {
    state.theme = loadTheme();
    initTelegram();
    bindEvents();

    // Внутри Telegram Mini App, размещённого на Telegram Serverless,
    // бэкенд вызывается через Telegram.WebApp.Serverless.call (без Express/WS).
    const hasServerless = Boolean(tg && tg.Serverless && typeof tg.Serverless.call === 'function');
    if (hasServerless) {
      state.mode = 'serverless';
      try {
        const me = await api('/api/me');
        setUser(me.user);
        state.authed = true;
        setConnectionLabel('Онлайн');
        const room = await api('/api/roomState').then((d) => d.room).catch(() => null);
        if (room) enterRoom(room);
        startPolling();
      } catch (err) {
        setConnectionLabel('Ошибка');
        toast(err.message || 'Не удалось подключиться к серверу');
      }
      return;
    }

    try {
      const health = await api('/api/health');
      state.mode = health.mode;
    } catch {
      setConnectionLabel('Сервер недоступен');
      toast('Не удалось подключиться к серверу');
      return;
    }

    if (state.mode === 'dev') {
      // sessionStorage копируется при дублировании вкладки, поэтому ID нужно
      // генерировать заново при каждой загрузке страницы, иначе обе вкладки
      // окажутся одним и тем же игроком. ?devId= явно задаёт ID для тестов.
      const params = new URLSearchParams(location.search);
      state.devId = params.get('devId') || randomDevId();
      state.devName = params.get('devName') || `Игрок ${state.devId.slice(-4)}`;
    }

    try {
      const me = await api('/api/me');
      setUser(me.user);
    } catch (err) {
      toast(err.message);
    }

    connectWS();
  }

  init();
})();
