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
  RuleVariant,
  SkillCastRecord,
  SkillGameState,
  SkillId,
  SpecialMoveKind,
} from '../types.ts';
import {
  MAX_CROWN_ENERGY,
  SKILL_CATALOG,
  cloneSkillState,
  coordsToSquare,
  createInitialSkillState,
  encodeGridToFen,
  isKingInCheckOnGrid,
  parseFenToGrid,
  squareToCoords,
} from './skills.ts';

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

interface UndoEntry {
  fen: string;
  historyLen: number;
  skillState: SkillGameState;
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
  private skillState: SkillGameState;
  private undoStack: UndoEntry[] = [];
  private manualOutcome: GameOutcome = null;
  private manualEndReason: GameEndReason = null;

  constructor(initialFen: string = STANDARD_START_FEN, variant: RuleVariant = 'classic') {
    this.initialFen = initialFen;
    this.chess = new Chess(initialFen);
    this.skillState = createInitialSkillState(variant);
  }

  reset(fen: string = STANDARD_START_FEN, variant?: RuleVariant): void {
    const nextVariant = variant ?? this.skillState.variant;
    this.initialFen = fen;
    this.chess = new Chess(fen);
    this.moveHistory = [];
    this.skillState = createInitialSkillState(nextVariant);
    this.undoStack = [];
    this.manualOutcome = null;
    this.manualEndReason = null;
  }

  /** Hydrates exact board, move history, and skill state (used by Online Room sync). */
  hydrateFromSnapshot(
    fen: string,
    initialFen: string,
    history: ChessMoveRecord[],
    skills: SkillGameState,
    outcome: GameOutcome = null,
    endReason: GameEndReason = null
  ): void {
    this.initialFen = initialFen;
    this.chess = new Chess(fen);
    this.moveHistory = history.map((m) => ({ ...m }));
    this.skillState = cloneSkillState(skills);
    this.undoStack = [];
    this.manualOutcome = outcome;
    this.manualEndReason = endReason;
  }

  private pushUndoSnapshot(): void {
    this.undoStack.push({
      fen: this.chess.fen(),
      historyLen: this.moveHistory.length,
      skillState: cloneSkillState(this.skillState),
    });
  }

  private hasStatus(square: string, kind: 'shielded' | 'frozen' | 'aegis' | 'disarmed'): boolean {
    return this.skillState.statuses.some((s) => s.square === square && s.kind === kind);
  }

  private kingHasAegis(color: PieceColor): boolean {
    return this.skillState.statuses.some((s) => s.owner === color && s.kind === 'aegis');
  }

  /** Effective in-check evaluation accounting for Sovereign Aegis distant-slider blocking. */
  private isSideInCheck(color: PieceColor): boolean {
    const grid = parseFenToGrid(this.chess.fen());
    return isKingInCheckOnGrid(
      grid,
      color,
      this.kingHasAegis(color),
      this.skillState.statuses
    );
  }

  private advanceTurnSkillResources(nextTurn: PieceColor): void {
    if (this.skillState.variant !== 'gambit') return;
    const player = this.skillState[nextTurn];
    player.energy = Math.min(MAX_CROWN_ENERGY, player.energy + 1);
    player.skillCastThisTurn = false;
    (Object.keys(player.cooldowns) as SkillId[]).forEach((id) => {
      if (player.cooldowns[id] > 0) {
        player.cooldowns[id] -= 1;
      }
    });
    // Decrement remaining ply lifetimes on every turn transition and drop expired statuses
    this.skillState.statuses = this.skillState.statuses
      .map((s) => ({ ...s, remainingPlies: s.remainingPlies - 1 }))
      .filter((s) => s.remainingPlies > 0);
  }

  private moveStatuses(from: string, to: string, capturedSquare?: string): void {
    if (this.skillState.statuses.length === 0) return;
    this.skillState.statuses = this.skillState.statuses
      .filter((s) => !capturedSquare || s.square !== capturedSquare)
      .map((s) => (s.square === from ? { ...s, square: to } : s));
  }

