import { randomBytes } from 'node:crypto';
import { ChessGameEngine, STANDARD_START_FEN } from '../src/engine/chessEngine.ts';
import {
  TIME_CONTROLS,
  type ChessMoveRecord,
  type PieceColor,
  type PlayerColorChoice,
  type PromotionPiece,
  type RuleVariant,
  type SkillCastRecord,
  type SkillId,
  type TimeControl,
} from '../src/types.ts';
import type {
  RoomErrorCode,
  RoomIdentity,
  RoomSeatRole,
  RoomSeatSnapshot,
  RoomSnapshot,
  RoomStatus,
} from '../src/net/roomProtocol.ts';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const DISCONNECT_GRACE_MS = 30_000;
const EMPTY_ROOM_TTL_MS = 10 * 60_000;
const FINISHED_ABANDONED_TTL_MS = 5 * 60_000;

interface InternalSeat {
  role: RoomSeatRole;
  name: string;
  token: string;
  color: PieceColor;
  ready: boolean;
  connected: boolean;
  disconnectedAt: number | null;
}

interface InternalRoom {
  roomCode: string;
  status: RoomStatus;
  variant: RuleVariant;
  timeControl: TimeControl;
  host: InternalSeat;
  guest: InternalSeat | null;
  engine: ChessGameEngine;
  whiteTimeMs: number;
  blackTimeMs: number;
  turnStartedAt: number | null;
  drawOfferFrom: PieceColor | null;
  rematchVotes: { host: boolean; guest: boolean };
  matchCount: number;
  lastActivityAt: number;
}

export type RoomActionResult<T = { room: RoomSnapshot }> =
  | ({ ok: true } & T)
  | { ok: false; code: RoomErrorCode; message: string };

export function normalizeRoomCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function sanitizeDisplayName(raw: string, fallback: string): string {
  const cleaned = raw.trim().slice(0, 24);
  return cleaned || fallback;
}

function generateToken(): string {
  return randomBytes(16).toString('hex');
}

function generateRoomCode(existing: Set<string>): string {
  for (let attempt = 0; attempt < 64; attempt++) {
    const bytes = randomBytes(6);
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    }
    if (!existing.has(code)) return code;
  }
  throw new Error('Unable to allocate unique room code.');
}

function resolveTimeControl(id: string): TimeControl {
  return TIME_CONTROLS.find((tc) => tc.id === id) ?? TIME_CONTROLS[2];
}

function oppositeColor(c: PieceColor): PieceColor {
  return c === 'w' ? 'b' : 'w';
}

function toSeatSnapshot(seat: InternalSeat): RoomSeatSnapshot {
  return {
    role: seat.role,
    name: seat.name,
    color: seat.color,
    ready: seat.ready,
    connected: seat.connected,
    disconnectedAt: seat.disconnectedAt,
  };
}

/**
 * Authoritative in-memory PvP Room Manager.
 * Validates all chess rules via chess.js (ChessGameEngine), enforces 2-player
 * capacity, tracks authoritative clocks, manages 30s disconnect grace timers,
 * and expires abandoned rooms.
 */
export class RoomManager {
  private readonly rooms = new Map<string, InternalRoom>();

  private findSeat(room: InternalRoom, token: string): InternalSeat | null {
    if (room.host.token === token) return room.host;
    if (room.guest && room.guest.token === token) return room.guest;
    return null;
  }

  private getLiveClocks(room: InternalRoom, now: number): {
    whiteTimeMs: number;
    blackTimeMs: number;
  } {
    let whiteTimeMs = room.whiteTimeMs;
    let blackTimeMs = room.blackTimeMs;
    const isUnlimited = room.timeControl.initialSeconds === 0;
    if (
      !isUnlimited &&
      room.status === 'playing' &&
      room.turnStartedAt !== null
    ) {
      const elapsed = Math.max(0, now - room.turnStartedAt);
      const turn = room.engine.getState().turn;
      if (turn === 'w') whiteTimeMs = Math.max(0, whiteTimeMs - elapsed);
      else blackTimeMs = Math.max(0, blackTimeMs - elapsed);
    }
    return { whiteTimeMs, blackTimeMs };
  }

