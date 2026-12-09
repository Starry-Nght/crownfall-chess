import { useCallback, useEffect, useRef, useState } from 'react';
import { ChessGameEngine, STANDARD_START_FEN } from './engine/chessEngine';
import { ProceduralSoundEngine } from './audio/soundEngine';
import type { ChessSceneRenderer } from './renderer/chessScene';
import type { ChessAiClient } from './workers/aiClient';
import { DIFFICULTY_PRESETS } from './workers/aiSearch';
import { MainMenu } from './ui/MainMenu';
import { GameHUD } from './ui/GameHUD';
import { SettingsModal } from './ui/SettingsModal';
import { PromotionModal } from './ui/PromotionModal';
import { FenEditorModal } from './ui/FenEditorModal';
import { GameOverModal } from './ui/GameOverModal';
import {
  DEFAULT_SETTINGS,
  TIME_CONTROLS,
  type ChessGameState,
  type ChessMoveRecord,
  type MatchConfig,
  type PieceColor,
  type PromotionPiece,
  type ThemeId,
  type UserSettings,
} from './types';

const SETTINGS_STORAGE_KEY = 'crownfall-chess-settings-v1';

const THEME_META_COLORS: Record<ThemeId, string> = {
  obsidian: '#0D0F12',
  nordic: '#F3F1EC',
  walnut: '#120E0B',
  cyber: '#090B10',
};

function loadInitialSettings(): UserSettings {
  const prefersReduced =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UserSettings>;
      return { ...DEFAULT_SETTINGS, reduceMotion: prefersReduced, ...parsed };
    }
  } catch {
    // Ignore storage errors in restricted environments
  }
  return { ...DEFAULT_SETTINGS, reduceMotion: prefersReduced };
}

