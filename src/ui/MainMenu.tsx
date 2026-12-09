import { useEffect, useState } from 'react';
import {
  TIME_CONTROLS,
  type DifficultyId,
  type GameMode,
  type MatchConfig,
  type PlayerColorChoice,
  type RuleVariant,
} from '../types';
import { DIFFICULTY_PRESETS } from '../workers/aiSearch';
import { PauseIcon, PlayIcon, SettingsIcon } from './Icons';

interface MainMenuProps {
  autoFlipDefault: boolean;
  orbitPaused: boolean;
  initialInviteCode: string | null;
  roomError: string | null;
  roomConnecting: boolean;
  onClearRoomError: () => void;
  onToggleOrbit: () => void;
  onStartMatch: (config: MatchConfig) => void;
  onCreateOnlineRoom: (params: {
    displayName: string;
    timeControlId: string;
    hostColorChoice: PlayerColorChoice;
    variant: RuleVariant;
  }) => void;
  onJoinOnlineRoom: (params: { roomCode: string; displayName: string }) => void;
  onOpenFenEditor: () => void;
  onOpenSettings: () => void;
}

const DIFFICULTIES: DifficultyId[] = ['casual', 'club', 'master', 'grandmaster'];

export function MainMenu({
  autoFlipDefault,
  orbitPaused,
  initialInviteCode,
  roomError,
  roomConnecting,
  onClearRoomError,
  onToggleOrbit,
  onStartMatch,
  onCreateOnlineRoom,
  onJoinOnlineRoom,
  onOpenFenEditor,
  onOpenSettings,
}: MainMenuProps) {
  const [mode, setMode] = useState<GameMode>(initialInviteCode ? 'online' : 'ai');
  const [variant, setVariant] = useState<RuleVariant>('classic');
  const [onlineAction, setOnlineAction] = useState<'create' | 'join'>(
    initialInviteCode ? 'join' : 'create'
  );
  const [difficulty, setDifficulty] = useState<DifficultyId>('club');
  const [colorChoice, setColorChoice] = useState<PlayerColorChoice>('w');
  const [timeControlId, setTimeControlId] = useState<string>('blitz-5-0');
  const [autoFlipLocal, setAutoFlipLocal] = useState<boolean>(autoFlipDefault);

  const [displayName, setDisplayName] = useState<string>('');
  const [roomCodeInput, setRoomCodeInput] = useState<string>(initialInviteCode ?? '');

  useEffect(() => {
    if (initialInviteCode) {
      setMode('online');
      setOnlineAction('join');
      setRoomCodeInput(initialInviteCode);
    }
  }, [initialInviteCode]);

  const selectedTimeControl =
    TIME_CONTROLS.find((tc) => tc.id === timeControlId) ?? TIME_CONTROLS[2];

  const handleStartOffline = () => {
    const resolvedColor =
      colorChoice === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : colorChoice;
    onStartMatch({
      mode,
      variant,
      difficulty,
      playerColor: mode === 'ai' ? resolvedColor : 'w',
      timeControl: selectedTimeControl,
      autoFlipLocal,
    });
  };

  const handleOnlineSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onClearRoomError();
    if (onlineAction === 'create') {
      onCreateOnlineRoom({
        displayName: displayName.trim() || 'Host',
        timeControlId,
        hostColorChoice: colorChoice,
        variant,
      });
    } else {
      const cleaned = roomCodeInput.trim().toUpperCase();
      if (!cleaned) return;
      onJoinOnlineRoom({
        roomCode: cleaned,
        displayName: displayName.trim() || 'Guest',
      });
    }
  };

  return (
    <>
      <main id="main-content" className="menu-overlay">
        <section className="menu-card" aria-labelledby="crownfall-title">
          <header className="menu-header">
            <h1 id="crownfall-title" className="menu-title">
              Crownfall Chess
            </h1>
            <p className="menu-subtitle">
              Sculpted 3D tabletop chess with an off-thread tactical engine and online rooms.
            </p>
          </header>

          <div className="mode-tabs mode-tabs--three" role="tablist" aria-label="Game mode">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'ai'}
              className="mode-tab"
              onClick={() => setMode('ai')}
            >
              Play vs Engine
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'local'}
              className="mode-tab"
              onClick={() => setMode('local')}
            >
              Pass &amp; Play
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'online'}
              className="mode-tab"
              onClick={() => setMode('online')}
            >
              Online Room
            </button>
          </div>

          {mode === 'online' ? (
            <form className="menu-form-grid" onSubmit={handleOnlineSubmit} noValidate>
              <div className="segmented-row" role="group" aria-label="Online room action">
                <button
                  type="button"
                  className="choice-btn"
                  aria-pressed={onlineAction === 'create'}
                  onClick={() => {
                    setOnlineAction('create');
                    onClearRoomError();
                  }}
                >
                  Create Room
                </button>
                <button
                  type="button"
                  className="choice-btn"
                  aria-pressed={onlineAction === 'join'}
                  onClick={() => {
                    setOnlineAction('join');
                    onClearRoomError();
                  }}
                >
                  Join Room
                </button>
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="online-display-name">
                  Display Name
                </label>
                <input
                  id="online-display-name"
                  name="displayName"
                  type="text"
                  maxLength={24}
                  autoComplete="off"
                  className="text-input"
                  placeholder={onlineAction === 'create' ? 'Your Name (Host)…' : 'Your Name (Guest)…'}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              </div>

              {onlineAction === 'create' ? (
                <>
                  <div className="field-group">
                    <span className="field-label" id="online-variant-label">
                      Ruleset
                    </span>
                    <div className="segmented-row" role="group" aria-labelledby="online-variant-label">
                      <button
                        type="button"
                        className="choice-btn"
                        aria-pressed={variant === 'classic'}
                        onClick={() => setVariant('classic')}
                      >
                        <span>Classic Chess</span>
                        <span className="choice-meta">FIDE</span>
                      </button>
                      <button
                        type="button"
                        className="choice-btn"
                        aria-pressed={variant === 'gambit'}
                        onClick={() => setVariant('gambit')}
                      >
                        <span>Skill Chess</span>
                        <span className="choice-meta">Gambit</span>
                      </button>
                    </div>
                  </div>

                  <div className="field-group">
                    <span className="field-label" id="online-side-label">
                      Host Color
                    </span>
                    <div className="segmented-row" role="group" aria-labelledby="online-side-label">
                      {(
                        [
                          { id: 'w', label: 'White' },
                          { id: 'b', label: 'Black' },
                          { id: 'random', label: 'Random' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className="choice-btn"
                          aria-pressed={colorChoice === opt.id}
                          onClick={() => setColorChoice(opt.id)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="field-group">
                    <label className="field-label" htmlFor="online-time-control">
                      Time Control
                    </label>
                    <select
                      id="online-time-control"
                      name="onlineTimeControl"
                      className="select-input"
                      value={timeControlId}
                      onChange={(e) => setTimeControlId(e.target.value)}
                    >
                      {TIME_CONTROLS.map((tc) => (
                        <option key={tc.id} value={tc.id}>
                          {tc.category}: {tc.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              ) : (
                <div className="field-group">
                  <label className="field-label" htmlFor="online-room-code">
                    6-Character Room Code
                  </label>
                  <input
                    id="online-room-code"
                    name="roomCode"
                    type="text"
                    maxLength={10}
                    spellCheck={false}
                    autoComplete="off"
                    className="text-input"
                    style={{ fontFamily: 'var(--font-mono)', textTransform: 'uppercase', letterSpacing: '0.12em' }}
                    placeholder="e.g. K7M9XP…"
                    value={roomCodeInput}
                    onChange={(e) => {
                      setRoomCodeInput(e.target.value);
                      if (roomError) onClearRoomError();
                    }}
                  />
                </div>
              )}

              {roomError ? (
                <p className="inline-error" role="alert">
                  {roomError}
                </p>
              ) : null}

              <div className="menu-actions">
                <button
                  type="submit"
                  className="btn btn--primary"
                  disabled={
                    roomConnecting || (onlineAction === 'join' && roomCodeInput.trim().length < 4)
                  }
                >
                  {roomConnecting
                    ? 'Connecting…'
                    : onlineAction === 'create'
                      ? 'Create Online Room'
                      : 'Join Room'}
                </button>
                <div className="menu-secondary-row">
                  <button type="button" className="btn" onClick={onOpenFenEditor}>
                    Board Editor / FEN
                  </button>
                  <button type="button" className="btn" onClick={onOpenSettings}>
                    <SettingsIcon />
                    <span>Settings &amp; Themes</span>
                  </button>
                </div>
              </div>
            </form>
          ) : (
            <>
              <div className="menu-form-grid">
                <div className="field-group">
                  <span className="field-label" id="offline-variant-label">
                    Ruleset
                  </span>
                  <div className="segmented-row" role="group" aria-labelledby="offline-variant-label">
                    <button
                      type="button"
                      className="choice-btn"
                      aria-pressed={variant === 'classic'}
                      onClick={() => setVariant('classic')}
                    >
                      <span>Classic Chess</span>
                      <span className="choice-meta">FIDE</span>
                    </button>
                    <button
                      type="button"
                      className="choice-btn"
                      aria-pressed={variant === 'gambit'}
                      onClick={() => setVariant('gambit')}
                    >
                      <span>Skill Chess</span>
                      <span className="choice-meta">Gambit</span>
                    </button>
                  </div>
                </div>

                {mode === 'ai' ? (
                  <>
                    <div className="field-group">
                      <span className="field-label" id="difficulty-label">
                        Engine Strength
                      </span>
                      <div className="segmented-row" role="group" aria-labelledby="difficulty-label">
                        {DIFFICULTIES.map((id) => {
                          const preset = DIFFICULTY_PRESETS[id];
                          return (
                            <button
                              key={id}
                              type="button"
                              className="choice-btn"
                              aria-pressed={difficulty === id}
                              onClick={() => setDifficulty(id)}
                            >
                              <span>{preset.label}</span>
                              <span className="choice-meta">{preset.elo}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="field-group">
                      <span className="field-label" id="side-label">
                        Play As
                      </span>
                      <div className="segmented-row" role="group" aria-labelledby="side-label">
                        {(
                          [
                            { id: 'w', label: 'White' },
                            { id: 'b', label: 'Black' },
                            { id: 'random', label: 'Random' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            className="choice-btn"
                            aria-pressed={colorChoice === opt.id}
                            onClick={() => setColorChoice(opt.id)}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                ) : (
                  <label className="toggle-label" htmlFor="local-auto-flip">
                    <span>Auto-flip board between turns</span>
                    <input
                      id="local-auto-flip"
                      type="checkbox"
                      checked={autoFlipLocal}
                      onChange={(e) => setAutoFlipLocal(e.target.checked)}
                    />
                  </label>
                )}

                <div className="field-group">
                  <label className="field-label" htmlFor="time-control-select">
                    Time Control
                  </label>
                  <select
                    id="time-control-select"
                    name="timeControl"
                    className="select-input"
                    value={timeControlId}
                    onChange={(e) => setTimeControlId(e.target.value)}
                  >
                    {TIME_CONTROLS.map((tc) => (
                      <option key={tc.id} value={tc.id}>
                        {tc.category}: {tc.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="menu-actions">
                <button type="button" className="btn btn--primary" onClick={handleStartOffline}>
                  {mode === 'ai' ? 'Start Match vs Engine' : 'Start Pass & Play Match'}
                </button>
                <div className="menu-secondary-row">
                  <button type="button" className="btn" onClick={onOpenFenEditor}>
                    Board Editor / FEN
                  </button>
                  <button type="button" className="btn" onClick={onOpenSettings}>
                    <SettingsIcon />
                    <span>Settings &amp; Themes</span>
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      </main>

      <div className="menu-orbit-control">
        <button
          type="button"
          className="btn"
          onClick={onToggleOrbit}
          aria-pressed={orbitPaused}
        >
          {orbitPaused ? <PlayIcon /> : <PauseIcon />}
          <span>{orbitPaused ? 'Resume Camera' : 'Pause Camera'}</span>
        </button>
      </div>
    </>
  );
}
