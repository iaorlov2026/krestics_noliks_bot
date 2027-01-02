'use strict';

const crypto = require('crypto');
const {
  X, O, createBoard, other, applyMove, getResult,
  createSuperBoard, applySuperMove,
  createDiceWarsState, diceWarsAttack, diceWarsEndTurn, chooseDiceWarsAIAction,
  DW_MIN_PLAYERS, DW_MAX_PLAYERS,
} = require('./game');

const DISCONNECT_GRACE_MS = 60000;
const MAX_NAME_LENGTH = 32;
const MIN_NAME_LENGTH = 2;
const MIN_PASSWORD_LENGTH = 4;
const MAX_PASSWORD_LENGTH = 64;
// Задержки ходов NPC в DiceWars (можно ускорить в тестах через окружение).
// Темп ходов NPC: с запасом на анимацию броска и звук у клиента.
const DW_NPC_STEP_DELAY_MS = Math.max(10, Number(process.env.DICE_NPC_DELAY_MS) || 1200);
const DW_NPC_FIRST_DELAY_MS = DW_NPC_STEP_DELAY_MS + (Number(process.env.DICE_NPC_DELAY_MS) ? 0 : 400);

function httpError(status, message, code) {
  const err = new Error(message);
  err.status = status;
  err.code = code || 'BAD_REQUEST';
  return err;
}

function sanitizeText(value, maxLength) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 32).toString('hex');
  return { salt, hash };
}

