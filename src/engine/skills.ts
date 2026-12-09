import type {
  PieceColor,
  PieceStatusEffect,
  PieceType,
  RuleVariant,
  SkillActionType,
  SkillGameState,
  SkillId,
  SkillPlayerState,
} from '../types.ts';

export interface SkillDefinition {
  id: SkillId;
  name: string;
  pieceType: PieceType;
  cost: number;
  cooldown: number;
  actionType: SkillActionType;
  accentColor: number;
  accentHex: string;
  shortDesc: string;
}

export const INITIAL_CROWN_ENERGY = 2;
export const MAX_CROWN_ENERGY = 10;

export const SKILL_CATALOG: Record<SkillId, SkillDefinition> = {
  'iron-phalanx': {
    id: 'iron-phalanx',
    name: 'Iron Phalanx',
    pieceType: 'p',
    cost: 2,
    cooldown: 3,
    actionType: 'free',
    accentColor: 0x38bdf8,
    accentHex: '#38BDF8',
    shortDesc: 'Grants a friendly Pawn a 1-turn Shield that absorbs one capture and bounces the attacker back.',
  },
  'phantom-blink': {
    id: 'phantom-blink',
    name: 'Phantom Blink',
    pieceType: 'n',
    cost: 3,
    cooldown: 3,
    actionType: 'turn',
    accentColor: 0xa78bfa,
    accentHex: '#A78BFA',
    shortDesc: 'Extended warp leap that lands with a lightning shockwave, freezing one adjacent enemy piece for 1 turn.',
  },
  'phase-beam': {
    id: 'phase-beam',
    name: 'Phase Beam',
    pieceType: 'b',
    cost: 3,
    cooldown: 3,
    actionType: 'turn',
    accentColor: 0x22d3ee,
    accentHex: '#22D3EE',
    shortDesc: 'Phase through one friendly piece along a diagonal, or fire a radiant beam to freeze an enemy in sight.',
  },
  'siege-swap': {
    id: 'siege-swap',
    name: 'Siege Swap',
    pieceType: 'r',
    cost: 3,
    cooldown: 4,
    actionType: 'turn',
    accentColor: 0xf59e0b,
    accentHex: '#F59E0B',
    shortDesc: 'Swap positions with any friendly non-King piece on the same rank or file.',
  },
  'royal-nova': {
    id: 'royal-nova',
    name: 'Royal Nova',
    pieceType: 'q',
    cost: 5,
    cooldown: 5,
    actionType: 'free',
    accentColor: 0xf472b6,
    accentHex: '#F472B6',
    shortDesc: 'Emits a radial shockwave stripping adjacent enemy Shields and disarming adjacent enemy Pawns for 1 turn.',
  },
  'sovereign-aegis': {
    id: 'sovereign-aegis',
    name: 'Sovereign Aegis',
    pieceType: 'k',
    cost: 4,
    cooldown: 5,
    actionType: 'free',
    accentColor: 0xf2c974,
    accentHex: '#F2C974',
    shortDesc: 'Projects a 1-turn golden barrier around your King blocking distant sliding checks from Queen, Rook, or Bishop.',
  },
};

export const PIECE_TO_SKILL: Record<PieceType, SkillId> = {
  p: 'iron-phalanx',
  n: 'phantom-blink',
  b: 'phase-beam',
  r: 'siege-swap',
  q: 'royal-nova',
  k: 'sovereign-aegis',
};

export function getSkillForPiece(pieceType: PieceType): SkillDefinition {
  return SKILL_CATALOG[PIECE_TO_SKILL[pieceType]];
}

function emptyCooldowns(): Record<SkillId, number> {
  return {
    'iron-phalanx': 0,
    'phantom-blink': 0,
    'phase-beam': 0,
    'siege-swap': 0,
    'royal-nova': 0,
    'sovereign-aegis': 0,
  };
}

export function createInitialPlayerSkillState(): SkillPlayerState {
  return {
    energy: INITIAL_CROWN_ENERGY,
    maxEnergy: MAX_CROWN_ENERGY,
    cooldowns: emptyCooldowns(),
    skillCastThisTurn: false,
  };
}