  private buildSnapshot(room: InternalRoom, now: number): RoomSnapshot {
    const state = room.engine.getState();
    const liveClocks = this.getLiveClocks(room, now);
    return {
      roomCode: room.roomCode,
      status: room.status,
      variant: room.variant,
      timeControl: room.timeControl,
      host: toSeatSnapshot(room.host),
      guest: room.guest ? toSeatSnapshot(room.guest) : null,
      fen: state.fen,
      initialFen: state.initialFen,
      turn: state.turn,
      inCheck: state.inCheck,
      checkedKingSquare: state.checkedKingSquare,
      isGameOver: state.isGameOver,
      outcome: state.outcome,
      endReason: state.endReason,
      history: state.history,
      lastMove: state.lastMove,
      material: state.material,
      stats: state.stats,
      skills: state.skills,
      clocks: {
        whiteTimeMs: liveClocks.whiteTimeMs,
        blackTimeMs: liveClocks.blackTimeMs,
        turnStartedAt: room.turnStartedAt,
        serverNow: now,
      },
      drawOfferFrom: room.drawOfferFrom,
      rematchVotes: { ...room.rematchVotes },
      disconnectGraceMs: DISCONNECT_GRACE_MS,
      matchCount: room.matchCount,
    };
  }

  getRoomSnapshot(roomCode: string, now = Date.now()): RoomSnapshot | null {
    const room = this.rooms.get(normalizeRoomCode(roomCode));
    return room ? this.buildSnapshot(room, now) : null;
  }

  getActiveRoomCount(): number {
    return this.rooms.size;
  }

  createRoom(params: {
    displayName: string;
    timeControlId: string;
    hostColorChoice: PlayerColorChoice;
    variant?: RuleVariant;
    now?: number;
  }): { room: RoomSnapshot; identity: RoomIdentity } {
    const now = params.now ?? Date.now();
    const roomCode = generateRoomCode(new Set(this.rooms.keys()));
    const timeControl = resolveTimeControl(params.timeControlId);
    const variant: RuleVariant = params.variant === 'gambit' ? 'gambit' : 'classic';
    const hostColor: PieceColor =
      params.hostColorChoice === 'random'
        ? Math.random() < 0.5
          ? 'w'
          : 'b'
        : params.hostColorChoice;

    const host: InternalSeat = {
      role: 'host',
      name: sanitizeDisplayName(params.displayName, 'Host'),
      token: generateToken(),
      color: hostColor,
      ready: true,
      connected: true,
      disconnectedAt: null,
    };

    const initialMs = timeControl.initialSeconds * 1000;
    const room: InternalRoom = {
      roomCode,
      status: 'lobby',
      variant,
      timeControl,
      host,
      guest: null,
      engine: new ChessGameEngine(STANDARD_START_FEN, variant),
      whiteTimeMs: initialMs,
      blackTimeMs: initialMs,
      turnStartedAt: null,
      drawOfferFrom: null,
      rematchVotes: { host: false, guest: false },
      matchCount: 1,
      lastActivityAt: now,
    };

    this.rooms.set(roomCode, room);

    return {
      room: this.buildSnapshot(room, now),
      identity: {
        roomCode,
        seat: 'host',
        playerToken: host.token,
        playerName: host.name,
        color: host.color,
      },
    };
  }

  joinRoom(params: {
    roomCode: string;
    displayName: string;
    now?: number;
  }): RoomActionResult<{ room: RoomSnapshot; identity: RoomIdentity }> {
    const now = params.now ?? Date.now();
    const code = normalizeRoomCode(params.roomCode);
    const room = this.rooms.get(code);
    if (!room) {
      return {
        ok: false,
        code: 'ROOM_NOT_FOUND',
        message: 'Room not found. Check the 6-character code or ask the host for a new link.',
      };
    }
    if (room.guest !== null) {
      return {
        ok: false,
        code: 'ROOM_FULL',
        message: 'Room is full (2/2 players). Ask the host to create a new room.',
      };
    }

    const guest: InternalSeat = {
      role: 'guest',
      name: sanitizeDisplayName(params.displayName, 'Guest'),
      token: generateToken(),
      color: oppositeColor(room.host.color),
      ready: false,
      connected: true,
      disconnectedAt: null,
    };

    room.guest = guest;
    room.lastActivityAt = now;

    return {
      ok: true,
      room: this.buildSnapshot(room, now),
      identity: {
        roomCode: room.roomCode,
        seat: 'guest',
        playerToken: guest.token,
        playerName: guest.name,
        color: guest.color,
      },
    };
  }

