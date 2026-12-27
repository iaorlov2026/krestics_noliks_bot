'use strict';

const crypto = require('crypto');

function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length || !/^[0-9a-f]+$/i.test(a)) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

/**
 * Проверяет подпись initData в соответствии со спецификацией Telegram Mini Apps.
 * @returns {{user: object, authDate: number} | null}
 */
function verifyTelegramInitData(initData, botToken, maxAgeSec = 86400) {
  if (!initData || typeof initData !== 'string' || !botToken) return null;

  let params;
  try {
    params = new URLSearchParams(initData);
  } catch {
    return null;
  }

  const hash = params.get('hash');
  if (!hash) return null;

  const pairs = [];
  for (const [key, value] of params.entries()) {
    if (key !== 'hash') pairs.push(`${key}=${value}`);
  }
  pairs.sort();
  const dataCheckString = pairs.join('\n');

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expectedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  if (!safeEqualHex(hash, expectedHash)) return null;

  const authDate = Number(params.get('auth_date'));
  if (!Number.isFinite(authDate)) return null;
  const now = Math.floor(Date.now() / 1000);
  if (now - authDate > maxAgeSec || authDate > now + 60) return null;

  let rawUser;
  try {
    rawUser = JSON.parse(params.get('user') || 'null');
  } catch {
    return null;
  }
  if (!rawUser || rawUser.id === undefined || rawUser.id === null) return null;

  return {
    user: {
      id: String(rawUser.id),
      first_name: String(rawUser.first_name || 'Игрок'),
      last_name: rawUser.last_name ? String(rawUser.last_name) : '',
      username: rawUser.username ? String(rawUser.username) : '',
      photo_url: rawUser.photo_url ? String(rawUser.photo_url) : '',
    },
    authDate,
  };
}

function decodeDevName(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function createAuthenticator(options) {
  const botToken = (options.botToken || '').trim();
  const maxAgeSec = Number(options.maxAgeSec) || 86400;
  const devMode = !botToken;

  function extractInitData(req) {
    return (
      req.get('x-telegram-init-data') ||
      req.query.init_data ||
      (req.body && req.body.initData) ||
      ''
    );
  }

  /** Возвращает пользователя или null. В dev-режиме позволяет задать ID через ?devId= / заголовок. */
  function authenticate(req) {
    if (devMode) {
      const id = String(
        req.get('x-dev-user-id') ||
        (req.query && req.query.devId) ||
        (req.body && req.body.devId) ||
        'dev1'
      ).slice(0, 40);
      const name = decodeDevName(String(
        req.get('x-dev-user-name') ||
        (req.query && req.query.devName) ||
        (req.body && req.body.devName) ||
        `Игрок ${id}`
      )).slice(0, 60);
      return {
        user: {
          id,
          first_name: name,
          last_name: '',
          username: '',
          photo_url: '',
        },
        devMode: true,
      };
    }

    const verified = verifyTelegramInitData(extractInitData(req), botToken, maxAgeSec);
    if (!verified) return null;
    return { user: verified.user, devMode: false };
  }

  /** Аутентификация для WebSocket: первое сообщение { type: 'auth', initData } или { type:'auth', devId } */
  function authenticateSocket(payload) {
    if (devMode) {
      const id = String(payload.devId || payload.initData || 'dev1').slice(0, 40);
      const name = String(payload.devName || `Игрок ${id}`).slice(0, 60);
      return { user: { id, first_name: name, last_name: '', username: '', photo_url: '' } };
    }
    const verified = verifyTelegramInitData(payload.initData, botToken, maxAgeSec);
    return verified ? { user: verified.user } : null;
  }

  return { authenticate, authenticateSocket, verifyTelegramInitData, devMode };
}

module.exports = { createAuthenticator, verifyTelegramInitData };
