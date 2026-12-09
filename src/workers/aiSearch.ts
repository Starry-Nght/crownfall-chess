import { Chess, type Move } from 'chess.js';
import type { DifficultyId, PromotionPiece } from '../types';

export interface SearchConfig {
  maxDepth: number;
  timeBudgetMs: number;
  randomnessCp: number;
  shouldAbort?: () => boolean;
}

export interface SearchResult {
  bestMove: { from: string; to: string; promotion?: PromotionPiece } | null;
  score: number;
  depthReached: number;
  nodesSearched: number;
  aborted: boolean;
}

export const DIFFICULTY_PRESETS: Record<
  DifficultyId,
  { label: string; elo: string; maxDepth: number; timeBudgetMs: number; randomnessCp: number }
> = {
  casual: {
    label: 'Casual',
    elo: '~800',
    maxDepth: 2,
    timeBudgetMs: 260,
    randomnessCp: 95,
  },
  club: {
    label: 'Club',
    elo: '~1300',
    maxDepth: 3,
    timeBudgetMs: 550,
    randomnessCp: 28,
  },
  master: {
    label: 'Master',
    elo: '~1800',
    maxDepth: 4,
    timeBudgetMs: 1100,
    randomnessCp: 8,
  },
  grandmaster: {
    label: 'Grandmaster',
    elo: '~2200',
    maxDepth: 5,
    timeBudgetMs: 1900,
    randomnessCp: 0,
  },
};

const MATE_SCORE = 30000;
const INFINITY_SCORE = 999999;
const MAX_TT_ENTRIES = 65536;

const PIECE_VALUE: Record<string, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 20000,
};

// Piece-square tables from White's perspective (rank 8 at index 0 -> rank 1 at index 7).
const PST_PAWN = [
  0, 0, 0, 0, 0, 0, 0, 0,
  50, 50, 50, 50, 50, 50, 50, 50,
  12, 12, 22, 32, 32, 22, 12, 12,
  5, 6, 12, 26, 26, 12, 6, 5,
  0, 0, 4, 22, 22, 4, 0, 0,
  5, -4, -8, 2, 2, -8, -4, 5,
  5, 10, 10, -20, -20, 10, 10, 5,
  0, 0, 0, 0, 0, 0, 0, 0,
];

const PST_KNIGHT = [
  -50, -40, -30, -30, -30, -30, -40, -50,
  -40, -20, 0, 4, 4, 0, -20, -40,
  -30, 4, 14, 18, 18, 14, 4, -30,
  -30, 6, 18, 22, 22, 18, 6, -30,
  -30, 4, 16, 22, 22, 16, 4, -30,
  -30, 6, 12, 16, 16, 12, 6, -30,
  -40, -20, 0, 6, 6, 0, -20, -40,
  -50, -40, -30, -30, -30, -30, -40, -50,
];

const PST_BISHOP = [
  -20, -10, -10, -10, -10, -10, -10, -20,
  -10, 4, 0, 0, 0, 0, 4, -10,
  -10, 6, 8, 12, 12, 8, 6, -10,
  -10, 4, 12, 14, 14, 12, 4, -10,
  -10, 6, 10, 14, 14, 10, 6, -10,
  -10, 10, 10, 10, 10, 10, 10, -10,
  -10, 6, 0, 0, 0, 0, 6, -10,
  -20, -10, -10, -10, -10, -10, -10, -20,
];

const PST_ROOK = [
  0, 0, 2, 6, 6, 2, 0, 0,
  6, 12, 12, 12, 12, 12, 12, 6,
  -4, 0, 0, 0, 0, 0, 0, -4,
  -4, 0, 0, 0, 0, 0, 0, -4,
  -4, 0, 0, 0, 0, 0, 0, -4,
  -4, 0, 0, 0, 0, 0, 0, -4,
  -4, 0, 0, 0, 0, 0, 0, -4,
  0, 0, 4, 10, 10, 4, 0, 0,
];

const PST_QUEEN = [
  -20, -10, -10, -5, -5, -10, -10, -20,
  -10, 0, 4, 0, 0, 0, 0, -10,
  -10, 4, 6, 6, 6, 6, 0, -10,
  -5, 0, 6, 6, 6, 6, 0, -5,
  0, 0, 6, 6, 6, 6, 0, -5,
  -10, 2, 6, 6, 6, 6, 0, -10,
  -10, 0, 4, 0, 0, 0, 0, -10,
  -20, -10, -10, -5, -5, -10, -10, -20,
];