  reconnectRoom(params: {
    roomCode: string;
    playerToken: string;
    now?: number;
  }): RoomActionResult<{ room: RoomSnapshot; identity: RoomIdentity }> {
    const now = params.now ?? Date.now();
    const code = normalizeRoomCode(params.roomCode);
    const room = this.rooms.get(code);
    if (!room) {
      return {
        ok: false,
        code: 'ROOM_NOT_FOUND',
        message: 'Room expired or no longer exists.',
      };
    }
    const seat = this.findSeat(room, params.playerToken);
    if (!seat) {
      return {
        ok: false,
        code: 'INVALID_ACTION',
        message: 'Session token does not match a player in this room.',
      };
    }

    seat.connected = true;
    seat.disconnectedAt = null;
    room.lastActivityAt = now;

    return {
      ok: true,
      room: this.buildSnapshot(room, now),
      identity: {
        roomCode: room.roomCode,
        seat: seat.role,
        playerToken: seat.token,
        playerName: seat.name,
        color: seat.color,
      },
    };
  }

  setReady(
    roomCode: string,
    playerToken: string,
    ready: boolean,
    now = Date.now()
  ): RoomActionResult {
    const room = this.rooms.get(normalizeRoomCode(roomCode));
    if (!room) return { ok: false, code: 'ROOM_NOT_FOUND', message: 'Room not found.' };
    if (room.status !== 'lobby') {
      return { ok: false, code: 'INVALID_ACTION', message: 'Match has already started.' };
    }
    const seat = this.findSeat(room, playerToken);
    if (!seat) return { ok: false, code: 'INVALID_ACTION', message: 'Unauthorized seat.' };

    seat.ready = ready;
    room.lastActivityAt = now;
    return { ok: true, room: this.buildSnapshot(room, now) };
  }

  swapColors(roomCode: string, playerToken: string, now = Date.now()): RoomActionResult {
    const room = this.rooms.get(normalizeRoomCode(roomCode));
    if (!room) return { ok: false, code: 'ROOM_NOT_FOUND', message: 'Room not found.' };
    if (room.status !== 'lobby') {
      return { ok: false, code: 'INVALID_ACTION', message: 'Cannot swap colors mid-match.' };
    }
    if (room.host.token !== playerToken) {
      return { ok: false, code: 'INVALID_ACTION', message: 'Only the host can swap colors.' };
    }

    room.host.color = oppositeColor(room.host.color);
    if (room.guest) {
      room.guest.color = oppositeColor(room.host.color);
    }
    room.lastActivityAt = now;
    return { ok: true, room: this.buildSnapshot(room, now) };
  }

  setVariant(
    roomCode: string,
    playerToken: string,
    variant: RuleVariant,
    now = Date.now()
  ): RoomActionResult {
    const room = this.rooms.get(normalizeRoomCode(roomCode));
    if (!room) return { ok: false, code: 'ROOM_NOT_FOUND', message: 'Room not found.' };
    if (room.status !== 'lobby') {
      return { ok: false, code: 'INVALID_ACTION', message: 'Cannot change mode mid-match.' };
    }
    if (room.host.token !== playerToken) {
      return { ok: false, code: 'INVALID_ACTION', message: 'Only the host can change game mode.' };
    }

    room.variant = variant === 'gambit' ? 'gambit' : 'classic';
    room.engine.reset(STANDARD_START_FEN, room.variant);
    room.lastActivityAt = now;
    return { ok: true, room: this.buildSnapshot(room, now) };
  }

