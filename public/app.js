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
    room: null,
    roomKey: '',
    roomSound: null,
    syncTimer: null,
    syncBusy: false,
    syncPaused: false,
    syncTick: 0,
    onlineTab: 'create',
    selectedRoom: null,
    createMode: 'regular',
    createSymbol: 'X',
    createDW: { total: 4, npc: 2 },
    roomDwSelected: -1,
    roomDwKey: '',
    roomDwFlashSeq: -1,
    roomDwShown: null,
    roomDwAnim: null,
    solo: {
      mode: 'regular',
      board: G.createBoard(),
      nextBoard: null,
      human: 'X',
      difficulty: 'medium',
      last: -1,
      thinking: false,
      over: false,
      result: null,
      scores: { win: 0, draw: 0, loss: 0 },
      dwTotal: 4,
      dw: null,
      dwShown: null,
      dwAnim: null,
      dwSelected: -1,
      dwFlashSeq: -1,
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

  async function api(url, options) {
    const opts = options || {};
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
    if (!res.ok) {
      const error = new Error(data.error || `Ошибка сервера (${res.status})`);
      error.status = res.status;
      error.code = data.code;
      throw error;
    }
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

  function modeName(mode) {
    if (mode === 'super') return 'Супер 9×9';
    if (mode === 'dicewars') return 'DiceWars';
    return 'Обычные';
  }

  /**
   * Отрисовка супер-поля: 9 малых досок по 9 клеток.
   * opts: { view, allowedBoards, last, interactive, onCell, globalWinLine }
   */
  function renderSuperBoard(container, board, opts) {
    const view = opts.view;
    const allowed = opts.allowedBoards || [];
    const last = typeof opts.last === 'number' ? opts.last : -1;
    const globalWinLine = opts.globalWinLine || null;
    container.innerHTML = '';

    for (let b = 0; b < 9; b++) {
      const local = view.localResults[b];
      const boardEl = document.createElement('div');
      let boardClass = 'super-board';
      if (local) {
        if (local.winner === 'draw') boardClass += ' drawn';
        else boardClass += local.winner === 'X' ? ' won-x' : ' won-o';
      }
      if (!view.over && allowed.includes(b)) boardClass += ' allowed';
      if (globalWinLine && globalWinLine.includes(b)) boardClass += ' global-win';
      boardEl.className = boardClass;
      boardEl.dataset.board = String(b);
      boardEl.setAttribute('role', 'group');
      boardEl.setAttribute('aria-label', `Малое поле ${b + 1}`);

      for (let c = 0; c < 9; c++) {
        const index = b * 9 + c;
        const value = board[index];
        const cell = document.createElement('button');
        let cellClass = 'super-cell';
        if (value) cellClass += ' ' + value.toLowerCase();
        if (index === last) cellClass += ' last';
        cell.type = 'button';
        cell.className = cellClass;
        cell.dataset.index = String(index);
        cell.dataset.board = String(b);
        cell.setAttribute('role', 'gridcell');
        if (value) cell.innerHTML = markSVG(value);
        const canClick = Boolean(opts.interactive) && !local && !value && allowed.includes(b);
        cell.disabled = !canClick;
        cell.setAttribute('aria-label', `Поле ${b + 1}, клетка ${c + 1}${value ? ', ' + value : ''}`);
        if (canClick) cell.addEventListener('click', () => opts.onCell(index));
        boardEl.appendChild(cell);
      }

      if (local) {
        const stamp = document.createElement('div');
        stamp.className = 'board-stamp ' + (local.winner === 'draw' ? 'draw' : local.winner);
        stamp.textContent = local.winner === 'draw' ? '=' : local.winner;
        stamp.setAttribute('aria-hidden', 'true');
        boardEl.appendChild(stamp);
      }
      container.appendChild(boardEl);
    }
  }

  /** Подсказка под супер-полем: куда разрешён следующий ход и счёт малых полей. */
  function superBoardNote(view, waiting) {
    if (waiting) return 'Партия начнётся после входа второго игрока';
    if (view.over) {
      const score = `Малые поля: X — ${view.localWins.X}, O — ${view.localWins.O}`;
      return view.winLine ? `Три малых поля в ряд! · ${score}` : score;
    }
    if (view.allowedBoards.length === 1) {
      return 'Следующий ход — в выделенном малом поле';
    }
    return 'Свободный выбор: следующий ход — в любом выделенном открытом поле';
  }

  /* ---------- DiceWars: отрисовка и вспомогательные функции ---------- */

  const DW_PIP_MAP = {
    1: [[0, 0]],
    2: [[-1, -1], [1, 1]],
    3: [[-1, -1], [0, 0], [1, 1]],
    4: [[-1, -1], [1, -1], [-1, 1], [1, 1]],
    5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]],
    6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]],
  };

  function dwPlural(n, forms) {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return forms[0];
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1];
    return forms[2];
  }

  function dwColor(playerIndex) {
    const colors = G.DW_COLORS || [];
    return colors[((playerIndex % colors.length) + colors.length) % colors.length] || '#888888';
  }

  /** Точки на грани кубика с центром (cx, cy) и стороной d. */
  function dwPipsMarkup(cx, cy, d, face) {
    let out = '';
    const pips = DW_PIP_MAP[face] || DW_PIP_MAP[1];
    for (const pip of pips) {
      out += '<circle cx="' + (cx + pip[0] * d * 0.27).toFixed(2) +
        '" cy="' + (cy + pip[1] * d * 0.27).toFixed(2) +
        '" r="' + (d * 0.105).toFixed(2) + '"></circle>';
    }
    return out;
  }

  /**
   * Объёмный кубик: передняя грань с точками (rect), верхняя и боковая грани
   * (polygon). (x, y) — левый верхний угол передней грани, d — её сторона.
   */
  function dwDieMarkup(x, y, d, face, cls, attrs) {
    const e = +(d * 0.3).toFixed(2);
    const r = +(d * 0.17).toFixed(2);
    const fx = +x.toFixed(2);
    const fy = +y.toFixed(2);
    let out = '<g class="dw-die' + (cls ? ' ' + cls : '') + '"' + (attrs || '') + '>';
    out += '<polygon class="dw-die-side" points="' +
      (fx + d).toFixed(2) + ',' + fy.toFixed(2) + ' ' +
      (fx + d + e).toFixed(2) + ',' + (fy - e).toFixed(2) + ' ' +
      (fx + d + e).toFixed(2) + ',' + (fy + d - e).toFixed(2) + ' ' +
      (fx + d).toFixed(2) + ',' + (fy + d).toFixed(2) + '"></polygon>';
    out += '<polygon class="dw-die-top" points="' +
      fx.toFixed(2) + ',' + fy.toFixed(2) + ' ' +
      (fx + e).toFixed(2) + ',' + (fy - e).toFixed(2) + ' ' +
      (fx + d + e).toFixed(2) + ',' + (fy - e).toFixed(2) + ' ' +
      (fx + d).toFixed(2) + ',' + fy.toFixed(2) + '"></polygon>';
    out += '<rect class="dw-die-front" x="' + fx.toFixed(2) + '" y="' + fy.toFixed(2) +
      '" width="' + d + '" height="' + d + '" rx="' + r + '"></rect>';
    out += '<g class="dw-pips">' + dwPipsMarkup(fx + d / 2, fy + d / 2, d, face) + '</g>';
    out += '</g>';
    return out;
  }

  /**
   * Разметка стопки кубиков в области: объёмные кубики стоят башенками
   * (до 4 в столбике, при 5+ кубиках — две башенки рядом). Низ башенки
   * привязан к центру области (cx, cy). faces — необязательные грани.
   */
  function dwDiceMarkup(count, cx, cy, territoryId, faces) {
    const n = Math.max(1, Math.min(8, count));
    const d = n <= 2 ? 11.5 : (n <= 4 ? 10 : 9);
    const depth = +(d * 0.3).toFixed(2);
    const pitch = +(d * 0.52).toFixed(2);
    const cols = n <= 4 ? 1 : 2;
    const perCol = Math.ceil(n / cols);
    const gapX = 1.6;
    const bodyW = cols * d + (cols - 1) * gapX;
    const width = bodyW + depth;
    const height = (perCol - 1) * pitch + d + depth;
    const startX = cx - width / 2;
    const bottomFrontY = cy + height / 2 - depth;
    const parts = ['<g class="dw-dice" data-count="' + n + '">'];
    parts.push('<ellipse class="dw-pile-shadow" cx="' + cx.toFixed(2) + '" cy="' + (bottomFrontY + depth + 1.4).toFixed(2) +
      '" rx="' + (width * 0.56).toFixed(2) + '" ry="2.3"></ellipse>');
    for (let layer = 0; layer < perCol; layer++) {
      for (let col = 0; col < cols; col++) {
        const idx = layer * cols + col;
        if (idx >= n) continue;
        const x = startX + col * (d + gapX);
        const y = bottomFrontY - d - layer * pitch;
        const face = faces && faces[idx] ? faces[idx] : 1 + ((territoryId * 5 + idx * 3 + 2) % 6);
        parts.push(dwDieMarkup(x, y, d, face));
      }
    }
    parts.push('</g>');
    return parts.join('');
  }

  /** Раскладка кубиков для анимации броска: сетка до 4 в ряд. */
  function dwRollLayout(i, n, cx, cy) {
    const d = 12.5;
    const gapX = 3;
    const gapY = 3;
    const depth = +(d * 0.3).toFixed(2);
    const perRow = Math.min(n, 4);
    const rows = Math.ceil(n / perRow);
    const row = Math.floor(i / perRow);
    const inRowCount = Math.min(perRow, n - row * perRow);
    const rowW = inRowCount * (d + gapX) - gapX + depth;
    const totalH = rows * (d + gapY) - gapY + depth;
    const col = i % perRow;
    const x = cx - rowW / 2 + col * (d + gapX);
    const y = cy - totalH / 2 + row * (d + gapY);
    return { x, y, d };
  }

  /** Группа кубиков для броска (грани можно менять через dwSetRollFaces). */
  function dwRollGroupMarkup(faces, cx, cy, cls, label) {
    const n = Math.max(1, faces.length);
    let out = '<g class="dw-roll-group ' + cls + '" data-n="' + n + '" data-cx="' + cx.toFixed(2) + '" data-cy="' + cy.toFixed(2) + '">';
    out += '<ellipse class="dw-roll-shadow" cx="' + cx.toFixed(2) + '" cy="' + (cy + 12).toFixed(2) +
      '" rx="' + (Math.min(n, 4) * 7.6).toFixed(2) + '" ry="3.4"></ellipse>';
    for (let i = 0; i < n; i++) {
      const pos = dwRollLayout(i, n, cx, cy);
      out += dwDieMarkup(pos.x, pos.y, pos.d, faces[i] || 1, 'dw-roll-die', ' data-i="' + i + '"');
    }
    out += '<g class="dw-roll-total"><rect x="' + (cx - 15).toFixed(2) + '" y="' + (cy + 19).toFixed(2) +
      '" width="30" height="14" rx="7"></rect><text x="' + cx.toFixed(2) + '" y="' + (cy + 29.6).toFixed(2) +
      '" text-anchor="middle">0</text></g>';
    out += '</g>';
    void label;
    return out;
  }

  /**
   * Рисует карту DiceWars в SVG.
   * opts: { selected, targets, canSelect, human, flash, onTerritory(tid) }
   */
  function renderDiceMap(svg, dw, opts) {
    const map = G.getDiceWarsMap(dw.seed);
    const selected = typeof opts.selected === 'number' ? opts.selected : -1;
    const targets = opts.targets || [];
    const canSelect = Boolean(opts.canSelect);
    const human = typeof opts.human === 'number' ? opts.human : -1;
    const parts = [];
    for (const t of map.territories) {
      const owner = dw.owner[t.id];
      const ownerPlayer = dw.players[owner];
      const ownerColor = ownerPlayer ? ownerPlayer.color : owner;
      parts.push(
        '<g class="dw-territory" data-t="' + t.id + '" data-owner="' + owner + '" data-dice="' + dw.dice[t.id] + '">' +
        '<path class="dw-poly" d="' + t.path + '" fill="' + dwColor(ownerColor) + '"></path>' +
        dwDiceMarkup(dw.dice[t.id], t.cx, t.cy, t.id) +
        '</g>'
      );
    }
    for (const tid of targets) {
      parts.push('<path class="dw-overlay target" data-overlay="' + tid + '" d="' + map.territories[tid].path + '"></path>');
    }
    if (selected >= 0 && selected < map.territories.length) {
      parts.push('<path class="dw-overlay selected" data-overlay="' + selected + '" d="' + map.territories[selected].path + '"></path>');
    }
    svg.innerHTML = parts.join('');

    const la = dw.lastAction;
    svg.querySelectorAll('.dw-territory').forEach((el) => {
      const tid = Number(el.dataset.t);
      const owner = dw.owner[tid];
      // Выбирать можно только область, у которой есть сосед-противник (иначе атаковать некого).
      if (canSelect && owner === human && dw.dice[tid] >= 2 && G.getDiceWarsTargets(dw, tid).length > 0) el.classList.add('can-select');
      if (tid === selected) el.classList.add('selected');
      if (targets.indexOf(tid) !== -1) el.classList.add('target');
      if (opts.flash && la && la.type === 'attack') {
        if (la.captured && la.to === tid) el.classList.add('last-captured');
        else if (!la.captured && la.from === tid) el.classList.add('last-repelled');
      }
      if (el.classList.contains('can-select') || el.classList.contains('target')) {
        el.addEventListener('click', () => opts.onTerritory(tid));
      }
    });
  }

  /**
   * Бейдж запаса непотраченных кубиков: копится, когда все области игрока
   * заполнены (по 8 кубиков), и расходуется в начале его следующего хода.
   */
  function dwStockMarkup(stock) {
    const max = Number(G.DW_MAX_STOCK) || 64;
    const n = Math.max(0, Math.min(max, Math.floor(Number(stock) || 0)));
    const title = 'Запас непотраченных кубиков: ' + n + ' из ' + max +
      '. Копится, когда во всех областях уже по 8 кубиков, и расходуется в следующий ход.';
    return '<span class="dw-stock' + (n > 0 ? ' has' : '') + '" data-stock="' + n + '" title="' + escapeHTML(title) + '">запас ' + n + '</span>';
  }

  /** Строка легенды для одиночной игры (все игроки). */
  function dwLegendHTML(dw, viewerIndex) {
    const stats = G.getDiceWarsStats(dw);
    let html = '';
    for (let i = 0; i < dw.players.length; i++) {
      const p = dw.players[i];
      const st = stats[i];
      const active = dw.status === 'playing' && dw.turn === i;
      const name = i === viewerIndex ? 'Вы' : p.name;
      let cls = 'dw-player';
      if (active) cls += ' active';
      if (!p.alive) cls += ' dead';
      let statsText = '';
      if (!p.alive) statsText = 'выбыл';
      else statsText = st.territories + ' обл. · ' + st.dice + ' куб. · +' + st.income;
      html += '<div class="' + cls + '" data-p="' + i + '">' +
        '<div class="dw-player-top">' +
        '<span class="dw-swatch" style="background:' + dwColor(p.color) + '"></span>' +
        '<span class="dw-player-name">' + escapeHTML(name) + '</span>' +
        (p.alive ? dwStockMarkup(st.stock) : '') +
        '</div>' +
        '<div class="dw-player-stats">' + escapeHTML(statsText) + '</div></div>';
    }
    return html;
  }

  /** Текстовое описание последнего действия DiceWars для подсказки под картой. */
  function dwLastActionText(dw, viewer) {
    const la = dw.lastAction;
    if (!la) return '';
    const nm = (i) => (i === viewer ? 'Вы' : (dw.players[i] ? dw.players[i].name : 'Игрок'));
    if (la.type === 'start') {
      return 'Партия началась. Первый ход — ' + nm(la.player) + '.';
    }
    if (la.type === 'attack') {
      let text = nm(la.player) + ': ' + la.attackDice + ' к. (' + la.attackRoll + ') против ' +
        nm(la.defender) + ' ' + la.defendDice + ' к. (' + la.defendRoll + ') — ' +
        (la.captured ? 'область захвачена!' : 'атака отбита.');
      if (la.eliminated) text += ' ' + nm(la.defender) + ' выбывает из игры!';
      return text;
    }
    if (la.type === 'endTurn') {
      let text = nm(la.player) + ' завершает ход, доход +' + la.bonus + ' к.';
      if (la.stock > 0) text += ' В запасе: ' + la.stock + ' к.';
      if (la.finished) text += ' Партия завершена.';
      else if (la.nextPlayer != null) text += ' Ход переходит: ' + nm(la.nextPlayer) + '.';
      return text;
    }
    return '';
  }

  /* ---------- Звук всех режимов (WebAudio, без внешних файлов) ---------- */

  const gameSound = (function () {
    let ctx = null;
    let enabled = true;
    try { enabled = localStorage.getItem('ttt-sound') !== 'off'; } catch { enabled = true; }

    function getCtx() {
      if (!enabled) return null;
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        try { ctx = new AC(); } catch { return null; }
      }
      if (ctx.state === 'suspended') {
        try { ctx.resume(); } catch { /* игнорируем */ }
      }
      return ctx;
    }

    function tone(c, freq, start, dur, type, vol, slideTo) {
      try {
        const osc = c.createOscillator();
        const gain = c.createGain();
        osc.type = type || 'sine';
        osc.frequency.setValueAtTime(freq, start);
        if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, start + dur);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(vol, start + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
        osc.connect(gain);
        gain.connect(c.destination);
        osc.start(start);
        osc.stop(start + dur + 0.03);
      } catch { /* игнорируем */ }
    }

    function noise(c, start, dur, vol, freq) {
      try {
        const len = Math.max(1, Math.floor(c.sampleRate * dur));
        const buf = c.createBuffer(1, len, c.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
        const src = c.createBufferSource();
        src.buffer = buf;
        const filter = c.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = freq || 1800;
        filter.Q.value = 0.9;
        const gain = c.createGain();
        gain.gain.setValueAtTime(vol, start);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
        src.connect(filter);
        filter.connect(gain);
        gain.connect(c.destination);
        src.start(start);
      } catch { /* игнорируем */ }
    }

    function play(name, delay) {
      const c = getCtx();
      if (!c) return;
      const t = c.currentTime + (delay || 0);
      switch (name) {
        case 'click':
          noise(c, t, 0.035, 0.05, 2400);
          break;
        case 'select':
          tone(c, 620, t, 0.07, 'triangle', 0.06, 780);
          break;
        // Крестики-нолики: X — короткий чёткий щелчок, O — мягкий округлый тон.
        case 'mark-x':
          noise(c, t, 0.03, 0.075, 2600);
          tone(c, 760, t, 0.075, 'triangle', 0.12, 540);
          tone(c, 380, t + 0.005, 0.07, 'sine', 0.055, 300);
          break;
        case 'mark-o':
          noise(c, t, 0.02, 0.025, 1800);
          tone(c, 523.25, t, 0.13, 'sine', 0.14, 466);
          tone(c, 784, t + 0.008, 0.09, 'sine', 0.05, 698);
          break;
        // Малое поле супер-крестиков закрыто: короткий перезвон или нейтральный тон при ничьей.
        case 'local-win':
          [659.25, 830.61, 987.77].forEach((f, i) => tone(c, f, t + i * 0.065, 0.17, 'triangle', 0.1));
          tone(c, 329.63, t, 0.16, 'sine', 0.05);
          break;
        case 'local-draw':
          tone(c, 392, t, 0.12, 'sine', 0.08);
          tone(c, 392, t + 0.11, 0.14, 'sine', 0.06);
          break;
        case 'tick':
          noise(c, t, 0.03, 0.045, 1500 + Math.random() * 1400);
          break;
        case 'roll':
          for (let i = 0; i < 7; i++) {
            noise(c, t + i * 0.07, 0.035, 0.07, 1200 + Math.random() * 1500);
            if (i % 2 === 0) tone(c, 190 + Math.random() * 60, t + i * 0.07, 0.05, 'triangle', 0.035);
          }
          break;
        case 'lock':
          noise(c, t, 0.05, 0.11, 900);
          tone(c, 150, t, 0.12, 'triangle', 0.14, 90);
          break;
        case 'capture':
          [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(c, f, t + i * 0.075, 0.16, 'triangle', 0.12));
          break;
        case 'repelled':
          tone(c, 330, t, 0.16, 'sawtooth', 0.055, 220);
          tone(c, 220, t + 0.11, 0.2, 'sawtooth', 0.055, 140);
          break;
        case 'place':
          for (let i = 0; i < 4; i++) tone(c, 660 + i * 110, t + i * 0.055, 0.07, 'sine', 0.075, 880 + i * 110);
          break;
        case 'turn':
          tone(c, 587.33, t, 0.12, 'sine', 0.07);
          tone(c, 880, t + 0.09, 0.16, 'sine', 0.06);
          break;
        case 'victory':
          [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
            tone(c, f, t + i * 0.1, 0.24, 'triangle', 0.12);
            tone(c, f / 2, t + i * 0.1, 0.24, 'sine', 0.06);
          });
          break;
        case 'defeat':
          [392, 329.63, 261.63, 196].forEach((f, i) => tone(c, f, t + i * 0.13, 0.28, 'sine', 0.09));
          break;
        case 'draw':
          [493.88, 440, 392].forEach((f, i) => tone(c, f, t + i * 0.13, 0.24, 'sine', 0.09));
          break;
        case 'start':
          [523.25, 659.25].forEach((f, i) => tone(c, f, t + i * 0.09, 0.15, 'triangle', 0.075));
          break;
        case 'error':
          tone(c, 190, t, 0.11, 'sawtooth', 0.055, 140);
          tone(c, 160, t + 0.09, 0.13, 'sawtooth', 0.045, 110);
          break;
        default:
          break;
      }
    }

    function setEnabled(value) {
      enabled = Boolean(value);
      try { localStorage.setItem('ttt-sound', enabled ? 'on' : 'off'); } catch { /* игнорируем */ }
      if (enabled) {
        getCtx();
        play('select');
      }
    }

    return {
      play,
      setEnabled,
      isEnabled: () => enabled,
      unlock: () => { getCtx(); },
      toggle: () => { setEnabled(!enabled); return enabled; },
    };
  })();

  function syncSoundButton() {
    const btn = $('btn-sound');
    if (!btn) return;
    const on = gameSound.isEnabled();
    btn.textContent = on ? '🔊' : '🔇';
    btn.title = on ? 'Выключить звук' : 'Включить звук';
    btn.setAttribute('aria-label', on ? 'Выключить звук' : 'Включить звук');
    btn.classList.toggle('off', !on);
  }

  function markSoundFor(symbol) {
    return symbol === 'X' ? 'mark-x' : 'mark-o';
  }

  /** Звук исхода партии в крестиках (winner — 'X' | 'O' | 'draw'). */
  function resultSoundFor(winner, me) {
    if (winner === 'draw') return 'draw';
    return winner === me ? 'victory' : 'defeat';
  }

  /* ---------- DiceWars: анимация бросков и начисления кубиков ---------- */

  // Неспешный темп: бросок ~0,8 с, показ итога ~0,95 с, начисление ~1,4 с,
  // пауза перед следующим действием компьютера 0,6 с.
  const DW_TIMING = {
    tick: 95,
    roll: 800,
    reveal: 950,
    fade: 220,
    place: 1400,
    aiGap: 600,
    aiStart: 1300,
  };

  function dwShortName(name) {
    const s = String(name == null ? '' : name);
    return s.length > 14 ? s.slice(0, 13) + '…' : s;
  }

  /** Грани кубиков из lastAction; для старых состояний без граней — синтез по сумме. */
  function dwFacesFor(faces, count, roll) {
    const n = Math.max(1, count | 0);
    if (Array.isArray(faces) && faces.length === n && faces.every((f) => f >= 1 && f <= 6)) return faces.slice();
    const out = new Array(n).fill(1);
    let left = Math.max(0, (roll | 0) - n);
    for (let i = 0; i < n && left > 0; i++) {
      const add = Math.min(5, left);
      out[i] += add;
      left -= add;
    }
    return out;
  }

  /** Ширина группы кубиков броска (до 4 в ряд) вместе с боковой гранью. */
  function dwRollGroupWidth(n) {
    return Math.min(Math.max(1, n | 0), 4) * 15.5 + 0.75;
  }

  /**
   * Точки для групп кубиков атаки и защиты: центры областей, прижатые к
   * безопасной зоне (не под баннером и не за краем карты) и разведённые
   * вдоль линии атаки. Если у края карты прижатие «склеивает» точки,
   * группы дополнительно разводятся по горизонтали или вертикали, чтобы
   * кубики обеих сторон и стрелка оставались видны.
   */
  function dwAnimAnchors(from, to, atkCount, defCount) {
    const wA = dwRollGroupWidth(atkCount);
    const wD = dwRollGroupWidth(defCount);
    const clampFor = (x, w) => Math.max(6 + w / 2, Math.min(334 - w / 2, x));
    const clampY = (y) => Math.max(70, Math.min(306, y));
    const origDx = to.cx - from.cx;
    const origDy = to.cy - from.cy;
    const origLen = Math.sqrt(origDx * origDx + origDy * origDy) || 1;
    const ux = origDx / origLen;
    const uy = origDy / origLen;
    const gap = origLen < 46 ? 13 : Math.min(22, origLen * 0.26);
    let ax = clampFor(from.cx - ux * gap, wA);
    let ay = clampY(from.cy - uy * gap);
    let dx = clampFor(to.cx + ux * gap, wD);
    let dy = clampY(to.cy + uy * gap);
    const needX = (wA + wD) / 2 + 8;
    const needY = 48;
    if (Math.abs(dx - ax) < needX && Math.abs(dy - ay) < needY) {
      // Разводим по той оси, что ближе к исходной линии атаки.
      const preferVertical = Math.abs(origDy) / needY > Math.abs(origDx) / needX;
      if (preferVertical) {
        const cy = Math.max(70 + needY / 2, Math.min(306 - needY / 2, (ay + dy) / 2));
        const atkBottom = origDy < 0; // цель выше — атакующий ниже
        ay = atkBottom ? cy + needY / 2 : cy - needY / 2;
        dy = atkBottom ? cy - needY / 2 : cy + needY / 2;
      } else {
        const half = Math.max(wA, wD) / 2;
        const cx = Math.max(6 + half + needX / 2, Math.min(334 - half - needX / 2, (ax + dx) / 2));
        const atkRight = origDx < 0; // цель левее — атакующий правее
        ax = atkRight ? cx + needX / 2 : cx - needX / 2;
        dx = atkRight ? cx - needX / 2 : cx + needX / 2;
      }
    }
    return { ax, ay, dx, dy };
  }

  function dwArrowMarkup(x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const startPad = Math.min(15, len * 0.2);
    const endPad = Math.min(21, len * 0.28);
    const sx = x1 + ux * startPad;
    const sy = y1 + uy * startPad;
    const ex = x2 - ux * endPad;
    const ey = y2 - uy * endPad;
    const bend = Math.min(14, len * 0.18);
    const mx = (sx + ex) / 2 - uy * bend;
    const my = (sy + ey) / 2 + ux * bend;
    const tx = ex - mx;
    const ty = ey - my;
    const tl = Math.sqrt(tx * tx + ty * ty) || 1;
    const nx = tx / tl;
    const ny = ty / tl;
    const head = 9;
    const half = 5.2;
    const p1 = (ex + nx * 2).toFixed(2) + ',' + (ey + ny * 2).toFixed(2);
    const p2 = (ex - nx * head - ny * half).toFixed(2) + ',' + (ey - ny * head + nx * half).toFixed(2);
    const p3 = (ex - nx * head + ny * half).toFixed(2) + ',' + (ey - ny * head - nx * half).toFixed(2);
    return '<path class="dw-arrow" d="M' + sx.toFixed(2) + ' ' + sy.toFixed(2) + ' Q' + mx.toFixed(2) + ' ' + my.toFixed(2) +
      ' ' + ex.toFixed(2) + ' ' + ey.toFixed(2) + '"></path>' +
      '<polygon class="dw-arrow-head" points="' + p1 + ' ' + p2 + ' ' + p3 + '"></polygon>';
  }

  function dwRandomizeRollGroup(group) {
    if (!group) return;
    const n = Number(group.dataset.n) || 1;
    const cx = Number(group.dataset.cx);
    const cy = Number(group.dataset.cy);
    group.querySelectorAll('.dw-roll-die').forEach((el) => {
      const idx = Number(el.dataset.i);
      const pos = dwRollLayout(idx, n, cx, cy);
      const pips = el.querySelector('.dw-pips');
      if (pips) pips.innerHTML = dwPipsMarkup(pos.x + pos.d / 2, pos.y + pos.d / 2, pos.d, 1 + Math.floor(Math.random() * 6));
    });
  }

  function dwLockRollGroup(group, faces, total, resultCls) {
    if (!group) return;
    const n = faces.length;
    const cx = Number(group.dataset.cx);
    const cy = Number(group.dataset.cy);
    group.querySelectorAll('.dw-roll-die').forEach((el) => {
      const idx = Number(el.dataset.i);
      const pos = dwRollLayout(idx, n, cx, cy);
      const pips = el.querySelector('.dw-pips');
      if (pips) pips.innerHTML = dwPipsMarkup(pos.x + pos.d / 2, pos.y + pos.d / 2, pos.d, faces[idx] || 1);
    });
    group.classList.add('locked');
    if (resultCls) group.classList.add(resultCls);
    const totalEl = group.querySelector('.dw-roll-total');
    if (totalEl) {
      totalEl.classList.add('show');
      const txt = totalEl.querySelector('text');
      if (txt) txt.textContent = '= ' + total;
    }
  }

  function dwPluralCubes(n) {
    return dwPlural(n, ['кубик', 'кубика', 'кубиков']);
  }

  /**
   * Анимация ещё «держивает» ход: у атаки — до показа результата, у конца
   * хода — до скрытия оверлея с начислением (новое состояние применяется сразу).
   */
  function dwAnimPending(anim) {
    return Boolean(anim) && (anim.kind !== 'attack' || !anim.revealed);
  }

  function dwClearAnimOverlay(overlay) {
    if (!overlay) return;
    overlay.classList.remove('on');
    overlay.innerHTML = '';
    overlay._anim = null;
  }

  /**
   * Анимация атаки: кубики обеих сторон «катятся» на месте, затем
   * фиксируются настоящие грани и суммы; баннер показывает итог.
   * onReveal — момент показа результата (карта переключается на новое
   * состояние), onDone — после скрытия оверлея.
   */
  function dwStartAttackAnim(overlay, map, la, names, onReveal, onDone) {
    const T = DW_TIMING;
    const faces = {
      attack: dwFacesFor(la.attackFaces, la.attackDice, la.attackRoll),
      defend: dwFacesFor(la.defendFaces, la.defendDice, la.defendRoll),
    };
    const from = map.territories[la.from];
    const to = map.territories[la.to];
    const anchors = dwAnimAnchors(from, to, faces.attack.length, faces.defend.length);
    overlay.innerHTML = [
      '<g class="dw-anim-root">',
      '<rect class="dw-veil" x="0" y="0" width="340" height="350" rx="10"></rect>',
      '<path class="dw-anim-outline atk" d="' + from.path + '"></path>',
      '<path class="dw-anim-outline def" d="' + to.path + '"></path>',
      dwArrowMarkup(anchors.ax, anchors.ay, anchors.dx, anchors.dy),
      dwRollGroupMarkup(faces.attack, anchors.ax, anchors.ay, 'atk'),
      dwRollGroupMarkup(faces.defend, anchors.dx, anchors.dy, 'def'),
      '<g class="dw-anim-banner"><rect x="14" y="6" width="312" height="42" rx="12"></rect>' +
        '<text class="dw-banner-title" x="170" y="23" text-anchor="middle"></text>' +
        '<text class="dw-banner-sub" x="170" y="39" text-anchor="middle"></text></g>',
      '</g>',
    ].join('');
    overlay.classList.add('on');
    const atkGroup = overlay.querySelector('.dw-roll-group.atk');
    const defGroup = overlay.querySelector('.dw-roll-group.def');
    const banner = overlay.querySelector('.dw-anim-banner');
    const titleEl = banner.querySelector('.dw-banner-title');
    const subEl = banner.querySelector('.dw-banner-sub');
    titleEl.textContent = dwShortName(names.attacker) + ' → ' + dwShortName(names.defender);
    subEl.textContent = la.attackDice + ' ' + dwPluralCubes(la.attackDice) + ' против ' +
      la.defendDice + ' ' + dwPlural(la.defendDice, ['кубика', 'кубиков', 'кубиков']);

    let revealed = false;
    let finished = false;
    let tickId = null;
    const timers = [];
    const later = (fn, ms) => {
      const id = setTimeout(fn, ms);
      timers.push(id);
      return id;
    };
    const rollStep = () => {
      dwRandomizeRollGroup(atkGroup);
      dwRandomizeRollGroup(defGroup);
    };
    rollStep();
    tickId = setInterval(rollStep, T.tick);
    gameSound.play('roll');

    const reveal = () => {
      if (revealed || finished) return;
      revealed = true;
      clearInterval(tickId);
      dwLockRollGroup(atkGroup, faces.attack, la.attackRoll, la.captured ? 'win' : 'lose');
      dwLockRollGroup(defGroup, faces.defend, la.defendRoll, la.captured ? 'lose' : 'win');
      banner.classList.add(la.captured ? 'win' : 'lose');
      subEl.textContent = (la.captured ? 'Область захвачена! ' : 'Атака отбита. ') + la.attackRoll + ' : ' + la.defendRoll;
      gameSound.play('lock');
      if (la.captured) gameSound.play('capture', 0.08);
      else gameSound.play('repelled', 0.08);
      if (typeof onReveal === 'function') onReveal();
    };
    const finish = (immediate) => {
      if (finished) return;
      if (!revealed) reveal();
      finished = true;
      timers.forEach(clearTimeout);
      clearInterval(tickId);
      overlay.classList.remove('on');
      if (immediate) {
        overlay.innerHTML = '';
        overlay._anim = null;
        if (typeof onDone === 'function') onDone();
      } else {
        setTimeout(() => {
          if (overlay._anim === handle) {
            overlay.innerHTML = '';
            overlay._anim = null;
          }
          if (typeof onDone === 'function') onDone();
        }, T.fade);
      }
    };
    const handle = {
      fastForward: () => finish(true),
      cancel: () => {
        timers.forEach(clearTimeout);
        clearInterval(tickId);
        finished = true;
        overlay.classList.remove('on');
        overlay.innerHTML = '';
        if (overlay._anim === handle) overlay._anim = null;
      },
      isDone: () => finished,
    };
    overlay._anim = handle;
    later(reveal, T.roll);
    later(() => finish(false), T.roll + T.reveal);
    return handle;
  }

  /** Анимация конца хода: всплывающие «+N» над областями, получившими кубики. */
  function dwStartEndTurnAnim(overlay, map, la, names, onReveal, onDone) {
    const T = DW_TIMING;
    const added = Array.isArray(la.added) ? la.added.filter((a) => a && a.n > 0 && map.territories[a.t]) : [];
    const parts = ['<g class="dw-anim-root">',
      '<rect class="dw-veil" x="0" y="0" width="340" height="350" rx="10"></rect>'];
    added.forEach((a, i) => {
      const t = map.territories[a.t];
      parts.push('<g class="dw-gain" style="animation-delay:' + (i * 55) + 'ms" transform="translate(' + t.cx + ' ' + (t.cy - 2) + ')">' +
        '<circle class="dw-gain-ring" r="16"></circle>' +
        '<rect class="dw-gain-badge" x="-13" y="-32" width="26" height="15" rx="7.5"></rect>' +
        '<text class="dw-gain-text" x="0" y="-20.6" text-anchor="middle">+' + a.n + '</text></g>');
    });
    parts.push('<g class="dw-anim-banner"><rect x="34" y="6" width="272" height="42" rx="12"></rect>' +
      '<text class="dw-banner-title" x="170" y="23" text-anchor="middle"></text>' +
      '<text class="dw-banner-sub" x="170" y="39" text-anchor="middle"></text></g>');
    parts.push('</g>');
    overlay.innerHTML = parts.join('');
    overlay.classList.add('on');
    overlay.querySelector('.dw-banner-title').textContent =
      dwShortName(names.player) + ': доход +' + la.bonus + ' ' + dwPluralCubes(la.bonus);
    let sub = 'Добавлено кубиков: ' + (la.placed || 0);
    if (la.stock > 0) sub += ' · запас: ' + la.stock;
    if (la.finished) sub += ' · Партия завершена';
    else if (names.next) sub += ' · Ход переходит: ' + dwShortName(names.next);
    overlay.querySelector('.dw-banner-sub').textContent = sub;

    let revealed = false;
    let finished = false;
    const timers = [];
    const reveal = () => {
      if (revealed || finished) return;
      revealed = true;
      gameSound.play('place');
      if (typeof onReveal === 'function') onReveal();
    };
    const finish = (immediate) => {
      if (finished) return;
      if (!revealed) reveal();
      finished = true;
      timers.forEach(clearTimeout);
      overlay.classList.remove('on');
      if (immediate) {
        overlay.innerHTML = '';
        overlay._anim = null;
        if (typeof onDone === 'function') onDone();
      } else {
        setTimeout(() => {
          if (overlay._anim === handle) {
            overlay.innerHTML = '';
            overlay._anim = null;
          }
          if (typeof onDone === 'function') onDone();
        }, T.fade);
      }
    };
    const handle = {
      fastForward: () => finish(true),
      cancel: () => {
        timers.forEach(clearTimeout);
        finished = true;
        overlay.classList.remove('on');
        overlay.innerHTML = '';
        if (overlay._anim === handle) overlay._anim = null;
      },
      isDone: () => finished,
    };
    overlay._anim = handle;
    reveal();
    timers.push(setTimeout(() => finish(false), T.place));
    return handle;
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
    if (s.mode === 'dicewars' && s.dw) {
      const dw = s.dw;
      if (dwAnimPending(s.dwAnim)) {
        setSoloStatus(s.dwAnim.kind === 'attack' ? 'Бросок кубиков…' : 'Начисление дохода…');
        return;
      }
      if (dw.status === 'finished' && !s.dwAnim) {
        if (dw.winner === 0) setSoloStatus('Вы победили! 🎉', 'win');
        else setSoloStatus('Победил ' + (dw.players[dw.winner] ? dw.players[dw.winner].name : 'компьютер'), 'lose');
      } else if (dw.turn === 0) {
        setSoloStatus('Ваш ход');
      } else {
        setSoloStatus('Ход компьютера: ' + (dw.players[dw.turn] ? dw.players[dw.turn].name : ''));
      }
      return;
    }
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

  function soloGameResult() {
    const s = state.solo;
    if (s.mode === 'super') {
      const view = G.getSuperView(s.board, s.nextBoard);
      if (!view.over) return null;
      return { winner: view.winner, line: view.winLine };
    }
    const result = G.getResult(s.board);
    return result ? { winner: result.winner, line: result.line } : null;
  }

  function renderSolo() {
    const s = state.solo;
    const isSuper = s.mode === 'super';
    const isDice = s.mode === 'dicewars';

    document.querySelectorAll('#solo-mode button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === s.mode);
    });
    $('solo-rules').classList.toggle('hidden', !isSuper);
    $('solo-dw-rules').classList.toggle('hidden', !isDice);
    $('solo-difficulty').classList.toggle('hidden', false);
    const hardBtn = $('solo-difficulty').querySelector('[data-difficulty="hard"]');
    if (hardBtn) hardBtn.textContent = isDice ? 'Сложный' : 'Непобедимый';
    $('solo-symbol-block').classList.toggle('hidden', isDice);
    $('solo-dw-settings').classList.toggle('hidden', !isDice);
    $('solo-regular-wrap').classList.toggle('hidden', s.mode !== 'regular');
    $('solo-super-wrap').classList.toggle('hidden', !isSuper);
    $('solo-dw-wrap').classList.toggle('hidden', !isDice);
    $('solo-board-note').classList.toggle('hidden', !isSuper);
    $('solo-dw-note').classList.toggle('hidden', !isDice);

    const scoreboard = $('solo-scoreboard');
    if (scoreboard) scoreboard.classList.toggle('two-cols', isDice);
    const drawItem = $('score-draw-item');
    if (drawItem) drawItem.classList.toggle('hidden', isDice);

    if (isDice) {
      $('solo-dw-total').querySelectorAll('button').forEach((btn) => {
        btn.classList.toggle('active', Number(btn.dataset.total) === s.dwTotal);
      });
      const bots = Math.max(0, s.dwTotal - 1);
      $('solo-dw-players-hint').textContent = 'Вы и ' + bots + ' ' +
        dwPlural(bots, ['компьютер', 'компьютера', 'компьютеров']);
    }

    $('score-win').textContent = String(s.scores.win);
    $('score-draw').textContent = String(s.scores.draw);
    $('score-loss').textContent = String(s.scores.loss);
    renderSoloStatus();

    if (isDice) {
      renderSoloDice();
      return;
    }
    if (isSuper) {
      const view = G.getSuperView(s.board, s.nextBoard);
      const running = !s.over && !view.over;
      const interactive = running && !s.thinking && soloTurn() === s.human;
      renderSuperBoard($('solo-super-board'), s.board, {
        view,
        allowedBoards: running ? view.allowedBoards : [],
        last: s.last,
        interactive,
        globalWinLine: s.result ? s.result.line : null,
        onCell: onSoloCell,
      });
      $('solo-board-note').textContent = superBoardNote(view, false);
    } else {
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
  }

  /* ---------- DiceWars: одиночная игра ---------- */

  function scheduleSoloAI(delay) {
    clearTimeout(state.aiTimer);
    state.aiTimer = setTimeout(aiSoloMove, delay);
  }

  function renderSoloDice() {
    const s = state.solo;
    const dw = s.dw;
    const svg = $('solo-dw-map');
    const legend = $('solo-dw-legend');
    const endBtn = $('solo-dw-end-turn');
    const note = $('solo-dw-note');
    if (!dw) {
      legend.innerHTML = '';
      svg.innerHTML = '';
      endBtn.disabled = true;
      note.textContent = '';
      return;
    }
    const human = 0;
    const shown = s.dwShown || dw;
    const anim = s.dwAnim;
    const playing = dw.status === 'playing';
    const interactive = playing && !s.over && !s.thinking && !anim && dw.turn === human;
    let selected = -1;
    if (interactive && s.dwSelected >= 0 && dw.owner[s.dwSelected] === human &&
        dw.dice[s.dwSelected] >= 2 && G.getDiceWarsTargets(dw, s.dwSelected).length) {
      selected = s.dwSelected;
    }
    if (selected < 0) s.dwSelected = -1;
    const targets = selected >= 0 ? G.getDiceWarsTargets(dw, selected) : [];
    const la = shown.lastAction;
    // Подсветка последней атаки держится до следующего действия (в т.ч. после анимации).
    const flash = Boolean(la && la.type === 'attack' && (!anim || anim.revealed));
    renderDiceMap(svg, shown, {
      selected,
      targets,
      canSelect: interactive,
      human,
      flash,
      onTerritory: onSoloDiceTerritory,
    });
    if (flash && la) s.dwFlashSeq = la.seq;
    legend.innerHTML = dwLegendHTML(dw, human);
    endBtn.disabled = !interactive;

    if (dwAnimPending(anim)) {
      note.textContent = anim.kind === 'attack' ? 'Бросок кубиков…' : 'Начисление дохода…';
    } else if (dw.status === 'finished' && !anim) {
      note.textContent = 'Партия завершена. Нажмите «Новая партия», чтобы сыграть ещё раз.';
    } else if (interactive) {
      if (selected >= 0) {
        note.textContent = 'Область выделена. Атакуйте соседнюю чужую область с пунктирной рамкой или выберите другую свою область.';
      } else {
        note.textContent = dwLastActionText(shown, human) || 'Ваш ход. Выберите свою область с 2 и более кубиками.';
      }
    } else {
      note.textContent = dwLastActionText(shown, human) || 'Ход компьютера…';
    }
  }

  /**
   * Показывает новое состояние одиночной партии: атака и конец хода
   * проигрываются анимацией поверх карты, остальное — сразу.
   */
  function presentSoloDice(next, prev) {
    const s = state.solo;
    if (s.dwAnim && s.dwAnim.handle) s.dwAnim.handle.cancel();
    s.dwAnim = null;
    const la = next.lastAction;
    const prevShown = s.dwShown || prev;
    const canAnimate = Boolean(prevShown && la && la.seq === next.actionSeq &&
      prevShown.actionSeq + 1 === next.actionSeq && (la.type === 'attack' || la.type === 'endTurn'));
    if (!canAnimate) {
      s.dwShown = next;
      s.thinking = next.status === 'playing' && next.turn !== 0;
      renderSolo();
      return;
    }
    const overlay = $('solo-dw-map-anim');
    const map = G.getDiceWarsMap(next.seed);
    const nm = (i) => (i === 0 ? 'Вы' : (next.players[i] ? next.players[i].name : 'Игрок'));
    const anim = { seq: la.seq, kind: la.type, revealed: false, handle: null };
    s.dwAnim = anim;
    s.thinking = next.status === 'playing' && next.turn !== 0;
    const onReveal = () => {
      anim.revealed = true;
      s.dwShown = next;
      renderSoloDice();
    };
    const onDone = () => {
      if (s.dwAnim !== anim) return;
      s.dwAnim = null;
      s.dwShown = next;
      if (s.dw !== next) {
        renderSolo();
        return;
      }
      if (next.status === 'finished') {
        finishSoloDice();
        return;
      }
      s.thinking = next.turn !== 0;
      if (s.thinking) scheduleSoloAI(DW_TIMING.aiGap);
      renderSolo();
    };
    if (la.type === 'attack') {
      anim.handle = dwStartAttackAnim(overlay, map, la,
        { attacker: nm(la.player), defender: nm(la.defender) }, onReveal, onDone);
    } else {
      anim.handle = dwStartEndTurnAnim(overlay, map, la,
        { player: nm(la.player), next: la.nextPlayer != null ? nm(la.nextPlayer) : '' },
        onReveal, () => {
          if (!la.finished) gameSound.play(la.nextPlayer === 0 ? 'turn' : 'click');
          onDone();
        });
    }
    renderSolo();
  }

  function onSoloDiceTerritory(id) {
    const s = state.solo;
    const dw = s.dw;
    if (!dw || s.over || s.thinking || s.dwAnim || dw.status !== 'playing' || dw.turn !== 0) return;
    if (dw.owner[id] === 0) {
      if (dw.dice[id] >= 2 && G.getDiceWarsTargets(dw, id).length) {
        s.dwSelected = s.dwSelected === id ? -1 : id;
      } else {
        s.dwSelected = -1;
      }
      haptic('impact', 'light');
      gameSound.play('select');
      renderSolo();
      return;
    }
    if (s.dwSelected >= 0) {
      const targets = G.getDiceWarsTargets(dw, s.dwSelected);
      if (targets.indexOf(id) !== -1) {
        const next = G.diceWarsAttack(dw, 0, s.dwSelected, id);
        if (!next) return;
        const prev = dw;
        s.dw = next;
        s.dwSelected = -1;
        haptic('impact', 'medium');
        presentSoloDice(next, prev);
      }
    }
  }

  function onSoloDiceEndTurn() {
    const s = state.solo;
    const dw = s.dw;
    if (!dw || s.over || s.thinking || s.dwAnim || dw.status !== 'playing' || dw.turn !== 0) return;
    const next = G.diceWarsEndTurn(dw, 0);
    if (!next) return;
    const prev = dw;
    s.dw = next;
    s.dwSelected = -1;
    haptic('impact', 'light');
    presentSoloDice(next, prev);
  }

  function finishSoloDice() {
    const s = state.solo;
    const dw = s.dw;
    s.over = true;
    s.thinking = false;
    s.result = { winner: dw.winner === 0 ? 'human' : 'ai', player: dw.winner };
    if (dw.winner === 0) s.scores.win++;
    else s.scores.loss++;
    haptic('notification', dw.winner === 0 ? 'success' : 'error');
    gameSound.play(dw.winner === 0 ? 'victory' : 'defeat');
    renderSolo();
  }

  /**
   * Звуки хода в крестиках (в т.ч. супер): знак X/O, закрытие малого поля
   * и, если ход завершил партию, мелодия исхода. moveCtx — { symbol, beforeView }
   * для только что сделанного хода (beforeView — вид супер-поля до хода).
   */
  function playSoloTttSounds(moveCtx, result) {
    const s = state.solo;
    const ctx = moveCtx || {};
    if (ctx.symbol === 'X' || ctx.symbol === 'O') {
      gameSound.play(markSoundFor(ctx.symbol));
    }
    if (s.mode === 'super' && ctx.beforeView) {
      const afterView = G.getSuperView(s.board, s.nextBoard);
      let closed = null;
      for (let b = 0; b < 9; b++) {
        if (!ctx.beforeView.localResults[b] && afterView.localResults[b]) {
          closed = afterView.localResults[b];
          break;
        }
      }
      // Если ход сразу завершил всю партию, звучит только мелодия исхода.
      if (closed && !result) {
        gameSound.play(closed.winner === 'draw' ? 'local-draw' : 'local-win', 0.09);
      }
    }
    if (result) {
      gameSound.play(resultSoundFor(result.winner, s.human), 0.22);
    }
  }

  function finishSoloOrContinue(moveCtx) {
    const s = state.solo;
    const result = soloGameResult();
    playSoloTttSounds(moveCtx, result);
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
    if (s.over || s.thinking || soloTurn() !== s.human) return;

    let beforeView = null;
    if (s.mode === 'super') {
      beforeView = G.getSuperView(s.board, s.nextBoard);
      const res = G.applySuperMove(s.board, s.nextBoard, index, s.human);
      if (!res) return;
      s.board = res.board;
      s.nextBoard = res.nextBoard;
    } else {
      if (s.board[index]) return;
      const next = G.applyMove(s.board, index, s.human);
      if (!next) return;
      s.board = next;
    }
    s.last = index;
    haptic('impact', 'light');
    finishSoloOrContinue({ symbol: s.human, beforeView });
  }

  function aiSoloMove() {
    const s = state.solo;
    if (s.mode === 'dicewars') {
      const dw = s.dw;
      if (!dw || s.over || s.dwAnim || dw.status !== 'playing') return;
      if (dw.turn === 0) {
        s.thinking = false;
        renderSolo();
        return;
      }
      const player = dw.turn;
      const action = G.chooseDiceWarsAIAction(dw, player, s.difficulty);
      let next = null;
      if (action.type === 'attack') next = G.diceWarsAttack(dw, player, action.from, action.to);
      if (!next) next = G.diceWarsEndTurn(dw, player);
      if (!next) {
        s.thinking = false;
        renderSolo();
        return;
      }
      const prev = dw;
      s.dw = next;
      presentSoloDice(next, prev);
      return;
    }

    s.thinking = false;
    if (s.over) return;
    const ai = G.other(s.human);
    let index;
    let beforeView = null;
    if (s.mode === 'super') {
      beforeView = G.getSuperView(s.board, s.nextBoard);
      index = G.chooseSuperAIMove(s.board, s.nextBoard, ai, s.difficulty);
      const res = index >= 0 ? G.applySuperMove(s.board, s.nextBoard, index, ai) : null;
      if (!res) {
        s.thinking = false;
        renderSolo();
        return;
      }
      s.board = res.board;
      s.nextBoard = res.nextBoard;
    } else {
      index = G.chooseAIMove(s.board, ai, s.difficulty);
      if (index < 0) return;
      s.board = G.applyMove(s.board, index, ai);
    }
    s.last = index;
    haptic('impact', 'light');
    finishSoloOrContinue({ symbol: ai, beforeView });
  }

  function startSolo() {
    const s = state.solo;
    clearTimeout(state.aiTimer);
    if (s.dwAnim && s.dwAnim.handle) s.dwAnim.handle.cancel();
    s.dwAnim = null;
    dwClearAnimOverlay($('solo-dw-map-anim'));
    s.dwSelected = -1;
    s.dwFlashSeq = -1;
    if (s.mode === 'dicewars') {
      const total = Math.max(G.DW_MIN_PLAYERS, Math.min(G.DW_MAX_PLAYERS, Number(s.dwTotal) || 4));
      s.dwTotal = total;
      const players = [{ name: 'Вы', isNpc: false }];
      for (let i = 1; i < total; i++) players.push({ name: 'Бот ' + i, isNpc: true });
      s.dw = G.createDiceWarsState({ players });
      s.dwShown = s.dw;
      s.board = G.createBoard();
      s.nextBoard = null;
      s.last = -1;
      s.over = false;
      s.result = null;
      s.thinking = s.dw.turn !== 0;
      renderSolo();
      if (s.thinking) scheduleSoloAI(DW_TIMING.aiStart);
      return;
    }
    s.dw = null;
    s.dwShown = null;
    s.board = s.mode === 'super' ? G.createSuperBoard() : G.createBoard();
    s.nextBoard = null;
    s.last = -1;
    s.over = false;
    s.result = null;
    s.thinking = s.human === 'O';
    renderSolo();
    gameSound.play('start');
    if (s.thinking) {
      state.aiTimer = setTimeout(aiSoloMove, 380);
    }
  }

  /* ---------- Онлайн-лобби ---------- */

  function syncCreateModeUI() {
    const isDice = state.createMode === 'dicewars';
    document.querySelectorAll('#create-mode button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === state.createMode);
    });
    $('create-rules').classList.toggle('hidden', state.createMode !== 'super');
    $('create-dw-rules').classList.toggle('hidden', !isDice);
    $('create-dw-settings').classList.toggle('hidden', !isDice);
    $('create-symbol-block').classList.toggle('hidden', isDice);
    if (isDice) updateCreateDWUI();
  }

  /** Настройки DiceWars при создании комнаты: число сторон и количество NPC. */
  function updateCreateDWUI() {
    const dw = state.createDW;
    dw.total = Math.max(2, Math.min(8, Number(dw.total) || 4));
    dw.npc = Math.max(0, Math.min(dw.total - 1, Number(dw.npc) || 0));

    $('create-dw-total').querySelectorAll('button').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.total) === dw.total);
    });

    const npcBox = $('create-dw-npc');
    npcBox.innerHTML = '';
    for (let n = 0; n <= dw.total - 1; n++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.npc = String(n);
      btn.textContent = String(n);
      if (n === dw.npc) btn.classList.add('active');
      npcBox.appendChild(btn);
    }

    const humans = dw.total - dw.npc;
    const others = humans - 1;
    let summary;
    if (humans === 1) {
      summary = 'Людей: 1 (только вы) · NPC: ' + dw.npc + '. Партия начнётся сразу после создания комнаты.';
    } else {
      summary = 'Людей: ' + humans + ' (вы и ещё ' + others + ' ' +
        dwPlural(others, ['игрок', 'игрока', 'игроков']) + ') · NPC: ' + dw.npc +
        '. Партия начнётся, когда все люди войдут в комнату.';
    }
    $('create-dw-summary').textContent = summary;
  }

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
    $('selected-room-mode').textContent = modeName(room.mode);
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
      let meta;
      if (room.mode === 'dicewars') {
        meta = modeName(room.mode) + ' · люди ' + room.playersCount + ' из ' + room.humanSlots +
          ' · NPC ' + room.npcCount + ' · всего сторон ' + room.totalPlayers;
      } else {
        meta = modeName(room.mode) + ' · Игроков: ' + room.playersCount + ' из 2';
      }
      btn.innerHTML =
        '<div><div class="room-item-name">' + escapeHTML(room.name) + '</div>' +
        '<div class="room-item-meta">' + escapeHTML(meta) + '</div></div>' +
        '<span class="badge ' + badge.cls + '">' + badge.text + '</span>';
      btn.addEventListener('click', () => selectRoom(room));
      container.appendChild(btn);
    }
  }

  async function loadRooms(query, silent) {
    try {
      const data = await api('/api/rooms?q=' + encodeURIComponent(query || ''));
      renderRooms(data.rooms);
      return data.rooms;
    } catch (err) {
      if (!silent) toast(err.message);
      return [];
    }
  }

  async function createRoom() {
    const name = $('create-name').value.trim();
    const password = $('create-password').value;
    if (name.length < 2) return toast('Название комнаты должно быть не короче 2 символов');
    if (password.length < 4) return toast('Пароль должен быть не короче 4 символов');
    try {
      const payload = { name, password, symbol: state.createSymbol, mode: state.createMode };
      if (state.createMode === 'dicewars') {
        payload.totalPlayers = state.createDW.total;
        payload.npcCount = state.createDW.npc;
        payload.difficulty = state.solo.difficulty;
      }
      const data = await api('/api/rooms', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      $('create-password').value = '';
      enterRoom(data.room);
      haptic('notification', 'success');
      if (state.createMode === 'dicewars' && data.room && data.room.status === 'playing') {
        toast('Партия DiceWars началась!');
      } else {
        toast('Комната создана! Передайте другу название и пароль');
      }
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

  /** Карточка участника DiceWars в комнате (человек, свободное место или NPC). */
  function dwRoomCard(room, index, stats) {
    const dw = room.dw;
    const humanSlots = room.humanSlots || 0;
    const active = Boolean(dw && dw.status === 'playing' && dw.turn === index);
    let name;
    let meta;
    let tag = '';
    let dead = false;
    let waiting = false;
    if (dw) {
      const p = dw.players[index];
      const isYou = room.youPlayer === index;
      name = isYou ? 'Вы' : p.name;
      dead = !p.alive;
      const st = stats ? stats[index] : null;
      if (!p.alive) meta = 'выбыл из игры';
      else meta = st ? (st.territories + ' обл. · ' + st.dice + ' куб. · +' + st.income) : '';
      if (p.isNpc) tag = 'NPC';
      else if (isYou) tag = 'вы';
    } else if (index < humanSlots) {
      const human = room.players.find((pl) => pl.slot === index);
      if (human) {
        const isYou = Boolean(human.you);
        name = isYou ? 'Вы' : human.name;
        tag = isYou ? 'вы' : (human.connected ? '' : 'не в сети');
        meta = 'ждём начала партии';
      } else {
        name = 'Ожидание игрока…';
        meta = 'свободное место';
        waiting = true;
      }
    } else {
      name = 'Бот ' + (index - humanSlots + 1);
      tag = 'NPC';
      meta = 'компьютер';
    }
    let cls = 'player-card dw-card';
    if (active) cls += ' active';
    if (dead) cls += ' dead';
    if (waiting) cls += ' waiting-card';
    const showStock = Boolean(dw && !dead && !waiting && stats && stats[index]);
    return '<div class="' + cls + '" data-p="' + index + '">' +
      '<div class="dw-card-top"><span class="dw-swatch" style="background:' + dwColor(index) + '"></span>' +
      '<span class="dw-player-name">' + escapeHTML(name) + '</span>' +
      (tag ? '<span class="player-tag">' + escapeHTML(tag) + '</span>' : '') + '</div>' +
      '<div class="dw-card-meta"><span class="dw-card-stats">' + escapeHTML(meta) + '</span>' +
      (showStock ? dwStockMarkup(stats[index].stock) : '') + '</div></div>';
  }

  function dwRoomStatus(room) {
    const dw = room.dw;
    if (room.status === 'waiting') {
      const have = room.players ? room.players.length : 0;
      const need = room.humanSlots || 0;
      return { text: 'Ждём игроков: ' + have + ' из ' + need, cls: '' };
    }
    if (!dw) return { text: '', cls: '' };
    if (room.status === 'finished') {
      const w = dw.players[dw.winner];
      let text;
      let cls;
      if (room.youPlayer === dw.winner) {
        text = 'Вы победили! 🎉';
        cls = 'win';
      } else {
        text = 'Победил ' + (w ? w.name : 'соперник');
        cls = 'lose';
      }
      const youVoted = room.rematchVotes.some((id) => room.you && id === room.you.id);
      const otherVoted = room.rematchVotes.some((id) => !room.you || id !== room.you.id);
      if (otherVoted && !youVoted) text += ' · предложен реванш';
      return { text, cls };
    }
    const current = dw.players[dw.turn];
    if (room.youPlayer === dw.turn) return { text: 'Ваш ход', cls: '' };
    if (current && current.isNpc) return { text: 'Ход компьютера: ' + current.name, cls: '' };
    const pl = room.players.find((p) => p.slot === dw.turn);
    if (pl && !pl.connected) {
      return { text: 'Игрок ' + (current ? current.name : '') + ' отключился, ждём его возвращения…', cls: '' };
    }
    return { text: 'Ход: ' + (current ? current.name : 'соперник'), cls: '' };
  }

  /** Сброс анимации и показанного состояния DiceWars в комнате (выход, реванш, смена комнаты). */
  function dwResetRoomDiceView() {
    if (state.roomDwAnim && state.roomDwAnim.handle) state.roomDwAnim.handle.cancel();
    state.roomDwAnim = null;
    state.roomDwShown = null;
    state.roomDwKey = '';
    state.roomDwSelected = -1;
    state.roomDwFlashSeq = -1;
    const overlay = $('room-dw-map-anim');
    if (overlay) dwClearAnimOverlay(overlay);
  }

  /**
   * Синхронизирует показываемое состояние карты с серверным: новое действие
   * проигрывается анимацией, пропущенные/сброшенные состояния — сразу.
   */
  function syncRoomDicePresentation(room) {
    const target = room.dw;
    const overlay = $('room-dw-map-anim');
    let shown = state.roomDwShown;
    if (!shown || shown.seed !== target.seed || target.actionSeq < shown.actionSeq) {
      if (state.roomDwAnim && state.roomDwAnim.handle) state.roomDwAnim.handle.cancel();
      state.roomDwAnim = null;
      dwClearAnimOverlay(overlay);
      state.roomDwShown = target;
      return;
    }
    const anim = state.roomDwAnim;
    if (anim) {
      if (anim.targetSeq === target.actionSeq) return;
      // Пока проигрывалось старое действие, пришло новое: тихо доводим старое до конца.
      state.roomDwAnim = null;
      state.roomDwShown = anim.target;
      anim.handle.cancel();
    }
    shown = state.roomDwShown;
    if (target.actionSeq <= shown.actionSeq) return;
    const la = target.lastAction;
    const canAnimate = Boolean(la && la.seq === target.actionSeq && shown.actionSeq + 1 === target.actionSeq &&
      (la.type === 'attack' || la.type === 'endTurn'));
    if (!canAnimate) {
      state.roomDwShown = target;
      return;
    }
    startRoomDiceAnim(room, target);
  }

  function startRoomDiceAnim(room, target) {
    const overlay = $('room-dw-map-anim');
    const map = G.getDiceWarsMap(target.seed);
    const la = target.lastAction;
    const roomId = room.id;
    const you = room.youPlayer;
    const nm = (i) => (i === you ? 'Вы' : (target.players[i] ? target.players[i].name : 'Игрок'));
    const anim = { targetSeq: target.actionSeq, kind: la.type, revealed: false, target, handle: null };
    state.roomDwAnim = anim;
    const onReveal = () => {
      anim.revealed = true;
      state.roomDwShown = target;
      if (state.roomDwAnim === anim && state.room && state.room.id === roomId) renderRoom(state.room);
    };
    const onDone = () => {
      if (state.roomDwAnim !== anim) return;
      state.roomDwAnim = null;
      state.roomDwShown = target;
      if (target.status === 'finished') {
        gameSound.play(target.winner === you ? 'victory' : 'defeat');
      }
      if (state.room && state.room.id === roomId) {
        renderRoom(state.room);
      }
    };
    if (la.type === 'attack') {
      anim.handle = dwStartAttackAnim(overlay, map, la,
        { attacker: nm(la.player), defender: nm(la.defender) }, onReveal, onDone);
    } else {
      anim.handle = dwStartEndTurnAnim(overlay, map, la,
        { player: nm(la.player), next: la.nextPlayer != null ? nm(la.nextPlayer) : '' },
        onReveal, () => {
          if (!la.finished) gameSound.play(la.nextPlayer === you ? 'turn' : 'click');
          onDone();
        });
    }
  }

  function renderRoomDice(room) {
    const dw = room.dw;
    const svg = $('room-dw-map');
    const endBtn = $('room-dw-end-turn');
    const note = $('room-dw-note');
    const overlay = $('room-dw-map-anim');
    if (!dw) {
      if (state.roomDwAnim && state.roomDwAnim.handle) state.roomDwAnim.handle.cancel();
      state.roomDwAnim = null;
      state.roomDwShown = null;
      dwClearAnimOverlay(overlay);
      svg.innerHTML = '';
      endBtn.disabled = true;
      note.textContent = 'Карта появится, когда в комнату войдут все игроки.';
      return;
    }
    if (state.roomDwKey !== room.id) {
      if (state.roomDwAnim && state.roomDwAnim.handle) state.roomDwAnim.handle.cancel();
      state.roomDwAnim = null;
      state.roomDwShown = null;
      dwClearAnimOverlay(overlay);
      state.roomDwKey = room.id;
      state.roomDwSelected = -1;
      state.roomDwFlashSeq = -1;
    }
    syncRoomDicePresentation(room);

    const shown = state.roomDwShown || dw;
    const anim = state.roomDwAnim;
    const you = room.youPlayer;
    const yourTurn = room.status === 'playing' && you >= 0 && dw.turn === you && !anim;
    let selected = -1;
    if (yourTurn && state.roomDwSelected >= 0 && dw.owner[state.roomDwSelected] === you &&
        dw.dice[state.roomDwSelected] >= 2 && G.getDiceWarsTargets(dw, state.roomDwSelected).length) {
      selected = state.roomDwSelected;
    }
    if (selected < 0) state.roomDwSelected = -1;
    const targets = selected >= 0 ? G.getDiceWarsTargets(dw, selected) : [];
    const la = shown.lastAction;
    const flash = Boolean(la && la.type === 'attack' && (!anim || anim.revealed));
    renderDiceMap(svg, shown, {
      selected,
      targets,
      canSelect: yourTurn,
      human: you,
      flash,
      onTerritory: (id) => onRoomDiceTerritory(room, id),
    });
    if (flash && la) state.roomDwFlashSeq = la.seq;
    endBtn.disabled = !yourTurn;

    if (dwAnimPending(anim)) {
      note.textContent = anim.kind === 'attack' ? 'Бросок кубиков…' : 'Начисление дохода…';
    } else if (dw.status === 'finished' && !anim) {
      note.textContent = 'Партия завершена.';
    } else if (yourTurn) {
      if (selected >= 0) {
        note.textContent = 'Область выделена. Атакуйте соседнюю чужую область с пунктирной рамкой или выберите другую свою область.';
      } else {
        note.textContent = dwLastActionText(shown, you) || 'Ваш ход. Выберите свою область с 2 и более кубиками.';
      }
    } else if (la && la.seq) {
      note.textContent = dwLastActionText(shown, you);
    } else {
      const cur = dw.players[dw.turn];
      note.textContent = cur ? ((cur.isNpc ? 'Ход компьютера: ' : 'Ход игрока: ') + cur.name) : '';
    }
  }

  function onRoomDiceTerritory(room, id) {
    const dw = room.dw;
    if (!dw || state.roomDwAnim || room.status !== 'playing' || dw.turn !== room.youPlayer) return;
    const you = room.youPlayer;
    if (dw.owner[id] === you) {
      const cur = state.roomDwSelected;
      if (cur === id) state.roomDwSelected = -1;
      else if (dw.dice[id] >= 2 && G.getDiceWarsTargets(dw, id).length) state.roomDwSelected = id;
      else state.roomDwSelected = -1;
      haptic('impact', 'light');
      gameSound.play('select');
      renderRoom(room);
      return;
    }
    const sel = state.roomDwSelected;
    if (sel < 0 || dw.owner[sel] !== you) return;
    const targets = G.getDiceWarsTargets(dw, sel);
    if (targets.indexOf(id) === -1) return;
    state.roomDwSelected = -1;
    haptic('impact', 'medium');
    submitDiceAction({ action: 'attack', from: sel, to: id });
  }

  function onRoomDiceEndTurn(room) {
    const dw = room.dw;
    if (!dw || state.roomDwAnim || room.status !== 'playing' || dw.turn !== room.youPlayer) return;
    state.roomDwSelected = -1;
    haptic('impact', 'light');
    submitDiceAction({ action: 'endTurn' });
  }

  function renderRoom(room) {
    const isDice = room.mode === 'dicewars';
    const isSuper = room.mode === 'super';
    const isRegular = !isDice && !isSuper;
    $('room-name').textContent = room.name;
    $('room-mode-label').textContent = isDice ? 'DICEWARS' : (isSuper ? 'СУПЕР 9×9' : 'ОБЫЧНЫЕ');
    $('room-rules').classList.toggle('hidden', !isSuper);
    $('room-dw-rules').classList.toggle('hidden', !isDice);
    $('room-regular-wrap').classList.toggle('hidden', !isRegular);
    $('room-super-wrap').classList.toggle('hidden', !isSuper);
    $('room-dw-wrap').classList.toggle('hidden', !isDice);
    $('room-board-note').classList.toggle('hidden', !isSuper);
    $('room-dw-note').classList.toggle('hidden', !isDice);
    $('room-players').classList.toggle('dw-mode', isDice);

    if (isDice) {
      const stats = room.dw ? G.getDiceWarsStats(room.dw) : null;
      let cards = '';
      for (let i = 0; i < (room.totalPlayers || 0); i++) cards += dwRoomCard(room, i, stats);
      $('room-players').innerHTML = cards;
    } else {
      $('room-players').innerHTML = playerCard(room, 'X') + playerCard(room, 'O');
    }

    const status = isDice ? dwRoomStatus(room) : roomStatusText(room);
    const statusEl = $('room-status');
    statusEl.textContent = status.text;
    statusEl.className = 'status-bar' + (status.cls ? ' ' + status.cls : '');

    if (isDice) {
      if (room.status === 'waiting') {
        const need = Math.max(0, (room.humanSlots || 0) - room.players.length);
        $('room-hint').textContent = `Сообщите другу название «${room.name}» и пароль. Ждём ещё ${need} ${dwPlural(need, ['игрока', 'игрока', 'игроков'])}.`;
      } else if (room.status === 'finished') {
        $('room-hint').textContent = 'Нажмите «Реванш», когда будете готовы сыграть ещё раз. Партия начнётся, когда реванш подтвердят все игроки.';
      } else {
        $('room-hint').textContent = 'Выберите свою область с 2+ кубиками, затем соседнюю чужую область для атаки. За ход можно атаковать сколько угодно раз.';
      }
    } else if (room.status === 'waiting') {
      $('room-hint').textContent = `Сообщите другу название «${room.name}» и пароль, чтобы он нашёл комнату`;
    } else {
      $('room-hint').textContent = 'Скопируйте название комнаты и отправьте другу вместе с паролем';
    }

    const youVoted = room.you && room.rematchVotes.includes(room.you.id);
    const opponentVoted = room.rematchVotes.some((id) => !room.you || id !== room.you.id);
    const rematchBtn = $('btn-rematch');
    rematchBtn.classList.toggle('hidden', room.status !== 'finished');
    rematchBtn.disabled = Boolean(youVoted);
    if (isDice) {
      const votes = room.rematchVotes.length;
      const total = room.players.length;
      rematchBtn.textContent = youVoted
        ? `Реванш предложен (${votes}/${total}) · ждём остальных`
        : (opponentVoted ? `Принять реванш (${votes}/${total})` : 'Реванш');
    } else {
      rematchBtn.textContent = youVoted
        ? 'Реванш предложен · ждём ответа'
        : (opponentVoted ? 'Принять реванш' : 'Реванш');
    }

    if (isDice) {
      renderRoomDice(room);
      updateResumeButton();
      return;
    }

    const interactive = room.status === 'playing' && Boolean(room.you) && room.turn === room.you.symbol;
    if (isSuper) {
      const view = G.getSuperView(room.board, room.nextBoard);
      const allowedBoards = room.status === 'playing' && !view.over ? view.allowedBoards : [];
      renderSuperBoard($('room-super-board'), room.board, {
        view,
        allowedBoards,
        last: room.lastMove,
        interactive: interactive && !view.over,
        globalWinLine: room.winLine,
        onCell: (index) => {
          haptic('impact', 'light');
          submitMove(index);
        },
      });
      $('room-board-note').textContent = superBoardNote(view, room.status === 'waiting');
    } else {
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
    }
    updateResumeButton();
  }

  /* ---------- Звуки онлайн-партий (крестики, супер и DiceWars) ---------- */

  function snapshotRoomSound(room) {
    return {
      roomId: room.id,
      movesCount: room.movesCount || 0,
      lastMove: typeof room.lastMove === 'number' ? room.lastMove : -1,
      status: room.status,
      winner: room.winner || null,
      board: room.mode !== 'dicewars' && Array.isArray(room.board) ? room.board.slice() : null,
      nextBoard: room.mode === 'super' && Array.isArray(room.nextBoard) ? room.nextBoard.slice() : null,
    };
  }

  /**
   * Звуковое сопровождение нового состояния комнаты: ход (знак X/O),
   * закрытие малого поля в супер-режиме, старт партии/реванша и исход партии.
   * silent=true — только запомнить состояние (вход в комнату, экран меню).
   */
  function updateRoomSounds(room, silent) {
    const prev = state.roomSound;
    const snap = snapshotRoomSound(room);
    state.roomSound = snap;
    if (silent || room.mode === 'dicewars') return;
    if (!prev || prev.roomId !== room.id) {
      // Первый вход в комнату: если партия уже стартует с нуля ходов
      // (например, второй игрок только что вошёл) — звучит тон начала.
      if (room.status === 'playing' && snap.movesCount === 0) gameSound.play('start');
      return;
    }
    const mySymbol = room.you ? room.you.symbol : null;
    // Старт новой партии: из ожидания игрока или после реванша.
    if (room.status === 'playing' && (prev.status !== 'playing' || snap.movesCount < prev.movesCount)) {
      gameSound.play('start');
      return;
    }
    if (snap.movesCount > prev.movesCount && snap.lastMove >= 0 && Array.isArray(snap.board)) {
      const symbol = snap.board[snap.lastMove];
      if (symbol === 'X' || symbol === 'O') gameSound.play(markSoundFor(symbol));
      const finishedNow = room.status === 'finished' && Boolean(snap.winner);
      if (room.mode === 'super' && prev.board && !finishedNow) {
        const beforeView = G.getSuperView(prev.board, prev.nextBoard);
        const afterView = G.getSuperView(snap.board, snap.nextBoard);
        for (let b = 0; b < 9; b++) {
          if (!beforeView.localResults[b] && afterView.localResults[b]) {
            gameSound.play(afterView.localResults[b].winner === 'draw' ? 'local-draw' : 'local-win', 0.09);
            break;
          }
        }
      }
      if (finishedNow) gameSound.play(resultSoundFor(snap.winner, mySymbol), 0.22);
      return;
    }
    if (prev.status === 'playing' && room.status === 'finished' && snap.winner) {
      gameSound.play(resultSoundFor(snap.winner, mySymbol));
    }
  }

  function enterRoom(room) {
    if (!room) return;
    const version = Number(room.version) || 0;
    const currentVersion = state.room ? (Number(state.room.version) || 0) : -1;
    // Устаревший ответ (например, HTTP-опрос, отправленный до WebSocket-обновления)
    // не должен откатывать доску назад.
    if (state.room && state.room.id === room.id && version < currentVersion) return;
    const key = `${room.id}:${version}`;
    // То же состояние уже отрисовано — не перерисовываем доску зря.
    if (state.room && state.roomKey === key) return;

    const wasWaiting = state.room && state.room.status === 'waiting';
    state.room = room;
    state.roomKey = key;
    if (wasWaiting && room.status === 'playing') {
      haptic('notification', 'success');
    }
    if (state.screen === 'menu' && !(wasWaiting && room.status === 'playing')) {
      // Если пользователь отошёл в меню, не дёргаем экран на каждый ход,
      // но при начале партии возвращаем к доске.
      updateRoomSounds(room, true);
      updateResumeButton();
      return;
    }
    showScreen('room');
    updateRoomSounds(room);
  }

  async function leaveRoom() {
    state.syncPaused = true;
    try {
      await api('/api/rooms/leave', { method: 'POST' });
    } catch { /* сервер и так отключит при закрытии */ }
    state.room = null;
    state.roomKey = '';
    state.roomSound = null;
    dwResetRoomDiceView();
    state.syncPaused = false;
    $('join-box').classList.add('hidden');
    state.selectedRoom = null;
    showScreen('online');
    toast('Вы покинули комнату');
  }

  /*
   * Ходы и реванш отправляются по HTTP (POST /api/move, /api/rematch).
   * Сервер авторитетно применяет ход и рассылает room_state по WebSocket,
   * а второй игрок дополнительно получает состояние опросом /api/roomState.
   * Так партия работает, даже если хостинг режет WebSocket-соединения.
   */
  async function submitMove(index) {
    try {
      const data = await api('/api/move', {
        method: 'POST',
        body: JSON.stringify({ index }),
      });
      if (data.room) enterRoom(data.room);
    } catch (err) {
      toast(err.message);
      haptic('notification', 'error');
      gameSound.play('error');
      syncRoomState(true);
    }
  }

  /** Ход DiceWars: { action: 'attack', from, to } или { action: 'endTurn' }. */
  async function submitDiceAction(payload) {
    try {
      const data = await api('/api/move', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (data.room) enterRoom(data.room);
    } catch (err) {
      toast(err.message);
      haptic('notification', 'error');
      gameSound.play('error');
      state.roomDwSelected = -1;
      if (state.room) renderRoom(state.room);
      syncRoomState(true);
    }
  }

  async function submitRematch() {
    try {
      const data = await api('/api/rematch', { method: 'POST' });
      if (data.room) enterRoom(data.room);
    } catch (err) {
      toast(err.message);
    }
  }

  /* ---------- Синхронизация: WebSocket + резервный HTTP-опрос ---------- */

  function authPayload() {
    if (state.mode === 'dev') {
      return { type: 'auth', devId: state.devId, devName: state.devName };
    }
    return { type: 'auth', initData: (tg && tg.initData) || '' };
  }

  function scheduleReconnect() {
    if (state.authFailed) return;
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
          state.roomKey = '';
          state.roomSound = null;
          dwResetRoomDiceView();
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
    if (state.authFailed) return;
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

  /*
   * Резервная синхронизация через обычный HTTP. Работает всегда, когда доступен
   * REST API, и не зависит от того, пропускает ли хостинг WebSocket /ws.
   */
  async function syncRoomState(silent) {
    if (state.syncPaused || state.syncBusy) return;
    state.syncBusy = true;
    try {
      const data = await api('/api/roomState');
      if (state.syncPaused) return;
      if (!state.authed) {
        setConnectionLabel(state.mode === 'dev' ? `Dev-режим · ${state.devId}` : 'Онлайн');
      }
      const room = data.room || null;
      if (room) {
        enterRoom(room);
      } else if (state.room) {
        state.room = null;
        state.roomKey = '';
        state.roomSound = null;
        dwResetRoomDiceView();
        $('join-box').classList.add('hidden');
        state.selectedRoom = null;
        if (state.screen === 'room') {
          showScreen('online');
          toast('Комната больше недоступна');
        } else {
          updateResumeButton();
        }
      }
    } catch (err) {
      if (!silent) toast(err.message);
    } finally {
      state.syncBusy = false;
    }
  }

  function startSync() {
    if (state.syncTimer) return;
    state.syncTimer = setInterval(() => {
      state.syncTick = (state.syncTick + 1) % 5;
      syncRoomState(true);
      if (state.syncTick === 0 && !document.hidden && state.screen === 'online' &&
          state.onlineTab === 'join' && !state.selectedRoom) {
        loadRooms($('search-query').value, true);
      }
    }, 1200);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) syncRoomState(true);
    });
    window.addEventListener('online', () => syncRoomState(true));
  }

  /* ---------- Привязка событий и запуск ---------- */

  function bindEvents() {
    $('btn-theme').addEventListener('click', toggleTheme);
    const soundBtn = $('btn-sound');
    if (soundBtn) {
      soundBtn.addEventListener('click', () => {
        gameSound.unlock();
        gameSound.toggle();
        syncSoundButton();
        haptic('impact', 'light');
      });
    }
    // Звук в браузере можно включить только после жеста пользователя.
    document.addEventListener('pointerdown', () => gameSound.unlock(), { passive: true });
    syncSoundButton();
    const goMenu = () => showScreen('menu');
    $('btn-home').addEventListener('click', goMenu);
    document.querySelectorAll('.btn-to-menu').forEach((btn) => btn.addEventListener('click', goMenu));

    $('btn-solo').addEventListener('click', () => { startSolo(); showScreen('solo'); });
    $('btn-online').addEventListener('click', () => showScreen('online'));
    $('btn-back-to-room').addEventListener('click', () => {
      if (state.room) showScreen('room');
    });

    $('solo-mode').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-mode]');
      if (!btn || btn.dataset.mode === state.solo.mode) return;
      state.solo.mode = btn.dataset.mode;
      startSolo();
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
    $('solo-dw-total').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-total]');
      if (!btn) return;
      const total = Number(btn.dataset.total);
      if (total === state.solo.dwTotal) return;
      state.solo.dwTotal = total;
      startSolo();
    });
    $('solo-dw-end-turn').addEventListener('click', onSoloDiceEndTurn);
    $('btn-solo-new').addEventListener('click', startSolo);
    $('btn-solo-reset-score').addEventListener('click', () => {
      state.solo.scores = { win: 0, draw: 0, loss: 0 };
      startSolo();
    });

    $('online-tabs').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-tab]');
      if (btn) setOnlineTab(btn.dataset.tab);
    });
    $('create-mode').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-mode]');
      if (!btn) return;
      state.createMode = btn.dataset.mode;
      syncCreateModeUI();
    });
    $('create-symbol').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-symbol]');
      if (!btn) return;
      state.createSymbol = btn.dataset.symbol;
      $('create-symbol').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
    });
    $('create-dw-total').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-total]');
      if (!btn) return;
      state.createDW.total = Number(btn.dataset.total);
      updateCreateDWUI();
    });
    $('create-dw-npc').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-npc]');
      if (!btn) return;
      state.createDW.npc = Number(btn.dataset.npc);
      updateCreateDWUI();
    });
    $('room-dw-end-turn').addEventListener('click', () => {
      if (state.room) onRoomDiceEndTurn(state.room);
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

    syncCreateModeUI();

    window.addEventListener('resize', () => {
      if (state.screen === 'solo' && state.solo.mode === 'regular') {
        drawWinLine($('solo-board'), $('solo-win-line'), state.solo.result && state.solo.result.line);
      } else if (state.screen === 'room' && state.room && (state.room.mode === 'regular' || !state.room.mode)) {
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
    startSync();
  }

  init();
})();