const PST_KING_MID = [
  -30, -40, -40, -50, -50, -40, -40, -30,
  -30, -40, -40, -50, -50, -40, -40, -30,
  -30, -40, -40, -50, -50, -40, -40, -30,
  -30, -40, -40, -50, -50, -40, -40, -30,
  -20, -30, -30, -40, -40, -30, -30, -20,
  -10, -20, -20, -20, -20, -20, -20, -10,
  18, 20, 0, 0, 0, 0, 20, 18,
  20, 32, 10, 0, 0, 10, 32, 20,
];

const PST_KING_END = [
  -50, -35, -25, -20, -20, -25, -35, -50,
  -30, -15, -5, 0, 0, -5, -15, -30,
  -25, -5, 16, 22, 22, 16, -5, -25,
  -20, 0, 22, 30, 30, 22, 0, -20,
  -20, 0, 22, 30, 30, 22, 0, -20,
  -25, -5, 16, 22, 22, 16, -5, -25,
  -30, -15, -5, 0, 0, -5, -15, -30,
  -50, -35, -25, -20, -20, -25, -35, -50,
];

// Compact classical opening book keyed by first 4 FEN fields.
const OPENING_BOOK: Record<string, Array<{ from: string; to: string }>> = {
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -': [
    { from: 'e2', to: 'e4' },
    { from: 'd2', to: 'd4' },
    { from: 'c2', to: 'c4' },
    { from: 'g1', to: 'f3' },
  ],
  'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -': [
    { from: 'e7', to: 'e5' },
    { from: 'c7', to: 'c5' },
    { from: 'e7', to: 'e6' },
    { from: 'c7', to: 'c6' },
  ],
  'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq -': [
    { from: 'd7', to: 'd5' },
    { from: 'g8', to: 'f6' },
  ],
  'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -': [
    { from: 'g1', to: 'f3' },
    { from: 'f1', to: 'c4' },
  ],
  'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq -': [
    { from: 'b8', to: 'c6' },
    { from: 'g8', to: 'f6' },
  ],
  'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq -': [
    { from: 'f1', to: 'b5' },
    { from: 'f1', to: 'c4' },
    { from: 'd2', to: 'd4' },
  ],
};

type TTFlag = 0 | 1 | 2; // 0 = EXACT, 1 = LOWERBOUND, 2 = UPPERBOUND
interface TTEntry {
  depth: number;
  score: number;
  flag: TTFlag;
  bestMoveKey?: string;
}

function positionKey(chess: Chess): string {
  // First 4 FEN fields uniquely identify piece layout, side, castling, and en passant.
  const parts = chess.fen().split(' ');
  return `${parts[0]} ${parts[1]} ${parts[2]} ${parts[3]}`;
}

function moveKey(m: Move): string {
  return `${m.from}${m.to}${m.promotion ?? ''}`;
}

function evaluatePosition(chess: Chess): number {
  const board = chess.board();
  let whiteMaterial = 0;
  let blackMaterial = 0;
  let whiteBishops = 0;
  let blackBishops = 0;
  let nonPawnMaterial = 0;

  // First pass counts non-pawn material to blend middlegame vs endgame king PST.
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const cell = board[r][c];
      if (!cell) continue;
      if (cell.type !== 'p' && cell.type !== 'k') {
        nonPawnMaterial += PIECE_VALUE[cell.type];
      }
    }
  }
  const isEndgame = nonPawnMaterial <= 2600;

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const cell = board[r][c];
      if (!cell) continue;
      const idx = cell.color === 'w' ? r * 8 + c : (7 - r) * 8 + c;
      let val = PIECE_VALUE[cell.type];

      switch (cell.type) {
        case 'p':
          val += PST_PAWN[idx];
          break;
        case 'n':
          val += PST_KNIGHT[idx];
          break;
        case 'b':
          val += PST_BISHOP[idx];
          if (cell.color === 'w') whiteBishops++;
          else blackBishops++;
          break;
        case 'r':
          val += PST_ROOK[idx];
          break;
        case 'q':
          val += PST_QUEEN[idx];
          break;
        case 'k':
          val += isEndgame ? PST_KING_END[idx] : PST_KING_MID[idx];
          break;
      }

      if (cell.color === 'w') whiteMaterial += val;
      else blackMaterial += val;
    }
  }

  // Bishop pair bonus
  if (whiteBishops >= 2) whiteMaterial += 30;
  if (blackBishops >= 2) blackMaterial += 30;

  const diff = whiteMaterial - blackMaterial;
  return chess.turn() === 'w' ? diff : -diff;
}