  startMatch(roomCode: string, playerToken: string, now = Date.now()): RoomActionResult {
    const room = this.rooms.get(normalizeRoomCode(roomCode));
    if (!room) return { ok: false, code: 'ROOM_NOT_FOUND', message: 'Room not found.' };
    if (room.status !== 'lobby') {
      return { ok: false, code: 'INVALID_ACTION', message: 'Match is already active.' };
    }
    if (room.host.token !== playerToken) {
      return { ok: false, code: 'INVALID_ACTION', message: 'Only the host can start the match.' };
    }
    if (!room.guest || !room.guest.connected) {
      return {
        ok: false,
        code: 'INVALID_ACTION',
        message: 'Wait for an opponent to join before starting.',
      };
    }
    if (!room.guest.ready) {
      return {
        ok: false,
        code: 'INVALID_ACTION',
        message: 'Waiting for opponent to mark Ready.',
      };
    }

    room.status = 'playing';
    room.engine.reset(STANDARD_START_FEN, room.variant);
    const initialMs = room.timeControl.initialSeconds * 1000;
    room.whiteTimeMs = initialMs;
    room.blackTimeMs = initialMs;
    room.turnStartedAt = room.timeControl.initialSeconds > 0 ? now : null;
    room.drawOfferFrom = null;
    room.rematchVotes = { host: false, guest: false };
    room.lastActivityAt = now;

    return { ok: true, room: this.buildSnapshot(room, now) };
  }

  applyMove(
    roomCode: string,
    playerToken: string,
    params: {
      from: string;
      to: string;
      promotion?: PromotionPiece;
      expectedPly: number;
      now?: number;
    }
  ): RoomActionResult<{ room: RoomSnapshot; move: ChessMoveRecord }> {
    const now = params.now ?? Date.now();
    const room = this.rooms.get(normalizeRoomCode(roomCode));
    if (!room) return { ok: false, code: 'ROOM_NOT_FOUND', message: 'Room not found.' };
    if (room.status !== 'playing') {
      return { ok: false, code: 'INVALID_ACTION', message: 'Match is not active.' };
    }

    const seat = this.findSeat(room, playerToken);
    if (!seat) return { ok: false, code: 'INVALID_ACTION', message: 'Unauthorized player.' };

    const stateBefore = room.engine.getState();
    if (stateBefore.history.length !== params.expectedPly) {
      return {
        ok: false,
        code: 'INVALID_ACTION',
        message: 'Stale or duplicate move ignored.',
      };
    }
    if (stateBefore.turn !== seat.color) {
      return {
        ok: false,
        code: 'NOT_YOUR_TURN',
        message: 'Wait for your opponent to move.',
      };
    }

    // Deduct elapsed turn time before validating move
    const isUnlimited = room.timeControl.initialSeconds === 0;
    if (!isUnlimited && room.turnStartedAt !== null) {
      const elapsed = Math.max(0, now - room.turnStartedAt);
      if (seat.color === 'w') {
        room.whiteTimeMs = Math.max(0, room.whiteTimeMs - elapsed);
        if (room.whiteTimeMs === 0) {
          room.engine.flagTimeout('w');
          room.status = 'finished';
          room.turnStartedAt = null;
          return {
            ok: false,
            code: 'INVALID_ACTION',
            message: 'White clock expired before move arrived.',
          };
        }
      } else {
        room.blackTimeMs = Math.max(0, room.blackTimeMs - elapsed);
        if (room.blackTimeMs === 0) {
          room.engine.flagTimeout('b');
          room.status = 'finished';
          room.turnStartedAt = null;
          return {
            ok: false,
            code: 'INVALID_ACTION',
            message: 'Black clock expired before move arrived.',
          };
        }
      }
    }

    const move = room.engine.makeMove({
      from: params.from,
      to: params.to,
      promotion: params.promotion,
    });
    if (!move) {
      return {
        ok: false,
        code: 'ILLEGAL_MOVE',
        message: `Illegal move ${params.from} to ${params.to}.`,
      };
    }

    // Apply Fisher increment to the mover's clock
    if (!isUnlimited) {
      const incMs = room.timeControl.incrementSeconds * 1000;
      if (seat.color === 'w') room.whiteTimeMs += incMs;
      else room.blackTimeMs += incMs;
    }

    // Any move clears pending draw offers
    room.drawOfferFrom = null;
    room.lastActivityAt = now;

    const stateAfter = room.engine.getState();
    if (stateAfter.isGameOver) {
      room.status = 'finished';
      room.turnStartedAt = null;
    } else if (!isUnlimited) {
      room.turnStartedAt = now;
    }

    return {
      ok: true,
      room: this.buildSnapshot(room, now),
      move,
    };
  }

