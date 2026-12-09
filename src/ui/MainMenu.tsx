import { useState } from 'react';
import {
  TIME_CONTROLS,
  type DifficultyId,
  type GameMode,
  type MatchConfig,
  type PlayerColorChoice,
} from '../types';
import { DIFFICULTY_PRESETS } from '../workers/aiSearch';
import { PauseIcon, PlayIcon, SettingsIcon } from './Icons';

interface MainMenuProps {
  autoFlipDefault: boolean;
  orbitPaused: boolean;
  onToggleOrbit: () => void;
  onStartMatch: (config: MatchConfig) => void;
  onOpenFenEditor: () => void;
  onOpenSettings: () => void;
}

const DIFFICULTIES: DifficultyId[] = ['casual', 'club', 'master', 'grandmaster'];

export function MainMenu({
  autoFlipDefault,
  orbitPaused,
  onToggleOrbit,
  onStartMatch,
  onOpenFenEditor,
  onOpenSettings,
}: MainMenuProps) {
  const [mode, setMode] = useState<GameMode>('ai');
  const [difficulty, setDifficulty] = useState<DifficultyId>('club');
  const [colorChoice, setColorChoice] = useState<PlayerColorChoice>('w');
  const [timeControlId, setTimeControlId] = useState<string>('blitz-5-0');
  const [autoFlipLocal, setAutoFlipLocal] = useState<boolean>(autoFlipDefault);

  const selectedTimeControl =
    TIME_CONTROLS.find((tc) => tc.id === timeControlId) ?? TIME_CONTROLS[2];

  const handleStart = () => {
    const resolvedColor =
      colorChoice === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : colorChoice;
    onStartMatch({
      mode,
      difficulty,
      playerColor: mode === 'ai' ? resolvedColor : 'w',
      timeControl: selectedTimeControl,
      autoFlipLocal,
    });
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
              Sculpted 3D tabletop chess with an off-thread tactical engine and FIDE rules.
            </p>
          </header>

          <div className="mode-tabs" role="tablist" aria-label="Game mode">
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
          </div>

          <div className="menu-form-grid">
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
            <button type="button" className="btn btn--primary" onClick={handleStart}>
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
