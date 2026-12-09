import type {
  ChessMoveRecord,
  GameEndReason,
  GameOutcome,
  MaterialSummary,
  PieceColor,
  PlayerColorChoice,
  PromotionPiece,
  RuleVariant,
  SkillCastRecord,
  SkillGameState,
  SkillId,
  TimeControl,
} from '../types.ts';

export type RoomSeatRole = 'host' | 'guest';
export type RoomStatus = 'lobby' | 'playing' | 'finished';

export interface RoomSeatSnapshot {
  role: RoomSeatRole;
  name: string;
  color: PieceColor;
  ready: boolean;
  connected: boolean;
  disconnectedAt: number | null;
}

export interface RoomClockSnapshot {
  whiteTimeMs: number;
  blackTimeMs: number;
  turnStartedAt: number | null;
  serverNow: number;
}

export interface RoomSnapshot {
  roomCode: string;
  status: RoomStatus;
  variant: RuleVariant;
  timeControl: TimeControl;
  host: RoomSeatSnapshot;
  guest: RoomSeatSnapshot | null;
  fen: string;
  initialFen: string;
  turn: PieceColor;
  inCheck: boolean;
  checkedKingSquare: string | null;
  isGameOver: boolean;
  outcome: GameOutcome;
  endReason: GameEndReason;
  history: ChessMoveRecord[];
  lastMove: { from: string; to: string } | null;
  material: MaterialSummary;
  stats: {
    totalMoves: number;
    capturesWhite: number;
    capturesBlack: number;
    checksWhite: number;
    checksBlack: number;
  };
  skills: SkillGameState;
  clocks: RoomClockSnapshot;
  drawOfferFrom: PieceColor | null;
  rematchVotes: { host: boolean; guest: boolean };
  disconnectGraceMs: number;
  matchCount: number;
}

export interface RoomIdentity {
  roomCode: string;
  seat: RoomSeatRole;
  playerToken: string;
  playerName: string;
  color: PieceColor;
}

export type RoomErrorCode =
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'ILLEGAL_MOVE'
  | 'NOT_YOUR_TURN'
  | 'INVALID_ACTION'
  | 'EXPIRED';

export type ClientToServerMessage =
  | {
      type: 'create_room';
      displayName: string;
      timeControlId: string;
      hostColorChoice: PlayerColorChoice;
      variant?: RuleVariant;
    }
  | {
      type: 'join_room';
      roomCode: string;
      displayName: string;
    }
  | {
      type: 'reconnect_room';
      roomCode: string;
      playerToken: string;
    }
  | { type: 'set_ready'; ready: boolean }
  | { type: 'swap_colors' }
  | { type: 'set_variant'; variant: RuleVariant }
  | { type: 'start_match' }
  | {
      type: 'make_move';
      from: string;
      to: string;
      promotion?: PromotionPiece;
      expectedPly: number;
    }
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
  | { type: 'leave_room' }
  | { type: 'ping'; clientNow: number };

export type ServerToClientMessage =
  | {
      type: 'room_joined';
      room: RoomSnapshot;
      identity: RoomIdentity;
    }
  | {
      type: 'room_state';
      room: RoomSnapshot;
    }
  | {
      type: 'move_applied';
      room: RoomSnapshot;
      move: ChessMoveRecord;
    }
  | {
      type: 'skill_cast';
      room: RoomSnapshot;
      cast: SkillCastRecord;
    }
  | {
      type: 'room_error';
      code: RoomErrorCode;
      message: string;
    }
  | {
      type: 'room_closed';
      reason: string;
    }
  | {
      type: 'pong';
      serverNow: number;
      clientNow: number;
    };

export const ROOM_SESSION_STORAGE_KEY = 'crownfall-chess-room-session-v1';

export interface StoredRoomSession {
  roomId: string;
  playerToken: string;
  playerName: string;
  seatColor: PieceColor;
}
