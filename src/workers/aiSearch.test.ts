import { describe, expect, it } from 'vitest';
import { searchBestMove, DIFFICULTY_PRESETS } from './aiSearch';

describe('AI Engine (Negamax + Alpha-Beta + TT + Quiescence)', () => {
  it('finds forced mate in 1 immediately', () => {
    // White Queen on h5, Bishop on c4, Black King on e8 -> Qxf7#
    const mateIn1Fen = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
    const result = searchBestMove(mateIn1Fen, {
      maxDepth: 2,
      timeBudgetMs: 1200,
      randomnessCp: 0,
    });
    expect(result.bestMove).toEqual({ from: 'h5', to: 'f7', promotion: undefined });
    expect(result.score).toBeGreaterThan(20000);
  });

  it('captures a hanging queen instead of making a passive move', () => {
    // White knight on f3 can capture undefended black queen on e5
    const hangingQueenFen = '4k3/8/8/4q3/8/5N2/8/4K3 w - - 0 1';
    const result = searchBestMove(hangingQueenFen, {
      maxDepth: 3,
      timeBudgetMs: 1200,
      randomnessCp: 0,
    });
    expect(result.bestMove?.from).toBe('f3');
    expect(result.bestMove?.to).toBe('e5');
  });

  it('returns null cleanly on terminal checkmate position', () => {
    const checkmatedFen = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3';
    const result = searchBestMove(checkmatedFen, DIFFICULTY_PRESETS.club);
    expect(result.bestMove).toBeNull();
  });

  it('aborts early when shouldAbort returns true', () => {
    let calls = 0;
    // Complex middlegame position outside opening book so deep search executes
    const midgameFen = 'r1bq1rk1/pp2ppbp/2np1np1/8/3NP3/2N1BP2/PPPQ2PP/2KR1B1R w - - 2 9';
    const result = searchBestMove(midgameFen, {
      maxDepth: 5,
      timeBudgetMs: 3000,
      randomnessCp: 0,
      shouldAbort: () => {
        calls += 1;
        return calls > 5;
      },
    });
    expect(result.aborted).toBe(true);
  });
});
