(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.TicTacToe = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const X = 'X';
  const O = 'O';
  const WIN_LINES = [
    [0, 1, 2], [3, 4, 5], [6, 7, 8],
    [0, 3, 6], [1, 4, 7], [2, 5, 8],
    [0, 4, 8], [2, 4, 6],
  ];

  function createBoard() {
    return Array(9).fill(null);
  }

  function other(symbol) {
    return symbol === X ? O : X;
  }

  function availableMoves(board) {
    const moves = [];
    for (let i = 0; i < 9; i++) {
      if (board[i] === null || board[i] === undefined) moves.push(i);
    }
    return moves;
  }

  /** Возвращает { winner: 'X'|'O'|'draw', line: [a,b,c]|null } или null, если игра продолжается */
  function getResult(board) {
    for (const line of WIN_LINES) {
      const [a, b, c] = line;
      if (board[a] && board[a] === board[b] && board[a] === board[c]) {
        return { winner: board[a], line };
      }
    }
    if (availableMoves(board).length === 0) {
      return { winner: 'draw', line: null };
    }
    return null;
  }

  function applyMove(board, index, symbol) {
    if (!Number.isInteger(index) || index < 0 || index > 8) return null;
    if (symbol !== X && symbol !== O) return null;
    if (board[index] !== null && board[index] !== undefined) return null;
    const next = board.slice();
    next[index] = symbol;
    return next;
  }

  function findWinningMove(board, symbol) {
    for (const index of availableMoves(board)) {
      const next = applyMove(board, index, symbol);
      const result = getResult(next);
      if (result && result.winner === symbol) return index;
    }
    return -1;
  }

  function shuffle(items) {
    const copy = items.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function minimax(board, current, aiSymbol, humanSymbol, depth, alpha, beta) {
    const result = getResult(board);
    if (result) {
      if (result.winner === aiSymbol) return 10 - depth;
      if (result.winner === humanSymbol) return depth - 10;
      return 0;
    }

    const maximizing = current === aiSymbol;
    let best = maximizing ? -Infinity : Infinity;

    for (const index of availableMoves(board)) {
      const next = applyMove(board, index, current);
      const score = minimax(next, other(current), aiSymbol, humanSymbol, depth + 1, alpha, beta);
      best = maximizing ? Math.max(best, score) : Math.min(best, score);
      if (maximizing) alpha = Math.max(alpha, best);
      else beta = Math.min(beta, best);
      if (beta <= alpha) break;
    }
    return best;
  }

  function bestMoves(board, aiSymbol) {
    const humanSymbol = other(aiSymbol);
    let bestScore = -Infinity;
    let moves = [];
    for (const index of availableMoves(board)) {
      const next = applyMove(board, index, aiSymbol);
      const score = minimax(next, humanSymbol, aiSymbol, humanSymbol, 1, -Infinity, Infinity);
      if (score > bestScore) {
        bestScore = score;
        moves = [index];
      } else if (score === bestScore) {
        moves.push(index);
      }
    }
    return moves;
  }

  /**
   * Выбирает ход компьютера.
   * difficulty: 'easy' | 'medium' | 'hard'
   */
  function chooseAIMove(board, aiSymbol, difficulty) {
    const moves = availableMoves(board);
    if (moves.length === 0) return -1;

    const win = findWinningMove(board, aiSymbol);
    if (win !== -1 && difficulty !== 'easy') return win;

    if (difficulty === 'easy') {
      if (Math.random() < 0.3 && win !== -1) return win;
      return shuffle(moves)[0];
    }

    if (difficulty === 'medium') {
      const block = findWinningMove(board, other(aiSymbol));
      if (block !== -1) return block;
      if (Math.random() < 0.5) {
        const preferred = [4, 0, 2, 6, 8, 1, 3, 5, 7].filter((i) => moves.includes(i));
        return preferred[0];
      }
      const best = bestMoves(board, aiSymbol);
      return best[Math.floor(Math.random() * best.length)];
    }

    // 'hard' — полный минимакс, невозможность проиграть
    const best = bestMoves(board, aiSymbol);
    return best[Math.floor(Math.random() * best.length)];
  }

  /* =========================================================================
   * Супер-крестики-нолики
   * Правила по статье «Супер-крестики-нолики» (ru.wikipedia.org):
   *  - глобальная доска 9×9 разделена на девять малых досок 3×3;
   *  - X ходит первым и может поставить знак в любую из 81 клетки;
   *  - ход в клетку с номером c малой доски отправляет соперника в малую
   *    доску с номером c (нумерация 0..8 слева направо, сверху вниз);
   *  - выигранная или полностью заполненная малая доска закрывается;
   *    если игрока отправили на закрытую доску, он выбирает любую открытую;
   *  - партия заканчивается победой на глобальной доске (три выигранные
   *    малые доски в ряд) либо, когда ходов не осталось, победой игрока
   *    с большим числом выигранных малых досок (при равенстве — ничья).
   * ======================================================================= */

  const SUPER_MATE = 1000000;
  const LOCAL_POSITION_WEIGHTS = [3, 1, 3, 1, 5, 1, 3, 1, 3];

  function createSuperBoard() {
    return Array(81).fill(null);
  }

  /** Результат одной малой доски: { winner: 'X'|'O'|'draw', line } или null. */
  function localResult(cells, boardIndex) {
    const offset = boardIndex * 9;
    for (const line of WIN_LINES) {
      const a = offset + line[0];
      const b = offset + line[1];
      const c = offset + line[2];
      if (cells[a] && cells[a] === cells[b] && cells[a] === cells[c]) {
        return { winner: cells[a], line: [line[0], line[1], line[2]] };
      }
    }
    for (let i = 0; i < 9; i++) {
      if (cells[offset + i] === null || cells[offset + i] === undefined) return null;
    }
    return { winner: 'draw', line: null };
  }

  function getLocalResult(cells, boardIndex) {
    if (!Array.isArray(cells) || cells.length !== 81) return null;
    if (!Number.isInteger(boardIndex) || boardIndex < 0 || boardIndex > 8) return null;
    return localResult(cells, boardIndex);
  }

  function allowedFromLocalResults(localResults, nextBoard) {
    if (Number.isInteger(nextBoard) && nextBoard >= 0 && nextBoard <= 8 && !localResults[nextBoard]) {
      return [nextBoard];
    }
    const boards = [];
    for (let b = 0; b < 9; b++) {
      if (!localResults[b]) boards.push(b);
    }
    return boards;
  }

  /**
   * Полное представление позиции супер-игры.
   * Возвращает локальные результаты, счёт малых побед, разрешённые малые
   * доски, легальные ходы (0..80) и итог партии (если она завершена).
   */
  function getSuperView(cells, nextBoard) {
    const localResults = new Array(9);
    const boardWinners = new Array(9).fill(null);
    const localWins = { X: 0, O: 0 };
    const openBoards = [];
    for (let b = 0; b < 9; b++) {
      const result = localResult(cells, b);
      localResults[b] = result;
      if (result) {
        if (result.winner === X || result.winner === O) {
          boardWinners[b] = result.winner;
          localWins[result.winner] += 1;
        }
      } else {
        openBoards.push(b);
      }
    }

    let globalWinner = null;
    let winLine = null;
    for (const line of WIN_LINES) {
      const w = boardWinners[line[0]];
      if (w && w === boardWinners[line[1]] && w === boardWinners[line[2]]) {
        globalWinner = w;
        winLine = line.slice();
        break;
      }
    }

    let over = false;
    let winner = null;
    let allowedBoards = [];
    if (globalWinner) {
      over = true;
      winner = globalWinner;
    } else if (openBoards.length === 0) {
      over = true;
      allowedBoards = [];
      if (localWins.X > localWins.O) winner = X;
      else if (localWins.O > localWins.X) winner = O;
      else winner = 'draw';
    } else {
      allowedBoards = allowedFromLocalResults(localResults, nextBoard);
    }

    const legalMoves = [];
    for (const b of allowedBoards) {
      const offset = b * 9;
      for (let c = 0; c < 9; c++) {
        const v = cells[offset + c];
        if (v === null || v === undefined) legalMoves.push(offset + c);
      }
    }

    return { localResults, localWins, allowedBoards, legalMoves, over, winner, winLine };
  }

  function getSuperAllowedBoards(cells, nextBoard) {
    if (!Array.isArray(cells) || cells.length !== 81) return [];
    const localResults = new Array(9);
    for (let b = 0; b < 9; b++) localResults[b] = localResult(cells, b);
    return allowedFromLocalResults(localResults, nextBoard);
  }

  function getSuperLegalMoves(cells, nextBoard) {
    if (!Array.isArray(cells) || cells.length !== 81) return [];
    return getSuperView(cells, nextBoard).legalMoves;
  }

  /**
   * Применяет ход в супер-игре. index — глобальный индекс клетки 0..80
   * (board * 9 + cell). Возвращает новое состояние или null для нелегального хода.
   */
  function applySuperMove(cells, nextBoard, index, symbol) {
    if (!Array.isArray(cells) || cells.length !== 81) return null;
    if (symbol !== X && symbol !== O) return null;
    if (!Number.isInteger(index) || index < 0 || index > 80) return null;
    if (cells[index] !== null && cells[index] !== undefined) return null;

    const board = Math.floor(index / 9);
    const current = getSuperView(cells, nextBoard);
    if (current.over || !current.allowedBoards.includes(board)) return null;

    const nextCells = cells.slice();
    nextCells[index] = symbol;
    const view = getSuperView(nextCells, null);

    let next = null;
    if (!view.over) {
      const targetBoard = index % 9;
      // Если отправляют на закрытую (выигранную или заполненную) доску,
      // следующий игрок может выбрать любую открытую доску.
      if (!view.localResults[targetBoard]) next = targetBoard;
    }

    return {
      board: nextCells,
      nextBoard: next,
      turn: view.over ? null : other(symbol),
      status: view.over ? 'finished' : 'playing',
      winner: view.winner,
      winLine: view.winLine,
    };
  }

  /* ---------- Компьютер в супер-крестиках-ноликах ---------- */

  function evaluateLocalBoard(cells, boardIndex, symbol) {
    const opp = other(symbol);
    const offset = boardIndex * 9;
    let score = 0;

    for (const line of WIN_LINES) {
      let own = 0;
      let enemy = 0;
      for (const c of line) {
        const v = cells[offset + c];
        if (v === symbol) own++;
        else if (v === opp) enemy++;
      }
      if (own > 0 && enemy === 0) score += own === 2 ? 12 : 2;
      else if (enemy > 0 && own === 0) score -= enemy === 2 ? 12 : 2;
    }
    for (let c = 0; c < 9; c++) {
      const v = cells[offset + c];
      if (v === symbol) score += LOCAL_POSITION_WEIGHTS[c];
      else if (v === opp) score -= LOCAL_POSITION_WEIGHTS[c];
    }
    return score;
  }

  /** Статическая оценка позиции с точки зрения aiSymbol. */
  function evaluateSuperPosition(cells, nextBoard, aiSymbol, view) {
    const v = view || getSuperView(cells, nextBoard);
    if (v.over) {
      if (v.winner === aiSymbol) return SUPER_MATE;
      if (v.winner === 'draw') return 0;
      return -SUPER_MATE;
    }

    const human = other(aiSymbol);
    let score = (v.localWins[aiSymbol] - v.localWins[human]) * 130;
    const importance = [1, 1, 1, 1, 1, 1, 1, 1, 1];

    for (const line of WIN_LINES) {
      let own = 0;
      let enemy = 0;
      let open = 0;
      const openOnLine = [];
      for (const b of line) {
        const res = v.localResults[b];
        if (!res) {
          open++;
          openOnLine.push(b);
        } else if (res.winner === aiSymbol) own++;
        else if (res.winner === human) enemy++;
      }
      if (open === 0) continue;

      if (own > 0 && enemy === 0) score += own === 2 ? 95 : 10;
      else if (enemy > 0 && own === 0) score -= enemy === 2 ? 110 : 12;

      const ownWeight = own === 2 ? 0.85 : (own === 1 ? 0.30 : 0);
      const enemyWeight = enemy === 2 ? 0.95 : (enemy === 1 ? 0.32 : 0);
      if (ownWeight || enemyWeight) {
        for (const b of openOnLine) importance[b] += ownWeight + enemyWeight;
      }
    }

    for (let b = 0; b < 9; b++) {
      if (v.localResults[b]) continue;
      score += evaluateLocalBoard(cells, b, aiSymbol) * Math.min(importance[b], 3.2);
    }
    return score;
  }

  function staticChildScore(result, aiSymbol) {
    if (result.status === 'finished') {
      if (result.winner === aiSymbol) return SUPER_MATE;
      if (result.winner === 'draw') return 0;
      return -SUPER_MATE;
    }
    return evaluateSuperPosition(
      result.board,
      result.nextBoard,
      aiSymbol,
      getSuperView(result.board, result.nextBoard)
    );
  }

  function orderedChildren(cells, nextBoard, turn, aiSymbol, view, limit) {
    const maximizing = turn === aiSymbol;
    const moves = shuffle(view.legalMoves);
    const children = [];
    for (const index of moves) {
      const res = applySuperMove(cells, nextBoard, index, turn);
      if (!res) continue;
      children.push({ index, res, score: staticChildScore(res, aiSymbol) });
    }
    // Лучшие для стороны, делающей ход, идут первыми: это усиливает отсечения.
    children.sort((a, b) => (maximizing ? b.score - a.score : a.score - b.score));
    return limit && children.length > limit ? children.slice(0, limit) : children;
  }

  function superSearch(cells, nextBoard, turn, aiSymbol, depth, alpha, beta, ctx, childLimit) {
    const view = getSuperView(cells, nextBoard);
    if (view.over) {
      if (view.winner === aiSymbol) return SUPER_MATE + depth;
      if (view.winner === 'draw') return 0;
      return -SUPER_MATE - depth;
    }
    if (depth <= 0) return evaluateSuperPosition(cells, nextBoard, aiSymbol, view);
    if (Date.now() >= ctx.deadline) {
      ctx.aborted = true;
      return evaluateSuperPosition(cells, nextBoard, aiSymbol, view);
    }

    const maximizing = turn === aiSymbol;
    const children = orderedChildren(cells, nextBoard, turn, aiSymbol, view, childLimit);
    let best = maximizing ? -Infinity : Infinity;
    if (!children.length) return evaluateSuperPosition(cells, nextBoard, aiSymbol, view);

    for (const child of children) {
      const score = superSearch(
        child.res.board,
        child.res.nextBoard,
        other(turn),
        aiSymbol,
        depth - 1,
        alpha,
        beta,
        ctx,
        childLimit
      );
      if (maximizing) {
        if (score > best) best = score;
        if (best > alpha) alpha = best;
      } else {
        if (score < best) best = score;
        if (best < beta) beta = best;
      }
      if (beta <= alpha) break;
      if (ctx.aborted) break;
    }
    return best;
  }

  function searchSuperRoot(cells, nextBoard, aiSymbol, depth, rootLimit, childLimit, deadline) {
    const ctx = { deadline, aborted: false };
    const view = getSuperView(cells, nextBoard);
    const children = orderedChildren(cells, nextBoard, aiSymbol, aiSymbol, view, rootLimit);
    if (!children.length) return { best: null, aborted: false };

    let best = null;
    let alpha = -Infinity;
    for (const child of children) {
      let score;
      if (child.res.status === 'finished') {
        score = child.score;
      } else {
        score = superSearch(
          child.res.board,
          child.res.nextBoard,
          other(aiSymbol),
          aiSymbol,
          depth - 1,
          alpha,
          Infinity,
          ctx,
          childLimit
        );
      }
      if (ctx.aborted) break;
      // При равенстве остаётся первый ход; порядок детей перемешан.
      if (!best || score > alpha) {
        alpha = score;
        best = child;
      }
    }
    return { best, aborted: ctx.aborted || !best };
  }

  /**
   * Выбирает ход компьютера в супер-игре.
   * difficulty: 'easy' | 'medium' | 'hard'.
   * Для средней и высокой сложности используется альфа-бета поиск с
   * эвристической оценкой (позиция в малых досках + угрозы на глобальной).
   */
  function chooseSuperAIMove(cells, nextBoard, aiSymbol, difficulty) {
    if (!Array.isArray(cells) || cells.length !== 81) return -1;
    if (aiSymbol !== X && aiSymbol !== O) return -1;
    const view = getSuperView(cells, nextBoard);
    const moves = view.legalMoves;
    if (!moves.length) return -1;

    if (difficulty === 'easy') return shuffle(moves)[0];

    // Немедленная победа на глобальной доске всегда важнее всего.
    for (const move of shuffle(moves)) {
      const res = applySuperMove(cells, nextBoard, move, aiSymbol);
      if (res && res.status === 'finished' && res.winner === aiSymbol) return move;
    }

    if (difficulty === 'medium' && Math.random() < 0.2) return shuffle(moves)[0];

    const hard = difficulty !== 'medium';
    const depths = hard ? [2, 3, 4] : [2];
    const overallDeadline = Date.now() + (hard ? 650 : 220);
    let chosen = -1;

    for (const depth of depths) {
      const rootLimit = depth >= 4 ? 20 : 24;
      const childLimit = depth >= 4 ? 8 : (depth === 3 ? 10 : 12);
      const result = searchSuperRoot(
        cells, nextBoard, aiSymbol, depth, rootLimit, childLimit, overallDeadline
      );
      if (!result.aborted && result.best) chosen = result.best.index;
      else if (chosen === -1 && result.best) chosen = result.best.index;
      if (result.aborted || Date.now() >= overallDeadline) break;
    }

    if (chosen === -1) {
      const fallback = orderedChildren(cells, nextBoard, aiSymbol, aiSymbol, view, 1);
      chosen = fallback.length ? fallback[0].index : shuffle(moves)[0];
    }
    return chosen;
  }

  /* =========================================================================
   * DiceWars (по мотивам игры GAMEDESIGN, gamedesign.jp)
   * Правила:
   *  - карта из 30 случайных областей; у каждой области 1..8 кубиков;
   *  - ходят по очереди (порядок случаен); атаковать можно только из своей
   *    области с 2+ кубиками в соседнюю чужую область;
   *  - обе стороны бросают все кубики своих областей; побеждает тот, у кого
   *    сумма больше; при равенстве побеждает защитник;
   *  - при победе атакующий переносит все кубики, кроме одного, в захваченную
   *    область; при поражении у атакующего остаётся 1 кубик;
   *  - в конце хода игрок получает столько кубиков, сколько областей в его
   *    наибольшей связной группе; кубики случайно распределяются по его
   *    областям (не больше 8 на область), излишек копится в запасе (до 64);
   *  - игрок без областей выбывает; побеждает последний оставшийся игрок.
   * ======================================================================= */

  const DW_MIN_PLAYERS = 2;
  const DW_MAX_PLAYERS = 8;
  const DW_COLORS = ['#8b3dff', '#ff5858', '#62c81e', '#e8c517', '#ff9a1f', '#1fc3d4', '#ff4fa3', '#3f7cff'];
  const DW_VIEW_W = 340;
  const DW_VIEW_H = 350;
  const DW_GRID_COLS = 9;
  const DW_GRID_ROWS = 10;
  const DW_HEX_SIZE = 24;
  const DW_TERRITORY_COUNT = 30;
  const DW_SHAPE_MIN = 46;
  const DW_SHAPE_MAX = 64;
  const DW_MAP_PAD = 8;
  const DW_MAX_STOCK = 64;
  const dwMapCache = new Map();
  let dwGridTemplate = null;

  function dwMulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function dwShuffle(items, rng) {
    const copy = items.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  function dwHexNeighborCells(c, r) {
    if (r & 1) {
      return [[c - 1, r], [c + 1, r], [c, r - 1], [c + 1, r - 1], [c, r + 1], [c + 1, r + 1]];
    }
    return [[c - 1, r], [c + 1, r], [c - 1, r - 1], [c, r - 1], [c - 1, r + 1], [c, r + 1]];
  }

  function dwRound(value, digits) {
    const m = Math.pow(10, digits);
    return Math.round(value * m) / m;
  }

  /** Шаблон гексагональной сетки 9×10 (нечётные ряды сдвинуты вправо). */
  function dwGetGridTemplate() {
    if (dwGridTemplate) return dwGridTemplate;
    const s = DW_HEX_SIZE;
    const w = Math.sqrt(3) * s;
    const cells = [];
    const byKey = new Map();
    for (let r = 0; r < DW_GRID_ROWS; r++) {
      for (let c = 0; c < DW_GRID_COLS; c++) {
        const id = cells.length;
        cells.push({ col: c, row: r, x: c * w + (r & 1 ? w / 2 : 0), y: r * 1.5 * s });
        byKey.set(c + ',' + r, id);
      }
    }
    const neighbors = cells.map((cell) => {
      const list = [];
      for (const [nc, nr] of dwHexNeighborCells(cell.col, cell.row)) {
        const nid = byKey.get(nc + ',' + nr);
        if (nid !== undefined) list.push(nid);
      }
      return list;
    });
    dwGridTemplate = { cells, neighbors, w, s };
    return dwGridTemplate;
  }

  /**
   * Случайная связная форма карты: 2–4 «коридора» — случайные блуждания по
   * соседним гексам с инерцией направления (длинные извилистые участки и
   * ответвления), затем утолщение до целевого размера. Ячейки, оставшиеся
   * внутри петель незанятыми, образуют дыры в карте.
   */
  function dwGrowMapShape(rng, grid) {
    const total = grid.cells.length;
    const target = DW_SHAPE_MIN + Math.floor(rng() * (DW_SHAPE_MAX - DW_SHAPE_MIN + 1));
    const selected = new Set();
    selected.add(Math.floor(rng() * total));
    const corridorCount = 2 + Math.floor(rng() * 3);
    for (let k = 0; k < corridorCount; k++) {
      const pool = Array.from(selected);
      let cur = pool[Math.floor(rng() * pool.length)];
      const startNeighbors = grid.neighbors[cur];
      const first = startNeighbors[Math.floor(rng() * startNeighbors.length)];
      let hx = grid.cells[first].x - grid.cells[cur].x;
      let hy = grid.cells[first].y - grid.cells[cur].y;
      const length = 5 + Math.floor(rng() * 11);
      for (let step = 0; step < length; step++) {
        const candidates = grid.neighbors[cur].filter((n) => !selected.has(n));
        if (!candidates.length) break;
        const weights = [];
        let sum = 0;
        for (const n of candidates) {
          const ax = grid.cells[n].x - grid.cells[cur].x;
          const ay = grid.cells[n].y - grid.cells[cur].y;
          const dot = (ax * hx + ay * hy) / ((Math.sqrt(ax * ax + ay * ay) * Math.sqrt(hx * hx + hy * hy)) || 1);
          const wgt = dot > 0.8 ? 3.2 : (dot > 0.2 ? 1.15 : (dot > -0.2 ? 0.3 : 0.06));
          weights.push(wgt);
          sum += wgt;
        }
        let roll = rng() * sum;
        let pick = candidates[candidates.length - 1];
        for (let i = 0; i < candidates.length; i++) {
          roll -= weights[i];
          if (roll <= 0) { pick = candidates[i]; break; }
        }
        hx = grid.cells[pick].x - grid.cells[cur].x;
        hy = grid.cells[pick].y - grid.cells[cur].y;
        selected.add(pick);
        cur = pick;
      }
    }
    // Утолщение: добавляем случайные пограничные ячейки, пока не набран размер.
    let guard = 0;
    while (selected.size < target && guard++ < 800) {
      const frontier = [];
      for (const id of selected) {
        for (const n of grid.neighbors[id]) {
          if (!selected.has(n)) frontier.push(n);
        }
      }
      if (!frontier.length) break;
      selected.add(frontier[Math.floor(rng() * frontier.length)]);
    }
    return selected;
  }

  /** Число ячеек-«дыр»: незанятые ячейки, отрезанные от края сетки занятыми. */
  function dwCountMapHoles(grid, selected) {
    const total = grid.cells.length;
    const outside = new Array(total).fill(false);
    const stack = [];
    for (let id = 0; id < total; id++) {
      if (selected.has(id)) continue;
      const cell = grid.cells[id];
      if (cell.col === 0 || cell.row === 0 || cell.col === DW_GRID_COLS - 1 || cell.row === DW_GRID_ROWS - 1) {
        outside[id] = true;
        stack.push(id);
      }
    }
    while (stack.length) {
      const cur = stack.pop();
      for (const n of grid.neighbors[cur]) {
        if (!selected.has(n) && !outside[n]) {
          outside[n] = true;
          stack.push(n);
        }
      }
    }
    let holes = 0;
    for (let id = 0; id < total; id++) {
      if (!selected.has(id) && !outside[id]) holes++;
    }
    return holes;
  }

  /** Делит выбранные ячейки на 30 связных областей; null, если разбиение неудачно. */
  function dwPartitionMap(rng, grid, selected) {
    const ids = Array.from(selected).sort((a, b) => a - b);
    const n = ids.length;
    const territoryCount = DW_TERRITORY_COUNT;
    if (n < territoryCount) return null;
    const localIndex = new Map();
    ids.forEach((id, i) => localIndex.set(id, i));
    const localNeighbors = ids.map((id) => grid.neighbors[id].filter((nb) => selected.has(nb)).map((nb) => localIndex.get(nb)));

    const cellOwner = new Array(n).fill(-1);
    const territoryCells = [];
    const seedCells = dwShuffle(ids.map((_, i) => i), rng).slice(0, territoryCount);
    seedCells.forEach((cellId, t) => {
      cellOwner[cellId] = t;
      territoryCells.push([cellId]);
    });
    let freeCells = n - territoryCount;
    let guard = 0;
    while (freeCells > 0 && guard++ < 4000) {
      const candidates = [];
      for (let t = 0; t < territoryCount; t++) {
        const free = new Set();
        for (const cid of territoryCells[t]) {
          for (const nid of localNeighbors[cid]) {
            if (cellOwner[nid] === -1) free.add(nid);
          }
        }
        if (free.size) candidates.push({ t, free: Array.from(free) });
      }
      if (!candidates.length) break;
      let pick = candidates[Math.floor(rng() * candidates.length)];
      // Предпочитаем маленькие области, чтобы размеры были ровнее.
      if (candidates.length > 1 && rng() < 0.85) {
        let minSize = Infinity;
        for (const cand of candidates) minSize = Math.min(minSize, territoryCells[cand.t].length);
        const smallest = candidates.filter((cand) => territoryCells[cand.t].length <= minSize + 1);
        pick = smallest[Math.floor(rng() * smallest.length)];
      }
      const cellId = pick.free[Math.floor(rng() * pick.free.length)];
      cellOwner[cellId] = pick.t;
      territoryCells[pick.t].push(cellId);
      freeCells--;
    }
    // Страховка: любая оставшаяся ячейка достаётся соседней области.
    for (let cid = 0; cid < n; cid++) {
      if (cellOwner[cid] !== -1) continue;
      const neighborOwner = localNeighbors[cid].map((nid) => cellOwner[nid]).find((o) => o !== -1);
      const t = neighborOwner !== undefined ? neighborOwner : 0;
      cellOwner[cid] = t;
      territoryCells[t].push(cid);
    }
    if (territoryCells.some((cellsOfT) => !cellsOfT.length)) return null;

    const adjacency = territoryCells.map(() => new Set());
    for (let cid = 0; cid < n; cid++) {
      const a = cellOwner[cid];
      for (const nid of localNeighbors[cid]) {
        const b = cellOwner[nid];
        if (a !== b) {
          adjacency[a].add(b);
          adjacency[b].add(a);
        }
      }
    }
    // Граф областей обязан быть связным.
    const seen = new Set([0]);
    const stack = [0];
    while (stack.length) {
      const cur = stack.pop();
      for (const nb of adjacency[cur]) {
        if (!seen.has(nb)) { seen.add(nb); stack.push(nb); }
      }
    }
    if (seen.size !== territoryCount) return null;
    return { ids, territoryCells, adjacency };
  }

  /**
   * Детерминированная карта DiceWars по seed: 30 областей на гексагональной
   * сетке. Форма карты каждый раз новая — длинные извилистые участки,
   * ответвления, внутренние пустоты (дыры) и неровные очертания; размер
   * карты 46..64 ячейки. Возвращает { seed, viewW, viewH, cellCount,
   * territories: [{ id, path, cx, cy, neighbors, size }] }.
   */
  function getDiceWarsMap(seed) {
    const key = Number(seed) >>> 0;
    if (dwMapCache.has(key)) return dwMapCache.get(key);
    const rng = dwMulberry32(key);
    const grid = dwGetGridTemplate();
    let built = null;
    for (let attempt = 0; attempt < 40 && !built; attempt++) {
      const selected = dwGrowMapShape(rng, grid);
      const part = dwPartitionMap(rng, grid, selected);
      if (!part) continue;

      const xs = part.ids.map((id) => grid.cells[id].x);
      const ys = part.ids.map((id) => grid.cells[id].y);
      const minX = Math.min.apply(null, xs) - grid.w / 2;
      const maxX = Math.max.apply(null, xs) + grid.w / 2;
      const minY = Math.min.apply(null, ys) - grid.s;
      const maxY = Math.max.apply(null, ys) + grid.s;
      const scale = Math.min(
        (DW_VIEW_W - DW_MAP_PAD * 2) / (maxX - minX),
        (DW_VIEW_H - DW_MAP_PAD * 2) / (maxY - minY),
        1.08
      );
      const shiftX = DW_VIEW_W / 2 - ((minX + maxX) / 2) * scale;
      const shiftY = DW_VIEW_H / 2 - ((minY + maxY) / 2) * scale;
      built = {
        cellCount: part.ids.length,
        holes: dwCountMapHoles(grid, selected),
        cells: part.ids.map((id) => ({
          x: grid.cells[id].x * scale + shiftX,
          y: grid.cells[id].y * scale + shiftY,
        })),
        territoryCells: part.territoryCells,
        adjacency: part.adjacency,
        s: grid.s * scale,
        w: grid.w * scale,
      };
    }
    if (!built) throw new Error('DiceWars map generation failed');

    const cells = built.cells;
    const territoryCells = built.territoryCells;
    const adjacency = built.adjacency;
    const s = built.s;
    const w = built.w;
    const totalCells = cells.length;

    // Геометрия гексов: вершины и общие рёбра ячеек.
    const halfW = w / 2;
    const halfS = s / 2;
    const cellVerts = cells.map((cell) => ([
      { x: cell.x + halfW, y: cell.y - halfS },
      { x: cell.x, y: cell.y - s },
      { x: cell.x - halfW, y: cell.y - halfS },
      { x: cell.x - halfW, y: cell.y + halfS },
      { x: cell.x, y: cell.y + s },
      { x: cell.x + halfW, y: cell.y + halfS },
    ]));
    const vKey = (p) => dwRound(p.x, 4) + ',' + dwRound(p.y, 4);
    const cellVKeys = cellVerts.map((verts) => verts.map(vKey));
    const edgeOwners = new Map();
    for (let cid = 0; cid < totalCells; cid++) {
      const keys = cellVKeys[cid];
      for (let k = 0; k < 6; k++) {
        const a = keys[k];
        const b = keys[(k + 1) % 6];
        const ek = a < b ? a + '|' + b : b + '|' + a;
        if (!edgeOwners.has(ek)) edgeOwners.set(ek, []);
        edgeOwners.get(ek).push(cid);
      }
    }

    const territories = territoryCells.map((ownCells, t) => {
      const inT = new Set(ownCells);
      const edges = [];
      for (const cid of ownCells) {
        const keys = cellVKeys[cid];
        const verts = cellVerts[cid];
        for (let k = 0; k < 6; k++) {
          const a = keys[k];
          const b = keys[(k + 1) % 6];
          const ek = a < b ? a + '|' + b : b + '|' + a;
          const shared = edgeOwners.get(ek) || [];
          const other = shared.find((o) => o !== cid);
          if (other !== undefined && inT.has(other)) continue;
          edges.push({ from: verts[k], to: verts[(k + 1) % 6], fromKey: a, toKey: b });
        }
      }
      // Сцепляем граничные рёбра в замкнутые контуры.
      const starts = new Map();
      edges.forEach((e, i) => {
        if (!starts.has(e.fromKey)) starts.set(e.fromKey, []);
        starts.get(e.fromKey).push(i);
      });
      const used = new Array(edges.length).fill(false);
      const pathParts = [];
      for (let i = 0; i < edges.length; i++) {
        if (used[i]) continue;
        used[i] = true;
        let cur = i;
        const pts = [edges[i].from];
        let steps = 0;
        while (steps++ < edges.length + 2) {
          pts.push(edges[cur].to);
          const nexts = starts.get(edges[cur].toKey) || [];
          const ni = nexts.find((j) => !used[j]);
          if (ni === undefined) break;
          used[ni] = true;
          cur = ni;
        }
        pathParts.push('M' + pts.map((p) => dwRound(p.x, 2) + ' ' + dwRound(p.y, 2)).join('L') + 'Z');
      }
      // Точка подписи (стопка кубиков): центроид области, если он лежит внутри
      // собственной ячейки, иначе центр ближайшей своей ячейки.
      let sx = 0;
      let sy = 0;
      for (const cid of ownCells) {
        sx += cells[cid].x;
        sy += cells[cid].y;
      }
      sx /= ownCells.length;
      sy /= ownCells.length;
      let labelCell = ownCells[0];
      let bestDist = Infinity;
      for (const cid of ownCells) {
        const dx = cells[cid].x - sx;
        const dy = cells[cid].y - sy;
        const dist = dx * dx + dy * dy;
        if (dist < bestDist) {
          bestDist = dist;
          labelCell = cid;
        }
      }
      const nearCentroid = Math.sqrt(bestDist) <= s * 0.62;
      return {
        id: t,
        path: pathParts.join(' '),
        cx: dwRound(nearCentroid ? sx : cells[labelCell].x, 2),
        cy: dwRound(nearCentroid ? sy : cells[labelCell].y, 2),
        neighbors: Array.from(adjacency[t]).sort((a, b) => a - b),
        size: ownCells.length,
      };
    });

    const map = {
      seed: key,
      viewW: DW_VIEW_W,
      viewH: DW_VIEW_H,
      cellCount: built.cellCount,
      holes: built.holes,
      territories,
    };
    if (dwMapCache.size >= 60) {
      const oldest = dwMapCache.keys().next().value;
      dwMapCache.delete(oldest);
    }
    dwMapCache.set(key, map);
    return map;
  }

  function dwCloneState(state) {
    return {
      seed: state.seed,
      totalPlayers: state.totalPlayers,
      players: state.players.map((p) => ({
        name: p.name,
        isNpc: p.isNpc,
        color: p.color,
        alive: p.alive,
      })),
      order: state.order.slice(),
      owner: state.owner.slice(),
      dice: state.dice.slice(),
      stock: state.stock.slice(),
      turn: state.turn,
      turnNumber: state.turnNumber,
      actionSeq: state.actionSeq,
      status: state.status,
      winner: state.winner,
      lastAction: state.lastAction,
    };
  }

  /** Создаёт новую партию DiceWars. players: [{ name, isNpc }], 2..8 штук. */
  function createDiceWarsState(opts) {
    const options = opts || {};
    const playersIn = Array.isArray(options.players) ? options.players : [];
    if (playersIn.length < DW_MIN_PLAYERS || playersIn.length > DW_MAX_PLAYERS) return null;
    const seed = (Number.isFinite(Number(options.seed)) && options.seed !== undefined && options.seed !== null
      ? Number(options.seed)
      : Math.floor(Math.random() * 0xFFFFFFFF)) >>> 0;
    const map = getDiceWarsMap(seed);
    const rng = dwMulberry32((seed ^ 0x9E3779B9) >>> 0);
    const n = playersIn.length;
    const T = map.territories.length;

    const players = playersIn.map((p, i) => ({
      name: String((p && p.name) || ('Игрок ' + (i + 1))).slice(0, 40),
      isNpc: Boolean(p && p.isNpc),
      color: i,
      alive: true,
    }));

    // Случайный порядок хода и случайное распределение областей.
    const order = dwShuffle(players.map((_, i) => i), rng);
    const territoryOrder = dwShuffle(map.territories.map((t) => t.id), rng);
    const owner = new Array(T).fill(-1);
    const dice = new Array(T).fill(0);
    for (let k = 0; k < T; k++) {
      const tid = territoryOrder[k];
      owner[tid] = order[k % n];
      dice[tid] = 1;
    }

    return {
      seed,
      totalPlayers: n,
      players,
      order,
      owner,
      dice,
      stock: new Array(n).fill(0),
      turn: order[0],
      turnNumber: 1,
      actionSeq: 0,
      status: 'playing',
      winner: null,
      lastAction: { type: 'start', seq: 0, player: order[0] },
    };
  }

  /** Бросает count кубиков: массив выпавших граней (1..6). */
  function dwRollFaces(count, rng) {
    const faces = [];
    for (let i = 0; i < count; i++) faces.push(1 + Math.floor(rng() * 6));
    return faces;
  }

  function dwFacesSum(faces) {
    let sum = 0;
    for (let i = 0; i < faces.length; i++) sum += faces[i];
    return sum;
  }

  /** Размер наибольшей связной группы областей игрока (доход в конце хода). */
  function getDiceWarsIncome(state, player) {
    if (!Array.isArray(state && state.owner)) return 0;
    const map = getDiceWarsMap(state.seed);
    const seen = new Set();
    let best = 0;
    for (let t = 0; t < state.owner.length; t++) {
      if (state.owner[t] !== player || seen.has(t)) continue;
      let size = 0;
      const queue = [t];
      seen.add(t);
      while (queue.length) {
        const cur = queue.pop();
        size++;
        for (const nb of map.territories[cur].neighbors) {
          if (state.owner[nb] === player && !seen.has(nb)) {
            seen.add(nb);
            queue.push(nb);
          }
        }
      }
      if (size > best) best = size;
    }
    return best;
  }

  /** Статистика по каждому игроку: области, кубики, доход, запас, жив ли. */
  function getDiceWarsStats(state) {
    const n = (state && state.totalPlayers) || 0;
    const stats = [];
    for (let p = 0; p < n; p++) {
      stats.push({ territories: 0, dice: 0, income: 0, stock: state.stock[p] || 0, alive: Boolean(state.players[p] && state.players[p].alive) });
    }
    for (let t = 0; t < state.owner.length; t++) {
      const p = state.owner[t];
      if (stats[p]) {
        stats[p].territories++;
        stats[p].dice += state.dice[t];
      }
    }
    for (let p = 0; p < n; p++) stats[p].income = getDiceWarsIncome(state, p);
    return stats;
  }

  /** Соседние чужие области, которые можно атаковать из from. */
  function getDiceWarsTargets(state, from) {
    if (!state || state.status !== 'playing') return [];
    if (!Number.isInteger(from) || from < 0 || from >= state.owner.length) return [];
    const player = state.owner[from];
    if (player < 0 || state.dice[from] < 2) return [];
    const map = getDiceWarsMap(state.seed);
    return map.territories[from].neighbors.filter((tid) => state.owner[tid] !== player);
  }

  /** Все легальные атаки игрока: [{ from, to }]. */
  function getDiceWarsAttacks(state, player) {
    const list = [];
    if (!state || state.status !== 'playing' || state.turn !== player) return list;
    for (let t = 0; t < state.owner.length; t++) {
      if (state.owner[t] !== player || state.dice[t] < 2) continue;
      for (const to of getDiceWarsTargets(state, t)) list.push({ from: t, to });
    }
    return list;
  }

  /**
   * Атака from -> to игроком player. Возвращает новое состояние или null,
   * если ход недопустим. rng — необязательный генератор для тестов.
   */
  function diceWarsAttack(state, player, from, to, rng) {
    const random = typeof rng === 'function' ? rng : Math.random;
    if (!state || state.status !== 'playing') return null;
    if (!Number.isInteger(player) || player < 0 || player >= state.totalPlayers) return null;
    if (state.turn !== player) return null;
    if (!Number.isInteger(from) || !Number.isInteger(to)) return null;
    if (from < 0 || from >= state.owner.length || to < 0 || to >= state.owner.length || from === to) return null;
    if (state.owner[from] !== player) return null;
    const defender = state.owner[to];
    if (defender === player || defender < 0) return null;
    if (state.dice[from] < 2) return null;
    const map = getDiceWarsMap(state.seed);
    if (!map.territories[from].neighbors.includes(to)) return null;

    const attackDice = state.dice[from];
    const defendDice = state.dice[to];
    const attackFaces = dwRollFaces(attackDice, random);
    const defendFaces = dwRollFaces(defendDice, random);
    const attackRoll = dwFacesSum(attackFaces);
    const defendRoll = dwFacesSum(defendFaces);
    const captured = attackRoll > defendRoll;

    const next = dwCloneState(state);
    next.actionSeq = state.actionSeq + 1;
    let eliminated = false;
    if (captured) {
      next.owner[to] = player;
      next.dice[to] = attackDice - 1;
      next.dice[from] = 1;
      eliminated = !next.owner.includes(defender);
      if (eliminated) {
        next.players[defender].alive = false;
        const aliveCount = next.players.filter((p) => p.alive).length;
        if (aliveCount <= 1) {
          next.status = 'finished';
          next.winner = player;
        }
      }
    } else {
      next.dice[from] = 1;
    }
    next.lastAction = {
      type: 'attack',
      seq: next.actionSeq,
      player,
      from,
      to,
      defender,
      attackDice,
      defendDice,
      attackRoll,
      defendRoll,
      attackFaces,
      defendFaces,
      captured,
      eliminated,
    };
    return next;
  }

  /**
   * Завершение хода: начисляет кубики по наибольшей связной группе, случайно
   * распределяет их и передаёт ход следующему живому игроку.
   */
  function diceWarsEndTurn(state, player, rng) {
    const random = typeof rng === 'function' ? rng : Math.random;
    if (!state || state.status !== 'playing') return null;
    if (!Number.isInteger(player) || state.turn !== player) return null;
    if (player < 0 || player >= state.totalPlayers || !state.players[player].alive) return null;

    const next = dwCloneState(state);
    const bonus = getDiceWarsIncome(next, player);
    let available = bonus + next.stock[player];
    let placed = 0;
    const own = [];
    for (let t = 0; t < next.owner.length; t++) {
      if (next.owner[t] === player) own.push(t);
    }
    const placedByT = new Map();
    while (available > 0) {
      const room = own.filter((t) => next.dice[t] < 8);
      if (!room.length) break;
      const tid = room[Math.floor(random() * room.length)];
      next.dice[tid] += 1;
      placedByT.set(tid, (placedByT.get(tid) || 0) + 1);
      available--;
      placed++;
    }
    // Сколько кубиков и в какие области добавилось — для анимации начисления.
    const added = Array.from(placedByT.entries())
      .map(([t, n]) => ({ t, n }))
      .sort((a, b) => a.t - b.t);
    next.stock[player] = Math.max(0, Math.min(DW_MAX_STOCK, available));

    // Страховка от выбывших игроков без областей.
    for (let p = 0; p < next.totalPlayers; p++) {
      if (next.players[p].alive && !next.owner.includes(p)) next.players[p].alive = false;
    }
    const alive = next.players.filter((p) => p.alive);
    next.actionSeq = state.actionSeq + 1;
    next.turnNumber = state.turnNumber + 1;

    if (alive.length <= 1) {
      next.status = 'finished';
      next.winner = alive.length === 1 ? alive[0].color : player;
      next.lastAction = {
        type: 'endTurn', seq: next.actionSeq, player, bonus, placed, added,
        stock: next.stock[player], nextPlayer: null, finished: true,
      };
      return next;
    }

    const pos = next.order.indexOf(player);
    let nextPlayer = player;
    for (let step = 1; step <= next.totalPlayers; step++) {
      const cand = next.order[(pos + step) % next.totalPlayers];
      if (next.players[cand].alive) {
        nextPlayer = cand;
        break;
      }
    }
    next.turn = nextPlayer;
    next.lastAction = {
      type: 'endTurn', seq: next.actionSeq, player, bonus, placed, added,
      stock: next.stock[player], nextPlayer, finished: false,
    };
    return next;
  }

  /* ---------- Вероятности победы и ИИ DiceWars ---------- */

  const DW_WIN_PROB = (function buildWinProb() {
    const dists = [];
    for (let k = 0; k <= 8; k++) {
      let dist = [1];
      for (let i = 0; i < k; i++) {
        const next = new Array(dist.length + 6).fill(0);
        for (let s = 0; s < dist.length; s++) {
          if (!dist[s]) continue;
          for (let face = 1; face <= 6; face++) next[s + face] += dist[s];
        }
        dist = next;
      }
      dists.push(dist);
    }
    const table = [];
    for (let a = 0; a <= 8; a++) {
      table.push(new Array(9).fill(0));
      for (let b = 1; b <= 8; b++) {
        const da = dists[a];
        const db = dists[b];
        const totalA = Math.pow(6, a);
        const totalB = Math.pow(6, b);
        let wins = 0;
        // Для каждой суммы атакующего считаем, сколько исходов защитника меньше.
        for (let sa = 0; sa < da.length; sa++) {
          if (!da[sa]) continue;
          let less = 0;
          for (let sb = 0; sb < Math.min(sa, db.length); sb++) less += db[sb];
          wins += da[sa] * less;
        }
        table[a][b] = totalA && totalB ? wins / (totalA * totalB) : 0;
      }
    }
    return table;
  })();

  function getDiceWarsWinProbability(attackDice, defendDice) {
    const a = Math.max(0, Math.min(8, Number(attackDice) || 0));
    const b = Math.max(1, Math.min(8, Number(defendDice) || 1));
    return DW_WIN_PROB[a][b];
  }

  /**
   * Выбирает действие ИИ: { type: 'attack', from, to } или { type: 'endTurn' }.
   * easy — атакует только с преимуществом и иногда останавливается;
   * medium — атакует области с не меньшим числом кубиков (как оригинальный ИИ);
   * hard — оценивает вероятность победы, добивает слабых и атакует лидера.
   */
  function chooseDiceWarsAIAction(state, player, difficulty, rng) {
    const random = typeof rng === 'function' ? rng : Math.random;
    if (!state || state.status !== 'playing' || state.turn !== player) return { type: 'endTurn' };
    const attacks = getDiceWarsAttacks(state, player);
    if (!attacks.length) return { type: 'endTurn' };

    const map = getDiceWarsMap(state.seed);
    const level = difficulty === 'easy' || difficulty === 'medium' ? difficulty : 'hard';
    const counts = new Array(state.totalPlayers).fill(0);
    for (const o of state.owner) if (o >= 0) counts[o]++;
    let dominant = -1;
    let maxCount = 0;
    for (let p = 0; p < counts.length; p++) {
      if (p !== player && counts[p] > maxCount) { maxCount = counts[p]; dominant = p; }
    }
    const dominanceThreshold = Math.max(3, Math.ceil(state.owner.length * 0.4));
    const dominantActive = dominant !== -1 && maxCount >= dominanceThreshold && counts[player] < maxCount;

    const enriched = attacks.map((a) => {
      const ad = state.dice[a.from];
      const dd = state.dice[a.to];
      return { ...a, ad, dd, defender: state.owner[a.to], prob: DW_WIN_PROB[ad][dd] };
    });

    if (level === 'easy') {
      // Сначала ищем области, где у нас строго больше кубиков; если таких нет,
      // допускаем атаку равных сил (но никогда — «в гору», с меньшим числом).
      let good = enriched.filter((a) => a.ad > a.dd);
      if (!good.length) good = enriched.filter((a) => a.ad === a.dd);
      if (!good.length) return { type: 'endTurn' };
      if (random() < 0.25) return { type: 'endTurn' };
      const pick = good[Math.floor(random() * good.length)];
      return { type: 'attack', from: pick.from, to: pick.to };
    }

    if (level === 'medium') {
      let ok = enriched.filter((a) => a.ad >= a.dd);
      if (!ok.length) return { type: 'endTurn' };
      if (dominantActive) {
        const againstLeader = ok.filter((a) => a.defender === dominant);
        if (againstLeader.length) ok = againstLeader;
      }
      // Сортируем по разнице кубиков и выбираем случайно из лучших.
      ok.sort((a, b) => (b.ad - b.dd) - (a.ad - a.dd) || b.prob - a.prob);
      const top = ok.slice(0, Math.min(3, ok.length));
      const pick = top[Math.floor(random() * top.length)];
      return { type: 'attack', from: pick.from, to: pick.to };
    }

    // hard
    let best = null;
    let bestScore = 0;
    for (const a of enriched) {
      if (a.ad < a.dd) continue; // никогда не атакует «в гору» (меньшим числом кубиков)
      let score = a.prob;
      if (dominantActive && a.defender === dominant) score += 0.12;
      if (counts[a.defender] === 1) score += 0.12; // шанс сразу выбить игрока
      if (counts[a.defender] === 2) score += 0.05;
      const ourNeighbors = map.territories[a.to].neighbors
        .filter((nb) => state.owner[nb] === player && nb !== a.from).length;
      score += Math.min(ourNeighbors, 3) * 0.025; // захват связывает наши области
      score += a.dd * 0.008; // увести больше кубиков у соперника
      if (score > bestScore) { bestScore = score; best = a; }
    }
    // Если все возможные атаки — 8 против 8 (достигнут потолок кубиков),
    // атакуем лучшую из них, иначе партия могла бы зависнуть навсегда.
    const allMaxed = best !== null && enriched.every((a) => a.ad >= 8 && a.dd >= 8);
    if (!best || (bestScore < 0.55 && !allMaxed)) return { type: 'endTurn' };
    return { type: 'attack', from: best.from, to: best.to };
  }

  return {
    X,
    O,
    WIN_LINES,
    createBoard,
    other,
    availableMoves,
    getResult,
    applyMove,
    chooseAIMove,
    // Супер-крестики-нолики
    createSuperBoard,
    getLocalResult,
    getSuperView,
    getSuperAllowedBoards,
    getSuperLegalMoves,
    applySuperMove,
    chooseSuperAIMove,
    // DiceWars
    DW_MIN_PLAYERS,
    DW_MAX_PLAYERS,
    DW_MAX_STOCK,
    DW_COLORS,
    DW_VIEW_W,
    DW_VIEW_H,
    getDiceWarsMap,
    createDiceWarsState,
    getDiceWarsIncome,
    getDiceWarsStats,
    getDiceWarsTargets,
    getDiceWarsAttacks,
    diceWarsAttack,
    diceWarsEndTurn,
    getDiceWarsWinProbability,
    chooseDiceWarsAIAction,
  };
});