  castSkill(
    roomCode: string,
    playerToken: string,
    params: {
      skillId: SkillId;
      sourceSquare: string;
      targetSquare: string;
      expectedPly: number;
      now?: number;
    }
  ): RoomActionResult<{ room: RoomSnapshot; cast: SkillCastRecord }> {
    const now = params.now ?? Date.now();
    const room = this.rooms.get(normalizeRoomCode(roomCode));
    if (!room) return { ok: false, code: 'ROOM_NOT_FOUND', message: 'Room not found.' };
    if (room.status !== 'playing') {
      return { ok: false, code: 'INVALID_ACTION', message: 'Match is not active.' };
    }
    if (room.variant !== 'gambit') {
      return {
        ok: false,
        code: 'INVALID_ACTION',
        message: 'Skills are only enabled in Skill Chess (Gambit) rooms.',
      };
    }

    const seat = this.findSeat(room, playerToken);
    if (!seat) return { ok: false, code: 'INVALID_ACTION', message: 'Unauthorized player.' };

    const stateBefore = room.engine.getState();
    if (stateBefore.history.length !== params.expectedPly) {
      return {
        ok: false,
        code: 'INVALID_ACTION',
        message: 'Stale skill request ignored.',
      };
    }
    if (stateBefore.turn !== seat.color) {
      return {
        ok: false,
        code: 'NOT_YOUR_TURN',
        message: 'Wait for your opponent to finish their turn.',
      };
    }

    const isUnlimited = room.timeControl.initialSeconds === 0;
    if (!isUnlimited && room.turnStartedAt !== null) {
      const live = this.getLiveClocks(room, now);
      const remaining = seat.color === 'w' ? live.whiteTimeMs : live.blackTimeMs;
      if (remaining === 0) {
        this.commitLiveClocks(room, now);
        room.engine.flagTimeout(seat.color);
        room.status = 'finished';
        room.turnStartedAt = null;
        return {
          ok: false,
          code: 'INVALID_ACTION',
          message: 'Clock expired before skill arrived.',
        };
      }
    }

    const cast = room.engine.castSkill(
      params.skillId,
      params.sourceSquare,
      params.targetSquare
    );
    if (!cast) {
      return {
        ok: false,
        code: 'ILLEGAL_MOVE',
        message: 'Cannot cast skill: check Crown Energy, cooldown, target, and King safety.',
      };
    }

    // Turn-action skills pass the turn, so commit elapsed time + increment + reset turn clock
    if (cast.actionType === 'turn') {
      if (!isUnlimited && room.turnStartedAt !== null) {
        this.commitLiveClocks(room, now);
        const incMs = room.timeControl.incrementSeconds * 1000;
        if (seat.color === 'w') room.whiteTimeMs += incMs;
        else room.blackTimeMs += incMs;
      }
      room.drawOfferFrom = null;
      const stateAfter = room.engine.getState();
      if (stateAfter.isGameOver) {
        room.status = 'finished';
        room.turnStartedAt = null;
      } else if (!isUnlimited) {
        room.turnStartedAt = now;
      }
    }

    room.lastActivityAt = now;
    return {
      ok: true,
      room: this.buildSnapshot(room, now),
      cast,
    };
  }

  offerDraw(roomCode: string, playerToken: string, now = Date.now()): RoomActionResult {
    const room = this.rooms.get(normalizeRoomCode(roomCode));
    if (!room) return { ok: false, code: 'ROOM_NOT_FOUND', message: 'Room not found.' };
    if (room.status !== 'playing') {
      return { ok: false, code: 'INVALID_ACTION', message: 'Cannot offer draw outside a match.' };
    }
    const seat = this.findSeat(room, playerToken);
    if (!seat) return { ok: false, code: 'INVALID_ACTION', message: 'Unauthorized player.' };

    room.drawOfferFrom = seat.color;
    room.lastActivityAt = now;
    return { ok: true, room: this.buildSnapshot(room, now) };
  }

