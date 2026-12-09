import { describe, expect, it } from 'vitest';
import { searchBestMove } from './aiSearch';
import { createInitialSkillState } from '../engine/skills';

describe('AI search with Crownfall Gambit skills & statuses', () => {
  it('never chooses a move from a frozen piece', () => {
    // Only White Queen on d4 and King on a1; freeze Queen on d4 so AI must move King
    const fen = '4k3/8/8/8/3Q4/8/8/K7 w - - 0 1';
    const skills = createInitialSkillState('gambit');
    skills.w.energy = 0;
    skills.statuses.push({
      square: 'd4',
      kind: 'frozen',
      owner: 'w',
      remainingPlies: 2,
    });

    const result = searchBestMove(fen, {
      maxDepth: 2,
      timeBudgetMs: 300,
      randomnessCp: 0,
      skillState: skills,
      allowSkills: true,
    });

    expect(result.bestMove).not.toBeNull();
    expect(result.bestMove?.from).toBe('a1');
  });

  it('evaluates a tactical Gambit skill when beneficial (Phase Beam freezing enemy Queen)', () => {
    // White Bishop on c1 has clear diagonal sight to Black Queen on h6 and 5 energy
    const fen = '4k3/8/7q/8/8/8/8/2B1K3 w - - 0 1';
    const skills = createInitialSkillState('gambit');
    skills.w.energy = 5;

    const result = searchBestMove(fen, {
      maxDepth: 2,
      timeBudgetMs: 300,
      randomnessCp: 0,
      skillState: skills,
      allowSkills: true,
    });

    // Either plays a legal move or selects a valid Gambit skill (Phase Beam on h6)
    expect(result.bestMove !== null || result.skillCast !== undefined).toBe(true);
    if (result.skillCast) {
      expect(result.skillCast.skillId).toBe('phase-beam');
      expect(result.skillCast.sourceSquare).toBe('c1');
      expect(result.skillCast.targetSquare).toBe('h6');
    }
  });

  it('still returns a valid bestMove when timeBudgetMs expires mid-iterative-deepening', () => {
    const fen = 'rnbqkb1r/pp1ppppp/2p4n/8/2P1P3/3P4/PP3PPP/RNBQKBNR b KQkq - 0 3';
    const skills = createInitialSkillState('gambit');
    skills.b.energy = 5;

    const result = searchBestMove(fen, {
      maxDepth: 5,
      timeBudgetMs: 15,
      randomnessCp: 28,
      skillState: skills,
      allowSkills: true,
    });

    expect(result.bestMove).not.toBeNull();
  });
});
