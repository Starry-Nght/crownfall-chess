import { useEffect } from 'react';
import type { ChessGameState } from '../types';

interface GameOverModalProps {
  open: boolean;
  state: ChessGameState;
  whiteLabel: string;
  blackLabel: string;
  elapsedMatchSeconds: number;
  isOnlineRoom?: boolean;
  myRematchRequested?: boolean;
  opponentRematchRequested?: boolean;
  opponentConnected?: boolean;
  onRematch: () => void;
  onMainMenu: () => void;
  onReviewBoard: () => void;
}

const REASON_LABELS: Record<NonNullable<ChessGameState['endReason']>, string> = {
  checkmate: 'Checkmate',
  stalemate: 'Stalemate',
  'threefold-repetition': 'Threefold Repetition',
  'fifty-move-rule': '50-Move Rule',
  'insufficient-material': 'Insufficient Material',
  timeout: 'Time Expired',
  resignation: 'Resignation',
  'draw-agreement': 'Agreed Draw',
};

function formatDuration(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.floor(totalSeconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function GameOverModal({
  open,
  state,
  whiteLabel,
  blackLabel,
  elapsedMatchSeconds,
  isOnlineRoom = false,
  myRematchRequested = false,
  opponentRematchRequested = false,
  opponentConnected = true,
  onRematch,
  onMainMenu,
  onReviewBoard,
}: GameOverModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onReviewBoard();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onReviewBoard]);

  if (!open || !state.isGameOver) return null;

  const headline =
    state.outcome === 'white'
      ? `${whiteLabel} Wins`
      : state.outcome === 'black'
        ? `${blackLabel} Wins`
        : 'Match Drawn';

  const reasonText = state.endReason ? REASON_LABELS[state.endReason] : 'Game Complete';

  const rematchLabel = !isOnlineRoom
    ? 'Rematch'
    : !opponentConnected
      ? 'Opponent Left'
      : myRematchRequested
        ? 'Waiting for Opponent…'
        : opponentRematchRequested
          ? 'Accept Rematch (Swap Colors)'
          : 'Rematch (Swap Colors)';

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onReviewBoard();
      }}
    >
      <div
        className="modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="gameover-modal-title"
      >
        <div className="modal-header">
          <div>
            <h2 id="gameover-modal-title" className="modal-title">
              {headline}
            </h2>
            <p className="menu-subtitle" style={{ marginTop: 4 }}>
              Result decided by {reasonText}
            </p>
          </div>
        </div>

        <div className="stats-grid" aria-label="Match statistics">
          <div className="stat-tile">
            <span className="stat-label">Total Plies Played</span>
            <span className="stat-value">{state.stats.totalMoves}</span>
          </div>
          <div className="stat-tile">
            <span className="stat-label">Match Time</span>
            <span className="stat-value">{formatDuration(elapsedMatchSeconds)}</span>
          </div>
          <div className="stat-tile">
            <span className="stat-label">Captures (W / B)</span>
            <span className="stat-value">
              {state.stats.capturesWhite} / {state.stats.capturesBlack}
            </span>
          </div>
          <div className="stat-tile">
            <span className="stat-label">Checks Given (W / B)</span>
            <span className="stat-value">
              {state.stats.checksWhite} / {state.stats.checksBlack}
            </span>
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onReviewBoard}>
            Inspect Board
          </button>
          <button type="button" className="btn" onClick={onMainMenu}>
            {isOnlineRoom ? 'Leave Room' : 'Main Menu'}
          </button>
          <button
            type="button"
            className="btn btn--primary"
            disabled={isOnlineRoom && (!opponentConnected || myRematchRequested)}
            onClick={onRematch}
          >
            {rematchLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