  respondDraw(
    roomCode: string,
    playerToken: string,
    accept: boolean,
    now = Date.now()
  ): RoomActionResult {
    const room = this.rooms.get(normalizeRoomCode(roomCode));
    if (!room) return { ok: false, code: 'ROOM_NOT_FOUND', message: 'Room not found.' };
    if (room.status !== 'playing' || !room.drawOfferFrom) {
      return { ok: false, code: 'INVALID_ACTION', message: 'No active draw offer.' };
    }
    const seat = this.findSeat(room, playerToken);
    if (!seat || seat.color === room.drawOfferFrom) {
      return { ok: false, code: 'INVALID_ACTION', message: 'Only the opponent can respond.' };
    }

    room.drawOfferFrom = null;
    room.lastActivityAt = now;
    if (accept) {
      this.commitLiveClocks(room, now);
      room.engine.agreeDraw();
      room.status = 'finished';
      room.turnStartedAt = null;
    }

    return { ok: true, room: this.buildSnapshot(room, now) };
  }

  resign(roomCode: string, playerToken: string, now = Date.now()): RoomActionResult {
    const room = this.rooms.get(normalizeRoomCode(roomCode));
    if (!room) return { ok: false, code: 'ROOM_NOT_FOUND', message: 'Room not found.' };
    if (room.status !== 'playing') {
      return { ok: false, code: 'INVALID_ACTION', message: 'Match is not active.' };
    }
    const seat = this.findSeat(room, playerToken);
    if (!seat) return { ok: false, code: 'INVALID_ACTION', message: 'Unauthorized player.' };

    this.commitLiveClocks(room, now);
    room.engine.resign(seat.color);
    room.status = 'finished';
    room.turnStartedAt = null;
    room.drawOfferFrom = null;
    room.lastActivityAt = now;

    return { ok: true, room: this.buildSnapshot(room, now) };
  }

  requestRematch(roomCode: string, playerToken: string, now = Date.now()): RoomActionResult {
    const room = this.rooms.get(normalizeRoomCode(roomCode));
    if (!room) return { ok: false, code: 'ROOM_NOT_FOUND', message: 'Room not found.' };
    if (room.status !== 'finished') {
      return { ok: false, code: 'INVALID_ACTION', message: 'Rematch is available after match end.' };
    }
    if (!room.guest || !room.guest.connected || !room.host.connected) {
      return {
        ok: false,
        code: 'INVALID_ACTION',
        message: 'Both players must stay connected to start a rematch.',
      };
    }

    const seat = this.findSeat(room, playerToken);
    if (!seat) return { ok: false, code: 'INVALID_ACTION', message: 'Unauthorized player.' };

    if (seat.role === 'host') room.rematchVotes.host = true;
    else room.rematchVotes.guest = true;
    room.lastActivityAt = now;

    // Once both agree, swap colors, reset board & clocks, and start next game in same room
    if (room.rematchVotes.host && room.rematchVotes.guest) {
      room.host.color = oppositeColor(room.host.color);
      room.guest.color = oppositeColor(room.host.color);
      room.engine.reset(STANDARD_START_FEN, room.variant);
      const initialMs = room.timeControl.initialSeconds * 1000;
      room.whiteTimeMs = initialMs;
      room.blackTimeMs = initialMs;
      room.turnStartedAt = room.timeControl.initialSeconds > 0 ? now : null;
      room.drawOfferFrom = null;
      room.rematchVotes = { host: false, guest: false };
      room.status = 'playing';
      room.matchCount += 1;
    }

    return { ok: true, room: this.buildSnapshot(room, now) };
  }

  markDisconnected(roomCode: string, playerToken: string, now = Date.now()): RoomSnapshot | null {
    const room = this.rooms.get(normalizeRoomCode(roomCode));
    if (!room) return null;
    const seat = this.findSeat(room, playerToken);
    if (!seat) return null;

    seat.connected = false;
    seat.disconnectedAt = now;
    room.lastActivityAt = now;
    return this.buildSnapshot(room, now);
  }