export function createInitialSkillState(variant: RuleVariant = 'classic'): SkillGameState {
  return {
    variant,
    w: createInitialPlayerSkillState(),
    b: createInitialPlayerSkillState(),
    statuses: [],
  };
}

export function cloneSkillState(state: SkillGameState): SkillGameState {
  return {
    variant: state.variant,
    w: {
      ...state.w,
      cooldowns: { ...state.w.cooldowns },
    },
    b: {
      ...state.b,
      cooldowns: { ...state.b.cooldowns },
    },
    statuses: state.statuses.map((s) => ({ ...s })),
  };
}

// ============================================================
// Board Coordinate & King-Safety Helpers (Aegis-Aware)
// ============================================================

export interface GridCell {
  type: PieceType;
  color: PieceColor;
}

export function squareToCoords(square: string): { file: number; rank: number } {
  return {
    file: square.charCodeAt(0) - 97, // a=0..h=7
    rank: parseInt(square[1], 10) - 1, // 1=0..8=7
  };
}

export function coordsToSquare(file: number, rank: number): string | null {
  if (file < 0 || file > 7 || rank < 0 || rank > 7) return null;
  return `${String.fromCharCode(97 + file)}${rank + 1}`;
}

export function parseFenToGrid(fen: string): (GridCell | null)[][] {
  // grid[rank 0..7][file 0..7], rank 0 = chess rank 1
  const grid: (GridCell | null)[][] = Array.from({ length: 8 }, () =>
    Array.from({ length: 8 }, () => null)
  );
  const boardPart = fen.split(' ')[0];
  const rows = boardPart.split('/');
  for (let i = 0; i < 8; i++) {
    const rank = 7 - i;
    let file = 0;
    for (const ch of rows[i]) {
      const n = parseInt(ch, 10);
      if (!Number.isNaN(n)) {
        file += n;
      } else {
        const isUpper = ch === ch.toUpperCase();
        grid[rank][file] = {
          type: ch.toLowerCase() as PieceType,
          color: isUpper ? 'w' : 'b',
        };
        file += 1;
      }
    }
  }
  return grid;
}

export function encodeGridToFen(
  grid: (GridCell | null)[][],
  baseFen: string,
  options?: { flipTurn?: boolean; clearEnPassant?: boolean; resetHalfmove?: boolean }
): string {
  const parts = baseFen.split(' ');
  const turn = (parts[1] as PieceColor) || 'w';
  let castling = parts[2] || '-';
  let ep = parts[3] || '-';
  let halfmove = parseInt(parts[4] || '0', 10) || 0;
  let fullmove = parseInt(parts[5] || '1', 10) || 1;

  // Automatically strip castling rights if King or corner Rook left its home square
  const check = (f: number, r: number, color: PieceColor, type: PieceType) =>
    grid[r][f]?.color === color && grid[r][f]?.type === type;
  if (!check(4, 0, 'w', 'k')) castling = castling.replace(/[KQ]/g, '');
  if (!check(7, 0, 'w', 'r')) castling = castling.replace('K', '');
  if (!check(0, 0, 'w', 'r')) castling = castling.replace('Q', '');
  if (!check(4, 7, 'b', 'k')) castling = castling.replace(/[kq]/g, '');
  if (!check(7, 7, 'b', 'r')) castling = castling.replace('k', '');
  if (!check(0, 7, 'b', 'r')) castling = castling.replace('q', '');
  if (!castling) castling = '-';

  const rankStrings: string[] = [];
  for (let rank = 7; rank >= 0; rank--) {
    let row = '';
    let empty = 0;
    for (let file = 0; file < 8; file++) {
      const cell = grid[rank][file];
      if (!cell) {
        empty += 1;
      } else {
        if (empty > 0) {
          row += String(empty);
          empty = 0;
        }
        row += cell.color === 'w' ? cell.type.toUpperCase() : cell.type;
      }
    }
    if (empty > 0) row += String(empty);
    rankStrings.push(row);
  }

  let nextTurn = turn;
  if (options?.flipTurn) {
    nextTurn = turn === 'w' ? 'b' : 'w';
    if (turn === 'b') fullmove += 1;
    halfmove = options.resetHalfmove ? 0 : halfmove + 1;
  }
  if (options?.clearEnPassant) {
    ep = '-';
  }

  return `${rankStrings.join('/')} ${nextTurn} ${castling} ${ep} ${halfmove} ${fullmove}`;
}

