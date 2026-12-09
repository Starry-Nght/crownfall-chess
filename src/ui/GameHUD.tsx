import { useEffect, useRef, useState } from 'react';
import type {
  CameraMode,
  ChessGameState,
  PieceColor,
  PieceType,
} from '../types';
import {
  CameraIcon,
  CloseIcon,
  FlagIcon,
  FlipIcon,
  HintIcon,
  HistoryIcon,
  PIECE_NAME,
  PIECE_UNICODE,
  SettingsIcon,
  SoundOffIcon,
  SoundOnIcon,
  UndoIcon,
} from './Icons';

interface GameHUDProps {
  state: ChessGameState;
  orientation: PieceColor;
  whiteLabel: string;
  blackLabel: string;
  whiteTimeSec: number;
  blackTimeSec: number;
  isUnlimitedClock: boolean;
  aiThinking: boolean;
  hintLoading: boolean;
  inspectPly: number | null;
  cameraMode: CameraMode;
  muted: boolean;
  onInspectPly: (ply: number | null) => void;
  onUndo: () => void;
  onHint: () => void;
  onFlipBoard: () => void;
  onToggleCamera: () => void;
  onToggleMute: () => void;
  onOpenSettings: () => void;
  onOfferDraw: () => void;
  onResign: () => void;
  onMainMenu: () => void;
  onKeyboardMoveSubmit: (input: string) => string | null;
}