export function App() {
  const engineRef = useRef<ChessGameEngine>(new ChessGameEngine());
  const soundRef = useRef<ProceduralSoundEngine>(new ProceduralSoundEngine());
  const sceneRef = useRef<ChessSceneRenderer | null>(null);
  const aiClientRef = useRef<ChessAiClient | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);

  const [screen, setScreen] = useState<'menu' | 'playing'>('menu');
  const [settings, setSettings] = useState<UserSettings>(loadInitialSettings);
  const [matchConfig, setMatchConfig] = useState<MatchConfig>({
    mode: 'ai',
    difficulty: 'club',
    playerColor: 'w',
    timeControl: TIME_CONTROLS[2],
    autoFlipLocal: true,
  });

  const [gameState, setGameState] = useState<ChessGameState>(() => engineRef.current.getState());
  const [orientation, setOrientation] = useState<PieceColor>('w');
  const [inspectPly, setInspectPly] = useState<number | null>(null);
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [pendingPromotion, setPendingPromotion] = useState<{
    from: string;
    to: string;
    color: PieceColor;
  } | null>(null);

  const [aiThinking, setAiThinking] = useState(false);
  const [hintLoading, setHintLoading] = useState(false);
  const [orbitPaused, setOrbitPaused] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [fenEditorOpen, setFenEditorOpen] = useState(false);
  const [gameOverDismissed, setGameOverDismissed] = useState(false);
  const [sceneError, setSceneError] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  // Clocks & elapsed timer
  const [whiteTimeSec, setWhiteTimeSec] = useState<number>(TIME_CONTROLS[2].initialSeconds);
  const [blackTimeSec, setBlackTimeSec] = useState<number>(TIME_CONTROLS[2].initialSeconds);
  const [elapsedMatchSec, setElapsedMatchSec] = useState<number>(0);

  // Refs for fresh closures inside Three.js event callbacks
  const screenRef = useRef(screen);
  const matchConfigRef = useRef(matchConfig);
  const inspectPlyRef = useRef(inspectPly);
  const aiThinkingRef = useRef(aiThinking);
  const selectedSquareRef = useRef(selectedSquare);
  screenRef.current = screen;
  matchConfigRef.current = matchConfig;
  inspectPlyRef.current = inspectPly;
  aiThinkingRef.current = aiThinking;
  selectedSquareRef.current = selectedSquare;

  // Lazy-load AI Worker client only when needed (keeps initial menu startup lean)
  const getAiClient = useCallback(async (): Promise<ChessAiClient> => {
    if (!aiClientRef.current) {
      const mod = await import('./workers/aiClient');
      aiClientRef.current = new mod.ChessAiClient();
    }
    return aiClientRef.current;
  }, []);

  const updateSettings = useCallback((patch: Partial<UserSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage write errors
      }
      return next;
    });
  }, []);

  // Apply theme & audio volume settings
  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', THEME_META_COLORS[settings.theme]);
    soundRef.current.setVolumes(settings.masterVolume, settings.sfxVolume, settings.muted);

    const scene = sceneRef.current;
    if (scene) {
      scene.applyTheme(settings.theme);
      scene.applyQuality(settings.quality);
      scene.configureEffects(settings.quality, settings.effectsIntensity, settings.reduceMotion);
      scene.setCameraOptions({ mode: settings.cameraMode });
    }
  }, [settings]);

  const playSoundForMove = useCallback((move: ChessMoveRecord, nextState: ChessGameState) => {
    const sound = soundRef.current;
    if (move.isCheckmate) {
      sound.playCheckmate();
      return;
    }
    if (nextState.isGameOver && nextState.outcome === 'draw') {
      sound.playDraw();
      return;
    }
    switch (move.kind) {
      case 'castle-kingside':
      case 'castle-queenside':
        sound.playCastle();
        break;
      case 'promotion':
        sound.playPromotion();
        break;
      case 'en-passant':
        sound.playEnPassant();
        break;
      case 'capture':
        sound.playCapture(0.2);
        break;
      default:
        sound.playSlideWhoosh();
        sound.playMove(0.18);
        break;
    }
    if (move.isCheck) {
      sound.playCheck();
    }
  }, []);

  const commitMove = useCallback(
    (from: string, to: string, promotion?: PromotionPiece): ChessMoveRecord | null => {
      const record = engineRef.current.makeMove({ from, to, promotion });
      if (!record) return null;

      const nextState = engineRef.current.getState();
      setGameState(nextState);
      setSelectedSquare(null);
      setInspectPly(null);

      // Apply Fisher time increment to the side that just moved
      const inc = matchConfigRef.current.timeControl.incrementSeconds;
      if (inc > 0 && matchConfigRef.current.timeControl.initialSeconds > 0) {
        if (record.color === 'w') setWhiteTimeSec((t) => t + inc);
        else setBlackTimeSec((t) => t + inc);
      }

      sceneRef.current?.animateMove(record, nextState.pieces, nextState.checkedKingSquare);
      playSoundForMove(record, nextState);

      if (matchConfigRef.current.mode === 'local' && matchConfigRef.current.autoFlipLocal && !nextState.isGameOver) {
        setOrientation(nextState.turn);
      }

      const sideWord = record.color === 'w' ? 'White' : 'Black';
      const suffix = record.isCheckmate
        ? ', checkmate.'
        : record.isCheck
          ? ', check.'
          : nextState.isGameOver
            ? ', draw.'
            : '.';
      setLiveAnnouncement(`${sideWord} played ${record.san}${suffix}`);

      if (nextState.isGameOver) {
        setGameOverDismissed(false);
      }
      return record;
    },
    [playSoundForMove]
  );

  const handleSceneSquareSelect = useCallback((square: string) => {
    if (screenRef.current !== 'playing' || inspectPlyRef.current !== null || aiThinkingRef.current) {
      return;
    }
    const state = engineRef.current.getState();
    if (state.isGameOver) return;

    const cfg = matchConfigRef.current;
    if (cfg.mode === 'ai' && state.turn !== cfg.playerColor) return;

    const piece = state.pieces.find((p) => p.square === square);
    if (piece && piece.color === state.turn) {
      const legal = engineRef.current.getLegalMovesForSquare(square);
      setSelectedSquare(square);
      sceneRef.current?.setSelection(square, legal);
    } else {
      setSelectedSquare(null);
      sceneRef.current?.setSelection(null, []);
    }
  }, []);

  const handleSceneMoveAttempt = useCallback(
    (from: string, to: string) => {
      if (screenRef.current !== 'playing' || inspectPlyRef.current !== null || aiThinkingRef.current) {
        return;
      }
      const state = engineRef.current.getState();
      if (state.isGameOver) return;

      const cfg = matchConfigRef.current;
      if (cfg.mode === 'ai' && state.turn !== cfg.playerColor) return;

      if (engineRef.current.needsPromotion(from, to)) {
        setPendingPromotion({ from, to, color: state.turn });
        sceneRef.current?.setSelection(null, []);
        return;
      }

      const moved = commitMove(from, to);
      if (!moved) {
        // Deselect if illegal drop
        setSelectedSquare(null);
        sceneRef.current?.setSelection(null, []);
      }
    },
    [commitMove]
  );

  // Lazy-mount Three.js 3D renderer after initial paint
  useEffect(() => {
    let active = true;
    const host = canvasHostRef.current;
    if (!host) return;

    import('./renderer/chessScene')
      .then(({ ChessSceneRenderer }) => {
        if (!active || !canvasHostRef.current) return;
        try {
          const renderer = new ChessSceneRenderer(canvasHostRef.current, {
            onSquareSelect: handleSceneSquareSelect,
            onMoveAttempt: handleSceneMoveAttempt,
            onPiecePicked: () => soundRef.current.playSelect(),
          });
          sceneRef.current = renderer;
          renderer.applyTheme(settings.theme);
          renderer.applyQuality(settings.quality);
          renderer.configureEffects(
            settings.quality,
            settings.effectsIntensity,
            settings.reduceMotion
          );
          const initial = engineRef.current.getState();
          renderer.syncBoard(initial.pieces, initial.lastMove, initial.checkedKingSquare);
          renderer.setCameraOptions({
            mode: settings.cameraMode,
            orientation,
            idleOrbit: screenRef.current === 'menu',
            idleOrbitPaused: orbitPaused,
          });
        } catch {
          setSceneError('3D WebGL context is unavailable on this device. Use keyboard move input below.');
        }
      })
      .catch(() => {
        if (active) {
          setSceneError('Unable to initialize 3D board renderer.');
        }
      });

    return () => {
      active = false;
      sceneRef.current?.dispose();
      sceneRef.current = null;
      aiClientRef.current?.dispose();
      aiClientRef.current = null;
      soundRef.current.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Synchronize camera mode, orientation, idle orbit, and interactive permissions with 3D scene
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    const modalCovered = settingsOpen || fenEditorOpen;
    scene.setCameraOptions({
      mode: settings.cameraMode,
      orientation,
      idleOrbit: screen === 'menu',
      idleOrbitPaused: orbitPaused,
      modalCovered,
    });

    const canInteract =
      screen === 'playing' &&
      !gameState.isGameOver &&
      !aiThinking &&
      inspectPly === null &&
      !pendingPromotion;

    const draggableColor =
      matchConfig.mode === 'local' ? gameState.turn : matchConfig.playerColor;

    scene.setInteraction(canInteract, canInteract ? draggableColor : null);
  }, [
    screen,
    orientation,
    orbitPaused,
    settings.cameraMode,
    settingsOpen,
    fenEditorOpen,
    gameState.isGameOver,
    gameState.turn,
    aiThinking,
    inspectPly,
    pendingPromotion,
    matchConfig.mode,
    matchConfig.playerColor,
  ]);

  // Trigger off-main-thread AI Worker whenever it is the engine's turn
  useEffect(() => {
    if (screen !== 'playing') return;
    if (matchConfig.mode !== 'ai') return;
    if (gameState.isGameOver) return;
    if (inspectPly !== null) return;
    if (gameState.turn === matchConfig.playerColor) return;

    let cancelled = false;
    setAiThinking(true);

    const delayMs = settings.reduceMotion ? 120 : 280;
    const timer = window.setTimeout(async () => {
      try {
        const client = await getAiClient();
        const suggestion = await client.requestMove(gameState.fen, matchConfig.difficulty, false);
        if (cancelled) return;
        setAiThinking(false);
        if (suggestion) {
          commitMove(suggestion.from, suggestion.to, suggestion.promotion);
        }
      } catch {
        if (!cancelled) setAiThinking(false);
      }
    }, delayMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      aiClientRef.current?.cancelCurrent();
      setAiThinking(false);
    };
  }, [
    screen,
    matchConfig.mode,
    matchConfig.playerColor,
    matchConfig.difficulty,
    gameState.fen,
    gameState.turn,
    gameState.isGameOver,
    inspectPly,
    settings.reduceMotion,
    getAiClient,
    commitMove,
  ]);

  // Chess clock & elapsed timer tick (pauses on menu, settings modal, or game over)
  useEffect(() => {
    if (screen !== 'playing' || gameState.isGameOver || settingsOpen || fenEditorOpen) {
      return;
    }

    const isUnlimited = matchConfig.timeControl.initialSeconds === 0;
    let lastTick = performance.now();

    const interval = window.setInterval(() => {
      if (document.hidden) {
        lastTick = performance.now();
        return;
      }
      const now = performance.now();
      const dt = (now - lastTick) / 1000;
      lastTick = now;

      setElapsedMatchSec((s) => s + dt);

      if (isUnlimited || gameState.history.length === 0) return;

      if (gameState.turn === 'w') {
        setWhiteTimeSec((prev) => {
          const next = Math.max(0, prev - dt);
          if (next === 0 && prev > 0) {
            engineRef.current.flagTimeout('w');
            setGameState(engineRef.current.getState());
            setGameOverDismissed(false);
            soundRef.current.playCheck();
          }
          return next;
        });
      } else {
        setBlackTimeSec((prev) => {
          const next = Math.max(0, prev - dt);
          if (next === 0 && prev > 0) {
            engineRef.current.flagTimeout('b');
            setGameState(engineRef.current.getState());
            setGameOverDismissed(false);
            soundRef.current.playCheck();
          }
          return next;
        });
      }
    }, 100);

    return () => window.clearInterval(interval);
  }, [
    screen,
    gameState.isGameOver,
    gameState.turn,
    gameState.history.length,
    settingsOpen,
    fenEditorOpen,
    matchConfig.timeControl.initialSeconds,
  ]);

  const startMatch = useCallback((config: MatchConfig) => {
    aiClientRef.current?.cancelCurrent();
    setAiThinking(false);
    setHintLoading(false);
    setPendingPromotion(null);
    setInspectPly(null);
    setSelectedSquare(null);
    setGameOverDismissed(false);

    const startFen = config.initialFen ?? STANDARD_START_FEN;
    engineRef.current.reset(startFen);
    const next = engineRef.current.getState();

    setMatchConfig(config);
    setGameState(next);
    setOrientation(config.mode === 'ai' ? config.playerColor : next.turn);
    setWhiteTimeSec(config.timeControl.initialSeconds);
    setBlackTimeSec(config.timeControl.initialSeconds);
    setElapsedMatchSec(0);
    setScreen('playing');

    sceneRef.current?.syncBoard(next.pieces, next.lastMove, next.checkedKingSquare);
    sceneRef.current?.setSelection(null, []);
    setLiveAnnouncement('Match started.');
  }, []);

  const handleStartFromFen = useCallback(
    (fen: string) => {
      setFenEditorOpen(false);
      startMatch({
        ...matchConfig,
        initialFen: fen,
      });
    },
    [matchConfig, startMatch]
  );

  const handleInspectPly = useCallback((ply: number | null) => {
    setInspectPly(ply);
    setSelectedSquare(null);
    sceneRef.current?.setSelection(null, []);
    sceneRef.current?.setHintArrow(null);

    if (ply === null) {
      const live = engineRef.current.getState();
      sceneRef.current?.syncBoard(live.pieces, live.lastMove, live.checkedKingSquare);
    } else {
      const snap = engineRef.current.getSnapshotAtPly(ply);
      sceneRef.current?.syncBoard(snap.pieces, snap.lastMove, snap.checkedKingSquare);
    }
  }, []);

  const handleUndo = useCallback(() => {
    aiClientRef.current?.cancelCurrent();
    setAiThinking(false);
    setPendingPromotion(null);
    setInspectPly(null);
    setSelectedSquare(null);

    const current = engineRef.current.getState();
    // In AI mode, undo back to the player's turn (2 plies if engine already replied)
    const steps =
      matchConfig.mode === 'ai' &&
      current.turn === matchConfig.playerColor &&
      current.history.length >= 2
        ? 2
        : 1;

    let undone = false;
    for (let i = 0; i < steps; i++) {
      if (engineRef.current.undoMove()) undone = true;
    }
    if (!undone) return;

    const next = engineRef.current.getState();
    setGameState(next);
    if (matchConfig.mode === 'local' && matchConfig.autoFlipLocal) {
      setOrientation(next.turn);
    }
    sceneRef.current?.syncBoard(next.pieces, next.lastMove, next.checkedKingSquare);
    sceneRef.current?.setSelection(null, []);
    setLiveAnnouncement('Move undone.');
  }, [matchConfig]);

  const handleHint = useCallback(async () => {
    if (gameState.isGameOver || aiThinking || hintLoading || inspectPly !== null) return;
    setHintLoading(true);
    try {
      const client = await getAiClient();
      const suggestion = await client.requestMove(gameState.fen, 'master', true);
      if (suggestion) {
        sceneRef.current?.setHintArrow({ from: suggestion.from, to: suggestion.to });
        setLiveAnnouncement(`Hint suggests ${suggestion.from} to ${suggestion.to}.`);
      }
    } finally {
      setHintLoading(false);
    }
  }, [gameState.isGameOver, gameState.fen, aiThinking, hintLoading, inspectPly, getAiClient]);

  const handleKeyboardMoveSubmit = useCallback(
    (input: string): string | null => {
      const result = engineRef.current.tryMoveFromInput(input);
      if (result.error) return result.error;
      if (result.needsPromotion) {
        setPendingPromotion({
          from: result.needsPromotion.from,
          to: result.needsPromotion.to,
          color: engineRef.current.getState().turn,
        });
        return null;
      }
      if (result.move) {
        const nextState = engineRef.current.getState();
        setGameState(nextState);
        setSelectedSquare(null);
        setInspectPly(null);

        const inc = matchConfig.timeControl.incrementSeconds;
        if (inc > 0 && matchConfig.timeControl.initialSeconds > 0) {
          if (result.move.color === 'w') setWhiteTimeSec((t) => t + inc);
          else setBlackTimeSec((t) => t + inc);
        }

        sceneRef.current?.animateMove(result.move, nextState.pieces, nextState.checkedKingSquare);
        playSoundForMove(result.move, nextState);
        if (matchConfig.mode === 'local' && matchConfig.autoFlipLocal && !nextState.isGameOver) {
          setOrientation(nextState.turn);
        }
        if (nextState.isGameOver) setGameOverDismissed(false);
      }
      return null;
    },
    [matchConfig, playSoundForMove]
  );

  const handleResign = useCallback(() => {
    aiClientRef.current?.cancelCurrent();
    const loser: PieceColor =
      matchConfig.mode === 'ai' ? matchConfig.playerColor : gameState.turn;
    engineRef.current.resign(loser);
    const next = engineRef.current.getState();
    setGameState(next);
    setGameOverDismissed(false);
    soundRef.current.playDraw();
    setLiveAnnouncement(`${loser === 'w' ? 'White' : 'Black'} resigned.`);
  }, [matchConfig, gameState.turn]);

  const handleOfferDraw = useCallback(() => {
    aiClientRef.current?.cancelCurrent();
    engineRef.current.agreeDraw();
    const next = engineRef.current.getState();
    setGameState(next);
    setGameOverDismissed(false);
    soundRef.current.playDraw();
    setLiveAnnouncement('Match ended in an agreed draw.');
  }, []);

  const handleReturnToMenu = useCallback(() => {
    aiClientRef.current?.cancelCurrent();
    setAiThinking(false);
    setInspectPly(null);
    setPendingPromotion(null);
    setScreen('menu');
    engineRef.current.reset(STANDARD_START_FEN);
    const fresh = engineRef.current.getState();
    setGameState(fresh);
    sceneRef.current?.syncBoard(fresh.pieces, null, null);
  }, []);

  const whiteLabel =
    matchConfig.mode === 'ai'
      ? matchConfig.playerColor === 'w'
        ? 'You'
        : `Engine (${DIFFICULTY_PRESETS[matchConfig.difficulty].label})`
      : 'White Player';

  const blackLabel =
    matchConfig.mode === 'ai'
      ? matchConfig.playerColor === 'b'
        ? 'You'
        : `Engine (${DIFFICULTY_PRESETS[matchConfig.difficulty].label})`
      : 'Black Player';

  return (
    <div className={`app-shell ${screen === 'menu' ? 'app-shell--menu' : ''}`}>
      <a className="skip-link" href="#main-content">
        Skip to controls
      </a>

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      {/* 3D Interactive Stage */}
      <div className="stage-pane">
        <div
          ref={canvasHostRef}
          className="canvas-host"
          aria-label="3D chessboard"
        />

        {/* Subtle crimson vignette when a King is in check */}
        <div
          className={`check-vignette ${
            screen === 'playing' && gameState.inCheck && !gameState.isGameOver && inspectPly === null
              ? 'check-vignette--active'
              : ''
          }`}
          aria-hidden="true"
        />

        {/* Contextual floating stage notices */}
        {screen === 'playing' ? (
          <div className="stage-floating-top">
            {sceneError ? (
              <div className="status-banner status-banner--danger" role="alert">
                <span>{sceneError}</span>
              </div>
            ) : null}

            {inspectPly !== null ? (
              <div className="status-banner status-banner--accent" role="status">
                <span>Viewing ply {inspectPly} of {gameState.history.length}</span>
                <button
                  type="button"
                  className="btn btn--primary"
                  style={{ minHeight: 36, padding: '4px 12px', fontSize: '0.82rem' }}
                  onClick={() => handleInspectPly(null)}
                >
                  Return to Live
                </button>
              </div>
            ) : null}

            {aiThinking ? (
              <div className="status-banner" role="status">
                <span className="status-dot" aria-hidden="true" />
                <span>Engine calculating…</span>
              </div>
            ) : null}

            {gameState.inCheck && !gameState.isGameOver && inspectPly === null ? (
              <div className="status-banner status-banner--danger" role="status">
                <span className="status-dot status-dot--danger" aria-hidden="true" />
                <span>{gameState.turn === 'w' ? 'White' : 'Black'} King in Check</span>
              </div>
            ) : null}

            {gameState.isGameOver && gameOverDismissed ? (
              <div className="status-banner status-banner--accent" role="status">
                <span>Match ended</span>
                <button
                  type="button"
                  className="btn btn--primary"
                  style={{ minHeight: 36, padding: '4px 12px', fontSize: '0.82rem' }}
                  onClick={() => setGameOverDismissed(false)}
                >
                  View Summary
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Main Menu OR In-Game HUD */}
      {screen === 'menu' ? (
        <MainMenu
          autoFlipDefault={settings.autoFlipLocal}
          orbitPaused={orbitPaused}
          onToggleOrbit={() => setOrbitPaused((p) => !p)}
          onStartMatch={startMatch}
          onOpenFenEditor={() => setFenEditorOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      ) : (
        <main id="main-content" style={{ display: 'contents' }}>
          <GameHUD
            state={gameState}
            orientation={orientation}
            whiteLabel={whiteLabel}
            blackLabel={blackLabel}
            whiteTimeSec={whiteTimeSec}
            blackTimeSec={blackTimeSec}
            isUnlimitedClock={matchConfig.timeControl.initialSeconds === 0}
            aiThinking={aiThinking}
            hintLoading={hintLoading}
            inspectPly={inspectPly}
            cameraMode={settings.cameraMode}
            muted={settings.muted}
            onInspectPly={handleInspectPly}
            onUndo={handleUndo}
            onHint={handleHint}
            onFlipBoard={() => setOrientation((o) => (o === 'w' ? 'b' : 'w'))}
            onToggleCamera={() =>
              updateSettings({ cameraMode: settings.cameraMode === '3d' ? 'topdown' : '3d' })
            }
            onToggleMute={() => updateSettings({ muted: !settings.muted })}
            onOpenSettings={() => setSettingsOpen(true)}
            onOfferDraw={handleOfferDraw}
            onResign={handleResign}
            onMainMenu={handleReturnToMenu}
            onKeyboardMoveSubmit={handleKeyboardMoveSubmit}
          />
        </main>
      )}

      {/* Interactive Modals */}
      <SettingsModal
        open={settingsOpen}
        settings={settings}
        onUpdate={(patch) => {
          updateSettings(patch);
          if (patch.autoFlipLocal !== undefined) {
            setMatchConfig((prev) => ({ ...prev, autoFlipLocal: patch.autoFlipLocal! }));
          }
        }}
        onClose={() => setSettingsOpen(false)}
      />

      <FenEditorModal
        open={fenEditorOpen}
        onStartFromFen={handleStartFromFen}
        onClose={() => setFenEditorOpen(false)}
      />

      {pendingPromotion ? (
        <PromotionModal
          color={pendingPromotion.color}
          onSelect={(piece) => {
            const { from, to } = pendingPromotion;
            setPendingPromotion(null);
            commitMove(from, to, piece);
          }}
          onCancel={() => setPendingPromotion(null)}
        />
      ) : null}

      <GameOverModal
        open={screen === 'playing' && gameState.isGameOver && !gameOverDismissed}
        state={gameState}
        whiteLabel={whiteLabel}
        blackLabel={blackLabel}
        elapsedMatchSeconds={elapsedMatchSec}
        onRematch={() => startMatch({ ...matchConfig, initialFen: undefined })}
        onMainMenu={handleReturnToMenu}
        onReviewBoard={() => setGameOverDismissed(true)}
      />
    </div>
  );
}
