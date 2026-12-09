export type PieceColor = 'w' | 'b';
export type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
export type PromotionPiece = 'q' | 'r' | 'b' | 'n';

export type ThemeId = 'obsidian' | 'nordic' | 'walnut' | 'cyber';
export type QualityPreset = 'low' | 'medium' | 'high' | 'ultra';
export type CameraMode = '3d' | 'topdown';
export type GameMode = 'ai' | 'local' | 'online';
export type RuleVariant = 'classic' | 'gambit';
export type DifficultyId = 'casual' | 'club' | 'master' | 'grandmaster';
export type PlayerColorChoice = 'w' | 'b' | 'random';

export type SkillId =
  | 'iron-phalanx'
  | 'phantom-blink'
  | 'phase-beam'
  | 'siege-swap'
  | 'royal-nova'
  | 'sovereign-aegis';

export type SkillActionType = 'free' | 'turn';
export type PieceStatusKind = 'shielded' | 'frozen' | 'aegis' | 'disarmed';

export interface PieceStatusEffect {
  square: string;
  kind: PieceStatusKind;
  owner: PieceColor;
  remainingPlies: number;
}

export interface SkillPlayerState {
  energy: number;
  maxEnergy: number;
  cooldowns: Record<SkillId, number>;
  skillCastThisTurn: boolean;
}

export interface SkillGameState {
  variant: RuleVariant;
  w: SkillPlayerState;
  b: SkillPlayerState;
  statuses: PieceStatusEffect[];
}

export interface SkillCastRecord {
  ply: number;
  skillId: SkillId;
  caster: PieceColor;
  sourceSquare: string;
  targetSquare: string;
  actionType: SkillActionType;
  energyLeft: number;
  affectedSquares: string[];
  frozenSquare?: string;
  notation: string;
  fenAfter: string;
}

export interface TimeControl {
  id: string;
  label: string;
  category: 'Bullet' | 'Blitz' | 'Rapid' | 'Unlimited';
  initialSeconds: number; // 0 means unlimited
  incrementSeconds: number;
}

export const TIME_CONTROLS: TimeControl[] = [
  { id: 'bullet-1-0', label: '1+0', category: 'Bullet', initialSeconds: 60, incrementSeconds: 0 },
  { id: 'blitz-3-2', label: '3+2', category: 'Blitz', initialSeconds: 180, incrementSeconds: 2 },
  { id: 'blitz-5-0', label: '5+0', category: 'Blitz', initialSeconds: 300, incrementSeconds: 0 },
  { id: 'rapid-10-0', label: '10+0', category: 'Rapid', initialSeconds: 600, incrementSeconds: 0 },
  { id: 'rapid-15-10', label: '15+10', category: 'Rapid', initialSeconds: 900, incrementSeconds: 10 },
  { id: 'unlimited', label: 'Unlimited', category: 'Unlimited', initialSeconds: 0, incrementSeconds: 0 },
];

export interface UserSettings {
  theme: ThemeId;
  quality: QualityPreset;
  effectsIntensity: number; // 0 to 100
  cameraMode: CameraMode;
  autoFlipLocal: boolean;
  masterVolume: number; // 0 to 100
  sfxVolume: number; // 0 to 100
  muted: boolean;
  reduceMotion: boolean;
}

export const DEFAULT_SETTINGS: UserSettings = {
  theme: 'obsidian',
  quality: 'medium',
  effectsIntensity: 85,
  cameraMode: '3d',
  autoFlipLocal: true,
  masterVolume: 75,
  sfxVolume: 85,
  muted: false,
  reduceMotion: false,
};

export interface BoardPiece {
  square: string;
  type: PieceType;
  color: PieceColor;
}

export type SpecialMoveKind =
  | 'normal'
  | 'capture'
  | 'castle-kingside'
  | 'castle-queenside'
  | 'en-passant'
  | 'promotion'
  | 'shield-bounce'
  | 'skill';

export interface ChessMoveRecord {
  ply: number;
  from: string;
  to: string;
  san: string;
  piece: PieceType;
  color: PieceColor;
  captured?: PieceType;
  capturedSquare?: string;
  promotion?: PromotionPiece;
  kind: SpecialMoveKind;
  rookMove?: { from: string; to: string };
  isCheck: boolean;
  isCheckmate: boolean;
  fenAfter: string;
}

export interface MaterialSummary {
  capturedByWhite: PieceType[];
  capturedByBlack: PieceType[];
  whiteScore: number;
  blackScore: number;
  advantageWhite: number; // positive = white ahead, negative = black ahead
}

export type GameOutcome = 'white' | 'black' | 'draw' | null;
export type GameEndReason =
  | 'checkmate'
  | 'stalemate'
  | 'threefold-repetition'
  | 'fifty-move-rule'
  | 'insufficient-material'
  | 'timeout'
  | 'resignation'
  | 'draw-agreement'
  | null;

export interface ChessGameState {
  fen: string;
  initialFen: string;
  turn: PieceColor;
  pieces: BoardPiece[];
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
}

export interface MatchConfig {
  mode: GameMode;
  variant: RuleVariant;
  difficulty: DifficultyId;
  playerColor: PieceColor;
  timeControl: TimeControl;
  initialFen?: string;
  autoFlipLocal: boolean;
}
