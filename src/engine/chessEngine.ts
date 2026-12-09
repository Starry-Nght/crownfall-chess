import { Chess, type Move, type Square } from 'chess.js';
import type {
  BoardPiece,
  ChessGameState,
  ChessMoveRecord,
  GameEndReason,
  GameOutcome,
  MaterialSummary,
  PieceColor,
  PieceType,
  PromotionPiece,
  SpecialMoveKind,
} from '../types';

export const STANDARD_START_FEN =
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

const PIECE_VALUES: Record<PieceType, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

const PIECE_ORDER: Record<PieceType, number> = {
  q: 0,
  r: 1,
  b: 2,
  n: 3,
  p: 4,
  k: 5,
};

const STARTING_COUNTS: Record<PieceType, number> = {
  p: 8,
  n: 2,
  b: 2,
  r: 2,
  q: 1,
  k: 1,
};

export interface LegalMoveOption {
  from: string;
  to: string;
  san: string;
  isCapture: boolean;
  isEnPassant: boolean;
  isCastle: boolean;
  isPromotion: boolean;
}

export interface FenValidationResult {
  valid: boolean;
  error?: string;
}

export function validateFenPosition(fen: string): FenValidationResult {
  const trimmed = fen.trim();
  if (!trimmed) {
    return {
      valid: false,
      error: 'FEN cannot be empty. Enter a 6-field FEN string or pick a preset position.',
    };
  }
  const fields = trimmed.split(/\s+/);
  if (fields.length !== 6) {
    return {
      valid: false,
      error: `Invalid FEN: expected 6 space-separated fields, found ${fields.length}.`,
    };
  }
  const boardPart = fields[0];
  const whiteKings = (boardPart.match(/K/g) ?? []).length;
  const blackKings = (boardPart.match(/k/g) ?? []).length;
  if (whiteKings !== 1 || blackKings !== 1) {
    return {
      valid: false,
      error: 'Invalid FEN: position must contain exactly one White King (K) and one Black King (k).',
    };
  }
  try {
    new Chess(trimmed);
    return { valid: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Malformed FEN string.';
    return {
      valid: false,
      error: `Invalid FEN: ${message} Check rank counts and side-to-move syntax.`,
    };
  }
}

export function extractPiecesFromChess(chess: Chess): BoardPiece[] {
  const board = chess.board();
  const pieces: BoardPiece[] = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const cell = board[r][c];
      if (cell) {
        pieces.push({
          square: cell.square,
          type: cell.type as PieceType,
          color: cell.color as PieceColor,
        });
      }
    }
  }
  return pieces;
}

export function calculateMaterialSummary(fen: string): MaterialSummary {
  const chess = new Chess(fen);
  const currentWhite: Record<PieceType, number> = { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 };
  const currentBlack: Record<PieceType, number> = { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 };

  let whiteScore = 0;
  let blackScore = 0;

  for (const piece of extractPiecesFromChess(chess)) {
    if (piece.color === 'w') {
      currentWhite[piece.type] += 1;
      whiteScore += PIECE_VALUES[piece.type];
    } else {
      currentBlack[piece.type] += 1;
      blackScore += PIECE_VALUES[piece.type];
    }
  }

  const capturedByWhite: PieceType[] = [];
  const capturedByBlack: PieceType[] = [];

  (['q', 'r', 'b', 'n', 'p'] as PieceType[]).forEach((type) => {
    const missingBlack = Math.max(0, STARTING_COUNTS[type] - currentBlack[type]);
    for (let i = 0; i < missingBlack; i++) capturedByWhite.push(type);

    const missingWhite = Math.max(0, STARTING_COUNTS[type] - currentWhite[type]);
    for (let i = 0; i < missingWhite; i++) capturedByBlack.push(type);
  });

  capturedByWhite.sort((a, b) => PIECE_ORDER[a] - PIECE_ORDER[b]);
  capturedByBlack.sort((a, b) => PIECE_ORDER[a] - PIECE_ORDER[b]);

  return {
    capturedByWhite,
    capturedByBlack,
    whiteScore,
    blackScore,
    advantageWhite: whiteScore - blackScore,
  };
}

function classifyMove(move: Move): {
  kind: SpecialMoveKind;
  rookMove?: { from: string; to: string };
  capturedSquare?: string;
} {
  if (move.flags.includes('k')) {
    const rank = move.color === 'w' ? '1' : '8';
    return {
      kind: 'castle-kingside',
      rookMove: { from: `h${rank}`, to: `f${rank}` },
    };
  }
  if (move.flags.includes('q')) {
    const rank = move.color === 'w' ? '1' : '8';
    return {
      kind: 'castle-queenside',
      rookMove: { from: `a${rank}`, to: `d${rank}` },
    };
  }
  if (move.flags.includes('e')) {
    // En passant removes the pawn on the destination file and origin rank.
    const capturedSquare = `${move.to[0]}${move.from[1]}`;
    return {
      kind: 'en-passant',
      capturedSquare,
    };
  }
  if (move.flags.includes('p') || move.promotion) {
    return {
      kind: 'promotion',
      capturedSquare: move.captured ? move.to : undefined,
    };
  }
  if (move.captured) {
    return {
      kind: 'capture',
      capturedSquare: move.to,
    };
  }
  return { kind: 'normal' };
}