function scoreMoveForOrdering(move: Move, ttBestKey?: string): number {
  if (ttBestKey && moveKey(move) === ttBestKey) return 100000;
  let score = 0;
  if (move.captured) {
    // MVV-LVA: Most Valuable Victim - Least Valuable Attacker
    score += 10000 + PIECE_VALUE[move.captured] * 10 - PIECE_VALUE[move.piece];
  }
  if (move.promotion) {
    score += 9000 + PIECE_VALUE[move.promotion];
  }
  if (move.flags.includes('k') || move.flags.includes('q')) {
    score += 450;
  }
  return score;
}

export function searchBestMove(fen: string, config: SearchConfig): SearchResult {
  const chess = new Chess(fen);
  const legalMoves = chess.moves({ verbose: true });

  if (legalMoves.length === 0) {
    return {
      bestMove: null,
      score: chess.inCheck() ? -MATE_SCORE : 0,
      depthReached: 0,
      nodesSearched: 0,
      aborted: false,
    };
  }

  if (legalMoves.length === 1) {
    const only = legalMoves[0];
    return {
      bestMove: {
        from: only.from,
        to: only.to,
        promotion: only.promotion as PromotionPiece | undefined,
      },
      score: 0,
      depthReached: 1,
      nodesSearched: 1,
      aborted: false,
    };
  }

  if (config.shouldAbort?.()) {
    return {
      bestMove: null,
      score: 0,
      depthReached: 0,
      nodesSearched: 0,
      aborted: true,
    };
  }

  // Opening book lookup for instant, varied classical openings
  const key0 = positionKey(chess);
  const bookMoves = OPENING_BOOK[key0];
  if (bookMoves && config.randomnessCp >= 0) {
    const pick = bookMoves[Math.floor(Math.random() * bookMoves.length)];
    const validBook = legalMoves.find((m) => m.from === pick.from && m.to === pick.to);
    if (validBook) {
      return {
        bestMove: { from: validBook.from, to: validBook.to },
        score: 15,
        depthReached: 1,
        nodesSearched: 1,
        aborted: false,
      };
    }
  }

  const startMs = performance.now();
  const deadlineMs = startMs + config.timeBudgetMs;
  const tt = new Map<string, TTEntry>();
  let nodes = 0;
  let aborted = false;

  const checkAbort = (): boolean => {
    if (aborted) return true;
    if ((nodes & 63) === 0) {
      if (config.shouldAbort?.() || performance.now() >= deadlineMs) {
        aborted = true;
        return true;
      }
    }
    return false;
  };

  // Quiescence search resolves tactical captures and promotions past horizon
  const quiesce = (alpha: number, beta: number, qDepth: number): number => {
    nodes++;
    if (checkAbort()) return 0;

    const standPat = evaluatePosition(chess);
    if (standPat >= beta) return beta;
    if (alpha < standPat) alpha = standPat;
    if (qDepth <= 0) return standPat;

    const tacticalMoves = chess
      .moves({ verbose: true })
      .filter((m) => Boolean(m.captured) || Boolean(m.promotion));
    if (tacticalMoves.length === 0) return standPat;

    tacticalMoves.sort((a, b) => scoreMoveForOrdering(b) - scoreMoveForOrdering(a));

    for (const m of tacticalMoves) {
      chess.move(m);
      const score = -quiesce(-beta, -alpha, qDepth - 1);
      chess.undo();
      if (aborted) return 0;
      if (score >= beta) return beta;
      if (score > alpha) alpha = score;
    }
    return alpha;
  };

  const negamax = (depth: number, alpha: number, beta: number, ply: number): number => {
    nodes++;
    if (checkAbort()) return 0;

    if (chess.isDraw()) return 0;

    const alphaOrig = alpha;
    const key = positionKey(chess);
    const cached = tt.get(key);
    if (cached && cached.depth >= depth) {
      if (cached.flag === 0) return cached.score;
      if (cached.flag === 1) alpha = Math.max(alpha, cached.score);
      else if (cached.flag === 2) beta = Math.min(beta, cached.score);
      if (alpha >= beta) return cached.score;
    }

    if (depth <= 0) {
      return quiesce(alpha, beta, 4);
    }

    const moves = chess.moves({ verbose: true });
    if (moves.length === 0) {
      return chess.inCheck() ? -MATE_SCORE + ply : 0;
    }

    moves.sort(
      (a, b) =>
        scoreMoveForOrdering(b, cached?.bestMoveKey) -
        scoreMoveForOrdering(a, cached?.bestMoveKey)
    );

    let bestScore = -INFINITY_SCORE;
    let bestKey: string | undefined;

    for (const m of moves) {
      chess.move(m);
      const score = -negamax(depth - 1, -beta, -alpha, ply + 1);
      chess.undo();
      if (aborted) return 0;

      if (score > bestScore) {
        bestScore = score;
        bestKey = moveKey(m);
      }
      if (score > alpha) {
        alpha = score;
      }
      if (alpha >= beta) {
        break;
      }
    }

    if (tt.size >= MAX_TT_ENTRIES) {
      tt.clear();
    }
    const flag: TTFlag = bestScore <= alphaOrig ? 2 : bestScore >= beta ? 1 : 0;
    tt.set(key, { depth, score: bestScore, flag, bestMoveKey: bestKey });

    return bestScore;
  };

  // Iterative deepening ensures we always hold a valid best move even if aborted
  let overallBest: Move = legalMoves[0];
  let overallScore = -INFINITY_SCORE;
  let depthReached = 0;

  for (let depth = 1; depth <= config.maxDepth; depth++) {
    const scoredRoot: Array<{ move: Move; score: number }> = [];
    const ttRoot = tt.get(key0);
    const orderedRoot = [...legalMoves].sort(
      (a, b) =>
        scoreMoveForOrdering(b, ttRoot?.bestMoveKey) -
        scoreMoveForOrdering(a, ttRoot?.bestMoveKey)
    );

    let alpha = -INFINITY_SCORE;
    const beta = INFINITY_SCORE;
    let iterationBest: Move = orderedRoot[0];
    let iterationScore = -INFINITY_SCORE;

    for (const m of orderedRoot) {
      chess.move(m);
      const score = -negamax(depth - 1, -beta, -alpha, 1);
      chess.undo();

      if (aborted) break;

      scoredRoot.push({ move: m, score });
      if (score > iterationScore) {
        iterationScore = score;
        iterationBest = m;
      }
      if (score > alpha) {
        alpha = score;
      }
    }

    if (aborted) {
      // Only discard partial iteration if we already completed an earlier depth
      if (depthReached === 0 && scoredRoot.length > 0) {
        overallBest = iterationBest;
        overallScore = iterationScore;
        depthReached = 1;
      }
      break;
    }

    depthReached = depth;

    // Optional human-like variety for Casual/Club difficulties within randomnessCp band
    if (config.randomnessCp > 0 && iterationScore < MATE_SCORE - 100 && scoredRoot.length > 1) {
      const candidates = scoredRoot.filter(
        (entry) => entry.score >= iterationScore - config.randomnessCp
      );
      const chosen = candidates[Math.floor(Math.random() * candidates.length)];
      overallBest = chosen.move;
      overallScore = chosen.score;
    } else {
      overallBest = iterationBest;
      overallScore = iterationScore;
    }

    tt.set(key0, {
      depth,
      score: iterationScore,
      flag: 0,
      bestMoveKey: moveKey(iterationBest),
    });

    // Stop searching deeper once forced checkmate is discovered
    if (Math.abs(iterationScore) >= MATE_SCORE - 50) {
      break;
    }
  }

  return {
    bestMove: {
      from: overallBest.from,
      to: overallBest.to,
      promotion: overallBest.promotion as PromotionPiece | undefined,
    },
    score: overallScore,
    depthReached,
    nodesSearched: nodes,
    aborted,
  };
}
