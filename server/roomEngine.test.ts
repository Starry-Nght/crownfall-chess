import { describe, expect, it } from 'vitest';
import { RoomManager, normalizeRoomCode } from './roomEngine';

describe('RoomManager authoritative PvP room lifecycle', () => {
  it('creates a room with a readable 6-char code and enforces strict 2-player capacity', () => {
    const manager = new RoomManager();
    const created = manager.createRoom({
      displayName: 'Alice',
      timeControlId: 'blitz-5-0',
      hostColorChoice: 'w',
      now: 1000,
    });

    expect(created.identity.roomCode).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(created.room.host.name).toBe('Alice');
    expect(created.room.host.color).toBe('w');
    expect(created.room.guest).toBeNull();

    // Case-insensitive & whitespace-trimmed join
    const joined = manager.joinRoom({
      roomCode: `  ${created.identity.roomCode.toLowerCase()}  `,
      displayName: 'Bob',
      now: 1500,
    });
    expect(joined.ok).toBe(true);
    if (joined.ok) {
      expect(joined.identity.seat).toBe('guest');
      expect(joined.identity.color).toBe('b');
      expect(joined.room.guest?.name).toBe('Bob');
    }

    // Third player is strictly rejected with ROOM_FULL
    const third = manager.joinRoom({
      roomCode: created.identity.roomCode,
      displayName: 'Charlie',
      now: 2000,
    });
    expect(third.ok).toBe(false);
    if (!third.ok) {
      expect(third.code).toBe('ROOM_FULL');
    }

    // Non-existent room rejected with ROOM_NOT_FOUND
    const missing = manager.joinRoom({
      roomCode: 'ZZZZZZ',
      displayName: 'Dave',
      now: 2000,
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.code).toBe('ROOM_NOT_FOUND');
    }
  });

  it('supports lobby color swap, ready state, start match, and authoritative move validation', () => {
    const manager = new RoomManager();
    const created = manager.createRoom({
      displayName: 'Host',
      timeControlId: 'blitz-3-2',
      hostColorChoice: 'w',
      now: 1000,
    });
    const code = created.identity.roomCode;
    const hostTok = created.identity.playerToken;

    const joined = manager.joinRoom({ roomCode: code, displayName: 'Guest', now: 1200 });
    expect(joined.ok).toBe(true);
    if (!joined.ok) return;
    const guestTok = joined.identity.playerToken;

    // Host swaps colors -> Host becomes Black, Guest becomes White
    const swapped = manager.swapColors(code, hostTok, 1300);
    expect(swapped.ok).toBe(true);
    if (swapped.ok) {
      expect(swapped.room.host.color).toBe('b');
      expect(swapped.room.guest?.color).toBe('w');
    }

    // Guest toggles ready and Host starts match
    manager.setReady(code, guestTok, true, 1400);
    const started = manager.startMatch(code, hostTok, 2000);
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.room.status).toBe('playing');
    expect(started.room.clocks.turnStartedAt).toBe(2000);

    // Host (Black) cannot move on White's turn
    const wrongTurn = manager.applyMove(code, hostTok, {
      from: 'e7',
      to: 'e5',
      expectedPly: 0,
      now: 2500,
    });
    expect(wrongTurn.ok).toBe(false);
    if (!wrongTurn.ok) expect(wrongTurn.code).toBe('NOT_YOUR_TURN');

    // Guest (White) plays e2->e4 after 1000ms (with +2s increment on 3+2)
    const whiteMove = manager.applyMove(code, guestTok, {
      from: 'e2',
      to: 'e4',
      expectedPly: 0,
      now: 3000,
    });
    expect(whiteMove.ok).toBe(true);
    if (whiteMove.ok) {
      expect(whiteMove.move.san).toBe('e4');
      expect(whiteMove.room.history).toHaveLength(1);
      // 180_000 - 1_000 + 2_000 = 181_000
      expect(whiteMove.room.clocks.whiteTimeMs).toBe(181000);
    }

    // Duplicate ply is ignored/rejected cleanly
    const dup = manager.applyMove(code, hostTok, {
      from: 'e7',
      to: 'e5',
      expectedPly: 0,
      now: 3100,
    });
    expect(dup.ok).toBe(false);
  });

  it('handles draw offers, resign, and rematch in the same room with color swap', () => {
    const manager = new RoomManager();
    const created = manager.createRoom({
      displayName: 'Host',
      timeControlId: 'rapid-10-0',
      hostColorChoice: 'w',
      now: 1000,
    });
    const code = created.identity.roomCode;
    const hostTok = created.identity.playerToken;
    const joined = manager.joinRoom({ roomCode: code, displayName: 'Guest', now: 1100 });
    if (!joined.ok) throw new Error('join failed');
    const guestTok = joined.identity.playerToken;

    manager.setReady(code, guestTok, true, 1200);
    manager.startMatch(code, hostTok, 1300);

    // Host offers draw, Guest declines
    const offered = manager.offerDraw(code, hostTok, 1400);
    expect(offered.ok).toBe(true);
    if (offered.ok) expect(offered.room.drawOfferFrom).toBe('w');

    const declined = manager.respondDraw(code, guestTok, false, 1500);
    expect(declined.ok).toBe(true);
    if (declined.ok) {
      expect(declined.room.drawOfferFrom).toBeNull();
      expect(declined.room.status).toBe('playing');
    }

    // Host offers draw again and Guest accepts
    manager.offerDraw(code, hostTok, 1600);
    const accepted = manager.respondDraw(code, guestTok, true, 1700);
    expect(accepted.ok).toBe(true);
    if (accepted.ok) {
      expect(accepted.room.status).toBe('finished');
      expect(accepted.room.outcome).toBe('draw');
      expect(accepted.room.endReason).toBe('draw-agreement');
    }

    // Both request rematch -> same room resets board and swaps colors
    const vote1 = manager.requestRematch(code, hostTok, 2000);
    expect(vote1.ok).toBe(true);
    if (vote1.ok) expect(vote1.room.rematchVotes.host).toBe(true);

    const vote2 = manager.requestRematch(code, guestTok, 2100);
    expect(vote2.ok).toBe(true);
    if (vote2.ok) {
      expect(vote2.room.status).toBe('playing');
      expect(vote2.room.matchCount).toBe(2);
      expect(vote2.room.host.color).toBe('b'); // swapped!
      expect(vote2.room.guest?.color).toBe('w');
      expect(vote2.room.history).toHaveLength(0);
    }
  });

  it('supports sessionStorage reconnect within 30s grace window and auto-forfeits after 30s', () => {
    const manager = new RoomManager();
    const created = manager.createRoom({
      displayName: 'Host',
      timeControlId: 'blitz-5-0',
      hostColorChoice: 'w',
      now: 1000,
    });
    const code = created.identity.roomCode;
    const hostTok = created.identity.playerToken;
    const joined = manager.joinRoom({ roomCode: code, displayName: 'Guest', now: 1100 });
    if (!joined.ok) throw new Error('join failed');
    const guestTok = joined.identity.playerToken;

    manager.setReady(code, guestTok, true, 1200);
    manager.startMatch(code, hostTok, 2000);

    // Guest disconnects at t=5000
    manager.markDisconnected(code, guestTok, 5000);
    const afterDisc = manager.getRoomSnapshot(code, 10000);
    expect(afterDisc?.guest?.connected).toBe(false);
    expect(afterDisc?.guest?.disconnectedAt).toBe(5000);

    // Guest reconnects at t=15000 (within 30s grace) -> match continues
    const recon = manager.reconnectRoom({ roomCode: code, playerToken: guestTok, now: 15000 });
    expect(recon.ok).toBe(true);
    if (recon.ok) {
      expect(recon.room.guest?.connected).toBe(true);
      expect(recon.room.guest?.disconnectedAt).toBeNull();
      expect(recon.room.status).toBe('playing');
    }

    // Now Host disconnects at t=20000 and stays gone past 30s grace (t=51000) -> auto-forfeit
    manager.markDisconnected(code, hostTok, 20000);
    const updates = manager.tick(51000);
    expect(updates.changedRoomCodes).toContain(code);
    const ended = manager.getRoomSnapshot(code, 51000);
    expect(ended?.status).toBe('finished');
    expect(ended?.outcome).toBe('black'); // Guest wins by forfeit
    expect(ended?.endReason).toBe('resignation');
  });

  it('normalizes room codes cleanly', () => {
    expect(normalizeRoomCode(' k7m9xp ')).toBe('K7M9XP');
  });

  it('supports Crownfall Gambit variant toggle, authoritative skill cast sync, and clean reset on rematch', () => {
    const manager = new RoomManager();
    const created = manager.createRoom({
      displayName: 'Host',
      timeControlId: 'blitz-5-0',
      hostColorChoice: 'w',
      variant: 'classic',
      now: 1000,
    });
    const code = created.identity.roomCode;
    const hostTok = created.identity.playerToken;
    const joined = manager.joinRoom({ roomCode: code, displayName: 'Guest', now: 1100 });
    if (!joined.ok) throw new Error('join failed');
    const guestTok = joined.identity.playerToken;

    // Guest cannot toggle variant; Host switches to Gambit
    const denied = manager.setVariant(code, guestTok, 'gambit', 1200);
    expect(denied.ok).toBe(false);
    const toggled = manager.setVariant(code, hostTok, 'gambit', 1250);
    expect(toggled.ok).toBe(true);
    if (toggled.ok) {
      expect(toggled.room.variant).toBe('gambit');
      expect(toggled.room.skills.variant).toBe('gambit');
    }

    manager.setReady(code, guestTok, true, 1300);
    const started = manager.startMatch(code, hostTok, 1400);
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.room.skills.w.energy).toBe(2);
    expect(started.room.skills.b.energy).toBe(2);

    // Out-of-turn cast rejected
    const outOfTurn = manager.castSkill(code, guestTok, {
      skillId: 'iron-phalanx',
      sourceSquare: 'e7',
      targetSquare: 'e7',
      expectedPly: 0,
      now: 1500,
    });
    expect(outOfTurn.ok).toBe(false);
    if (!outOfTurn.ok) expect(outOfTurn.code).toBe('NOT_YOUR_TURN');

    // Host (White) casts Iron Phalanx (Free Action, cost 2 -> energy 0) on e2, then still plays e2-e4
    const cast1 = manager.castSkill(code, hostTok, {
      skillId: 'iron-phalanx',
      sourceSquare: 'e2',
      targetSquare: 'e2',
      expectedPly: 0,
      now: 1600,
    });
    expect(cast1.ok).toBe(true);
    if (cast1.ok) {
      expect(cast1.cast.skillId).toBe('iron-phalanx');
      expect(cast1.room.skills.w.energy).toBe(0);
      expect(cast1.room.skills.statuses.some((s) => s.square === 'e2' && s.kind === 'shielded')).toBe(
        true
      );
      expect(cast1.room.turn).toBe('w');
    }

    // Second skill in same turn rejected
    const secondCast = manager.castSkill(code, hostTok, {
      skillId: 'iron-phalanx',
      sourceSquare: 'd2',
      targetSquare: 'd2',
      expectedPly: 0,
      now: 1650,
    });
    expect(secondCast.ok).toBe(false);

    // Host completes turn with e2-e4, shield carries to e4
    const m1 = manager.applyMove(code, hostTok, {
      from: 'e2',
      to: 'e4',
      expectedPly: 0,
      now: 1700,
    });
    expect(m1.ok).toBe(true);
    if (m1.ok) {
      expect(m1.room.skills.b.energy).toBe(3); // +1 turn start energy for Black!
      expect(m1.room.skills.statuses.some((s) => s.square === 'e4' && s.kind === 'shielded')).toBe(
        true
      );
    }

    // Guest (Black) has 3 energy and casts Phantom Blink (Turn Action) with g8 -> e5 (or f6/d7/etc.)
    const cast2 = manager.castSkill(code, guestTok, {
      skillId: 'phantom-blink',
      sourceSquare: 'g8',
      targetSquare: 'e5',
      expectedPly: 1,
      now: 1900,
    });
    expect(cast2.ok).toBe(true);
    if (cast2.ok) {
      expect(cast2.cast.actionType).toBe('turn');
      expect(cast2.room.turn).toBe('w');
      expect(cast2.room.skills.b.energy).toBe(0);
      expect(cast2.room.skills.w.energy).toBe(1); // +1 turn start energy for White
    }

    // Resign and Rematch -> Gambit Energy, cooldowns, and statuses reset cleanly to 2/10
    manager.resign(code, hostTok, 2000);
    manager.requestRematch(code, hostTok, 2100);
    const rematch = manager.requestRematch(code, guestTok, 2200);
    expect(rematch.ok).toBe(true);
    if (rematch.ok) {
      expect(rematch.room.status).toBe('playing');
      expect(rematch.room.variant).toBe('gambit');
      expect(rematch.room.skills.w.energy).toBe(2);
      expect(rematch.room.skills.b.energy).toBe(2);
      expect(rematch.room.skills.statuses).toHaveLength(0);
      expect(rematch.room.skills.w.cooldowns['iron-phalanx']).toBe(0);
    }
  });
});