export class ChessGameEngine {
  private chess: Chess;
  private initialFen: string;
  private moveHistory: ChessMoveRecord[] = [];
  private manualOutcome: GameOutcome = null;
  private manualEndReason: GameEndReason = null;

  constructor(initialFen: string = STANDARD_START_FEN) {
    this.initialFen = initialFen;
    this.chess = new Chess(initialFen);
  }

  reset(fen: string = STANDARD_START_FEN): void {
    this.initialFen = fen;
    this.chess = new Chess(fen);
    this.moveHistory = [];
    this.manualOutcome = null;
    this.manualEndReason = null;
  }

  getLegalMovesForSquare(square: string): LegalMoveOption[] {
    if (this.isTerminal()) return [];
    const moves = this.chess.moves({ square: square as Square, verbose: true });
    // Collapse multiple promotion choices on the same target square into one UI target
    const seen = new Map<string, LegalMoveOption>();
    for (const m of moves) {
      const key = `${m.from}-${m.to}`;
      if (!seen.has(key)) {
        seen.set(key, {
          from: m.from,
          to: m.to,
          san: m.san,
          isCapture: Boolean(m.captured) || m.flags.includes('e'),
          isEnPassant: m.flags.includes('e'),
          isCastle: m.flags.includes('k') || m.flags.includes('q'),
          isPromotion: m.flags.includes('p') || Boolean(m.promotion),
        });
      }
    }
    return Array.from(seen.values());
  }

  needsPromotion(from: string, to: string): boolean {
    if (this.isTerminal()) return false;
    const moves = this.chess.moves({ square: from as Square, verbose: true });
    return moves.some((m) => m.to === to && (m.flags.includes('p') || Boolean(m.promotion)));
  }

  makeMove(params: {
    from: string;
    to: string;
    promotion?: PromotionPiece;
  }): ChessMoveRecord | null {
    if (this.isTerminal()) return null;
    try {
      const executed = this.chess.move({
        from: params.from,
        to: params.to,
        promotion: params.promotion,
      });
      if (!executed) return null;

      const classification = classifyMove(executed);
      const record: ChessMoveRecord = {
        ply: this.moveHistory.length + 1,
        from: executed.from,
        to: executed.to,
        san: executed.san,
        piece: executed.piece as PieceType,
        color: executed.color as PieceColor,
        captured: executed.captured as PieceType | undefined,
        capturedSquare: classification.capturedSquare,
        promotion: executed.promotion as PromotionPiece | undefined,
        kind: classification.kind,
        rookMove: classification.rookMove,
        isCheck: this.chess.inCheck(),
        isCheckmate: this.chess.isCheckmate(),
        fenAfter: this.chess.fen(),
      };
      this.moveHistory.push(record);
      return record;
    } catch {
      return null;
    }
  }

