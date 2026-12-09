import type { PieceType } from '../types';

interface IconProps {
  size?: number;
}

const baseProps = (size: number) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'square' as const,
  strokeLinejoin: 'miter' as const,
  'aria-hidden': true as const,
});

export function UndoIcon({ size = 16 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M9 14L4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </svg>
  );
}

export function HintIcon({ size = 16 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

export function FlipIcon({ size = 16 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M7 4v16" />
      <path d="M4 7l3-3 3 3" />
      <path d="M17 20V4" />
      <path d="M14 17l3 3 3-3" />
    </svg>
  );
}

export function CameraIcon({ size = 16 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <rect x="3" y="6" width="18" height="12" rx="1" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export function SoundOnIcon({ size = 16 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M4 9v6h4l5 4V5L8 9H4z" />
      <path d="M16.5 8.5a5 5 0 0 1 0 7" />
      <path d="M19.5 6a8.5 8.5 0 0 1 0 12" />
    </svg>
  );
}

export function SoundOffIcon({ size = 16 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M4 9v6h4l5 4V5L8 9H4z" />
      <path d="M16 9l5 6" />
      <path d="M21 9l-5 6" />
    </svg>
  );
}

export function SettingsIcon({ size = 16 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <line x1="4" y1="7" x2="20" y2="7" />
      <circle cx="9" cy="7" r="2" fill="var(--bg-surface)" />
      <line x1="4" y1="17" x2="20" y2="17" />
      <circle cx="15" cy="17" r="2" fill="var(--bg-surface)" />
    </svg>
  );
}

export function CloseIcon({ size = 18 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M6 6l12 12" />
      <path d="M18 6L6 18" />
    </svg>
  );
}

export function HistoryIcon({ size = 16 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <line x1="8" y1="6" x2="20" y2="6" />
      <line x1="8" y1="12" x2="20" y2="12" />
      <line x1="8" y1="18" x2="20" y2="18" />
      <line x1="4" y1="6" x2="5" y2="6" />
      <line x1="4" y1="12" x2="5" y2="12" />
      <line x1="4" y1="18" x2="5" y2="18" />
    </svg>
  );
}

export function PauseIcon({ size = 15 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <rect x="6" y="5" width="4" height="14" />
      <rect x="14" y="5" width="4" height="14" />
    </svg>
  );
}

export function PlayIcon({ size = 15 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <polygon points="7,5 19,12 7,19" />
    </svg>
  );
}

export function FlagIcon({ size = 16 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M5 21V4h11l-2 4 2 4H5" />
    </svg>
  );
}

export function MaximizeIcon({ size = 16 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M4 9V4h5" />
      <path d="M20 9V4h-5" />
      <path d="M4 15v5h5" />
      <path d="M20 15v5h-5" />
    </svg>
  );
}

export function RestoreIcon({ size = 16 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M9 4v5H4" />
      <path d="M15 4v5h5" />
      <path d="M9 20v-5H4" />
      <path d="M15 20v-5h5" />
    </svg>
  );
}

export function ZenIcon({ size = 16 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <rect x="3" y="4" width="18" height="16" rx="1" />
      <line x1="8" y1="4" x2="8" y2="20" />
      <line x1="16" y1="4" x2="16" y2="20" />
    </svg>
  );
}

export function CopyIcon({ size = 15 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <rect x="9" y="9" width="11" height="11" rx="1" />
      <path d="M5 15H4V4h11v1" />
    </svg>
  );
}

export function SwapIcon({ size = 16 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M4 8h16" />
      <path d="M16 4l4 4-4 4" />
      <path d="M20 16H4" />
      <path d="M8 12l-4 4 4 4" />
    </svg>
  );
}

export function RotateDeviceIcon({ size = 16 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <rect x="4" y="7" width="16" height="10" rx="1" />
      <path d="M17 4l3 3-3 3" />
    </svg>
  );
}

export function EnergyBoltIcon({ size = 15 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <polygon points="13,2 4,14 11,14 10,22 20,10 13,10" />
    </svg>
  );
}

export function ShieldIcon({ size = 16 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M12 3l7 3v5c0 4.8-3 8.4-7 10-4-1.6-7-5.2-7-10V6l7-3z" />
    </svg>
  );
}

export function LightningIcon({ size = 16 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M14 2L5 13h6l-1 9 9-11h-6l1-9z" />
    </svg>
  );
}

export function BeamIcon({ size = 16 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <path d="M4 20L20 4" />
      <path d="M14 4h6v6" />
      <circle cx="7" cy="17" r="2.2" />
    </svg>
  );
}

export function NovaIcon({ size = 16 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <circle cx="12" cy="12" r="3.5" />
      <line x1="12" y1="2" x2="12" y2="5.5" />
      <line x1="12" y1="18.5" x2="12" y2="22" />
      <line x1="2" y1="12" x2="5.5" y2="12" />
      <line x1="18.5" y1="12" x2="22" y2="12" />
      <line x1="4.9" y1="4.9" x2="7.4" y2="7.4" />
      <line x1="16.6" y1="16.6" x2="19.1" y2="19.1" />
      <line x1="19.1" y1="4.9" x2="16.6" y2="7.4" />
      <line x1="7.4" y1="16.6" x2="4.9" y2="19.1" />
    </svg>
  );
}

export function AegisIcon({ size = 16 }: IconProps) {
  return (
    <svg {...baseProps(size)}>
      <polygon points="12,2 20,7 20,17 12,22 4,17 4,7" />
      <path d="M9 12l2 2 4-4" />
    </svg>
  );
}

export const PIECE_UNICODE: Record<'w' | 'b', Record<PieceType, string>> = {
  w: { k: '♔', q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' },
  b: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' },
};

export const PIECE_NAME: Record<PieceType, string> = {
  k: 'King',
  q: 'Queen',
  r: 'Rook',
  b: 'Bishop',
  n: 'Knight',
  p: 'Pawn',
};
