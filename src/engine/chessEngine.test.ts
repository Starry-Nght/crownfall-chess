import { describe, expect, it } from 'vitest';
import {
  ChessGameEngine,
  validateFenPosition,
  calculateMaterialSummary,
} from './chessEngine';

describe('ChessGameEngine FIDE rules and edge cases', () => {
  it('prevents castling through check and out of check', () => {
    // White king e1, rook h1; black rook on f8 attacks f1 (castling through check)
    const throughCheckFen = '5r1k/8/8/8/8/8/8/4K2R w K - 0 1';
    const engine1 = new ChessGameEngine(throughCheckFen);
    const legalFromE1 = engine1.getLegalMovesForSquare('e1').map((m) => m.to);
    expect(legalFromE1).not.toContain('g1');

    // Black rook on e8 gives check to White king on e1 (castling out of check)
    const outOfCheckFen = '4r2k/8/8/8/8/8/8/4K2R w K - 0 1';
    const engine2 = new ChessGameEngine(outOfCheckFen);
    expect(engine2.getState().inCheck).toBe(true);
    const legalFromE1Check = engine2.getLegalMovesForSquare('e1').map((m) => m.to);
    expect(legalFromE1Check).not.toContain('g1');

    // Clear path allows kingside castling and classifies move as castling
    const clearCastleFen = '7k/8/8/8/8/8/8/4K2R w K - 0 1';
    const engine3 = new ChessGameEngine(clearCastleFen);
    const move = engine3.makeMove({ from: 'e1', to: 'g1' });
    expect(move).not.toBeNull();
    expect(move?.kind).toBe('castle-kingside');
    expect(move?.rookMove).toEqual({ from: 'h1', to: 'f1' });
  });

  it('executes en passant and reports the exact captured pawn square', () => {
    // White pawn on e5, black pawn just double-pushed d7->d5
    const epFen = '4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1';
    const engine = new ChessGameEngine(epFen);
    const move = engine.makeMove({ from: 'e5', to: 'd6' });
    expect(move).not.toBeNull();
    expect(move?.kind).toBe('en-passant');
    expect(move?.capturedSquare).toBe('d5');
    expect(move?.captured).toBe('p');
  });

  it('detects promotion moves and promotes to chosen piece', () => {
    const promoFen = '4k3/P7/8/8/8/8/8/4K3 w - - 0 1';
    const engine = new ChessGameEngine(promoFen);
    expect(engine.needsPromotion('a7', 'a8')).toBe(true);
    const move = engine.makeMove({ from: 'a7', to: 'a8', promotion: 'q' });
    expect(move).not.toBeNull();
    expect(move?.kind).toBe('promotion');
    expect(move?.promotion).toBe('q');
    expect(engine.getState().fen).toContain('Q3k3');
  });

  it('detects stalemate accurately', () => {
    // Classic stalemate: Black king on h8, White queen on g6, White king on f6
    const stalemateFen = '7k/5Q2/5K2/8/8/8/8/8 w - - 0 1';
    const engine = new ChessGameEngine(stalemateFen);
    // Qf7-g6? Wait: Qf7 -> Qg6 leaves Black king on h8 with no legal moves (h7/g7/g8 attacked)
    engine.makeMove({ from: 'f7', to: 'g6' });
    const state = engine.getState();
    expect(state.isGameOver).toBe(true);
    expect(state.outcome).toBe('draw');
    expect(state.endReason).toBe('stalemate');
  });

  it('detects checkmate and records winner', () => {
    const engine = new ChessGameEngine();
    // Fool's mate
    engine.makeMove({ from: 'f2', to: 'f3' });
    engine.makeMove({ from: 'e7', to: 'e5' });
    engine.makeMove({ from: 'g2', to: 'g4' });
    const mateMove = engine.makeMove({ from: 'd8', to: 'h4' });
    expect(mateMove?.isCheckmate).toBe(true);
    const state = engine.getState();
    expect(state.isGameOver).toBe(true);
    expect(state.outcome).toBe('black');
    expect(state.endReason).toBe('checkmate');
  });

  it('detects threefold repetition draw', () => {
    const engine = new ChessGameEngine();
    const cycle = [
      { from: 'g1', to: 'f3' },
      { from: 'g8', to: 'f6' },
      { from: 'f3', to: 'g1' },
      { from: 'f6', to: 'g8' },
    ];
    for (let i = 0; i < 2; i++) {
      for (const m of cycle) {
        engine.makeMove(m);
      }
    }
    const state = engine.getState();
    expect(state.isGameOver).toBe(true);
    expect(state.outcome).toBe('draw');
    expect(state.endReason).toBe('threefold-repetition');
  });

  it('detects 50-move rule draw', () => {
    // Halfmove clock at 99, one quiet king move reaches 100
    const fiftyFen = '7k/8/8/8/8/8/7R/4K3 w - - 99 60';
    const engine = new ChessGameEngine(fiftyFen);
    engine.makeMove({ from: 'e1', to: 'd1' });
    const state = engine.getState();
    expect(state.isGameOver).toBe(true);
    expect(state.outcome).toBe('draw');
    expect(state.endReason).toBe('fifty-move-rule');
  });

  it('detects insufficient material draw', () => {
    const kbkFen = '4k3/8/8/8/8/8/8/4KB2 w - - 0 1';
    const engine = new ChessGameEngine(kbkFen);
    const state = engine.getState();
    expect(state.isGameOver).toBe(true);
    expect(state.outcome).toBe('draw');
    expect(state.endReason).toBe('insufficient-material');
  });

  it('tracks captured pieces, material advantage, undo, and ply inspection', () => {
    const engine = new ChessGameEngine();
    engine.makeMove({ from: 'e2', to: 'e4' });
    engine.makeMove({ from: 'd7', to: 'd5' });
    engine.makeMove({ from: 'e4', to: 'd5' }); // White captures black pawn

    const state = engine.getState();
    expect(state.material.advantageWhite).toBe(1);
    expect(state.material.capturedByWhite).toEqual(['p']);
    expect(state.history).toHaveLength(3);

    // Inspect ply 1 (after e4)
    const ply1 = engine.getSnapshotAtPly(1);
    expect(ply1.fen).toContain('4P3');
    expect(ply1.lastMove).toEqual({ from: 'e2', to: 'e4' });

    // Undo restores prior state
    expect(engine.undoMove()).toBe(true);
    expect(engine.getState().history).toHaveLength(2);
    expect(engine.getState().material.advantageWhite).toBe(0);
  });

  it('validates custom FEN strings with actionable errors', () => {
    expect(validateFenPosition('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1').valid).toBe(true);
    const bad = validateFenPosition('not a fen');
    expect(bad.valid).toBe(false);
    expect(bad.error).toBeTruthy();

    const noKing = validateFenPosition('8/8/8/8/8/8/8/4K3 w - - 0 1');
    expect(noKing.valid).toBe(false);
  });

  it('computes material summary from arbitrary FEN', () => {
    const summary = calculateMaterialSummary('4k3/8/8/8/8/8/8/3QK3 w - - 0 1');
    expect(summary.advantageWhite).toBe(9);
  });
});