  /** Parses keyboard algebraic notation ("Nf3", "O-O") or coordinate input ("e2e4", "e7e8q"). */
  tryMoveFromInput(raw: string): {
    move?: ChessMoveRecord;
    needsPromotion?: { from: string; to: string };
    error?: string;
  } {
    if (this.isTerminal()) {
      return { error: 'Game has ended. Start a new match to continue playing.' };
    }
    const text = raw.trim();
    if (!text) {
      return { error: 'Enter a move in SAN (e.g. Nf3) or coordinates (e.g. e2e4).' };
    }

    // Coordinate form: e2e4, e2-e4, e7e8q
    const coordMatch = text.match(/^([a-h][1-8])[\s-]?([a-h][1-8])([qrbn])?$/i);
    if (coordMatch) {
      const from = coordMatch[1].toLowerCase();
      const to = coordMatch[2].toLowerCase();
      const promo = coordMatch[3]?.toLowerCase() as PromotionPiece | undefined;
      if (!promo && this.needsPromotion(from, to)) {
        return { needsPromotion: { from, to } };
      }
      const move = this.makeMove({ from, to, promotion: promo });
      if (move) return { move };
      return {
        error: `Illegal move "${text}". Verify the piece can reach ${to} without leaving the King in check.`,
      };
    }

    // Standard Algebraic Notation (SAN)
    const legal = this.chess.moves({ verbose: true });
    const normalized = text.replace(/0/g, 'O');
    const matched = legal.find(
      (m) => m.san === text || m.san === normalized || m.san.replace(/[+#]/g, '') === normalized
    );
    if (matched) {
      const move = this.makeMove({
        from: matched.from,
        to: matched.to,
        promotion: matched.promotion as PromotionPiece | undefined,
      });
      if (move) return { move };
    }

    return {
      error: `Unrecognized or illegal move "${text}". Try coordinates like e2e4 or SAN like Nf3.`,
    };
  }

  undoMove(): boolean {
    if (this.moveHistory.length === 0) return false;
    this.chess.undo();
    this.moveHistory.pop();
    this.manualOutcome = null;
    this.manualEndReason = null;
    return true;
  }

  resign(loserColor: PieceColor): void {
    if (this.isTerminal()) return;
    this.manualOutcome = loserColor === 'w' ? 'black' : 'white';
    this.manualEndReason = 'resignation';
  }

  flagTimeout(loserColor: PieceColor): void {
    if (this.isTerminal()) return;
    this.manualOutcome = loserColor === 'w' ? 'black' : 'white';
    this.manualEndReason = 'timeout';
  }

  agreeDraw(): void {
    if (this.isTerminal()) return;
    this.manualOutcome = 'draw';
    this.manualEndReason = 'draw-agreement';
  }

  getSnapshotAtPly(ply: number): {
    fen: string;
    pieces: BoardPiece[];
    lastMove: { from: string; to: string } | null;
    checkedKingSquare: string | null;
  } {
    const clamped = Math.max(0, Math.min(ply, this.moveHistory.length));
    const fen = clamped === 0 ? this.initialFen : this.moveHistory[clamped - 1].fenAfter;
    const temp = new Chess(fen);
    const pieces = extractPiecesFromChess(temp);
    const lastMove =
      clamped === 0
        ? null
        : { from: this.moveHistory[clamped - 1].from, to: this.moveHistory[clamped - 1].to };
    const checkedKingSquare = temp.inCheck()
      ? (pieces.find((p) => p.type === 'k' && p.color === temp.turn())?.square ?? null)
      : null;
    return { fen, pieces, lastMove, checkedKingSquare };
  }

  private isTerminal(): boolean {
    return this.manualEndReason !== null || this.chess.isGameOver();
  }

  private computeOutcome(): { outcome: GameOutcome; endReason: GameEndReason } {
    if (this.manualEndReason) {
      return { outcome: this.manualOutcome, endReason: this.manualEndReason };
    }
    if (!this.chess.isGameOver()) {
      return { outcome: null, endReason: null };
    }
    if (this.chess.isCheckmate()) {
      const winner: GameOutcome = this.chess.turn() === 'w' ? 'black' : 'white';
      return { outcome: winner, endReason: 'checkmate' };
    }
    if (this.chess.isStalemate()) {
      return { outcome: 'draw', endReason: 'stalemate' };
    }
    if (this.chess.isThreefoldRepetition()) {
      return { outcome: 'draw', endReason: 'threefold-repetition' };
    }
    if (this.chess.isInsufficientMaterial()) {
      return { outcome: 'draw', endReason: 'insufficient-material' };
    }
    // Remaining chess.js draw condition is 50-move rule
    return { outcome: 'draw', endReason: 'fifty-move-rule' };
  }

  getState(): ChessGameState {
    const pieces = extractPiecesFromChess(this.chess);
    const turn = this.chess.turn() as PieceColor;
    const inCheck = this.chess.inCheck();
    const checkedKingSquare = inCheck
      ? (pieces.find((p) => p.type === 'k' && p.color === turn)?.square ?? null)
      : null;
    const { outcome, endReason } = this.computeOutcome();
    const lastRecord =
      this.moveHistory.length > 0 ? this.moveHistory[this.moveHistory.length - 1] : null;

    let capturesWhite = 0;
    let capturesBlack = 0;
    let checksWhite = 0;
    let checksBlack = 0;
    for (const h of this.moveHistory) {
      if (h.captured) {
        if (h.color === 'w') capturesWhite += 1;
        else capturesBlack += 1;
      }
      if (h.isCheck) {
        if (h.color === 'w') checksWhite += 1;
        else checksBlack += 1;
      }
    }

    return {
      fen: this.chess.fen(),
      initialFen: this.initialFen,
      turn,
      pieces,
      inCheck,
      checkedKingSquare,
      isGameOver: endReason !== null,
      outcome,
      endReason,
      history: [...this.moveHistory],
      lastMove: lastRecord ? { from: lastRecord.from, to: lastRecord.to } : null,
      material: calculateMaterialSummary(this.chess.fen()),
      stats: {
        totalMoves: this.moveHistory.length,
        capturesWhite,
        capturesBlack,
        checksWhite,
        checksBlack,
      },
    };
  }
}
