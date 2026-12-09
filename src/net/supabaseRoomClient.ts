import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import { ChessGameEngine, STANDARD_START_FEN } from '../engine/chessEngine';
import {
  TIME_CONTROLS,
  type ChessMoveRecord,
  type PieceColor,
  type PlayerColorChoice,
  type PromotionPiece,
  type RuleVariant,
  type SkillCastRecord,
  type SkillGameState,
  type SkillId,
  type TimeControl,
} from '../types';
import type {
  RoomErrorCode,
  RoomIdentity,
  RoomSeatSnapshot,
  RoomSnapshot,
  RoomStatus,
} from './roomProtocol';
import type { RoomClientEvents } from './roomClient';
import { saveStoredRoomSession } from './roomClient';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DISCONNECT_GRACE_MS = 30_000;
const HOST_RECOVERY_KEY = 'crownfall-chess-host-state-v1';

interface HostSeat extends RoomSeatSnapshot {
  token: string;
}

interface HostRoomModel {
  roomCode: string;
  status: RoomStatus;
  variant: RuleVariant;
  timeControl: TimeControl;
  host: HostSeat;
  guest: HostSeat | null;
  engine: ChessGameEngine;
  whiteTimeMs: number;
  blackTimeMs: number;
  turnStartedAt: number | null;
  drawOfferFrom: PieceColor | null;
  rematchVotes: { host: boolean; guest: boolean };
  matchCount: number;
}

interface StoredHostRecovery {
  roomCode: string;
  status: RoomStatus;
  variant: RuleVariant;
  timeControlId: string;
  host: HostSeat;
  guest: HostSeat | null;
  fen: string;
  skills: SkillGameState;
  history: ChessMoveRecord[];
  whiteTimeMs: number;
  blackTimeMs: number;
  turnStartedAt: number | null;
  drawOfferFrom: PieceColor | null;
  rematchVotes: { host: boolean; guest: boolean };
  matchCount: number;
}

type GuestActionPayload =
  | { type: 'set_ready'; ready: boolean }
  | { type: 'make_move'; from: string; to: string; promotion?: PromotionPiece; expectedPly: number }
  | {
      type: 'cast_skill';
      skillId: SkillId;
      sourceSquare: string;
      targetSquare: string;
      expectedPly: number;
    }
  | { type: 'offer_draw' }
  | { type: 'respond_draw'; accept: boolean }
  | { type: 'resign' }
  | { type: 'request_rematch' }
  | { type: 'leave_room' };

function randomHex(len = 24): string {
  const arr = new Uint8Array(Math.ceil(len / 2));
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('').slice(0, len);
}

function generateRoomCode(): string {
  const arr = new Uint8Array(6);
  crypto.getRandomValues(arr);
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += CODE_ALPHABET[arr[i] % CODE_ALPHABET.length];
  }
  return out;
}

function normalizeCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function oppositeColor(c: PieceColor): PieceColor {
  return c === 'w' ? 'b' : 'w';
}

function stripToken(seat: HostSeat): RoomSeatSnapshot {
  return {
    role: seat.role,
    name: seat.name,
    color: seat.color,
    ready: seat.ready,
    connected: seat.connected,
    disconnectedAt: seat.disconnectedAt,
  };
}