  leaveRoom(
    roomCode: string,
    playerToken: string,
    now = Date.now()
  ): { closed: boolean; room: RoomSnapshot | null } {
    const code = normalizeRoomCode(roomCode);
    const room = this.rooms.get(code);
    if (!room) return { closed: true, room: null };

    const seat = this.findSeat(room, playerToken);
    if (!seat) return { closed: false, room: this.buildSnapshot(room, now) };

    if (room.status === 'playing') {
      this.commitLiveClocks(room, now);
      room.engine.resign(seat.color);
      room.status = 'finished';
      room.turnStartedAt = null;
      seat.connected = false;
      seat.disconnectedAt = now;
      room.lastActivityAt = now;

      // If nobody remains connected, remove room immediately
      if (!room.host.connected && (!room.guest || !room.guest.connected)) {
        this.rooms.delete(code);
        return { closed: true, room: null };
      }
      return { closed: false, room: this.buildSnapshot(room, now) };
    }

    // In lobby or finished state: if host leaves, close room; if guest leaves in lobby, free seat
    if (seat.role === 'host') {
      this.rooms.delete(code);
      return { closed: true, room: null };
    }

    if (room.status === 'lobby') {
      room.guest = null;
      room.lastActivityAt = now;
      return { closed: false, room: this.buildSnapshot(room, now) };
    }

    seat.connected = false;
    seat.disconnectedAt = now;
    if (!room.host.connected) {
      this.rooms.delete(code);
      return { closed: true, room: null };
    }
    return { closed: false, room: this.buildSnapshot(room, now) };
  }

  private commitLiveClocks(room: InternalRoom, now: number): void {
    const live = this.getLiveClocks(room, now);
    room.whiteTimeMs = live.whiteTimeMs;
    room.blackTimeMs = live.blackTimeMs;
  }

  /**
   * Periodic 1s tick enforcing active match timeouts, 30s disconnect grace
   * forfeits, and automatic cleanup of empty/abandoned rooms.
   */
  tick(now = Date.now()): { changedRoomCodes: string[]; expiredRoomCodes: string[] } {
    const changedRoomCodes: string[] = [];
    const expiredRoomCodes: string[] = [];

    for (const [code, room] of this.rooms.entries()) {
      let changed = false;

      if (room.status === 'playing') {
        // 1. Check clock flag timeout
        if (room.timeControl.initialSeconds > 0 && room.turnStartedAt !== null) {
          const live = this.getLiveClocks(room, now);
          const turn = room.engine.getState().turn;
          if (turn === 'w' && live.whiteTimeMs === 0) {
            room.whiteTimeMs = 0;
            room.engine.flagTimeout('w');
            room.status = 'finished';
            room.turnStartedAt = null;
            changed = true;
          } else if (turn === 'b' && live.blackTimeMs === 0) {
            room.blackTimeMs = 0;
            room.engine.flagTimeout('b');
            room.status = 'finished';
            room.turnStartedAt = null;
            changed = true;
          }
        }

        // 2. Check 30s disconnect grace countdown auto-forfeit
        if (room.status === 'playing') {
          const seats = room.guest ? [room.host, room.guest] : [room.host];
          for (const seat of seats) {
            if (
              !seat.connected &&
              seat.disconnectedAt !== null &&
              now - seat.disconnectedAt >= DISCONNECT_GRACE_MS
            ) {
              this.commitLiveClocks(room, now);
              room.engine.resign(seat.color);
              room.status = 'finished';
              room.turnStartedAt = null;
              changed = true;
              break;
            }
          }
        }
      }

      if (changed) {
        room.lastActivityAt = now;
        changedRoomCodes.push(code);
      }

      // 3. Auto-expire empty or finished abandoned rooms
      const anyoneConnected = room.host.connected || Boolean(room.guest?.connected);
      const idleMs = now - room.lastActivityAt;
      if (
        (!anyoneConnected && idleMs >= EMPTY_ROOM_TTL_MS) ||
        (room.status === 'finished' && !anyoneConnected && idleMs >= FINISHED_ABANDONED_TTL_MS) ||
        (room.status === 'lobby' && !room.host.connected && idleMs >= DISCONNECT_GRACE_MS)
      ) {
        this.rooms.delete(code);
        expiredRoomCodes.push(code);
      }
    }

    return { changedRoomCodes, expiredRoomCodes };
  }
}
