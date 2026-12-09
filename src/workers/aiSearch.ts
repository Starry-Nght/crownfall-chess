import { Chess, type Move, type Square } from 'chess.js';
import type {
  DifficultyId,
  PieceColor,
  PromotionPiece,
  SkillActionType,
  SkillGameState,
  SkillId,
} from '../types.ts';
import { ChessGameEngine } from '../engine/chessEngine.ts';
import { getSkillForPiece, parseFenToGrid, squareToCoords } from '../engine/skills.ts';

export interface AiSkillCast {
  skillId: SkillId;
  sourceSquare: string;
  targetSquare: string;
  actionType: SkillActionType;
}

export interface SearchConfig {
  maxDepth: number;
  timeBudgetMs: number;
  randomnessCp: number;
  shouldAbort?: () => boolean;
  skillState?: SkillGameState;
  allowSkills?: boolean;
}

export interface SearchResult {
  bestMove: { from: string; to: string; promotion?: PromotionPiece } | null;
  skillCast?: AiSkillCast;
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

function filterGambitLegalMoves(moves: Move[], skillState?: SkillGameState): Move[] {
  if (!skillState || skillState.variant !== 'gambit' || skillState.statuses.length === 0) {
    return moves;
  }
  const frozenSquares = new Set(
    skillState.statuses.filter((s) => s.kind === 'frozen').map((s) => s.square)
  );
  const disarmedSquares = new Set(
    skillState.statuses.filter((s) => s.kind === 'disarmed').map((s) => s.square)
  );
  return moves.filter((m) => {
    if (frozenSquares.has(m.from)) return false;
    if (m.piece === 'p' && Boolean(m.captured) && disarmedSquares.has(m.from)) return false;
    return true;
  });
}

function evaluateGambitSkills(
  fen: string,
  skillState: SkillGameState
): { freeSkill: { cast: AiSkillCast; score: number } | null; turnSkill: { cast: AiSkillCast; score: number } | null } {
  const chess = new Chess(fen);
  const turn = chess.turn() as PieceColor;
  const enemy: PieceColor = turn === 'w' ? 'b' : 'w';
  if (skillState.variant !== 'gambit' || skillState[turn].skillCastThisTurn) {
    return { freeSkill: null, turnSkill: null };
  }

  const sim = new ChessGameEngine(fen, 'gambit');
  sim.hydrateFromSnapshot(fen, fen, [], skillState);
  const state = sim.getState();
  if (state.isGameOver) {
    return { freeSkill: null, turnSkill: null };
  }

  const grid = parseFenToGrid(fen);
  const shieldedSquares = new Set(
    skillState.statuses.filter((s) => s.kind === 'shielded').map((s) => s.square)
  );
  const frozenSquares = new Set(
    skillState.statuses.filter((s) => s.kind === 'frozen').map((s) => s.square)
  );

  let bestFree: { cast: AiSkillCast; score: number } | null = null;
  let bestTurn: { cast: AiSkillCast; score: number } | null = null;

  const consider = (cast: AiSkillCast, score: number) => {
    if (cast.actionType === 'free') {
      if (!bestFree || score > bestFree.score) {
        bestFree = { cast, score };
      }
    } else {
      if (!bestTurn || score > bestTurn.score) {
        bestTurn = { cast, score };
      }
    }
  };

  for (const piece of state.pieces) {
    if (piece.color !== turn) continue;
    const def = getSkillForPiece(piece.type);
    const skillId = def.id;
    if (!sim.canCastSkill(skillId, piece.square)) continue;

    const targets = sim.getSkillTargets(skillId, piece.square);
    if (targets.length === 0) continue;

    switch (skillId) {
      case 'iron-phalanx': {
        // Shield a friendly pawn that is threatened by an enemy piece or advancing strongly.
        const isAttacked = chess.isAttacked(piece.square as Square, enemy);
        const rankNum = Number(piece.square[1]);
        const advance = turn === 'w' ? rankNum - 2 : 7 - rankNum;
        const score = (isAttacked ? 105 : 25) + advance * 14;
        if (score >= 95) {
          consider(
            { skillId, sourceSquare: piece.square, targetSquare: piece.square, actionType: def.actionType },
            score
          );
        }
        break;
      }

      case 'sovereign-aegis': {
        // Project Aegis when enemy has active sliding pieces and we have comfortable energy.
        const enemySliders = state.pieces.filter(
          (p) => p.color === enemy && (p.type === 'q' || p.type === 'r' || p.type === 'b')
        ).length;
        const energy = skillState[turn].energy;
        const score = enemySliders >= 2 && energy >= 5 ? 95 + enemySliders * 12 : 40;
        if (score >= 100) {
          consider(
            { skillId, sourceSquare: piece.square, targetSquare: piece.square, actionType: def.actionType },
            score
          );
        }
        break;
      }

      case 'royal-nova': {
        // Strong when stripping enemy shields or disarming nearby enemy pawns.
        const src = squareToCoords(piece.square);
        let score = 0;
        for (let dr = -1; dr <= 1; dr++) {
          for (let df = -1; df <= 1; df++) {
            if (df === 0 && dr === 0) continue;
            const nf = src.file + df;
            const nr = src.rank + dr;
            if (nf < 0 || nf >= 8 || nr < 0 || nr >= 8) continue;
            const adj = grid[nr][nf];
            if (!adj || adj.color !== enemy) continue;
            const adjSq = `${'abcdefgh'[nf]}${8 - nr}`;
            if (shieldedSquares.has(adjSq)) score += 135;
            if (adj.type === 'p') score += 65;
          }
        }
        if (score >= 110) {
          consider(
            { skillId, sourceSquare: piece.square, targetSquare: piece.square, actionType: def.actionType },
            score
          );
        }
        break;
      }

      case 'phase-beam': {
        for (const target of targets) {
          const tCoords = squareToCoords(target);
          const victim = grid[tCoords.rank]?.[tCoords.file];
          if (!victim || victim.color !== enemy) continue;
          const victimVal = PIECE_VALUE[victim.type] ?? 0;
          // Check whether this target is unblocked (radiant freeze beam) vs phased capture
          const src = squareToCoords(piece.square);
          const stepF = Math.sign(tCoords.file - src.file);
          const stepR = Math.sign(tCoords.rank - src.rank);
          let hasFriendlyBetween = false;
          let f = src.file + stepF;
          let r = src.rank + stepR;
          while (f !== tCoords.file || r !== tCoords.rank) {
            if (grid[r][f]?.color === turn) {
              hasFriendlyBetween = true;
              break;
            }
            f += stepF;
            r += stepR;
          }
          if (hasFriendlyBetween) {
            // Phase capture through friendly blocker!
            const landingAttacked = chess.isAttacked(target as Square, enemy);
            const net = victimVal - (landingAttacked ? PIECE_VALUE.b * 0.85 : 0);
            consider(
              { skillId, sourceSquare: piece.square, targetSquare: target, actionType: def.actionType },
              net
            );
          } else if (!frozenSquares.has(target) && victimVal >= 320) {
            // Radiant Freeze Beam on a major/minor enemy piece (especially attacking Queen/Rook)
            const freezeScore = Math.round(victimVal * 0.42);
            consider(
              { skillId, sourceSquare: piece.square, targetSquare: target, actionType: def.actionType },
              freezeScore
            );
          }
        }
        break;
      }

      case 'phantom-blink': {
        for (const target of targets) {
          const tCoords = squareToCoords(target);
          let bestAdjVal = 0;
          for (let dr = -1; dr <= 1; dr++) {
            for (let df = -1; df <= 1; df++) {
              if (df === 0 && dr === 0) continue;
              const nf = tCoords.file + df;
              const nr = tCoords.rank + dr;
              if (nf < 0 || nf >= 8 || nr < 0 || nr >= 8) continue;
              const adj = grid[nr][nf];
              if (adj && adj.color === enemy && adj.type !== 'k') {
                const adjSq = `${'abcdefgh'[nf]}${8 - nr}`;
                if (!frozenSquares.has(adjSq)) {
                  bestAdjVal = Math.max(bestAdjVal, PIECE_VALUE[adj.type] ?? 0);
                }
              }
            }
          }
          const landingAttacked = chess.isAttacked(target as Square, enemy);
          const score = Math.round(bestAdjVal * 0.45) - (landingAttacked ? 210 : 0);
          if (score >= 150) {
            consider(
              { skillId, sourceSquare: piece.square, targetSquare: target, actionType: def.actionType },
              score
            );
          }
        }
        break;
      }

      case 'siege-swap': {
        const rookAttacked = chess.isAttacked(piece.square as Square, enemy);
        for (const target of targets) {
          const tCoords = squareToCoords(target);
          const ally = grid[tCoords.rank]?.[tCoords.file];
          if (!ally || ally.color !== turn) continue;
          const allyAttacked = chess.isAttacked(target as Square, enemy);
          // Rescue an attacked Rook or attacked Queen/Bishop by swapping with a safe partner
          if (rookAttacked && !allyAttacked) {
            const gain = PIECE_VALUE.r - PIECE_VALUE[ally.type] * 0.6;
            consider(
              { skillId, sourceSquare: piece.square, targetSquare: target, actionType: def.actionType },
              Math.round(gain)
            );
          } else if (allyAttacked && !rookAttacked && PIECE_VALUE[ally.type] >= 330) {
            const gain = PIECE_VALUE[ally.type] - PIECE_VALUE.r * 0.45;
            consider(
              { skillId, sourceSquare: piece.square, targetSquare: target, actionType: def.actionType },
              Math.round(gain)
            );
          }
        }
        break;
      }
    }
  }

  return { freeSkill: bestFree, turnSkill: bestTurn };
}

export function searchBestMove(fen: string, config: SearchConfig): SearchResult {
  const chess = new Chess(fen);
  const rawLegalMoves = chess.moves({ verbose: true });
  const legalMoves = filterGambitLegalMoves(rawLegalMoves, config.skillState);
  const canUseSkills =
    Boolean(config.allowSkills) &&
    config.skillState?.variant === 'gambit';

  const skillEval = canUseSkills && config.skillState
    ? evaluateGambitSkills(fen, config.skillState)
    : { freeSkill: null, turnSkill: null };

  if (legalMoves.length === 0) {
    if (skillEval.turnSkill) {
      return {
        bestMove: null,
        skillCast: skillEval.turnSkill.cast,
        score: skillEval.turnSkill.score,
        depthReached: 1,
        nodesSearched: 1,
        aborted: false,
      };
    }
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
      skillCast: skillEval.freeSkill?.cast,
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

  // Opening book lookup for instant, varied classical openings (skip when statuses or tactical skills are active)
  const key0 = positionKey(chess);
  const bookMoves = OPENING_BOOK[key0];
  const hasActiveStatuses = Boolean(config.skillState && config.skillState.statuses.length > 0);
  if (
    bookMoves &&
    config.randomnessCp >= 0 &&
    !hasActiveStatuses &&
    !skillEval.freeSkill &&
    !skillEval.turnSkill
  ) {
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

  // Prefer a high-value Turn-Action skill when no forced checkmate is available and the tactical gain beats normal play.
  const baseEval = evaluatePosition(chess);
  const moveGain = overallScore - baseEval;
  if (
    skillEval.turnSkill &&
    overallScore < MATE_SCORE - 100 &&
    skillEval.turnSkill.score >= 165 &&
    skillEval.turnSkill.score > moveGain + 60
  ) {
    return {
      bestMove: null,
      skillCast: skillEval.turnSkill.cast,
      score: baseEval + skillEval.turnSkill.score,
      depthReached,
      nodesSearched: nodes,
      aborted,
    };
  }

  return {
    bestMove: {
      from: overallBest.from,
      to: overallBest.to,
      promotion: overallBest.promotion as PromotionPiece | undefined,
    },
    skillCast: skillEval.freeSkill?.cast,
    score: overallScore,
    depthReached,
    nodesSearched: nodes,
    aborted,
  };
}