function formatClock(seconds: number): string {
  const clamped = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function GameHUD({
  state,
  orientation,
  whiteLabel,
  blackLabel,
  whiteTimeSec,
  blackTimeSec,
  isUnlimitedClock,
  aiThinking,
  hintLoading,
  inspectPly,
  cameraMode,
  muted,
  onInspectPly,
  onUndo,
  onHint,
  onFlipBoard,
  onToggleCamera,
  onToggleMute,
  onOpenSettings,
  onOfferDraw,
  onResign,
  onMainMenu,
  onKeyboardMoveSubmit,
}: GameHUDProps) {
  const [moveText, setMoveText] = useState('');
  const [moveError, setMoveError] = useState<string | null>(null);
  const [confirmResign, setConfirmResign] = useState(false);
  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false);
  const historyListRef = useRef<HTMLDivElement | null>(null);

  // Auto-scroll move history to latest ply when a new move lands
  useEffect(() => {
    if (historyListRef.current && inspectPly === null) {
      historyListRef.current.scrollTop = historyListRef.current.scrollHeight;
    }
  }, [state.history.length, inspectPly]);

  // Close mobile history drawer with Escape
  useEffect(() => {
    if (!mobileHistoryOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileHistoryOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileHistoryOpen]);

  // Reset resign confirmation when turn or game changes
  useEffect(() => {
    setConfirmResign(false);
  }, [state.history.length, state.isGameOver]);

  const topColor: PieceColor = orientation === 'w' ? 'b' : 'w';
  const bottomColor: PieceColor = orientation === 'w' ? 'w' : 'b';

  const renderPlayerCard = (color: PieceColor) => {
    const isWhite = color === 'w';
    const label = isWhite ? whiteLabel : blackLabel;
    const isActive = !state.isGameOver && state.turn === color && inspectPly === null;
    const isInCheck = isActive && state.inCheck;
    const timeSec = isWhite ? whiteTimeSec : blackTimeSec;
    const isLowTime = !isUnlimitedClock && timeSec <= 20;
    const captured: PieceType[] = isWhite
      ? state.material.capturedByWhite
      : state.material.capturedByBlack;
    const advantage = isWhite ? state.material.advantageWhite : -state.material.advantageWhite;
    const capturedColor: PieceColor = isWhite ? 'b' : 'w';

    return (
      <section
        className={`player-card ${isInCheck ? 'player-card--check' : isActive ? 'player-card--active' : ''}`}
        aria-label={`${label} (${isWhite ? 'White' : 'Black'})`}
      >
        <div className="player-card-row">
          <div className="player-identity">
            <span
              className={`piece-swatch ${isWhite ? 'piece-swatch--white' : 'piece-swatch--black'}`}
              aria-hidden="true"
            />
            <span className="player-name">{label}</span>
            {isInCheck ? (
              <span className="turn-tag turn-tag--check">Check</span>
            ) : isActive ? (
              <span className="turn-tag">{aiThinking ? 'Thinking…' : 'Turn'}</span>
            ) : null}
          </div>

          <span
            className={`clock-readout ${isLowTime ? 'clock-readout--low' : ''}`}
            aria-label={isUnlimitedClock ? 'Unlimited clock' : `Time remaining ${formatClock(timeSec)}`}
          >
            {isUnlimitedClock ? '∞' : formatClock(timeSec)}
          </span>
        </div>

        <div className="captured-row">
          <div className="captured-icons" aria-label="Captured pieces">
            {captured.length === 0 ? (
              <span>No captures</span>
            ) : (
              captured.map((piece, idx) => (
                <span
                  key={`${piece}-${idx}`}
                  className="captured-glyph"
                  title={PIECE_NAME[piece]}
                  aria-label={PIECE_NAME[piece]}
                >
                  {PIECE_UNICODE[capturedColor][piece]}
                </span>
              ))
            )}
          </div>
          {advantage > 0 ? <span className="material-badge">+{advantage}</span> : null}
        </div>
      </section>
    );
  };

  // Group ply list into classical White/Black move pairs
  const movePairs: Array<{
    turnNumber: number;
    white?: (typeof state.history)[number];
    black?: (typeof state.history)[number];
  }> = [];
  for (let i = 0; i < state.history.length; i += 2) {
    movePairs.push({
      turnNumber: Math.floor(i / 2) + 1,
      white: state.history[i],
      black: state.history[i + 1],
    });
  }

  const activePly = inspectPly ?? state.history.length;

  const handleMoveFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const err = onKeyboardMoveSubmit(moveText);
    if (err) {
      setMoveError(err);
    } else {
      setMoveError(null);
      setMoveText('');
    }
  };

  return (
    <aside className="hud-rail" aria-label="Match controls and history">
      <header className="hud-brand-bar">
        <h1 className="hud-brand-title">Crownfall Chess</h1>
        <div className="hud-top-actions">
          <button
            type="button"
            className="btn btn--icon mobile-history-trigger"
            aria-label="Open move history"
            aria-expanded={mobileHistoryOpen}
            onClick={() => setMobileHistoryOpen((v) => !v)}
          >
            <HistoryIcon />
            <span>Moves</span>
          </button>
          <button type="button" className="btn btn--icon" onClick={onMainMenu}>
            Menu
          </button>
        </div>
      </header>

      {renderPlayerCard(topColor)}

      <section
        className={`history-panel ${mobileHistoryOpen ? 'history-panel--mobile-open' : ''}`}
        aria-label="Move history"
      >
        <div className="history-header">
          <h2 className="history-heading">Move History ({state.history.length})</h2>
          <div style={{ display: 'flex', gap: 6 }}>
            {inspectPly !== null ? (
              <button
                type="button"
                className="btn"
                style={{ minHeight: 34, padding: '4px 10px', fontSize: '0.78rem' }}
                onClick={() => onInspectPly(null)}
              >
                Live
              </button>
            ) : null}
            {mobileHistoryOpen ? (
              <button
                type="button"
                className="btn btn--icon"
                style={{ minHeight: 34, minWidth: 34 }}
                aria-label="Close move history"
                onClick={() => setMobileHistoryOpen(false)}
              >
                <CloseIcon size={15} />
              </button>
            ) : null}
          </div>
        </div>

        <div className="history-list" ref={historyListRef}>
          {movePairs.length === 0 ? (
            <p className="history-empty">
              No moves yet. Select a piece on the board or enter a move below.
            </p>
          ) : (
            movePairs.map((pair) => (
              <div key={pair.turnNumber} className="history-row">
                <span className="history-turn-num">{pair.turnNumber}.</span>
                {pair.white ? (
                  <button
                    type="button"
                    className={`history-ply-btn ${activePly === pair.white.ply ? 'history-ply-btn--active' : ''}`}
                    onClick={() =>
                      onInspectPly(
                        pair.white!.ply === state.history.length ? null : pair.white!.ply
                      )
                    }
                  >
                    {pair.white.san}
                  </button>
                ) : (
                  <span />
                )}
                {pair.black ? (
                  <button
                    type="button"
                    className={`history-ply-btn ${activePly === pair.black.ply ? 'history-ply-btn--active' : ''}`}
                    onClick={() =>
                      onInspectPly(
                        pair.black!.ply === state.history.length ? null : pair.black!.ply
                      )
                    }
                  >
                    {pair.black.san}
                  </button>
                ) : (
                  <span />
                )}
              </div>
            ))
          )}
        </div>
      </section>

      {renderPlayerCard(bottomColor)}

      <form className="keyboard-move-form" onSubmit={handleMoveFormSubmit} noValidate>
        <label className="sr-only" htmlFor="keyboard-move-input">
          Enter chess move in algebraic or coordinate notation
        </label>
        <input
          id="keyboard-move-input"
          name="moveNotation"
          type="text"
          className="text-input"
          spellCheck={false}
          autoComplete="off"
          placeholder="Move: e2e4 or Nf3…"
          value={moveText}
          disabled={state.isGameOver || aiThinking || inspectPly !== null}
          onChange={(e) => {
            setMoveText(e.target.value);
            if (moveError) setMoveError(null);
          }}
        />
        <button
          type="submit"
          className="btn"
          disabled={state.isGameOver || aiThinking || inspectPly !== null}
        >
          Play
        </button>
      </form>
      {moveError ? (
        <p className="inline-error" role="alert">
          {moveError}
        </p>
      ) : null}

      <div className="action-grid" role="toolbar" aria-label="Game actions">
        <button
          type="button"
          className="action-btn"
          onClick={onUndo}
          disabled={state.history.length === 0 || aiThinking}
        >
          <UndoIcon />
          <span>Undo</span>
        </button>

        <button
          type="button"
          className="action-btn"
          onClick={onHint}
          disabled={state.isGameOver || aiThinking || hintLoading || inspectPly !== null}
        >
          <HintIcon />
          <span>{hintLoading ? 'Hint…' : 'Hint'}</span>
        </button>

        <button type="button" className="action-btn" onClick={onFlipBoard}>
          <FlipIcon />
          <span>Flip</span>
        </button>

        <button
          type="button"
          className={`action-btn ${cameraMode === 'topdown' ? 'action-btn--active' : ''}`}
          aria-pressed={cameraMode === 'topdown'}
          onClick={onToggleCamera}
        >
          <CameraIcon />
          <span>{cameraMode === 'topdown' ? '2D Lock' : '3D Cam'}</span>
        </button>

        <button
          type="button"
          className="action-btn"
          aria-pressed={muted}
          aria-label={muted ? 'Unmute audio' : 'Mute audio'}
          onClick={onToggleMute}
        >
          {muted ? <SoundOffIcon /> : <SoundOnIcon />}
          <span>{muted ? 'Muted' : 'Audio'}</span>
        </button>

        <button type="button" className="action-btn" onClick={onOpenSettings}>
          <SettingsIcon />
          <span>Settings</span>
        </button>

        <button
          type="button"
          className="action-btn"
          disabled={state.isGameOver}
          onClick={onOfferDraw}
        >
          <span>Draw</span>
        </button>

        {!confirmResign ? (
          <button
            type="button"
            className="action-btn"
            style={{ gridColumn: 'span 2' }}
            disabled={state.isGameOver}
            onClick={() => setConfirmResign(true)}
          >
            <FlagIcon />
            <span>Resign</span>
          </button>
        ) : (
          <button
            type="button"
            className="btn btn--danger"
            style={{ gridColumn: 'span 2', minHeight: 44 }}
            onClick={() => {
              setConfirmResign(false);
              onResign();
            }}
          >
            Confirm Resign
          </button>
        )}
      </div>
    </aside>
  );
}