function saveHostRecovery(model: HostRoomModel | null): void {
  try {
    if (!model) {
      window.sessionStorage.removeItem(HOST_RECOVERY_KEY);
      return;
    }
    const engineState = model.engine.getState();
    const payload: StoredHostRecovery = {
      roomCode: model.roomCode,
      status: model.status,
      variant: model.variant,
      timeControlId: model.timeControl.id,
      host: model.host,
      guest: model.guest,
      fen: engineState.fen,
      skills: engineState.skills,
      history: engineState.history,
      whiteTimeMs: model.whiteTimeMs,
      blackTimeMs: model.blackTimeMs,
      turnStartedAt: model.turnStartedAt,
      drawOfferFrom: model.drawOfferFrom,
      rematchVotes: model.rematchVotes,
      matchCount: model.matchCount,
    };
    window.sessionStorage.setItem(HOST_RECOVERY_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage errors
  }
}

function loadHostRecovery(roomCode: string, token: string): HostRoomModel | null {
  try {
    const raw = window.sessionStorage.getItem(HOST_RECOVERY_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as StoredHostRecovery;
    if (data.roomCode !== roomCode || data.host.token !== token) return null;
    const tc = TIME_CONTROLS.find((t) => t.id === data.timeControlId) ?? TIME_CONTROLS[2];
    const variant: RuleVariant = data.variant === 'gambit' ? 'gambit' : 'classic';
    const engine = new ChessGameEngine(STANDARD_START_FEN, variant);
    if (data.fen && data.skills) {
      engine.hydrateFromSnapshot(data.fen, STANDARD_START_FEN, data.history ?? [], data.skills);
    } else {
      for (const h of data.history) {
        engine.makeMove({ from: h.from, to: h.to, promotion: h.promotion });
      }
    }
    return {
      roomCode: data.roomCode,
      status: data.status,
      variant,
      timeControl: tc,
      host: { ...data.host, connected: true, disconnectedAt: null },
      guest: data.guest,
      engine,
      whiteTimeMs: data.whiteTimeMs,
      blackTimeMs: data.blackTimeMs,
      turnStartedAt: data.turnStartedAt,
      drawOfferFrom: data.drawOfferFrom,
      rematchVotes: data.rematchVotes,
      matchCount: data.matchCount,
    };
  } catch {
    return null;
  }
}

/**
 * Serverless Online PvP Room Client powered by Supabase Realtime Broadcast + Presence.
 * Requires zero database tables or separate Node WebSocket server, working directly
 * from static Vercel deployments across mobile and desktop browsers worldwide.
 */
export class SupabaseRoomClient {
  private readonly supabase: SupabaseClient;
  private readonly events: RoomClientEvents;
  private readonly clientId = randomHex(16);

  private channel: RealtimeChannel | null = null;
  private identity: RoomIdentity | null = null;
  private hostModel: HostRoomModel | null = null;
  private lastRoomSnapshot: RoomSnapshot | null = null;
  private joinTimeoutTimer: number | null = null;
  private joinRetryTimer: number | null = null;
  private hostTickTimer: number | null = null;
  private serverOffsetMs = 0;

  constructor(supabaseUrl: string, supabaseKey: string, events: RoomClientEvents) {
    this.supabase = createClient(supabaseUrl, supabaseKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      realtime: {
        params: { eventsPerSecond: 20 },
      },
    });
    this.events = events;
  }

  getServerNow(): number {
    return Date.now() + this.serverOffsetMs;
  }

  getIdentity(): RoomIdentity | null {
    return this.identity;
  }

  createRoom(
    displayName: string,
    timeControlId: string,
    hostColorChoice: PlayerColorChoice,
    variant: RuleVariant = 'classic'
  ): void {
    this.teardownChannel();
    const roomCode = generateRoomCode();
    const timeControl = TIME_CONTROLS.find((t) => t.id === timeControlId) ?? TIME_CONTROLS[2];
    const resolvedVariant: RuleVariant = variant === 'gambit' ? 'gambit' : 'classic';
    const hostColor: PieceColor =
      hostColorChoice === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : hostColorChoice;
    const hostToken = randomHex(24);
    const cleanName = displayName.trim().slice(0, 24) || 'Host';
    const initialMs = timeControl.initialSeconds * 1000;

    this.hostModel = {
      roomCode,
      status: 'lobby',
      variant: resolvedVariant,
      timeControl,
      host: {
        role: 'host',
        name: cleanName,
        token: hostToken,
        color: hostColor,
        ready: true,
        connected: true,
        disconnectedAt: null,
      },
      guest: null,
      engine: new ChessGameEngine(STANDARD_START_FEN, resolvedVariant),
      whiteTimeMs: initialMs,
      blackTimeMs: initialMs,
      turnStartedAt: null,
      drawOfferFrom: null,
      rematchVotes: { host: false, guest: false },
      matchCount: 1,
    };

    this.identity = {
      roomCode,
      seat: 'host',
      playerToken: hostToken,
      playerName: cleanName,
      color: hostColor,
    };

    this.subscribeAsHost(roomCode);
  }

  joinRoom(rawCode: string, displayName: string): void {
    this.teardownChannel();
    const roomCode = normalizeCode(rawCode);
    const cleanName = displayName.trim().slice(0, 24) || 'Guest';
    this.hostModel = null;
    this.identity = null;
    this.subscribeAsGuest(roomCode, { kind: 'join', displayName: cleanName });
  }

  reconnectRoom(rawCode: string, playerToken: string): void {
    this.teardownChannel();
    const roomCode = normalizeCode(rawCode);

    // If this browser tab was the Host, restore authoritative host state from sessionStorage
    const recoveredHost = loadHostRecovery(roomCode, playerToken);
    if (recoveredHost) {
      this.hostModel = recoveredHost;
      this.identity = {
        roomCode,
        seat: 'host',
        playerToken: recoveredHost.host.token,
        playerName: recoveredHost.host.name,
        color: recoveredHost.host.color,
      };
      this.subscribeAsHost(roomCode);
      return;
    }

    // Otherwise reconnect as Guest by requesting current snapshot from Host
    this.hostModel = null;
    this.identity = null;
    this.subscribeAsGuest(roomCode, { kind: 'reconnect', playerToken });
  }

  setReady(ready: boolean): void {
    this.dispatchAction({ type: 'set_ready', ready });
  }

  swapColors(): void {
    if (!this.hostModel || this.hostModel.status !== 'lobby') return;
    this.hostModel.host.color = oppositeColor(this.hostModel.host.color);
    if (this.hostModel.guest) {
      this.hostModel.guest.color = oppositeColor(this.hostModel.host.color);
    }
    this.emitHostState();
  }

  setVariant(variant: RuleVariant): void {
    if (!this.hostModel || this.hostModel.status !== 'lobby') return;
    this.hostModel.variant = variant === 'gambit' ? 'gambit' : 'classic';
    this.hostModel.engine.reset(STANDARD_START_FEN, this.hostModel.variant);
    this.emitHostState();
  }

  startMatch(): void {
    const m = this.hostModel;
    if (!m || m.status !== 'lobby') return;
    if (!m.guest || !m.guest.connected || !m.guest.ready) return;

    const now = Date.now();
    m.status = 'playing';
    m.engine.reset(STANDARD_START_FEN, m.variant);
    const initialMs = m.timeControl.initialSeconds * 1000;
    m.whiteTimeMs = initialMs;
    m.blackTimeMs = initialMs;
    m.turnStartedAt = m.timeControl.initialSeconds > 0 ? now : null;
    m.drawOfferFrom = null;
    m.rematchVotes = { host: false, guest: false };
    this.emitHostState();
  }

  makeMove(from: string, to: string, expectedPly: number, promotion?: PromotionPiece): void {
    this.dispatchAction({ type: 'make_move', from, to, promotion, expectedPly });
  }

  castSkill(
    skillId: SkillId,
    sourceSquare: string,
    targetSquare: string,
    expectedPly: number
  ): void {
    this.dispatchAction({ type: 'cast_skill', skillId, sourceSquare, targetSquare, expectedPly });
  }

  offerDraw(): void {
    this.dispatchAction({ type: 'offer_draw' });
  }

  respondDraw(accept: boolean): void {
    this.dispatchAction({ type: 'respond_draw', accept });
  }

  resign(): void {
    this.dispatchAction({ type: 'resign' });
  }

  requestRematch(): void {
    this.dispatchAction({ type: 'request_rematch' });
  }

  leaveRoom(): void {
    if (this.hostModel) {
      void this.channel?.send({
        type: 'broadcast',
        event: 'room_closed',
        payload: { reason: 'The host closed the room.' },
      });
      saveHostRecovery(null);
      this.hostModel = null;
    } else if (this.identity && this.channel) {
      void this.channel.send({
        type: 'broadcast',
        event: 'client_action',
        payload: { fromToken: this.identity.playerToken, action: { type: 'leave_room' } },
      });
    }
    saveStoredRoomSession(null);
    this.identity = null;
    this.lastRoomSnapshot = null;
    this.teardownChannel();
    this.events.onConnectionChange('disconnected');
  }

  dispose(): void {
    this.teardownChannel();
  }

  // ============================================================
  // Host Authoritative State & Realtime Channel
  // ============================================================

  private buildHostSnapshot(now = Date.now()): RoomSnapshot {
    const m = this.hostModel!;
    const state = m.engine.getState();
    let whiteTimeMs = m.whiteTimeMs;
    let blackTimeMs = m.blackTimeMs;
    const isUnlimited = m.timeControl.initialSeconds === 0;
    if (!isUnlimited && m.status === 'playing' && m.turnStartedAt !== null) {
      const elapsed = Math.max(0, now - m.turnStartedAt);
      if (state.turn === 'w') whiteTimeMs = Math.max(0, whiteTimeMs - elapsed);
      else blackTimeMs = Math.max(0, blackTimeMs - elapsed);
    }

    return {
      roomCode: m.roomCode,
      status: m.status,
      variant: m.variant,
      timeControl: m.timeControl,
      host: stripToken(m.host),
      guest: m.guest ? stripToken(m.guest) : null,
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
        whiteTimeMs,
        blackTimeMs,
        turnStartedAt: m.turnStartedAt,
        serverNow: now,
      },
      drawOfferFrom: m.drawOfferFrom,
      rematchVotes: { ...m.rematchVotes },
      disconnectGraceMs: DISCONNECT_GRACE_MS,
      matchCount: m.matchCount,
    };
  }

  private commitHostClocks(now: number): void {
    const m = this.hostModel;
    if (!m || m.timeControl.initialSeconds === 0 || m.turnStartedAt === null) return;
    const elapsed = Math.max(0, now - m.turnStartedAt);
    const turn = m.engine.getState().turn;
    if (turn === 'w') m.whiteTimeMs = Math.max(0, m.whiteTimeMs - elapsed);
    else m.blackTimeMs = Math.max(0, m.blackTimeMs - elapsed);
  }

  private emitHostState(move?: ChessMoveRecord, skillCast?: SkillCastRecord): void {
    const m = this.hostModel;
    if (!m) return;
    saveHostRecovery(m);
    const snap = this.buildHostSnapshot(Date.now());
    this.lastRoomSnapshot = snap;

    if (this.identity) {
      this.identity = { ...this.identity, color: m.host.color };
      saveStoredRoomSession({
        roomId: m.roomCode,
        playerToken: m.host.token,
        playerName: m.host.name,
        seatColor: m.host.color,
      });
    }

    if (move) {
      void this.channel?.send({
        type: 'broadcast',
        event: 'move_applied',
        payload: { room: snap, move },
      });
      this.events.onMoveApplied(snap, move);
    } else if (skillCast) {
      void this.channel?.send({
        type: 'broadcast',
        event: 'skill_cast',
        payload: { room: snap, cast: skillCast },
      });
      this.events.onSkillCast(snap, skillCast);
    } else {
      void this.channel?.send({
        type: 'broadcast',
        event: 'room_state',
        payload: { room: snap },
      });
      this.events.onRoomState(snap);
    }
  }

  private subscribeAsHost(roomCode: string): void {
    this.events.onConnectionChange('connecting');
    const channel = this.supabase.channel(`crownfall:room:${roomCode}`, {
      config: {
        broadcast: { self: false, ack: false },
        presence: { key: this.clientId },
      },
    });
    this.channel = channel;

    channel
      .on('broadcast', { event: 'client_hello' }, ({ payload }) => {
        const m = this.hostModel;
        if (!m || !payload) return;
        const fromClientId = String(payload.fromClientId ?? '');
        const kind = payload.kind as 'join' | 'reconnect';

        if (kind === 'join') {
          if (m.guest !== null) {
            void channel.send({
              type: 'broadcast',
              event: 'room_error',
              payload: {
                targetClientId: fromClientId,
                code: 'ROOM_FULL' satisfies RoomErrorCode,
                message: 'Room is full (2/2 players). Ask the host to create a new room.',
              },
            });
            return;
          }

          const guestToken = randomHex(24);
          const guestName = String(payload.displayName ?? '').trim().slice(0, 24) || 'Guest';
          m.guest = {
            role: 'guest',
            name: guestName,
            token: guestToken,
            color: oppositeColor(m.host.color),
            ready: false,
            connected: true,
            disconnectedAt: null,
          };

          const snap = this.buildHostSnapshot(Date.now());
          saveHostRecovery(m);
          const guestIdentity: RoomIdentity = {
            roomCode: m.roomCode,
            seat: 'guest',
            playerToken: guestToken,
            playerName: guestName,
            color: m.guest.color,
          };

          void channel.send({
            type: 'broadcast',
            event: 'room_joined',
            payload: { targetClientId: fromClientId, room: snap, identity: guestIdentity },
          });
          this.events.onRoomState(snap);
          return;
        }

        if (kind === 'reconnect') {
          const tok = String(payload.playerToken ?? '');
          if (m.guest && m.guest.token === tok) {
            m.guest.connected = true;
            m.guest.disconnectedAt = null;
            const snap = this.buildHostSnapshot(Date.now());
            saveHostRecovery(m);
            const guestIdentity: RoomIdentity = {
              roomCode: m.roomCode,
              seat: 'guest',
              playerToken: m.guest.token,
              playerName: m.guest.name,
              color: m.guest.color,
            };
            void channel.send({
              type: 'broadcast',
              event: 'room_joined',
              payload: { targetClientId: fromClientId, room: snap, identity: guestIdentity },
            });
            this.events.onRoomState(snap);
          } else {
            void channel.send({
              type: 'broadcast',
              event: 'room_error',
              payload: {
                targetClientId: fromClientId,
                code: 'ROOM_NOT_FOUND' satisfies RoomErrorCode,
                message: 'Room session expired or does not match.',
              },
            });
          }
        }
      })
      .on('broadcast', { event: 'client_action' }, ({ payload }) => {
        if (!this.hostModel || !payload) return;
        this.applyAuthoritativeAction(
          String(payload.fromToken ?? ''),
          payload.action as GuestActionPayload
        );
      })
      .on('presence', { event: 'leave' }, ({ leftPresences }) => {
        const m = this.hostModel;
        if (!m || !m.guest) return;
        const guestLeft = leftPresences.some(
          (p) => (p as { role?: string }).role === 'guest'
        );
        if (guestLeft && m.guest.connected) {
          m.guest.connected = false;
          m.guest.disconnectedAt = Date.now();
          this.emitHostState();
        }
      })
      .subscribe((status) => {
        if (this.channel !== channel) return;
        if (status === 'SUBSCRIBED') {
          this.events.onConnectionChange('connected');
          void channel.track({ role: 'host', name: this.hostModel?.host.name });
          if (this.hostModel && this.identity) {
            const snap = this.buildHostSnapshot(Date.now());
            saveHostRecovery(this.hostModel);
            saveStoredRoomSession({
              roomId: this.identity.roomCode,
              playerToken: this.identity.playerToken,
              playerName: this.identity.playerName,
              seatColor: this.identity.color,
            });
            this.events.onRoomJoined(snap, this.identity);
            // Also broadcast state in case guest was waiting during a host refresh
            void channel.send({
              type: 'broadcast',
              event: 'room_state',
              payload: { room: snap },
            });
          }
          this.startHostTick();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          this.events.onConnectionChange('reconnecting');
        }
      });
  }

  private startHostTick(): void {
    if (this.hostTickTimer !== null) window.clearInterval(this.hostTickTimer);
    this.hostTickTimer = window.setInterval(() => {
      const m = this.hostModel;
      if (!m || m.status !== 'playing') return;
      const now = Date.now();
      let changed = false;

      // Clock timeout enforcement
      if (m.timeControl.initialSeconds > 0 && m.turnStartedAt !== null) {
        const snap = this.buildHostSnapshot(now);
        const turn = m.engine.getState().turn;
        if (turn === 'w' && snap.clocks.whiteTimeMs === 0) {
          m.whiteTimeMs = 0;
          m.engine.flagTimeout('w');
          m.status = 'finished';
          m.turnStartedAt = null;
          changed = true;
        } else if (turn === 'b' && snap.clocks.blackTimeMs === 0) {
          m.blackTimeMs = 0;
          m.engine.flagTimeout('b');
          m.status = 'finished';
          m.turnStartedAt = null;
          changed = true;
        }
      }

      // 30s guest disconnect grace auto-forfeit
      if (
        m.status === 'playing' &&
        m.guest &&
        !m.guest.connected &&
        m.guest.disconnectedAt !== null &&
        now - m.guest.disconnectedAt >= DISCONNECT_GRACE_MS
      ) {
        this.commitHostClocks(now);
        m.engine.resign(m.guest.color);
        m.status = 'finished';
        m.turnStartedAt = null;
        changed = true;
      }

      if (changed) {
        this.emitHostState();
      }
    }, 1000);
  }

  private dispatchAction(action: GuestActionPayload): void {
    if (this.hostModel && this.identity) {
      this.applyAuthoritativeAction(this.identity.playerToken, action);
    } else if (this.identity && this.channel) {
      void this.channel.send({
        type: 'broadcast',
        event: 'client_action',
        payload: { fromToken: this.identity.playerToken, action },
      });
    }
  }

  private applyAuthoritativeAction(fromToken: string, action: GuestActionPayload): void {
    const m = this.hostModel;
    if (!m) return;

    const seat: HostSeat | null =
      m.host.token === fromToken
        ? m.host
        : m.guest && m.guest.token === fromToken
          ? m.guest
          : null;
    if (!seat) return;

    const now = Date.now();

    switch (action.type) {
      case 'set_ready': {
        if (m.status !== 'lobby') return;
        seat.ready = action.ready;
        this.emitHostState();
        break;
      }
      case 'make_move': {
        if (m.status !== 'playing') return;
        const stateBefore = m.engine.getState();
        if (stateBefore.history.length !== action.expectedPly) return;
        if (stateBefore.turn !== seat.color) return;

        const isUnlimited = m.timeControl.initialSeconds === 0;
        if (!isUnlimited && m.turnStartedAt !== null) {
          this.commitHostClocks(now);
          const remaining = seat.color === 'w' ? m.whiteTimeMs : m.blackTimeMs;
          if (remaining === 0) {
            m.engine.flagTimeout(seat.color);
            m.status = 'finished';
            m.turnStartedAt = null;
            this.emitHostState();
            return;
          }
        }

        const move = m.engine.makeMove({
          from: action.from,
          to: action.to,
          promotion: action.promotion,
        });
        if (!move) return;

        if (!isUnlimited) {
          const incMs = m.timeControl.incrementSeconds * 1000;
          if (seat.color === 'w') m.whiteTimeMs += incMs;
          else m.blackTimeMs += incMs;
        }

        m.drawOfferFrom = null;
        const stateAfter = m.engine.getState();
        if (stateAfter.isGameOver) {
          m.status = 'finished';
          m.turnStartedAt = null;
        } else if (!isUnlimited) {
          m.turnStartedAt = now;
        }
        this.emitHostState(move);
        break;
      }
      case 'cast_skill': {
        if (m.status !== 'playing' || m.variant !== 'gambit') return;
        const stateBefore = m.engine.getState();
        if (stateBefore.history.length !== action.expectedPly) return;
        if (stateBefore.turn !== seat.color) return;

        const isUnlimited = m.timeControl.initialSeconds === 0;
        if (!isUnlimited && m.turnStartedAt !== null) {
          const snapNow = this.buildHostSnapshot(now);
          const remaining =
            seat.color === 'w' ? snapNow.clocks.whiteTimeMs : snapNow.clocks.blackTimeMs;
          if (remaining === 0) {
            this.commitHostClocks(now);
            m.engine.flagTimeout(seat.color);
            m.status = 'finished';
            m.turnStartedAt = null;
            this.emitHostState();
            return;
          }
        }

        const cast = m.engine.castSkill(
          action.skillId,
          action.sourceSquare,
          action.targetSquare
        );
        if (!cast) return;

        if (cast.actionType === 'turn') {
          if (!isUnlimited && m.turnStartedAt !== null) {
            this.commitHostClocks(now);
            const incMs = m.timeControl.incrementSeconds * 1000;
            if (seat.color === 'w') m.whiteTimeMs += incMs;
            else m.blackTimeMs += incMs;
          }
          m.drawOfferFrom = null;
          const stateAfter = m.engine.getState();
          if (stateAfter.isGameOver) {
            m.status = 'finished';
            m.turnStartedAt = null;
          } else if (!isUnlimited) {
            m.turnStartedAt = now;
          }
        }
        this.emitHostState(undefined, cast);
        break;
      }
      case 'offer_draw': {
        if (m.status !== 'playing') return;
        m.drawOfferFrom = seat.color;
        this.emitHostState();
        break;
      }
      case 'respond_draw': {
        if (m.status !== 'playing' || !m.drawOfferFrom || seat.color === m.drawOfferFrom) return;
        m.drawOfferFrom = null;
        if (action.accept) {
          this.commitHostClocks(now);
          m.engine.agreeDraw();
          m.status = 'finished';
          m.turnStartedAt = null;
        }
        this.emitHostState();
        break;
      }
      case 'resign': {
        if (m.status !== 'playing') return;
        this.commitHostClocks(now);
        m.engine.resign(seat.color);
        m.status = 'finished';
        m.turnStartedAt = null;
        m.drawOfferFrom = null;
        this.emitHostState();
        break;
      }
      case 'request_rematch': {
        if (m.status !== 'finished' || !m.guest || !m.guest.connected || !m.host.connected) return;
        if (seat.role === 'host') m.rematchVotes.host = true;
        else m.rematchVotes.guest = true;

        if (m.rematchVotes.host && m.rematchVotes.guest) {
          m.host.color = oppositeColor(m.host.color);
          m.guest.color = oppositeColor(m.host.color);
          m.engine.reset(STANDARD_START_FEN, m.variant);
          const initialMs = m.timeControl.initialSeconds * 1000;
          m.whiteTimeMs = initialMs;
          m.blackTimeMs = initialMs;
          m.turnStartedAt = m.timeControl.initialSeconds > 0 ? now : null;
          m.drawOfferFrom = null;
          m.rematchVotes = { host: false, guest: false };
          m.status = 'playing';
          m.matchCount += 1;
        }
        this.emitHostState();
        break;
      }
      case 'leave_room': {
        if (seat.role === 'guest') {
          if (m.status === 'playing') {
            this.commitHostClocks(now);
            m.engine.resign(seat.color);
            m.status = 'finished';
            m.turnStartedAt = null;
            seat.connected = false;
            seat.disconnectedAt = now;
          } else if (m.status === 'lobby') {
            m.guest = null;
          } else {
            seat.connected = false;
            seat.disconnectedAt = now;
          }
          this.emitHostState();
        }
        break;
      }
    }
  }

  // ============================================================
  // Guest Realtime Channel Subscription
  // ============================================================

  private subscribeAsGuest(
    roomCode: string,
    hello: { kind: 'join'; displayName: string } | { kind: 'reconnect'; playerToken: string }
  ): void {
    this.events.onConnectionChange('connecting');
    let settled = false;

    const channel = this.supabase.channel(`crownfall:room:${roomCode}`, {
      config: {
        broadcast: { self: false, ack: false },
        presence: { key: this.clientId },
      },
    });
    this.channel = channel;

    const clearJoinTimers = () => {
      if (this.joinTimeoutTimer !== null) {
        window.clearTimeout(this.joinTimeoutTimer);
        this.joinTimeoutTimer = null;
      }
      if (this.joinRetryTimer !== null) {
        window.clearTimeout(this.joinRetryTimer);
        this.joinRetryTimer = null;
      }
    };

    const sendHello = () => {
      void channel.send({
        type: 'broadcast',
        event: 'client_hello',
        payload: { fromClientId: this.clientId, ...hello },
      });
    };

    channel
      .on('broadcast', { event: 'room_joined' }, ({ payload }) => {
        if (!payload || payload.targetClientId !== this.clientId) return;
        settled = true;
        clearJoinTimers();
        const room = payload.room as RoomSnapshot;
        const identity = payload.identity as RoomIdentity;
        this.identity = identity;
        this.lastRoomSnapshot = room;
        this.serverOffsetMs = room.clocks.serverNow - Date.now();
        saveStoredRoomSession({
          roomId: identity.roomCode,
          playerToken: identity.playerToken,
          playerName: identity.playerName,
          seatColor: identity.color,
        });
        void channel.track({ role: 'guest', name: identity.playerName });
        this.events.onConnectionChange('connected');
        this.events.onRoomJoined(room, identity);
      })
      .on('broadcast', { event: 'room_state' }, ({ payload }) => {
        if (!this.identity || !payload?.room) return;
        const room = payload.room as RoomSnapshot;
        this.lastRoomSnapshot = room;
        this.serverOffsetMs = room.clocks.serverNow - Date.now();
        if (room.guest) {
          this.identity = { ...this.identity, color: room.guest.color };
          saveStoredRoomSession({
            roomId: this.identity.roomCode,
            playerToken: this.identity.playerToken,
            playerName: this.identity.playerName,
            seatColor: room.guest.color,
          });
        }
        this.events.onRoomState(room);
      })
      .on('broadcast', { event: 'move_applied' }, ({ payload }) => {
        if (!this.identity || !payload?.room || !payload?.move) return;
        const room = payload.room as RoomSnapshot;
        const move = payload.move as ChessMoveRecord;
        this.lastRoomSnapshot = room;
        this.serverOffsetMs = room.clocks.serverNow - Date.now();
        this.events.onMoveApplied(room, move);
      })
      .on('broadcast', { event: 'skill_cast' }, ({ payload }) => {
        if (!this.identity || !payload?.room || !payload?.cast) return;
        const room = payload.room as RoomSnapshot;
        const cast = payload.cast as SkillCastRecord;
        this.lastRoomSnapshot = room;
        this.serverOffsetMs = room.clocks.serverNow - Date.now();
        this.events.onSkillCast(room, cast);
      })
      .on('broadcast', { event: 'room_error' }, ({ payload }) => {
        if (!payload) return;
        if (payload.targetClientId && payload.targetClientId !== this.clientId) return;
        settled = true;
        clearJoinTimers();
        const code = payload.code as RoomErrorCode;
        const message = String(payload.message ?? 'Room error.');
        if (code === 'ROOM_NOT_FOUND' || code === 'ROOM_FULL' || code === 'EXPIRED') {
          saveStoredRoomSession(null);
          this.teardownChannel();
          this.events.onConnectionChange('disconnected');
        }
        this.events.onRoomError(code, message);
      })
      .on('broadcast', { event: 'room_closed' }, ({ payload }) => {
        settled = true;
        clearJoinTimers();
        saveStoredRoomSession(null);
        this.identity = null;
        this.lastRoomSnapshot = null;
        this.teardownChannel();
        this.events.onConnectionChange('disconnected');
        this.events.onRoomClosed(String(payload?.reason ?? 'The host closed the room.'));
      })
      .on('presence', { event: 'leave' }, ({ leftPresences }) => {
        if (!this.lastRoomSnapshot || !this.identity) return;
        const hostLeft = leftPresences.some((p) => (p as { role?: string }).role === 'host');
        if (hostLeft) {
          const updated: RoomSnapshot = {
            ...this.lastRoomSnapshot,
            host: {
              ...this.lastRoomSnapshot.host,
              connected: false,
              disconnectedAt: Date.now(),
            },
          };
          this.lastRoomSnapshot = updated;
          this.events.onRoomState(updated);
        }
      })
      .subscribe((status) => {
        if (this.channel !== channel) return;
        if (status === 'SUBSCRIBED') {
          sendHello();
          this.joinRetryTimer = window.setTimeout(() => {
            if (!settled) sendHello();
          }, 1200);
          this.joinTimeoutTimer = window.setTimeout(() => {
            if (!settled) {
              saveStoredRoomSession(null);
              this.teardownChannel();
              this.events.onConnectionChange('disconnected');
              this.events.onRoomError(
                'ROOM_NOT_FOUND',
                'Room not found. Check the 6-character code or ask the host for a new link.'
              );
            }
          }, 4000);
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          if (!settled) {
            clearJoinTimers();
            this.teardownChannel();
            this.events.onConnectionChange('disconnected');
            this.events.onRoomError(
              'INVALID_ACTION',
              'Unable to connect to Realtime service. Please try again.'
            );
          } else {
            this.events.onConnectionChange('reconnecting');
          }
        }
      });
  }

  private teardownChannel(): void {
    if (this.joinTimeoutTimer !== null) {
      window.clearTimeout(this.joinTimeoutTimer);
      this.joinTimeoutTimer = null;
    }
    if (this.joinRetryTimer !== null) {
      window.clearTimeout(this.joinRetryTimer);
      this.joinRetryTimer = null;
    }
    if (this.hostTickTimer !== null) {
      window.clearInterval(this.hostTickTimer);
      this.hostTickTimer = null;
    }
    if (this.channel) {
      const old = this.channel;
      this.channel = null;
      void this.supabase.removeChannel(old);
    }
  }
}
