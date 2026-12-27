'use strict';

const API_BASE = 'https://api.telegram.org/bot';

async function callBotApi(botToken, method, body = {}) {
  const response = await fetch(`${API_BASE}${botToken}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const data = await response.json().catch(() => ({}));
  if (!data.ok) {
    throw new Error(`Telegram API ${method}: ${data.description || response.status}`);
  }
  return data.result;
}

function createBot(options) {
  const botToken = (options.botToken || '').trim();
  const webappUrl = (options.webappUrl || '').trim();
  let running = false;
  let offset = 0;

  async function setupMenu() {
    if (!botToken || !webappUrl) return;
    await callBotApi(botToken, 'setChatMenuButton', {
      menu_button: {
        type: 'web_app',
        text: '🎮 Играть',
        web_app: { url: webappUrl },
      },
    });
    await callBotApi(botToken, 'setMyCommands', {
      commands: [
        { command: 'start', description: 'Открыть игру «Крестики-нолики»' },
        { command: 'new', description: 'Открыть игру «Крестики-нолики»' },
      ],
    });
    console.log(`[bot] Меню бота настроено: ${webappUrl}`);
  }

  function keyboard() {
    return {
      inline_keyboard: [
        [{ text: '🎮 Открыть игру', web_app: { url: webappUrl } }],
      ],
    };
  }

  async function handleUpdate(update) {
    const msg = update.message;
    if (!msg || !msg.chat) return;
    const text = (msg.text || '').trim();
    if (!text.startsWith('/start') && !text.startsWith('/new')) return;

    await callBotApi(botToken, 'sendMessage', {
      chat_id: msg.chat.id,
      text:
        'Привет! 👋 Добро пожаловать в «Крестики-нолики».\n\n' +
        'Сыграйте с компьютером или создайте комнату с названием и паролем — ' +
        'друг найдёт её по названию и войдёт по паролю.\n\n' +
        'Нажмите кнопку ниже, чтобы открыть игру:',
      reply_markup: keyboard(),
    });
  }

  async function pollLoop() {
    while (running) {
      try {
        const updates = await callBotApi(botToken, 'getUpdates', {
          offset,
          timeout: 25,
          allowed_updates: ['message'],
        });
        for (const update of updates) {
          offset = Math.max(offset, update.update_id + 1);
          await handleUpdate(update);
        }
      } catch (err) {
        if (running) {
          console.error('[bot] Ошибка опроса:', err.message);
          await new Promise((resolve) => setTimeout(resolve, 3000));
        }
      }
    }
  }

  function start() {
    if (!botToken || !webappUrl) {
      console.warn('[bot] BOT_TOKEN или WEBAPP_URL не заданы: бот отключён (dev-режим).');
      return;
    }
    running = true;
    setupMenu().catch((err) => console.error('[bot] Не удалось настроить меню:', err.message));
    pollLoop().catch((err) => console.error('[bot] Поллинг остановлен:', err.message));
  }

  function stop() {
    running = false;
  }

  return { start, stop, setupMenu };
}

module.exports = { createBot };
