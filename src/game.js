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
  };
});
