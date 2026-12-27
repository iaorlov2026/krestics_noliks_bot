'use strict';

const crypto = require('crypto');
const { X, O, createBoard, other, applyMove, getResult } = require('./game');

const DISCONNECT_GRACE_MS = 60000;
const MAX_NAME_LENGTH = 32;
const MIN_NAME_LENGTH = 2;
const MIN_PASSWORD_LENGTH = 4;
const MAX_PASSWORD_LENGTH = 64;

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
    const players = Array.from(room.players.values()).map((p) => ({
      id: p.user.id,
      name: `${p.user.first_name}${p.user.last_name ? ' ' + p.user.last_name : ''}`.trim(),
      username: p.user.username || '',
      photo_url: p.user.photo_url || '',
      symbol: p.symbol,
      connected: p.connected,
      you: p.user.id === viewerId,
    }));
    const self = players.find((p) => p.you) || null;
    return {
      id: room.id,
      name: room.name,
      status: room.status,
      board: room.board.slice(),
      turn: room.turn,
      winner: room.winner,
      winLine: room.winLine ? room.winLine.slice() : null,
      movesCount: room.movesCount,
      lastMove: room.lastMove,
      startingSymbol: room.startingSymbol,
      rematchVotes: Array.from(room.rematchVotes),
      players,
      you: self,
      createdAt: room.createdAt,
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

  function resetBoard(room, startingSymbol) {
    room.board = createBoard();
    room.status = 'waiting';
    room.winner = null;
    room.winLine = null;
    room.movesCount = 0;
    room.lastMove = -1;
    room.turn = startingSymbol;
    room.startingSymbol = startingSymbol;
    room.rematchVotes.clear();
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

    const room = {
      id: shortId(),
      name,
      nameKey,
      password: hashPassword(password),
      createdAt: Date.now(),
      players: new Map(),
      board: createBoard(),
      status: 'waiting',
      turn: symbol,
      startingSymbol: symbol,
      winner: null,
      winLine: null,
      movesCount: 0,
      lastMove: -1,
      rematchVotes: new Set(),
    };

    room.players.set(user.id, {
      user,
      symbol,
      connected: true,
      socket: null,
      disconnectTimer: null,
    });
    userRoom.set(user.id, room.id);
    rooms.set(room.id, room);
    byName.set(nameKey, room.id);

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
    if (room.players.size >= 2) {
      throw httpError(409, 'В комнате уже играют два игрока', 'ROOM_FULL');
    }

    leaveRoom(user.id);

    const host = Array.from(room.players.values())[0];
    const symbol = other(host.symbol);
    room.players.set(user.id, {
      user,
      symbol,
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
        status: room.status,
        playersCount: room.players.size,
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

  function makeMove(userId, index) {
    const roomId = userRoom.get(userId);
    const room = rooms.get(roomId);
    if (!room) throw httpError(404, 'Вы не находитесь в комнате', 'NOT_IN_ROOM');
    if (room.status !== 'playing') throw httpError(400, 'Партия не идёт', 'GAME_NOT_ACTIVE');

    const player = room.players.get(userId);
    if (!player) throw httpError(403, 'Вы не участник этой комнаты', 'NOT_PLAYER');
    if (room.turn !== player.symbol) throw httpError(400, 'Сейчас не ваш ход', 'NOT_YOUR_TURN');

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