  getLegalMovesForSquare(square: string): LegalMoveOption[] {
    if (this.isTerminal()) return [];
    if (this.skillState.variant === 'gambit' && this.hasStatus(square, 'frozen')) {
      return [];
    }

    const isDisarmedPawn =
      this.skillState.variant === 'gambit' && this.hasStatus(square, 'disarmed');
    const moves = this.chess.moves({ square: square as Square, verbose: true });
    const turn = this.chess.turn() as PieceColor;
    const seen = new Map<string, LegalMoveOption>();

    for (const m of moves) {
      const isCapture = Boolean(m.captured) || m.flags.includes('e');
      if (isDisarmedPawn && m.piece === 'p' && isCapture) {
        continue;
      }
      // If attacker tries to capture a Shielded piece while currently in check, bouncing back would leave own King in check -> disallow!
      if (
        this.skillState.variant === 'gambit' &&
        isCapture &&
        this.hasStatus(m.to, 'shielded') &&
        this.isSideInCheck(turn)
      ) {
        continue;
      }
      const key = `${m.from}-${m.to}`;
      if (!seen.has(key)) {
        seen.set(key, {
          from: m.from,
          to: m.to,
          san: m.san,
          isCapture,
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
    if (this.skillState.variant === 'gambit' && this.hasStatus(from, 'frozen')) return false;
    const moves = this.chess.moves({ square: from as Square, verbose: true });
    return moves.some((m) => m.to === to && (m.flags.includes('p') || Boolean(m.promotion)));
  }

  makeMove(params: {
    from: string;
    to: string;
    promotion?: PromotionPiece;
  }): ChessMoveRecord | null {
    if (this.isTerminal()) return null;

    const legal = this.getLegalMovesForSquare(params.from);
    const matching = legal.find((m) => m.to === params.to);
    if (!matching) return null;

    const moverColor = this.chess.turn() as PieceColor;
    const nextTurn: PieceColor = moverColor === 'w' ? 'b' : 'w';

    // Handle Iron Phalanx Shield bounce: Shield absorbs capture, attacker bounces back, turn passes!
    if (
      this.skillState.variant === 'gambit' &&
      matching.isCapture &&
      this.hasStatus(params.to, 'shielded')
    ) {
      this.pushUndoSnapshot();
      const grid = parseFenToGrid(this.chess.fen());
      const attacker = grid[squareToCoords(params.from).rank][squareToCoords(params.from).file];

      // Consume the Shield on target square
      this.skillState.statuses = this.skillState.statuses.filter(
        (s) => !(s.square === params.to && s.kind === 'shielded')
      );

      // Flip turn cleanly on board without removing either piece
      const nextFen = encodeGridToFen(grid, this.chess.fen(), {
        flipTurn: true,
        clearEnPassant: true,
      });
      this.chess = new Chess(nextFen);
      this.advanceTurnSkillResources(nextTurn);

      const record: ChessMoveRecord = {
        ply: this.moveHistory.length + 1,
        from: params.from,
        to: params.to,
        san: `${params.from}×${params.to} [Blocked]`,
        piece: attacker?.type ?? 'p',
        color: moverColor,
        kind: 'shield-bounce',
        isCheck: this.isSideInCheck(nextTurn),
        isCheckmate: false,
        fenAfter: this.chess.fen(),
      };
      this.moveHistory.push(record);
      return record;
    }

    this.pushUndoSnapshot();
    try {
      const executed = this.chess.move({
        from: params.from,
        to: params.to,
        promotion: params.promotion,
      });
      if (!executed) {
        this.undoStack.pop();
        return null;
      }

      const classification = classifyMove(executed);
      this.moveStatuses(executed.from, executed.to, classification.capturedSquare);
      if (classification.rookMove) {
        this.moveStatuses(classification.rookMove.from, classification.rookMove.to);
      }

      // Bonus +1 Crown Energy on capturing an enemy piece
      if (this.skillState.variant === 'gambit' && executed.captured) {
        this.skillState[moverColor].energy = Math.min(
          MAX_CROWN_ENERGY,
          this.skillState[moverColor].energy + 1
        );
      }

      this.advanceTurnSkillResources(nextTurn);

      const inCheck = this.isSideInCheck(nextTurn);
      const isMate = inCheck && this.chess.isCheckmate();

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
        isCheck: inCheck,
        isCheckmate: isMate,
        fenAfter: this.chess.fen(),
      };
      this.moveHistory.push(record);
      return record;
    } catch {
      this.undoStack.pop();
      return null;
    }
  }

  // ============================================================
  // Crownfall Gambit Skills: Target Discovery & Authoritative Cast
  // ============================================================

  canCastSkill(skillId: SkillId, sourceSquare: string): boolean {
    if (this.isTerminal() || this.skillState.variant !== 'gambit') return false;
    const def = SKILL_CATALOG[skillId];
    const turn = this.chess.turn() as PieceColor;
    const pState = this.skillState[turn];
    if (pState.skillCastThisTurn) return false;
    if (pState.energy < def.cost) return false;
    if (pState.cooldowns[skillId] > 0) return false;
    if (this.hasStatus(sourceSquare, 'frozen')) return false;

    const grid = parseFenToGrid(this.chess.fen());
    const { file, rank } = squareToCoords(sourceSquare);
    const piece = grid[rank]?.[file];
    if (!piece || piece.color !== turn || piece.type !== def.pieceType) return false;
    return this.getSkillTargets(skillId, sourceSquare).length > 0;
  }

  getSkillTargets(skillId: SkillId, sourceSquare: string): string[] {
    if (this.isTerminal() || this.skillState.variant !== 'gambit') return [];
    const def = SKILL_CATALOG[skillId];
    const turn = this.chess.turn() as PieceColor;
    const enemy: PieceColor = turn === 'w' ? 'b' : 'w';
    const grid = parseFenToGrid(this.chess.fen());
    const src = squareToCoords(sourceSquare);
    const piece = grid[src.rank]?.[src.file];
    if (!piece || piece.color !== turn || piece.type !== def.pieceType) return [];
    if (this.hasStatus(sourceSquare, 'frozen')) return [];

    const hasAegis = this.kingHasAegis(turn);
    const leavesOwnKingSafe = (nextGrid: (typeof grid), nextHasAegis = hasAegis): boolean =>
      !isKingInCheckOnGrid(nextGrid, turn, nextHasAegis, this.skillState.statuses);

    const targets: string[] = [];

    switch (skillId) {
      case 'iron-phalanx': {
        if (!this.hasStatus(sourceSquare, 'shielded')) {
          targets.push(sourceSquare);
        }
        break;
      }

      case 'phantom-blink': {
        // Extended warp leaps (delta (3,1),(1,3),(3,2),(2,3)) to empty squares + standard L-leaps adjacent to an enemy non-King
        const extended = [
          [3, 1], [1, 3], [-3, 1], [-1, 3], [3, -1], [1, -3], [-3, -1], [-1, -3],
          [3, 2], [2, 3], [-3, 2], [-2, 3], [3, -2], [2, -3], [-3, -2], [-2, -3],
        ];
        const standard = [
          [2, 1], [1, 2], [-2, 1], [-1, 2], [2, -1], [1, -2], [-2, -1], [-1, -2],
        ];

        const hasAdjacentEnemyNonKing = (f: number, r: number): boolean => {
          for (let dr = -1; dr <= 1; dr++) {
            for (let df = -1; df <= 1; df++) {
              if (df === 0 && dr === 0) continue;
              const nf = f + df;
              const nr = r + dr;
              if (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
                const c = grid[nr][nf];
                if (c && c.color === enemy && c.type !== 'k') return true;
              }
            }
          }
          return false;
        };

        const checkLanding = (df: number, dr: number, requireAdjEnemy: boolean) => {
          const nf = src.file + df;
          const nr = src.rank + dr;
          const sq = coordsToSquare(nf, nr);
          if (!sq || grid[nr][nf] !== null) return;
          if (requireAdjEnemy && !hasAdjacentEnemyNonKing(nf, nr)) return;

          const clone = grid.map((row) => [...row]);
          clone[src.rank][src.file] = null;
          clone[nr][nf] = piece;
          if (leavesOwnKingSafe(clone)) targets.push(sq);
        };

        for (const [df, dr] of extended) checkLanding(df, dr, false);
        for (const [df, dr] of standard) checkLanding(df, dr, true);
        break;
      }

      case 'phase-beam': {
        const dirs = [
          [1, 1],
          [-1, 1],
          [1, -1],
          [-1, -1],
        ];
        for (const [df, dr] of dirs) {
          let friendlyPassed = 0;
          for (let dist = 1; dist < 8; dist++) {
            const nf = src.file + df * dist;
            const nr = src.rank + dr * dist;
            const sq = coordsToSquare(nf, nr);
            if (!sq) break;
            const cell = grid[nr][nf];

            if (friendlyPassed === 0) {
              if (!cell) continue;
              if (cell.color === turn) {
                friendlyPassed = 1;
                continue;
              }
              // Unblocked enemy non-King in diagonal line-of-sight -> Radiant Freeze Beam target!
              if (cell.type !== 'k' && leavesOwnKingSafe(grid)) {
                targets.push(sq);
              }
              break;
            } else {
              // Past 1 friendly blocker -> Phase Leap landing (empty or enemy non-King capture)
              if (!cell) {
                const clone = grid.map((row) => [...row]);
                clone[src.rank][src.file] = null;
                clone[nr][nf] = piece;
                if (leavesOwnKingSafe(clone)) targets.push(sq);
              } else {
                if (cell.color === enemy && cell.type !== 'k' && !this.hasStatus(sq, 'shielded')) {
                  const clone = grid.map((row) => [...row]);
                  clone[src.rank][src.file] = null;
                  clone[nr][nf] = piece;
                  if (leavesOwnKingSafe(clone)) targets.push(sq);
                }
                break;
              }
            }
          }
        }
        break;
      }

      case 'siege-swap': {
        // Any friendly non-King piece along same rank or file that keeps own King safe
        for (let i = 0; i < 8; i++) {
          const candidates = [
            { f: i, r: src.rank },
            { f: src.file, r: i },
          ];
          for (const { f, r } of candidates) {
            if (f === src.file && r === src.rank) continue;
            const cell = grid[r][f];
            if (!cell || cell.color !== turn || cell.type === 'k') continue;
            const sq = coordsToSquare(f, r)!;
            const clone = grid.map((row) => [...row]);
            clone[src.rank][src.file] = cell;
            clone[r][f] = piece;
            if (leavesOwnKingSafe(clone)) targets.push(sq);
          }
        }
        break;
      }

      case 'royal-nova': {
        // Self-cast centered on Queen's square
        targets.push(sourceSquare);
        break;
      }

      case 'sovereign-aegis': {
        if (!this.hasStatus(sourceSquare, 'aegis')) {
          targets.push(sourceSquare);
        }
        break;
      }
    }

    return Array.from(new Set(targets));
  }

  castSkill(
    skillId: SkillId,
    sourceSquare: string,
    targetSquare: string
  ): SkillCastRecord | null {
    if (!this.canCastSkill(skillId, sourceSquare)) return null;
    const validTargets = this.getSkillTargets(skillId, sourceSquare);
    if (!validTargets.includes(targetSquare)) return null;

    this.pushUndoSnapshot();

    const def = SKILL_CATALOG[skillId];
    const caster = this.chess.turn() as PieceColor;
    const enemy: PieceColor = caster === 'w' ? 'b' : 'w';
    const pState = this.skillState[caster];

    pState.energy -= def.cost;
    pState.cooldowns[skillId] = def.cooldown;
    pState.skillCastThisTurn = true;

    const grid = parseFenToGrid(this.chess.fen());
    const src = squareToCoords(sourceSquare);
    const dst = squareToCoords(targetSquare);
    const affectedSquares: string[] = [targetSquare];
    let frozenSquare: string | undefined;
    let notation = `${def.name} (${sourceSquare})`;

    switch (skillId) {
      case 'iron-phalanx': {
        this.skillState.statuses.push({
          square: sourceSquare,
          kind: 'shielded',
          owner: caster,
          remainingPlies: 2,
        });
        notation = `Iron Phalanx ${sourceSquare}`;
        break;
      }

      case 'phantom-blink': {
        const knight = grid[src.rank][src.file]!;
        grid[src.rank][src.file] = null;
        grid[dst.rank][dst.file] = knight;
        this.moveStatuses(sourceSquare, targetSquare);

        // Pick highest-value adjacent enemy non-King piece to Freeze for 1 turn
        let bestTarget: { sq: string; val: number } | null = null;
        for (let dr = -1; dr <= 1; dr++) {
          for (let df = -1; df <= 1; df++) {
            if (df === 0 && dr === 0) continue;
            const nf = dst.file + df;
            const nr = dst.rank + dr;
            if (nf < 0 || nf > 7 || nr < 0 || nr > 7) continue;
            const c = grid[nr][nf];
            if (c && c.color === enemy && c.type !== 'k') {
              const sq = coordsToSquare(nf, nr)!;
              const val = PIECE_VALUES[c.type];
              if (!bestTarget || val > bestTarget.val) {
                bestTarget = { sq, val };
              }
            }
          }
        }

        if (bestTarget) {
          frozenSquare = bestTarget.sq;
          affectedSquares.push(bestTarget.sq);
          this.skillState.statuses = this.skillState.statuses.filter(
            (s) => !(s.square === bestTarget!.sq && s.kind === 'frozen')
          );
          this.skillState.statuses.push({
            square: bestTarget.sq,
            kind: 'frozen',
            owner: enemy,
            remainingPlies: 2,
          });
        }

        const nextFen = encodeGridToFen(grid, this.chess.fen(), {
          flipTurn: true,
          clearEnPassant: true,
        });
        this.chess = new Chess(nextFen);
        this.advanceTurnSkillResources(enemy);
        notation = `Blink N${targetSquare}${frozenSquare ? ` [Freeze ${frozenSquare}]` : ''}`;
        break;
      }

      case 'phase-beam': {
        const targetCell = grid[dst.rank][dst.file];
        const df = Math.sign(dst.file - src.file);
        const dr = Math.sign(dst.rank - src.rank);
        let friendlyBetween = false;
        for (
          let f = src.file + df, r = src.rank + dr;
          f !== dst.file || r !== dst.rank;
          f += df, r += dr
        ) {
          if (grid[r][f]?.color === caster) {
            friendlyBetween = true;
            break;
          }
        }

        if (!friendlyBetween && targetCell && targetCell.color === enemy) {
          // Radiant Freeze Beam!
          frozenSquare = targetSquare;
          this.skillState.statuses = this.skillState.statuses.filter(
            (s) => !(s.square === targetSquare && s.kind === 'frozen')
          );
          this.skillState.statuses.push({
            square: targetSquare,
            kind: 'frozen',
            owner: enemy,
            remainingPlies: 2,
          });
          const nextFen = encodeGridToFen(grid, this.chess.fen(), {
            flipTurn: true,
            clearEnPassant: true,
          });
          this.chess = new Chess(nextFen);
          this.advanceTurnSkillResources(enemy);
          notation = `Phase Beam [Freeze ${targetSquare}]`;
        } else {
          // Phase Leap through 1 friendly piece!
          const bishop = grid[src.rank][src.file]!;
          const captured = targetCell && targetCell.color === enemy;
          grid[src.rank][src.file] = null;
          grid[dst.rank][dst.file] = bishop;
          this.moveStatuses(sourceSquare, targetSquare, captured ? targetSquare : undefined);
          if (captured) {
            pState.energy = Math.min(MAX_CROWN_ENERGY, pState.energy + 1);
          }
          const nextFen = encodeGridToFen(grid, this.chess.fen(), {
            flipTurn: true,
            clearEnPassant: true,
            resetHalfmove: Boolean(captured),
          });
          this.chess = new Chess(nextFen);
          this.advanceTurnSkillResources(enemy);
          notation = `Phase B${captured ? 'x' : ''}${targetSquare}`;
        }
        break;
      }

      case 'siege-swap': {
        const rook = grid[src.rank][src.file]!;
        const ally = grid[dst.rank][dst.file]!;
        grid[src.rank][src.file] = ally;
        grid[dst.rank][dst.file] = rook;

        // Swap any statuses attached to sourceSquare and targetSquare
        this.skillState.statuses = this.skillState.statuses.map((s) => {
          if (s.square === sourceSquare) return { ...s, square: targetSquare };
          if (s.square === targetSquare) return { ...s, square: sourceSquare };
          return s;
        });

        affectedSquares.push(sourceSquare);
        const nextFen = encodeGridToFen(grid, this.chess.fen(), {
          flipTurn: true,
          clearEnPassant: true,
        });
        this.chess = new Chess(nextFen);
        this.advanceTurnSkillResources(enemy);
        notation = `Siege Swap ${sourceSquare}↔${targetSquare}`;
        break;
      }

      case 'royal-nova': {
        const strippedAndDisarmed: string[] = [];
        for (let dr = -1; dr <= 1; dr++) {
          for (let df = -1; df <= 1; df++) {
            if (df === 0 && dr === 0) continue;
            const nf = src.file + df;
            const nr = src.rank + dr;
            if (nf < 0 || nf > 7 || nr < 0 || nr > 7) continue;
            const sq = coordsToSquare(nf, nr)!;
            const cell = grid[nr][nf];
            if (cell && cell.color === enemy) {
              // Strip Shield from adjacent enemy piece
              this.skillState.statuses = this.skillState.statuses.filter(
                (s) => !(s.square === sq && s.kind === 'shielded')
              );
              strippedAndDisarmed.push(sq);
              // Disarm adjacent enemy Pawns for 1 turn
              if (cell.type === 'p') {
                this.skillState.statuses = this.skillState.statuses.filter(
                  (s) => !(s.square === sq && s.kind === 'disarmed')
                );
                this.skillState.statuses.push({
                  square: sq,
                  kind: 'disarmed',
                  owner: enemy,
                  remainingPlies: 2,
                });
              }
            }
          }
        }
        affectedSquares.push(...strippedAndDisarmed);
        notation = `Royal Nova ${sourceSquare}`;
        break;
      }

      case 'sovereign-aegis': {
        this.skillState.statuses.push({
          square: sourceSquare,
          kind: 'aegis',
          owner: caster,
          remainingPlies: 3,
        });
        notation = `Sovereign Aegis ${sourceSquare}`;
        break;
      }
    }

    const fenAfter = this.chess.fen();

    // Record Turn-Action skill casts in move history so replay/inspect works cleanly
    if (def.actionType === 'turn') {
      const nextTurn = this.chess.turn() as PieceColor;
      const inCheck = this.isSideInCheck(nextTurn);
      const isMate = inCheck && this.chess.isCheckmate();
      this.moveHistory.push({
        ply: this.moveHistory.length + 1,
        from: sourceSquare,
        to: targetSquare,
        san: notation,
        piece: def.pieceType,
        color: caster,
        kind: 'skill',
        isCheck: inCheck,
        isCheckmate: isMate,
        fenAfter,
      });
    }

    return {
      ply: this.moveHistory.length,
      skillId,
      caster,
      sourceSquare,
      targetSquare,
      actionType: def.actionType,
      energyLeft: this.skillState[caster].energy,
      affectedSquares: Array.from(new Set(affectedSquares)),
      frozenSquare,
      notation,
      fenAfter,
    };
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
        error: `Illegal move "${text}". Verify the piece is not frozen and does not leave the King in check.`,
      };
    }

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

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  undoMove(): boolean {
    const prev = this.undoStack.pop();
    if (!prev) return false;
    this.chess = new Chess(prev.fen);
    this.moveHistory.length = prev.historyLen;
    this.skillState = cloneSkillState(prev.skillState);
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
    if (this.manualEndReason !== null) return true;
    const turn = this.chess.turn() as PieceColor;
    // If Sovereign Aegis blocks the check, game is NOT checkmate!
    if (this.chess.isCheckmate() && !this.isSideInCheck(turn)) {
      return false;
    }
    return this.chess.isGameOver();
  }

  private computeOutcome(): { outcome: GameOutcome; endReason: GameEndReason } {
    if (this.manualEndReason) {
      return { outcome: this.manualOutcome, endReason: this.manualEndReason };
    }
    if (!this.isTerminal()) {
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
    return { outcome: 'draw', endReason: 'fifty-move-rule' };
  }

  getState(): ChessGameState {
    const pieces = extractPiecesFromChess(this.chess);
    const turn = this.chess.turn() as PieceColor;
    const inCheck = this.isSideInCheck(turn);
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
      skills: cloneSkillState(this.skillState),
    };
  }
}
