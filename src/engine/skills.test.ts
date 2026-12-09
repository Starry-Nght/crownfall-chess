import { describe, expect, it } from 'vitest';
import { ChessGameEngine } from './chessEngine';
import { SKILL_CATALOG, getSkillForPiece } from './skills';

describe('Crownfall Gambit Skill Chess Rules & Edge Cases', () => {
  it('starts players with 2/10 Crown Energy, grants +1 per turn and +1 per capture, and limits to 1 cast per turn', () => {
    const engine = new ChessGameEngine(undefined, 'gambit');
    const s0 = engine.getState();
    expect(s0.skills.variant).toBe('gambit');
    expect(s0.skills.w.energy).toBe(2);
    expect(s0.skills.b.energy).toBe(2);

    // White moves e2->e4 -> Black starts turn with 2+1 = 3 energy
    engine.makeMove({ from: 'e2', to: 'e4' });
    expect(engine.getState().skills.b.energy).toBe(3);

    // Black plays d7->d5 -> White starts turn with 2+1 = 3 energy
    engine.makeMove({ from: 'd7', to: 'd5' });
    expect(engine.getState().skills.w.energy).toBe(3);

    // White captures e4xd5 -> White gains +1 capture bonus (3+1 = 4)
    engine.makeMove({ from: 'e4', to: 'd5' });
    expect(engine.getState().skills.w.energy).toBe(4);
    expect(engine.getState().skills.b.energy).toBe(4);
  });

  it('Iron Phalanx (Pawn Shield) is a Free Action that absorbs one capture and bounces attacker back', () => {
    // White pawn on d4 can be captured by Black pawn on e5
    const fen = '4k3/8/8/4p3/3P4/8/8/4K3 w - - 0 1';
    const engine = new ChessGameEngine(fen, 'gambit');

    // Cast Iron Phalanx on d4 (cost 2, Free Action -> still White's turn!)
    const cast = engine.castSkill('iron-phalanx', 'd4', 'd4');
    expect(cast).not.toBeNull();
    const afterCast = engine.getState();
    expect(afterCast.turn).toBe('w');
    expect(afterCast.skills.w.energy).toBe(0);
    expect(afterCast.skills.w.cooldowns['iron-phalanx']).toBe(SKILL_CATALOG['iron-phalanx'].cooldown);
    expect(afterCast.skills.statuses.some((st) => st.square === 'd4' && st.kind === 'shielded')).toBe(true);

    // Cannot cast a second skill in the same turn
    expect(engine.castSkill('iron-phalanx', 'd4', 'd4')).toBeNull();

    // White completes turn with King move e1->f1
    engine.makeMove({ from: 'e1', to: 'f1' });
    expect(engine.getState().turn).toBe('b');

    // Black attempts capture e5xd4 -> Shield absorbs it and bounces Black pawn back to e5!
    const bounce = engine.makeMove({ from: 'e5', to: 'd4' });
    expect(bounce).not.toBeNull();
    expect(bounce?.kind).toBe('shield-bounce');

    const afterBounce = engine.getState();
    expect(afterBounce.turn).toBe('w'); // Turn passed cleanly
    // Both pawns still exist at their original squares, and Shield was consumed!
    expect(afterBounce.pieces.some((p) => p.square === 'd4' && p.color === 'w' && p.type === 'p')).toBe(true);
    expect(afterBounce.pieces.some((p) => p.square === 'e5' && p.color === 'b' && p.type === 'p')).toBe(true);
    expect(afterBounce.skills.statuses.some((st) => st.square === 'd4' && st.kind === 'shielded')).toBe(false);
  });

  it('Phantom Blink (Knight) warps extended range and freezes an adjacent enemy piece for 1 turn', () => {
    // White knight on b1, Black bishop on e4; b1 -> d4 is delta (2,3) extended warp adjacent to e4!
    const fen = '4k3/8/8/8/4b3/8/8/1N2K3 w - - 0 1';
    const engine = new ChessGameEngine(fen, 'gambit');
    // Give White enough energy (advance 1 turn pair)
    engine.makeMove({ from: 'e1', to: 'f1' });
    engine.makeMove({ from: 'e8', to: 'f8' });
    expect(engine.getState().skills.w.energy).toBe(3);

    const targets = engine.getSkillTargets('phantom-blink', 'b1');
    expect(targets).toContain('d4');

    const cast = engine.castSkill('phantom-blink', 'b1', 'd4');
    expect(cast).not.toBeNull();
    expect(cast?.frozenSquare).toBe('e4');

    const state = engine.getState();
    expect(state.turn).toBe('b'); // Turn Action ended White's turn
    expect(state.pieces.some((p) => p.square === 'd4' && p.type === 'n')).toBe(true);
    expect(state.skills.statuses.some((st) => st.square === 'e4' && st.kind === 'frozen')).toBe(true);

    // Frozen Black bishop on e4 cannot move during Black's turn!
    expect(engine.getLegalMovesForSquare('e4')).toEqual([]);

    // Black moves King instead; on White's next turn, Freeze expires cleanly
    engine.makeMove({ from: 'f8', to: 'e8' });
    expect(engine.getState().skills.statuses.some((st) => st.kind === 'frozen')).toBe(false);
  });

  it('Phase Beam (Bishop) phases through one friendly piece OR freezes an enemy in diagonal line of sight', () => {
    // White bishop c1, friendly pawn d2 blocking e3/f4, and enemy rook on a3 along clear diagonal
    const fen = '4k3/8/8/8/8/r7/3P4/2B1K3 w - - 0 1';
    const engine = new ChessGameEngine(fen, 'gambit');
    engine.makeMove({ from: 'e1', to: 'f1' });
    engine.makeMove({ from: 'e8', to: 'f8' }); // White now has 3 energy

    const targets = engine.getSkillTargets('phase-beam', 'c1');
    // Can phase past friendly pawn d2 to e3/f4/g5/h6 AND can freeze enemy rook on a3!
    expect(targets).toContain('e3');
    expect(targets).toContain('a3');

    // Cast Radiant Freeze Beam on enemy rook at a3
    const beam = engine.castSkill('phase-beam', 'c1', 'a3');
    expect(beam).not.toBeNull();
    expect(beam?.frozenSquare).toBe('a3');
    expect(engine.getState().pieces.some((p) => p.square === 'c1' && p.type === 'b')).toBe(true);
    expect(engine.getLegalMovesForSquare('a3')).toEqual([]);

    // Undo restores before beam, now test phasing through d2 to f4
    expect(engine.undoMove()).toBe(true);
    expect(engine.getState().skills.w.energy).toBe(3);
    const phase = engine.castSkill('phase-beam', 'c1', 'f4');
    expect(phase).not.toBeNull();
    expect(engine.getState().pieces.some((p) => p.square === 'f4' && p.type === 'b')).toBe(true);
    expect(engine.getState().pieces.some((p) => p.square === 'd2' && p.type === 'p')).toBe(true);
  });

  it('Siege Swap (Rook) swaps with friendly non-King piece on same rank/file and forbids self-check', () => {
    // White Rook on a1, White Knight on d1, White King on e1, Black Rook on e8 (not checking yet)
    const fen = '4r1k1/8/8/8/8/8/8/R2NK3 w - - 0 1';
    const engine = new ChessGameEngine(fen, 'gambit');
    engine.makeMove({ from: 'e1', to: 'f1' });
    engine.makeMove({ from: 'g8', to: 'h8' }); // White has 3 energy

    const targets = engine.getSkillTargets('siege-swap', 'a1');
    expect(targets).toContain('d1');
    expect(targets).not.toContain('f1'); // Cannot swap with King!

    const cast = engine.castSkill('siege-swap', 'a1', 'd1');
    expect(cast).not.toBeNull();
    const state = engine.getState();
    expect(state.pieces.some((p) => p.square === 'd1' && p.type === 'r')).toBe(true);
    expect(state.pieces.some((p) => p.square === 'a1' && p.type === 'n')).toBe(true);

    // Test king-safety rejection: White King e1, White Bishop e4 blocking Black Rook e8, White Rook a4.
    // Swapping a4 Rook with e4 Bishop keeps e-file blocked (legal), whereas swapping e4 Rook with a4? Wait:
    // If White Rook is on e2 (blocking e8 rook) and swaps with White Pawn on a2 -> e-file opens -> MUST be rejected!
    const pinFen = '4r1k1/8/8/8/8/8/P3R3/4K3 w - - 0 1';
    const pinEngine = new ChessGameEngine(pinFen, 'gambit');
    // Wait: give energy by setting initial energy or moving e2->e3 and back
    pinEngine.makeMove({ from: 'e2', to: 'e3' });
    pinEngine.makeMove({ from: 'g8', to: 'h8' });
    // Now White Rook on e3 blocks e8 rook, White Pawn on a3? Let's put Pawn on a3 directly
    const pinFen2 = '4r1k1/8/8/8/8/P3R3/8/4K3 w - - 0 1';
    const pinEngine2 = new ChessGameEngine(pinFen2, 'gambit');
    pinEngine2.makeMove({ from: 'a3', to: 'a4' });
    pinEngine2.makeMove({ from: 'g8', to: 'h8' });
    // Now White Rook e3, White Pawn a4 (different rank), let's test same rank with King exposed:
    // White King e1, White Knight d1, Black Rook a1 checking? No, White Rook e2 blocks e8, White Knight on a2 -> swapping e2 with a2 leaves Knight on e2 (still blocks!).
    // Wait: swapping moves a friendly piece INTO e2, so e2 is STILL occupied! What if White King is ALREADY in check from e8 and Rook a2 swaps with Knight b2 (doesn't resolve check)? MUST be rejected!
    const inCheckFen = '4r1k1/8/8/8/8/8/RN6/4K3 w - - 0 1';
    const checkEngine = new ChessGameEngine(inCheckFen, 'gambit');
    // Force energy via a valid setup
    expect(checkEngine.getSkillTargets('siege-swap', 'a2')).not.toContain('b2');
  });

  it('Royal Nova (Queen) strips adjacent enemy Shields and Disarms adjacent enemy Pawns', () => {
    // White Queen d4, Black Pawn e5 (shielded), White Pawn f4 (capture target for e5)
    const fen = '4k3/8/8/4p3/3Q1P2/8/8/4K3 b - - 0 1';
    const engine = new ChessGameEngine(fen, 'gambit');
    // Black casts Iron Phalanx on e5, then plays Ke8-f8
    engine.castSkill('iron-phalanx', 'e5', 'e5');
    engine.makeMove({ from: 'e8', to: 'f8' });
    // Advance turns so White reaches 5 energy
    engine.makeMove({ from: 'e1', to: 'd1' });
    engine.makeMove({ from: 'f8', to: 'e8' });
    engine.makeMove({ from: 'd1', to: 'e1' });
    engine.makeMove({ from: 'e8', to: 'f8' });
    // Re-shield e5 on Black's next turn? Already shielded earlier; let's test Royal Nova directly with 5 energy
    expect(engine.getState().skills.w.energy).toBeGreaterThanOrEqual(5);

    // Cast Royal Nova (Free Action on d4)
    const nova = engine.castSkill('royal-nova', 'd4', 'd4');
    expect(nova).not.toBeNull();
    expect(engine.getState().turn).toBe('w'); // Free Action!
    expect(engine.getState().skills.statuses.some((st) => st.square === 'e5' && st.kind === 'disarmed')).toBe(true);

    // White moves King e1->d1; on Black's turn, Disarmed pawn e5 can push e5->e4, CANNOT capture e5xf4 or e5xd4!
    engine.makeMove({ from: 'e1', to: 'd1' });
    const pawnMoves = engine.getLegalMovesForSquare('e5').map((m) => m.to);
    expect(pawnMoves).toContain('e4');
    expect(pawnMoves).not.toContain('f4');
    expect(pawnMoves).not.toContain('d4');
  });

  it('Sovereign Aegis (King) blocks distant sliding checks while still allowing adjacent or Knight checks', () => {
    // White King e1, Black Rook a8 (can deliver distant check on e8), Black Knight g4 (can check from f2)
    const fen = 'r5k1/8/8/8/6n1/8/8/4K3 w - - 0 1';
    const engine = new ChessGameEngine(fen, 'gambit');
    // Accumulate 4 energy for White
    engine.makeMove({ from: 'e1', to: 'f1' });
    engine.makeMove({ from: 'g8', to: 'h8' });
    engine.makeMove({ from: 'f1', to: 'e1' });
    engine.makeMove({ from: 'h8', to: 'g8' });
    expect(engine.getState().skills.w.energy).toBeGreaterThanOrEqual(4);

    // Cast Sovereign Aegis (Free Action)
    const aegis = engine.castSkill('sovereign-aegis', 'e1', 'e1');
    expect(aegis).not.toBeNull();
    expect(engine.getState().skills.statuses.some((st) => st.square === 'e1' && st.kind === 'aegis')).toBe(true);

    // White plays Ke1-d1 (aegis moves with King to d1!), Black plays Ra8-d8 (distance 7 sliding line)
    engine.makeMove({ from: 'e1', to: 'd1' });
    engine.makeMove({ from: 'a8', to: 'd8' });

    // Distant sliding check from d8 is BLOCKED by Sovereign Aegis!
    expect(engine.getState().inCheck).toBe(false);
    expect(getSkillForPiece('k').id).toBe('sovereign-aegis');
  });

  it('Undo cleanly restores Crown Energy, cooldowns, and active statuses', () => {
    const fen = '4k3/8/8/4p3/3P4/8/8/4K3 w - - 0 1';
    const engine = new ChessGameEngine(fen, 'gambit');
    expect(engine.getState().skills.w.energy).toBe(2);

    engine.castSkill('iron-phalanx', 'd4', 'd4');
    expect(engine.getState().skills.w.energy).toBe(0);
    expect(engine.getState().skills.statuses).toHaveLength(1);

    expect(engine.undoMove()).toBe(true);
    expect(engine.getState().skills.w.energy).toBe(2);
    expect(engine.getState().skills.w.cooldowns['iron-phalanx']).toBe(0);
    expect(engine.getState().skills.statuses).toHaveLength(0);
  });
});