function checkPassword(password, stored) {
  const candidate = crypto.scryptSync(password, stored.salt, 32);
  const expected = Buffer.from(stored.hash, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

function shortId() {
  return crypto.randomBytes(6).toString('hex');
}

/** Режим партии: обычные, супер-крестики-нолики или DiceWars. */
function normalizeMode(value) {
  if (value === 'super') return 'super';
  if (value === 'dicewars') return 'dicewars';
  return 'regular';
}

function clampInt(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function userDisplayName(user) {
  return `${user.first_name || 'Игрок'}${user.last_name ? ' ' + user.last_name : ''}`.trim().slice(0, 32);
}

function createRoomManager() {
  /** @type {Map<string, object>} roomId -> room */
  const rooms = new Map();
  /** @type {Map<string, string>} lowercaseName -> roomId */
  const byName = new Map();
  /** @type {Map<string, string>} userId -> roomId */
  const userRoom = new Map();
  /** @type {Map<string, {count:number, resetAt:number}>} userId -> throttle */
  const failedJoins = new Map();

  function getRoom(roomId) {
    return rooms.get(roomId) || null;
  }

  function publicState(room, viewerId) {
    const isDice = room.mode === 'dicewars';
    const players = Array.from(room.players.values()).map((p) => ({
      id: p.user.id,
      name: `${p.user.first_name}${p.user.last_name ? ' ' + p.user.last_name : ''}`.trim(),
      username: p.user.username || '',
      photo_url: p.user.photo_url || '',
      symbol: p.symbol || null,
      slot: p.slot == null ? null : p.slot,
      colorIndex: p.colorIndex == null ? null : p.colorIndex,
      connected: p.connected,
      you: p.user.id === viewerId,
    }));
    const self = players.find((p) => p.you) || null;
    let dw = null;
    if (isDice && room.dw) {
      const s = room.dw;
      dw = {
        seed: s.seed,
        totalPlayers: s.totalPlayers,
        players: s.players.map((p) => ({
          name: p.name,
          isNpc: p.isNpc,
          color: p.color,
          alive: p.alive,
        })),
        order: s.order.slice(),
        owner: s.owner.slice(),
        dice: s.dice.slice(),
        stock: s.stock.slice(),
        turn: s.turn,
        turnNumber: s.turnNumber,
        actionSeq: s.actionSeq,
        status: s.status,
        winner: s.winner,
        lastAction: s.lastAction ? Object.assign({}, s.lastAction) : null,
      };
    }
    return {
      id: room.id,
      name: room.name,
      mode: room.mode,
      status: room.status,
      board: isDice ? [] : room.board.slice(),
      nextBoard: room.mode === 'super' ? room.nextBoard : null,
      turn: isDice ? null : room.turn,
      winner: isDice ? null : room.winner,
      winLine: isDice ? null : (room.winLine ? room.winLine.slice() : null),
      movesCount: room.movesCount,
      lastMove: room.lastMove,
      startingSymbol: room.startingSymbol,
      rematchVotes: Array.from(room.rematchVotes),
      players,
      you: self,
      createdAt: room.createdAt,
      version: room.version || 0,
      // DiceWars
      dw,
      youPlayer: isDice && self ? self.slot : -1,
      totalPlayers: isDice ? room.totalPlayers : null,
      npcCount: isDice ? room.npcCount : null,
      humanSlots: isDice ? room.humanSlots : null,
    };
  }

  function send(socket, message) {
    if (socket && socket.readyState === 1) {
      try {
        socket.send(JSON.stringify(message));
      } catch {
        // сокет уже закрыт
      }
    }
  }

  function broadcast(room) {
    // Монотонная версия состояния: клиент отбрасывает устаревшие ответы
    // (например, если HTTP-опрос пришёл позже более свежего WebSocket-события).
    room.version = (room.version || 0) + 1;
    for (const player of room.players.values()) {
      send(player.socket, {
        type: 'room_state',
        room: publicState(room, player.user.id),
      });
    }
  }

  function clearDisconnectTimer(player) {
    if (player.disconnectTimer) {
      clearTimeout(player.disconnectTimer);
      player.disconnectTimer = null;
    }
  }

  function removeRoom(room) {
    clearNpcTimer(room);
    for (const player of room.players.values()) {
      clearDisconnectTimer(player);
      if (userRoom.get(player.user.id) === room.id) {
        userRoom.delete(player.user.id);
      }
    }
    rooms.delete(room.id);
    if (byName.get(room.nameKey) === room.id) {
      byName.delete(room.nameKey);
    }
  }

  function clearNpcTimer(room) {
    if (room.npcTimer) {
      clearTimeout(room.npcTimer);
      room.npcTimer = null;
    }
  }

  function resetBoard(room, startingSymbol) {
    clearNpcTimer(room);
    room.rematchVotes.clear();
    room.winner = null;
    room.winLine = null;
    room.movesCount = 0;
    room.lastMove = -1;
    room.status = 'waiting';
    if (room.mode === 'dicewars') {
      room.dw = null;
      room.turn = null;
      room.startingSymbol = null;
      room.board = [];
      room.nextBoard = null;
      room.npcTurnPlayer = -1;
      room.npcStepsInTurn = 0;
      return;
    }
    room.board = room.mode === 'super' ? createSuperBoard() : createBoard();
    room.nextBoard = null;
    room.turn = startingSymbol;
    room.startingSymbol = startingSymbol;
  }

  /** Собирает участников DiceWars (пользователи по слотам + NPC) и начинает партию. */
  function startDiceWarsGame(room) {
    clearNpcTimer(room);
    const players = [];
    for (let slot = 0; slot < room.humanSlots; slot++) {
      let human = null;
      for (const p of room.players.values()) {
        if (p.slot === slot) {
          human = p;
          break;
        }
      }
      if (!human) return false;
      players.push({ name: userDisplayName(human.user), isNpc: false });
    }
    for (let i = 0; i < room.npcCount; i++) {
      players.push({ name: `Бот ${i + 1}`, isNpc: true });
    }
    room.dw = createDiceWarsState({ players });
    room.status = 'playing';
    room.turn = null;
    room.winner = null;
    room.winLine = null;
    room.movesCount = 0;
    room.lastMove = -1;
    room.npcTurnPlayer = -1;
    room.npcStepsInTurn = 0;
    room.rematchVotes.clear();
    scheduleNpc(room);
    return true;
  }

  /** Планирует очередной ход NPC, если сейчас его очередь. */
  function scheduleNpc(room) {
    if (room.mode !== 'dicewars' || room.status !== 'playing' || !room.dw || room.npcTimer) return;
    const current = room.dw.players[room.dw.turn];
    if (!current || !current.isNpc) return;
    const firstStep = room.npcTurnPlayer !== room.dw.turn;
    const delay = firstStep ? DW_NPC_FIRST_DELAY_MS : DW_NPC_STEP_DELAY_MS;
    room.npcTimer = setTimeout(() => {
      room.npcTimer = null;
      npcStep(room);
    }, delay);
    if (room.npcTimer.unref) room.npcTimer.unref();
  }

  function npcStep(room) {
    if (room.mode !== 'dicewars' || room.status !== 'playing' || !room.dw) return;
    if (!rooms.has(room.id)) return;
    const current = room.dw.players[room.dw.turn];
    if (!current || !current.isNpc) return;
    if (room.npcTurnPlayer !== room.dw.turn) {
      room.npcTurnPlayer = room.dw.turn;
      room.npcStepsInTurn = 0;
    }
    let next = null;
    let attacked = false;
    if (room.npcStepsInTurn >= 80) {
      next = diceWarsEndTurn(room.dw, room.dw.turn);
    } else {
      const action = chooseDiceWarsAIAction(room.dw, room.dw.turn, room.aiDifficulty || 'medium');
      if (action.type === 'attack') {
        next = diceWarsAttack(room.dw, room.dw.turn, action.from, action.to);
        attacked = Boolean(next);
      }
      if (!next) {
        next = diceWarsEndTurn(room.dw, room.dw.turn);
      } else if (attacked) {
        room.npcStepsInTurn += 1;
      }
    }
    if (!next) return;
    if (next.lastAction && next.lastAction.type === 'endTurn') {
      room.npcStepsInTurn = 0;
    }
    room.dw = next;
    room.movesCount += 1;
    room.winner = null;
    room.winLine = null;
    if (next.status === 'finished') {
      room.status = 'finished';
    }
    broadcast(room);
    scheduleNpc(room);
  }

  /** Покинуть комнату. Если остался один игрок — комната переходит в режим ожидания нового соперника. */
  function leaveRoom(userId) {
    const roomId = userRoom.get(userId);
    if (!roomId) return false;
    const room = rooms.get(roomId);
    userRoom.delete(userId);
    if (!room) return false;

    const player = room.players.get(userId);
    if (player) clearDisconnectTimer(player);
    room.players.delete(userId);

    if (room.players.size === 0) {
      removeRoom(room);
      return true;
    }

    if (room.mode === 'dicewars') {
      // Слоты людей всегда идут подряд с 0, чтобы новый участник занял
      // следующий свободный слот, а все humanSlots мест были заполнимы.
      const rest = Array.from(room.players.values()).sort((a, b) => a.slot - b.slot);
      rest.forEach((p, idx) => {
        p.slot = idx;
        p.colorIndex = idx;
      });
      resetBoard(room, null);
      broadcast(room);
      return true;
    }

    const remaining = Array.from(room.players.values())[0];
    resetBoard(room, remaining.symbol);
    room.status = 'waiting';
    broadcast(room);
    return true;
  }

  function createRoom(user, input) {
    const name = sanitizeText(input.name, MAX_NAME_LENGTH);
    const password = String(input.password == null ? '' : input.password);
    const symbol = input.symbol === O ? O : X;
    const mode = normalizeMode(input.mode);

    if (name.length < MIN_NAME_LENGTH) {
      throw httpError(400, `Название комнаты должно быть не короче ${MIN_NAME_LENGTH} символов`, 'INVALID_NAME');
    }
    if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
      throw httpError(400, `Пароль должен быть от ${MIN_PASSWORD_LENGTH} до ${MAX_PASSWORD_LENGTH} символов`, 'INVALID_PASSWORD');
    }

    const nameKey = name.toLowerCase();
    if (byName.has(nameKey)) {
      throw httpError(409, 'Комната с таким названием уже существует. Выберите другое название', 'NAME_TAKEN');
    }

    leaveRoom(user.id);

    const isDice = mode === 'dicewars';
    let totalPlayers = null;
    let npcCount = null;
    let humanSlots = null;
    let aiDifficulty = null;
    if (isDice) {
      totalPlayers = clampInt(input.totalPlayers, DW_MIN_PLAYERS, DW_MAX_PLAYERS, 4);
      const defaultNpc = Math.max(0, totalPlayers - 2);
      npcCount = input.npcCount === undefined || input.npcCount === null
        ? defaultNpc
        : clampInt(input.npcCount, 0, totalPlayers - 1, defaultNpc);
      humanSlots = totalPlayers - npcCount;
      aiDifficulty = input.difficulty === 'easy' || input.difficulty === 'hard' ? input.difficulty : 'medium';
    }

    const room = {
      id: shortId(),
      name,
      nameKey,
      mode,
      password: hashPassword(password),
      createdAt: Date.now(),
      players: new Map(),
      board: isDice ? [] : (mode === 'super' ? createSuperBoard() : createBoard()),
      nextBoard: null,
      status: 'waiting',
      turn: isDice ? null : symbol,
      startingSymbol: isDice ? null : symbol,
      winner: null,
      winLine: null,
      movesCount: 0,
      lastMove: -1,
      rematchVotes: new Set(),
      version: 0,
      // DiceWars
      totalPlayers,
      npcCount,
      humanSlots,
      aiDifficulty,
      dw: null,
      npcTimer: null,
      npcTurnPlayer: -1,
      npcStepsInTurn: 0,
    };

    room.players.set(user.id, {
      user,
      symbol: isDice ? null : symbol,
      slot: isDice ? 0 : null,
      colorIndex: isDice ? 0 : null,
      connected: true,
      socket: null,
      disconnectTimer: null,
    });
    userRoom.set(user.id, room.id);
    rooms.set(room.id, room);
    byName.set(nameKey, room.id);

    // В DiceWars, если все места — люди (например, 1 игрок + NPC), партия
    // стартует сразу после создания комнаты.
    if (isDice && room.players.size === room.humanSlots) {
      startDiceWarsGame(room);
    }

    return publicState(room, user.id);
  }

  function checkJoinThrottle(userId) {
    const now = Date.now();
    const entry = failedJoins.get(userId);
    if (!entry || entry.resetAt < now) {
      failedJoins.set(userId, { count: 0, resetAt: now + 60000 });
      return;
    }
    if (entry.count >= 8) {
      throw httpError(429, 'Слишком много неверных попыток. Подождите минуту', 'TOO_MANY_ATTEMPTS');
    }
  }

  function registerFailedJoin(userId) {
    const now = Date.now();
    const entry = failedJoins.get(userId);
    if (!entry || entry.resetAt < now) {
      failedJoins.set(userId, { count: 1, resetAt: now + 60000 });
    } else {
      entry.count += 1;
    }
  }

  function joinRoom(user, input) {
    const query = sanitizeText(input.name, MAX_NAME_LENGTH).toLowerCase();
    const password = String(input.password == null ? '' : input.password);
    if (!query) {
      throw httpError(400, 'Введите название комнаты', 'INVALID_NAME');
    }

    const room = rooms.get(byName.get(query));
    if (!room) {
      registerFailedJoin(user.id);
      throw httpError(404, 'Комната с таким названием не найдена', 'ROOM_NOT_FOUND');
    }

    checkJoinThrottle(user.id);
    if (!checkPassword(password, room.password)) {
      registerFailedJoin(user.id);
      throw httpError(401, 'Неверный пароль комнаты', 'WRONG_PASSWORD');
    }
    failedJoins.delete(user.id);

    if (room.players.has(user.id)) {
      return publicState(room, user.id);
    }

    if (room.mode === 'dicewars') {
      if (room.players.size >= room.humanSlots) {
        throw httpError(409, 'В комнате уже собраны все игроки', 'ROOM_FULL');
      }
      leaveRoom(user.id);
      const usedSlots = new Set(Array.from(room.players.values()).map((p) => p.slot));
      let slot = 0;
      while (usedSlots.has(slot)) slot++;
      room.players.set(user.id, {
        user,
        symbol: null,
        slot,
        colorIndex: slot,
        connected: true,
        socket: null,
        disconnectTimer: null,
      });
      userRoom.set(user.id, room.id);
      if (room.players.size === room.humanSlots) {
        startDiceWarsGame(room);
      }
      broadcast(room);
      return publicState(room, user.id);
    }

    if (room.players.size >= 2) {
      throw httpError(409, 'В комнате уже играют два игрока', 'ROOM_FULL');
    }

    leaveRoom(user.id);

    const host = Array.from(room.players.values())[0];
    const symbol = other(host.symbol);
    room.players.set(user.id, {
      user,
      symbol,
      slot: null,
      colorIndex: null,
      connected: true,
      socket: null,
      disconnectTimer: null,
    });
    userRoom.set(user.id, room.id);

    resetBoard(room, room.startingSymbol || host.symbol);
    room.status = 'playing';
    broadcast(room);
    return publicState(room, user.id);
  }

  function searchRooms(query) {
    const q = sanitizeText(query || '', MAX_NAME_LENGTH).toLowerCase();
    const result = [];
    for (const room of rooms.values()) {
      if (q && !room.nameKey.includes(q)) continue;
      result.push({
        id: room.id,
        name: room.name,
        mode: room.mode,
        status: room.status,
        playersCount: room.players.size,
        totalPlayers: room.mode === 'dicewars' ? room.totalPlayers : null,
        npcCount: room.mode === 'dicewars' ? room.npcCount : null,
        humanSlots: room.mode === 'dicewars' ? room.humanSlots : null,
        createdAt: room.createdAt,
      });
    }
    result.sort((a, b) => {
      if (a.status === 'waiting' && b.status !== 'waiting') return -1;
      if (b.status === 'waiting' && a.status !== 'waiting') return 1;
      return b.createdAt - a.createdAt;
    });
    return result.slice(0, 30);
  }

  function makeMove(userId, payload) {
    const roomId = userRoom.get(userId);
    const room = rooms.get(roomId);
    if (!room) throw httpError(404, 'Вы не находитесь в комнате', 'NOT_IN_ROOM');
    if (room.status !== 'playing') throw httpError(400, 'Партия не идёт', 'GAME_NOT_ACTIVE');

    const player = room.players.get(userId);
    if (!player) throw httpError(403, 'Вы не участник этой комнаты', 'NOT_PLAYER');

    if (room.mode === 'dicewars') {
      const dw = room.dw;
      if (!dw) throw httpError(400, 'Партия не идёт', 'GAME_NOT_ACTIVE');
      const playerIndex = player.slot;
      if (dw.turn !== playerIndex) throw httpError(400, 'Сейчас не ваш ход', 'NOT_YOUR_TURN');
      const action = payload && payload.action;
      let next = null;
      if (action === 'attack') {
        next = diceWarsAttack(dw, playerIndex, Number(payload.from), Number(payload.to));
      } else if (action === 'endTurn') {
        next = diceWarsEndTurn(dw, playerIndex);
      } else {
        throw httpError(400, 'Недопустимое действие', 'INVALID_MOVE');
      }
      if (!next) throw httpError(400, 'Недопустимый ход', 'INVALID_MOVE');
      room.dw = next;
      room.movesCount += 1;
      room.rematchVotes.clear();
      if (next.status === 'finished') {
        room.status = 'finished';
      }
      broadcast(room);
      scheduleNpc(room);
      return publicState(room, userId);
    }

    const index = Number(payload && payload.index);
    if (room.turn !== player.symbol) throw httpError(400, 'Сейчас не ваш ход', 'NOT_YOUR_TURN');

    if (room.mode === 'super') {
      const result = applySuperMove(room.board, room.nextBoard, index, player.symbol);
      if (!result) throw httpError(400, 'Недопустимый ход', 'INVALID_MOVE');

      room.board = result.board;
      room.nextBoard = result.nextBoard;
      room.movesCount += 1;
      room.lastMove = index;
      room.rematchVotes.clear();

      if (result.status === 'finished') {
        room.status = 'finished';
        room.winner = result.winner;
        room.winLine = result.winLine;
        room.nextBoard = null;
        room.turn = null;
      } else {
        room.turn = result.turn;
      }
    } else {
      const nextBoard = applyMove(room.board, index, player.symbol);
      if (!nextBoard) throw httpError(400, 'Недопустимый ход', 'INVALID_MOVE');

      room.board = nextBoard;
      room.movesCount += 1;
      room.lastMove = index;
      room.rematchVotes.clear();

      const result = getResult(room.board);
      if (result) {
        room.status = 'finished';
        room.winner = result.winner;
        room.winLine = result.line;
        room.turn = null;
      } else {
        room.turn = other(player.symbol);
      }
    }
    broadcast(room);
    return publicState(room, userId);
  }

  function requestRematch(userId) {
    const roomId = userRoom.get(userId);
    const room = rooms.get(roomId);
    if (!room) throw httpError(404, 'Вы не находитесь в комнате', 'NOT_IN_ROOM');
    if (room.status !== 'finished') throw httpError(400, 'Реванш доступен после окончания партии', 'GAME_NOT_FINISHED');
    if (!room.players.has(userId)) throw httpError(403, 'Вы не участник этой комнаты', 'NOT_PLAYER');

    room.rematchVotes.add(userId);
    if (room.mode === 'dicewars') {
      // Реванш в DiceWars стартует, когда проголосовали все люди комнаты.
      if (room.players.size === room.humanSlots && room.rematchVotes.size >= room.players.size) {
        startDiceWarsGame(room);
      }
      broadcast(room);
      return publicState(room, userId);
    }
    if (room.players.size === 2 && room.rematchVotes.size >= 2) {
      resetBoard(room, other(room.startingSymbol));
      room.status = 'playing';
    }
    broadcast(room);
    return publicState(room, userId);
  }

  function attachSocket(user, socket) {
    const roomId = userRoom.get(user.id);
    if (!roomId) return null;
    const room = rooms.get(roomId);
    if (!room) {
      userRoom.delete(user.id);
      return null;
    }
    const player = room.players.get(user.id);
    if (!player) return null;

    clearDisconnectTimer(player);
    player.socket = socket;
    player.connected = true;
    player.user = user;
    broadcast(room);
    return publicState(room, user.id);
  }

  function detachSocket(userId, socket) {
    const roomId = userRoom.get(userId);
    if (!roomId) return;
    const room = rooms.get(roomId);
    if (!room) return;
    const player = room.players.get(userId);
    if (!player) return;

    // Если игрок переподключился на новом сокете, не помечаем его отключившимся
    if (player.socket && player.socket !== socket) return;
    player.socket = null;
    player.connected = false;
    clearDisconnectTimer(player);
    player.disconnectTimer = setTimeout(() => {
      if (userRoom.get(userId) === roomId && !player.connected) {
        leaveRoom(userId);
      }
    }, DISCONNECT_GRACE_MS);
    player.disconnectTimer.unref?.();
    broadcast(room);
  }

  return {
    createRoom,
    joinRoom,
    searchRooms,
    makeMove,
    requestRematch,
    leaveRoom,
    attachSocket,
    detachSocket,
    getRoomByUser: (userId) => rooms.get(userRoom.get(userId)) || null,
    publicState,
    send,
    roomCount: () => rooms.size,
  };
}

module.exports = { createRoomManager, sanitizeText };
