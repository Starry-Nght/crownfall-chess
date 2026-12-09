import type {
  ChessMoveRecord,
  PlayerColorChoice,
  PromotionPiece,
  RuleVariant,
  SkillCastRecord,
  SkillId,
} from '../types';
import {
  ROOM_SESSION_STORAGE_KEY,
  type ClientToServerMessage,
  type RoomErrorCode,
  type RoomIdentity,
  type RoomSnapshot,
  type ServerToClientMessage,
  type StoredRoomSession,
} from './roomProtocol';
import { SupabaseRoomClient } from './supabaseRoomClient';

export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export interface RoomClientEvents {
  onConnectionChange: (state: ConnectionState) => void;
  onRoomJoined: (room: RoomSnapshot, identity: RoomIdentity) => void;
  onRoomState: (room: RoomSnapshot) => void;
  onMoveApplied: (room: RoomSnapshot, move: ChessMoveRecord) => void;
  onSkillCast: (room: RoomSnapshot, cast: SkillCastRecord) => void;
  onRoomError: (code: RoomErrorCode, message: string) => void;
  onRoomClosed: (reason: string) => void;
}

export function resolveRoomWebSocketUrl(): string {
  const custom = import.meta.env?.VITE_ROOM_WS_URL as string | undefined;
  if (custom && custom.trim()) return custom.trim();
  if (typeof window === 'undefined') return 'ws://127.0.0.1:8787/ws';
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

export function loadStoredRoomSession(): StoredRoomSession | null {
  try {
    const raw = window.sessionStorage.getItem(ROOM_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredRoomSession>;
    if (parsed.roomId && parsed.playerToken && parsed.playerName && parsed.seatColor) {
      return parsed as StoredRoomSession;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveStoredRoomSession(session: StoredRoomSession | null): void {
  try {
    if (!session) {
      window.sessionStorage.removeItem(ROOM_SESSION_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(ROOM_SESSION_STORAGE_KEY, JSON.stringify(session));
    }
  } catch {
    // Ignore restricted storage contexts
  }
}

/**
 * Clean WebSocket Room Client with automatic reconnect, sessionStorage restore,
 * and server-clock offset estimation for latency-resilient synchronized timers.
 */
export class RoomClient {
  private readonly supabaseTransport: SupabaseRoomClient | null = null;
  private ws: WebSocket | null = null;
  private events: RoomClientEvents;
  private identity: RoomIdentity | null = null;
  private pendingInitialMsg: ClientToServerMessage | null = null;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private reconnectAttempts = 0;
  private intentionallyClosed = false;
  private serverOffsetMs = 0;

  constructor(events: RoomClientEvents) {
    this.events = events;
    const explicitWs = (import.meta.env?.VITE_ROOM_WS_URL as string | undefined)?.trim();
    const sbUrl = (import.meta.env?.VITE_SUPABASE_URL as string | undefined)?.trim();
    const sbKey = (
      (import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ||
      (import.meta.env?.VITE_SUPABASE_ANON_KEY as string | undefined)
    )?.trim();

    if (!explicitWs && sbUrl && sbKey) {
      this.supabaseTransport = new SupabaseRoomClient(sbUrl, sbKey, events);
    }
  }

  getServerNow(): number {
    if (this.supabaseTransport) return this.supabaseTransport.getServerNow();
    return Date.now() + this.serverOffsetMs;
  }

  getIdentity(): RoomIdentity | null {
    if (this.supabaseTransport) return this.supabaseTransport.getIdentity();
    return this.identity;
  }

  createRoom(
    displayName: string,
    timeControlId: string,
    hostColorChoice: PlayerColorChoice,
    variant: RuleVariant = 'classic'
  ): void {
    if (this.supabaseTransport) {
      this.supabaseTransport.createRoom(displayName, timeControlId, hostColorChoice, variant);
      return;
    }
    this.openWithMessage({
      type: 'create_room',
      displayName,
      timeControlId,
      hostColorChoice,
      variant,
    });
  }

  joinRoom(roomCode: string, displayName: string): void {
    if (this.supabaseTransport) {
      this.supabaseTransport.joinRoom(roomCode, displayName);
      return;
    }
    this.openWithMessage({
      type: 'join_room',
      roomCode,
      displayName,
    });
  }

  reconnectRoom(roomCode: string, playerToken: string): void {
    if (this.supabaseTransport) {
      this.supabaseTransport.reconnectRoom(roomCode, playerToken);
      return;
    }
    this.openWithMessage({
      type: 'reconnect_room',
      roomCode,
      playerToken,
    });
  }

  setReady(ready: boolean): void {
    if (this.supabaseTransport) {
      this.supabaseTransport.setReady(ready);
      return;
    }
    this.send({ type: 'set_ready', ready });
  }

  swapColors(): void {
    if (this.supabaseTransport) {
      this.supabaseTransport.swapColors();
      return;
    }
    this.send({ type: 'swap_colors' });
  }

  setVariant(variant: RuleVariant): void {
    if (this.supabaseTransport) {
      this.supabaseTransport.setVariant(variant);
      return;
    }
    this.send({ type: 'set_variant', variant });
  }

  startMatch(): void {
    if (this.supabaseTransport) {
      this.supabaseTransport.startMatch();
      return;
    }
    this.send({ type: 'start_match' });
  }

  makeMove(from: string, to: string, expectedPly: number, promotion?: PromotionPiece): void {
    if (this.supabaseTransport) {
      this.supabaseTransport.makeMove(from, to, expectedPly, promotion);
      return;
    }
    this.send({ type: 'make_move', from, to, promotion, expectedPly });
  }

  castSkill(
    skillId: SkillId,
    sourceSquare: string,
    targetSquare: string,
    expectedPly: number
  ): void {
    if (this.supabaseTransport) {
      this.supabaseTransport.castSkill(skillId, sourceSquare, targetSquare, expectedPly);
      return;
    }
    this.send({ type: 'cast_skill', skillId, sourceSquare, targetSquare, expectedPly });
  }

  offerDraw(): void {
    if (this.supabaseTransport) {
      this.supabaseTransport.offerDraw();
      return;
    }
    this.send({ type: 'offer_draw' });
  }

  respondDraw(accept: boolean): void {
    if (this.supabaseTransport) {
      this.supabaseTransport.respondDraw(accept);
      return;
    }
    this.send({ type: 'respond_draw', accept });
  }

  resign(): void {
    if (this.supabaseTransport) {
      this.supabaseTransport.resign();
      return;
    }
    this.send({ type: 'resign' });
  }

  requestRematch(): void {
    if (this.supabaseTransport) {
      this.supabaseTransport.requestRematch();
      return;
    }
    this.send({ type: 'request_rematch' });
  }

  leaveRoom(): void {
    if (this.supabaseTransport) {
      this.supabaseTransport.leaveRoom();
      return;
    }
    this.intentionallyClosed = true;
    saveStoredRoomSession(null);
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.send({ type: 'leave_room' });
    }
    this.cleanupSocket();
    this.identity = null;
    this.events.onConnectionChange('disconnected');
  }

  dispose(): void {
    if (this.supabaseTransport) {
      this.supabaseTransport.dispose();
      return;
    }
    this.intentionallyClosed = true;
    this.cleanupSocket();
  }

  private openWithMessage(initial: ClientToServerMessage): void {
    this.intentionallyClosed = false;
    this.reconnectAttempts = 0;
    this.pendingInitialMsg = initial;
    this.cleanupSocket();
    this.connectSocket(false);
  }

  private connectSocket(isReconnect: boolean): void {
    this.events.onConnectionChange(isReconnect ? 'reconnecting' : 'connecting');
    const url = resolveRoomWebSocketUrl();

    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      this.events.onConnectionChange('disconnected');
      this.events.onRoomError(
        'INVALID_ACTION',
        'Unable to reach the online room server. Verify the WebSocket server is running.'
      );
      return;
    }

    this.ws = socket;

    socket.onopen = () => {
      if (this.ws !== socket) return;
      this.reconnectAttempts = 0;
      this.events.onConnectionChange('connected');
      this.startPingLoop();

      if (isReconnect && this.identity) {
        this.send({
          type: 'reconnect_room',
          roomCode: this.identity.roomCode,
          playerToken: this.identity.playerToken,
        });
      } else if (this.pendingInitialMsg) {
        const msg = this.pendingInitialMsg;
        this.pendingInitialMsg = null;
        this.send(msg);
      }
    };

    socket.onmessage = (event) => {
      if (this.ws !== socket) return;
      let msg: ServerToClientMessage;
      try {
        msg = JSON.parse(String(event.data)) as ServerToClientMessage;
      } catch {
        return;
      }

      if (msg.type === 'pong') {
        const rtt = Date.now() - msg.clientNow;
        this.serverOffsetMs = msg.serverNow - (Date.now() - rtt / 2);
        return;
      }

      if (msg.type === 'room_joined') {
        this.identity = msg.identity;
        this.syncClockOffset(msg.room);
        saveStoredRoomSession({
          roomId: msg.identity.roomCode,
          playerToken: msg.identity.playerToken,
          playerName: msg.identity.playerName,
          seatColor: msg.identity.color,
        });
        this.events.onRoomJoined(msg.room, msg.identity);
        return;
      }

      if (msg.type === 'room_state') {
        this.syncClockOffset(msg.room);
        if (this.identity) {
          const seat = this.identity.seat === 'host' ? msg.room.host : msg.room.guest;
          if (seat) {
            this.identity = { ...this.identity, color: seat.color };
            saveStoredRoomSession({
              roomId: this.identity.roomCode,
              playerToken: this.identity.playerToken,
              playerName: this.identity.playerName,
              seatColor: seat.color,
            });
          }
        }
        this.events.onRoomState(msg.room);
        return;
      }

      if (msg.type === 'move_applied') {
        this.syncClockOffset(msg.room);
        this.events.onMoveApplied(msg.room, msg.move);
        return;
      }

      if (msg.type === 'skill_cast') {
        this.syncClockOffset(msg.room);
        this.events.onSkillCast(msg.room, msg.cast);
        return;
      }

      if (msg.type === 'room_error') {
        if (msg.code === 'ROOM_NOT_FOUND' || msg.code === 'EXPIRED') {
          saveStoredRoomSession(null);
        }
        this.events.onRoomError(msg.code, msg.message);
        return;
      }

      if (msg.type === 'room_closed') {
        this.intentionallyClosed = true;
        saveStoredRoomSession(null);
        this.identity = null;
        this.cleanupSocket();
        this.events.onConnectionChange('disconnected');
        this.events.onRoomClosed(msg.reason);
      }
    };

    socket.onerror = () => {
      // onclose handles retry or surfacing unreachable error
    };

    socket.onclose = () => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.stopPingLoop();

      if (this.intentionallyClosed) {
        this.events.onConnectionChange('disconnected');
        return;
      }

      // If we never joined a room yet, surface a clear connection error instead of spinning
      if (!this.identity) {
        this.events.onConnectionChange('disconnected');
        this.events.onRoomError(
          'INVALID_ACTION',
          'Could not connect to the room server. Start it with "npm run dev" or set VITE_ROOM_WS_URL.'
        );
        return;
      }

      if (this.reconnectAttempts < 8) {
        this.reconnectAttempts += 1;
        this.events.onConnectionChange('reconnecting');
        const delayMs = Math.min(4000, 400 * Math.pow(1.6, this.reconnectAttempts - 1));
        this.reconnectTimer = window.setTimeout(() => {
          this.connectSocket(true);
        }, delayMs);
      } else {
        this.events.onConnectionChange('disconnected');
        this.events.onRoomError(
          'EXPIRED',
          'Lost connection to the room server after multiple retries.'
        );
      }
    };
  }

  private syncClockOffset(room: RoomSnapshot): void {
    this.serverOffsetMs = room.clocks.serverNow - Date.now();
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.pingTimer = window.setInterval(() => {
      this.send({ type: 'ping', clientNow: Date.now() });
    }, 10_000);
  }

  private stopPingLoop(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private cleanupSocket(): void {
    this.stopPingLoop();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      old.onopen = null;
      old.onmessage = null;
      old.onerror = null;
      old.onclose = null;
      try {
        old.close();
      } catch {
        // Ignore close errors
      }
    }
  }

  private send(msg: ClientToServerMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }
}