/**
 * Checks whether `kingColor`'s King is attacked on `grid`.
 * When `hasAegis` is true (Sovereign Aegis active on the King), distant sliding
 * checks (Queen/Rook/Bishop at Chebyshev distance >= 2) are blocked!
 * Adjacent threats (distance 1) and Knight checks always penetrate the barrier.
 */
export function isKingInCheckOnGrid(
  grid: (GridCell | null)[][],
  kingColor: PieceColor,
  hasAegis: boolean,
  statuses?: PieceStatusEffect[]
): boolean {
  let kf = -1;
  let kr = -1;
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const cell = grid[r][f];
      if (cell && cell.color === kingColor && cell.type === 'k') {
        kf = f;
        kr = r;
        break;
      }
    }
  }
  if (kf === -1) return false;

  const enemy: PieceColor = kingColor === 'w' ? 'b' : 'w';
  const isDisarmed = (sq: string) =>
    Boolean(statuses?.some((s) => s.square === sq && s.kind === 'disarmed'));

  // 1. Enemy Pawn attacks (distance 1 diagonal)
  const pawnRank = kingColor === 'w' ? kr + 1 : kr - 1;
  if (pawnRank >= 0 && pawnRank < 8) {
    for (const df of [-1, 1]) {
      const pf = kf + df;
      if (pf >= 0 && pf < 8) {
        const cell = grid[pawnRank][pf];
        if (cell && cell.color === enemy && cell.type === 'p') {
          const sq = coordsToSquare(pf, pawnRank)!;
          if (!isDisarmed(sq)) return true;
        }
      }
    }
  }

  // 2. Enemy Knight attacks (always bypass Sovereign Aegis)
  const knightOffsets = [
    [1, 2],
    [2, 1],
    [-1, 2],
    [-2, 1],
    [1, -2],
    [2, -1],
    [-1, -2],
    [-2, -1],
  ];
  for (const [df, dr] of knightOffsets) {
    const nf = kf + df;
    const nr = kr + dr;
    if (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
      const cell = grid[nr][nf];
      if (cell && cell.color === enemy && cell.type === 'n') return true;
    }
  }

  // 3. Adjacent Enemy King
  for (let dr = -1; dr <= 1; dr++) {
    for (let df = -1; df <= 1; df++) {
      if (df === 0 && dr === 0) continue;
      const nf = kf + df;
      const nr = kr + dr;
      if (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
        const cell = grid[nr][nf];
        if (cell && cell.color === enemy && cell.type === 'k') return true;
      }
    }
  }

  // 4. Sliding Rays (Rook/Queen orthogonal, Bishop/Queen diagonal)
  const rays: Array<{ df: number; dr: number; sliders: PieceType[] }> = [
    { df: 1, dr: 0, sliders: ['r', 'q'] },
    { df: -1, dr: 0, sliders: ['r', 'q'] },
    { df: 0, dr: 1, sliders: ['r', 'q'] },
    { df: 0, dr: -1, sliders: ['r', 'q'] },
    { df: 1, dr: 1, sliders: ['b', 'q'] },
    { df: -1, dr: 1, sliders: ['b', 'q'] },
    { df: 1, dr: -1, sliders: ['b', 'q'] },
    { df: -1, dr: -1, sliders: ['b', 'q'] },
  ];

  for (const ray of rays) {
    for (let dist = 1; dist < 8; dist++) {
      const nf = kf + ray.df * dist;
      const nr = kr + ray.dr * dist;
      if (nf < 0 || nf > 7 || nr < 0 || nr > 7) break;
      const cell = grid[nr][nf];
      if (!cell) continue;
      if (cell.color === enemy && ray.sliders.includes(cell.type)) {
        // Sovereign Aegis blocks distant sliding checks (dist >= 2); close threats (dist === 1) penetrate!
        if (!hasAegis || dist === 1) {
          return true;
        }
      }
      break;
    }
  }

  return false;
}
