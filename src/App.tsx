import { useCallback, useEffect, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  ChessGameEngine,
  STANDARD_START_FEN,
  extractPiecesFromChess,
} from './engine/chessEngine';
import { SKILL_CATALOG } from './engine/skills';
import { ProceduralSoundEngine } from './audio/soundEngine';
import type { ChessSceneRenderer } from './renderer/chessScene';
import type { ChessAiClient } from './workers/aiClient';
import { DIFFICULTY_PRESETS } from './workers/aiSearch';
import {
  RoomClient,
  loadStoredRoomSession,
  saveStoredRoomSession,
  type ConnectionState,
} from './net/roomClient';
import type { RoomIdentity, RoomSnapshot } from './net/roomProtocol';
import { MainMenu } from './ui/MainMenu';
import { RoomLobby } from './ui/RoomLobby';
import { GameHUD } from './ui/GameHUD';
import type { ActiveSkillTargeting } from './ui/SkillDock';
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
  type PlayerColorChoice,
  type PromotionPiece,
  type RuleVariant,
  type SkillCastRecord,
  type SkillId,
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

function readInviteCodeFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const code = params.get('room');
  return code ? code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) : null;
}

function setRoomQueryParam(roomCode: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (roomCode) url.searchParams.set('room', roomCode);
    else url.searchParams.delete('room');
    window.history.replaceState({}, '', url.toString());
  } catch {
    // Ignore history API restrictions
  }
}

function isTouchDevice(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(pointer: coarse)').matches;
}

function isPortraitViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return window.innerHeight > window.innerWidth && window.innerWidth < 900;
}

async function tryLockLandscapeOrientation(): Promise<void> {
  if (!isTouchDevice()) return;
  try {
    const orientationApi = window.screen?.orientation as
      | (ScreenOrientation & { lock?: (mode: string) => Promise<void> })
      | undefined;
    if (orientationApi?.lock) {
      await orientationApi.lock('landscape');
    }
  } catch {
    // Orientation lock unsupported (e.g. iOS Safari or non-fullscreen); rotate banner handles UX
  }
}

function roomSnapshotToGameState(room: RoomSnapshot): ChessGameState {
  const chess = new Chess(room.fen);
  return {
    fen: room.fen,
    initialFen: room.initialFen,
    turn: room.turn,
    pieces: extractPiecesFromChess(chess),
    inCheck: room.inCheck,
    checkedKingSquare: room.checkedKingSquare,
    isGameOver: room.isGameOver,
    outcome: room.outcome,
    endReason: room.endReason,
    history: room.history,
    lastMove: room.lastMove,
    material: room.material,
    stats: room.stats,
    skills: room.skills,
  };
}

function syncEngineToRoom(engine: ChessGameEngine, room: RoomSnapshot): void {
  engine.hydrateFromSnapshot(
    room.fen,
    room.initialFen,
    room.history,
    room.skills,
    room.outcome,
    room.endReason
  );
}

export function App() {
  const engineRef = useRef<ChessGameEngine>(new ChessGameEngine());
  const soundRef = useRef<ProceduralSoundEngine>(new ProceduralSoundEngine());
  const sceneRef = useRef<ChessSceneRenderer | null>(null);
  const aiClientRef = useRef<ChessAiClient | null>(null);
  const roomClientRef = useRef<RoomClient | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const lastRoomMatchCountRef = useRef<number>(0);

  const [screen, setScreen] = useState<'menu' | 'lobby' | 'playing'>('menu');
  const [settings, setSettings] = useState<UserSettings>(loadInitialSettings);
  const [matchConfig, setMatchConfig] = useState<MatchConfig>({
    mode: 'ai',
    variant: 'classic',
    difficulty: 'club',
    playerColor: 'w',
    timeControl: TIME_CONTROLS[2],
    autoFlipLocal: true,
  });

  const [gameState, setGameState] = useState<ChessGameState>(() => engineRef.current.getState());
  const [orientation, setOrientation] = useState<PieceColor>('w');
  const [inspectPly, setInspectPly] = useState<number | null>(null);
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [skillTargeting, setSkillTargeting] = useState<ActiveSkillTargeting | null>(null);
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

  // Fullscreen, Zen HUD, and portrait orientation prompt state
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [zenMode, setZenMode] = useState(false);
  const [isPortrait, setIsPortrait] = useState<boolean>(isPortraitViewport);
  const [rotateDismissed, setRotateDismissed] = useState(false);

  // Online Room PvP state
  const [initialInviteCode] = useState<string | null>(() => readInviteCodeFromUrl());
  const [roomSnapshot, setRoomSnapshot] = useState<RoomSnapshot | null>(null);
  const [roomIdentity, setRoomIdentity] = useState<RoomIdentity | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>('disconnected');
  const [roomError, setRoomError] = useState<string | null>(null);
  const [opponentDisconnectSec, setOpponentDisconnectSec] = useState<number | null>(null);

  // Clocks & elapsed timer
  const [whiteTimeSec, setWhiteTimeSec] = useState<number>(TIME_CONTROLS[2].initialSeconds);
  const [blackTimeSec, setBlackTimeSec] = useState<number>(TIME_CONTROLS[2].initialSeconds);
  const [elapsedMatchSec, setElapsedMatchSec] = useState<number>(0);

  // Fresh refs for callbacks inside Three.js and WebSocket closures
  const screenRef = useRef(screen);
  const matchConfigRef = useRef(matchConfig);
  const inspectPlyRef = useRef(inspectPly);
  const aiThinkingRef = useRef(aiThinking);
  const roomSnapshotRef = useRef(roomSnapshot);
  const roomIdentityRef = useRef(roomIdentity);
  const skillTargetingRef = useRef(skillTargeting);
  screenRef.current = screen;
  matchConfigRef.current = matchConfig;
  inspectPlyRef.current = inspectPly;
  aiThinkingRef.current = aiThinking;
  roomSnapshotRef.current = roomSnapshot;
  roomIdentityRef.current = roomIdentity;
  skillTargetingRef.current = skillTargeting;

  const clearSkillTargeting = useCallback(() => {
    setSkillTargeting(null);
    sceneRef.current?.setSkillTargeting([]);
  }, []);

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

  // Fullscreen toggle + sync with Escape / browser fullscreenchange
  const toggleFullscreen = useCallback(async () => {
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void>;
    };
    const root = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void>;
    };

    const current = doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
    try {
      if (!current) {
        if (root.requestFullscreen) await root.requestFullscreen();
        else if (root.webkitRequestFullscreen) await root.webkitRequestFullscreen();
        await tryLockLandscapeOrientation();
      } else {
        if (doc.exitFullscreen) await doc.exitFullscreen();
        else if (doc.webkitExitFullscreen) await doc.webkitExitFullscreen();
      }
    } catch {
      // Ignore user-gesture or unsupported Fullscreen API rejections cleanly
    }
  }, []);

  useEffect(() => {
    const onFullscreenChange = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null };
      const active = Boolean(doc.fullscreenElement ?? doc.webkitFullscreenElement);
      setIsFullscreen(active);
      if (!active) {
        setZenMode(false);
      }
    };

    const onViewportResize = () => {
      setIsPortrait(isPortraitViewport());
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape' && skillTargetingRef.current) {
        e.preventDefault();
        clearSkillTargeting();
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'f' || e.key === 'F') {
        if (screenRef.current === 'playing') {
          e.preventDefault();
          void toggleFullscreen();
        }
      }
    };

    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);
    window.addEventListener('resize', onViewportResize);
    window.addEventListener('orientationchange', onViewportResize);
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', onFullscreenChange);
      window.removeEventListener('resize', onViewportResize);
      window.removeEventListener('orientationchange', onViewportResize);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [toggleFullscreen, clearSkillTargeting]);

  // Apply theme, quality & audio volume settings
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
      case 'shield-bounce':
        sound.playSpellShieldBreak();
        break;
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

  const playSoundForSkill = useCallback((skillId: SkillId) => {
    const sound = soundRef.current;
    switch (skillId) {
      case 'iron-phalanx':
      case 'sovereign-aegis':
        sound.playSpellBarrier();
        break;
      case 'phantom-blink':
        sound.playSpellLightning();
        break;
      case 'phase-beam':
        sound.playSpellBeam();
        break;
      case 'siege-swap':
        sound.playSpellSwap();
        break;
      case 'royal-nova':
        sound.playSpellNova();
        break;
    }
  }, []);

  // Apply an authoritative online room snapshot into local engine + React UI + 3D board
  const applyOnlineRoomState = useCallback(
    (
      room: RoomSnapshot,
      identityOverride?: RoomIdentity,
      animatedMove?: ChessMoveRecord,
      animatedSkill?: SkillCastRecord
    ) => {
      const prevRoom = roomSnapshotRef.current;
      const activeIdentity = identityOverride ?? roomIdentityRef.current;

      setRoomSnapshot(room);
      if (identityOverride) {
        setRoomIdentity(identityOverride);
      } else if (activeIdentity) {
        const seat = activeIdentity.seat === 'host' ? room.host : room.guest;
        if (seat && seat.color !== activeIdentity.color) {
          setRoomIdentity({ ...activeIdentity, color: seat.color });
        }
      }

      setRoomQueryParam(room.roomCode);
      setMatchConfig({
        mode: 'online',
        variant: room.variant,
        difficulty: 'club',
        playerColor:
          (activeIdentity
            ? (activeIdentity.seat === 'host' ? room.host.color : room.guest?.color) ??
              activeIdentity.color
            : 'w'),
        timeControl: room.timeControl,
        autoFlipLocal: false,
      });

      if (room.status === 'lobby') {
        setScreen('lobby');
        setInspectPly(null);
        setPendingPromotion(null);
        setSelectedSquare(null);
        clearSkillTargeting();
        setGameOverDismissed(false);
        return;
      }

      // Transition into playing or finished match
      const nextState = roomSnapshotToGameState(room);
      syncEngineToRoom(engineRef.current, room);
      setGameState(nextState);
      setWhiteTimeSec(room.clocks.whiteTimeMs / 1000);
      setBlackTimeSec(room.clocks.blackTimeMs / 1000);

      const enteringPlaying =
        !prevRoom || prevRoom.status === 'lobby' || room.matchCount !== lastRoomMatchCountRef.current;

      if (enteringPlaying) {
        lastRoomMatchCountRef.current = room.matchCount;
        setScreen('playing');
        setInspectPly(null);
        setPendingPromotion(null);
        setSelectedSquare(null);
        clearSkillTargeting();
        setGameOverDismissed(false);
        setElapsedMatchSec(0);

        // Auto-orient board to this player's assigned color on match start / rematch color swap
        const mySeat = activeIdentity
          ? activeIdentity.seat === 'host'
            ? room.host
            : room.guest
          : null;
        if (mySeat) {
          setOrientation(mySeat.color);
        }
        sceneRef.current?.syncBoard(nextState.pieces, nextState.lastMove, nextState.checkedKingSquare);
        sceneRef.current?.syncSkillStatuses(nextState.skills.statuses);
        sceneRef.current?.setSelection(null, []);
        void tryLockLandscapeOrientation();
        setLiveAnnouncement(`Online match ${room.matchCount} started.`);
      } else if (animatedMove) {
        setInspectPly(null);
        setSelectedSquare(null);
        clearSkillTargeting();
        sceneRef.current?.animateMove(animatedMove, nextState.pieces, nextState.checkedKingSquare);
        sceneRef.current?.syncSkillStatuses(nextState.skills.statuses);
        playSoundForMove(animatedMove, nextState);
        const sideWord = animatedMove.color === 'w' ? 'White' : 'Black';
        setLiveAnnouncement(`${sideWord} played ${animatedMove.san}.`);
      } else if (animatedSkill) {
        setInspectPly(null);
        setSelectedSquare(null);
        clearSkillTargeting();
        sceneRef.current?.animateSkillCast(
          animatedSkill,
          nextState.pieces,
          nextState.skills.statuses,
          nextState.checkedKingSquare
        );
        playSoundForSkill(animatedSkill.skillId);
        const sideWord = animatedSkill.caster === 'w' ? 'White' : 'Black';
        setLiveAnnouncement(`${sideWord} cast ${SKILL_CATALOG[animatedSkill.skillId].name}.`);
      } else {
        sceneRef.current?.syncSkillStatuses(nextState.skills.statuses);
        if (room.status === 'finished' && prevRoom?.status !== 'finished') {
          setGameOverDismissed(false);
          if (room.endReason === 'draw-agreement' || room.endReason === 'resignation') {
            soundRef.current.playDraw();
          }
        }
      }

      if (room.status === 'finished' && prevRoom?.status !== 'finished') {
        setGameOverDismissed(false);
      }
    },
    [playSoundForMove, playSoundForSkill, clearSkillTargeting]
  );

  // Lazy-init RoomClient helper
  const ensureRoomClient = useCallback((): RoomClient => {
    if (!roomClientRef.current) {
      roomClientRef.current = new RoomClient({
        onConnectionChange: (conn) => setConnectionState(conn),
        onRoomJoined: (room, identity) => {
          setRoomError(null);
          applyOnlineRoomState(room, identity);
        },
        onRoomState: (room) => {
          applyOnlineRoomState(room);
        },
        onMoveApplied: (room, move) => {
          applyOnlineRoomState(room, undefined, move);
        },
        onSkillCast: (room, cast) => {
          applyOnlineRoomState(room, undefined, undefined, cast);
        },
        onRoomError: (_code, message) => {
          setRoomError(message);
          setLiveAnnouncement(message);
        },
        onRoomClosed: (reason) => {
          setRoomSnapshot(null);
          setRoomIdentity(null);
          setRoomQueryParam(null);
          setScreen('menu');
          setRoomError(reason);
          setSelectedSquare(null);
          clearSkillTargeting();
          engineRef.current.reset(STANDARD_START_FEN, 'classic');
          const fresh = engineRef.current.getState();
          setGameState(fresh);
          sceneRef.current?.syncBoard(fresh.pieces, null, null);
          sceneRef.current?.syncSkillStatuses([]);
        },
      });
    }
    return roomClientRef.current;
  }, [applyOnlineRoomState, clearSkillTargeting]);

  // Auto-reconnect saved room session on page reload
  useEffect(() => {
    const stored = loadStoredRoomSession();
    if (!stored) return;
    // If URL explicitly targets a different room code, do not hijack with old session
    const urlCode = readInviteCodeFromUrl();
    if (urlCode && urlCode !== stored.roomId) return;

    const client = ensureRoomClient();
    client.reconnectRoom(stored.roomId, stored.playerToken);
  }, [ensureRoomClient]);

  const commitOfflineMove = useCallback(
    (from: string, to: string, promotion?: PromotionPiece): ChessMoveRecord | null => {
      const record = engineRef.current.makeMove({ from, to, promotion });
      if (!record) return null;

      const nextState = engineRef.current.getState();
      setGameState(nextState);
      setInspectPly(null);
      setSelectedSquare(null);
      clearSkillTargeting();

      const inc = matchConfigRef.current.timeControl.incrementSeconds;
      if (inc > 0 && matchConfigRef.current.timeControl.initialSeconds > 0) {
        if (record.color === 'w') setWhiteTimeSec((t) => t + inc);
        else setBlackTimeSec((t) => t + inc);
      }

      sceneRef.current?.animateMove(record, nextState.pieces, nextState.checkedKingSquare);
      sceneRef.current?.syncSkillStatuses(nextState.skills.statuses);
      playSoundForMove(record, nextState);

      if (
        matchConfigRef.current.mode === 'local' &&
        matchConfigRef.current.autoFlipLocal &&
        !nextState.isGameOver
      ) {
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
    [playSoundForMove, clearSkillTargeting]
  );

  const commitOfflineSkillCast = useCallback(
    (skillId: SkillId, sourceSquare: string, targetSquare: string): SkillCastRecord | null => {
      const cast = engineRef.current.castSkill(skillId, sourceSquare, targetSquare);
      if (!cast) return null;

      const nextState = engineRef.current.getState();
      setGameState(nextState);
      setInspectPly(null);
      setSelectedSquare(null);
      clearSkillTargeting();
      sceneRef.current?.setSelection(null, []);

      if (cast.actionType === 'turn') {
        const inc = matchConfigRef.current.timeControl.incrementSeconds;
        if (inc > 0 && matchConfigRef.current.timeControl.initialSeconds > 0) {
          if (cast.caster === 'w') setWhiteTimeSec((t) => t + inc);
          else setBlackTimeSec((t) => t + inc);
        }
      }

      sceneRef.current?.animateSkillCast(
        cast,
        nextState.pieces,
        nextState.skills.statuses,
        nextState.checkedKingSquare
      );
      playSoundForSkill(cast.skillId);

      if (
        cast.actionType === 'turn' &&
        matchConfigRef.current.mode === 'local' &&
        matchConfigRef.current.autoFlipLocal &&
        !nextState.isGameOver
      ) {
        setOrientation(nextState.turn);
      }

      const sideWord = cast.caster === 'w' ? 'White' : 'Black';
      setLiveAnnouncement(`${sideWord} cast ${SKILL_CATALOG[cast.skillId].name}.`);
      if (nextState.isGameOver) {
        setGameOverDismissed(false);
      }
      return cast;
    },
    [playSoundForSkill, clearSkillTargeting]
  );

  const dispatchSkillCast = useCallback(
    (skillId: SkillId, sourceSquare: string, targetSquare: string): boolean => {
      if (matchConfigRef.current.mode === 'online') {
        const room = roomSnapshotRef.current;
        const id = roomIdentityRef.current;
        if (!room || !id || room.status !== 'playing' || room.variant !== 'gambit') return false;
        const myColor = id.seat === 'host' ? room.host.color : room.guest?.color;
        if (myColor !== room.turn) return false;
        if (!engineRef.current.canCastSkill(skillId, sourceSquare)) return false;
        const targets = engineRef.current.getSkillTargets(skillId, sourceSquare);
        if (!targets.includes(targetSquare)) return false;

        clearSkillTargeting();
        sceneRef.current?.setSelection(null, []);
        roomClientRef.current?.castSkill(skillId, sourceSquare, targetSquare, room.history.length);
        return true;
      }

      return commitOfflineSkillCast(skillId, sourceSquare, targetSquare) !== null;
    },
    [commitOfflineSkillCast, clearSkillTargeting]
  );

  const handleArmSkill = useCallback(
    (skillId: SkillId, sourceSquare: string) => {
      const targets = engineRef.current.getSkillTargets(skillId, sourceSquare);
      if (targets.length === 0) return;
      const accent = SKILL_CATALOG[skillId].accentColor;
      setSelectedSquare(sourceSquare);
      setSkillTargeting({ skillId, sourceSquare, targets });
      sceneRef.current?.setSelection(null, []);
      sceneRef.current?.setSkillTargeting(targets, accent);
      soundRef.current.playSelect();
    },
    []
  );

  const handleSceneSkillTargetSelect = useCallback(
    (targetSquare: string) => {
      const active = skillTargetingRef.current;
      if (!active) return;
      dispatchSkillCast(active.skillId, active.sourceSquare, targetSquare);
    },
    [dispatchSkillCast]
  );

  const dispatchMove = useCallback(
    (from: string, to: string, promotion?: PromotionPiece): boolean => {
      if (matchConfigRef.current.mode === 'online') {
        const room = roomSnapshotRef.current;
        const id = roomIdentityRef.current;
        if (!room || !id || room.status !== 'playing') return false;
        const myColor = id.seat === 'host' ? room.host.color : room.guest?.color;
        if (myColor !== room.turn) return false;
        // Validate locally first to avoid sending obviously illegal drops
        const legal = engineRef.current.getLegalMovesForSquare(from);
        if (!legal.some((m) => m.to === to)) return false;

        sceneRef.current?.setSelection(null, []);
        roomClientRef.current?.makeMove(from, to, room.history.length, promotion);
        return true;
      }

      return commitOfflineMove(from, to, promotion) !== null;
    },
    [commitOfflineMove]
  );

  const handleSceneSquareSelect = useCallback((square: string) => {
    if (screenRef.current !== 'playing' || inspectPlyRef.current !== null || aiThinkingRef.current) {
      return;
    }
    const state = engineRef.current.getState();
    if (state.isGameOver) return;

    const cfg = matchConfigRef.current;
    if (cfg.mode === 'ai' && state.turn !== cfg.playerColor) return;
    if (cfg.mode === 'online') {
      const room = roomSnapshotRef.current;
      const id = roomIdentityRef.current;
      const myColor = id && room ? (id.seat === 'host' ? room.host.color : room.guest?.color) : null;
      if (!myColor || state.turn !== myColor) return;
    }

    const piece = state.pieces.find((p) => p.square === square);
    if (piece && piece.color === state.turn) {
      setSelectedSquare(square);
      const legal = engineRef.current.getLegalMovesForSquare(square);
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
      if (cfg.mode === 'online') {
        const room = roomSnapshotRef.current;
        const id = roomIdentityRef.current;
        const myColor = id && room ? (id.seat === 'host' ? room.host.color : room.guest?.color) : null;
        if (!myColor || state.turn !== myColor) return;
      }

      if (engineRef.current.needsPromotion(from, to)) {
        setPendingPromotion({ from, to, color: state.turn });
        sceneRef.current?.setSelection(null, []);
        return;
      }

      if (!dispatchMove(from, to)) {
        sceneRef.current?.setSelection(null, []);
      }
    },
    [dispatchMove]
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
            onSkillTargetSelect: handleSceneSkillTargetSelect,
            onCancelSkillTarget: clearSkillTargeting,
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
            idleOrbit: screenRef.current !== 'playing',
            idleOrbitPaused: orbitPaused,
            zenMode: false,
            landscapeWings: screenRef.current === 'playing',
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
      roomClientRef.current?.dispose();
      roomClientRef.current = null;
      soundRef.current.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Synchronize camera mode, orientation, wings/zen framing, and interactive permissions
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    const modalCovered = settingsOpen || fenEditorOpen;
    scene.setCameraOptions({
      mode: settings.cameraMode,
      orientation,
      idleOrbit: screen !== 'playing',
      idleOrbitPaused: orbitPaused,
      modalCovered,
      zenMode,
      landscapeWings: screen === 'playing' && !isPortrait,
    });

    const canInteract =
      screen === 'playing' &&
      !gameState.isGameOver &&
      !aiThinking &&
      inspectPly === null &&
      !pendingPromotion;

    const onlineColor =
      roomIdentity && roomSnapshot
        ? roomIdentity.seat === 'host'
          ? roomSnapshot.host.color
          : (roomSnapshot.guest?.color ?? null)
        : null;

    const draggableColor =
      matchConfig.mode === 'local'
        ? gameState.turn
        : matchConfig.mode === 'online'
          ? onlineColor
          : matchConfig.playerColor;

    scene.setInteraction(canInteract, canInteract ? draggableColor : null);
  }, [
    screen,
    orientation,
    orbitPaused,
    zenMode,
    isPortrait,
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
    roomIdentity,
    roomSnapshot,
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
    let followUpTimer: number | null = null;
    const timer = window.setTimeout(async () => {
      try {
        const client = await getAiClient();
        const latestState = engineRef.current.getState();
        const suggestion = await client.requestMove(
          latestState.fen,
          matchConfig.difficulty,
          false,
          latestState.skills
        );
        if (cancelled) return;
        setAiThinking(false);
        if (suggestion) {
          if (suggestion.skillCast) {
            const cast = commitOfflineSkillCast(
              suggestion.skillCast.skillId,
              suggestion.skillCast.sourceSquare,
              suggestion.skillCast.targetSquare
            );
            if (cast && cast.actionType === 'free' && suggestion.from && suggestion.to) {
              const from = suggestion.from;
              const to = suggestion.to;
              const promotion = suggestion.promotion;
              followUpTimer = window.setTimeout(() => {
                if (!cancelled) {
                  commitOfflineMove(from, to, promotion);
                }
              }, settings.reduceMotion ? 80 : 320);
            }
          } else if (suggestion.from && suggestion.to) {
            commitOfflineMove(suggestion.from, suggestion.to, suggestion.promotion);
          }
        }
      } catch {
        if (!cancelled) setAiThinking(false);
      }
    }, delayMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (followUpTimer !== null) window.clearTimeout(followUpTimer);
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
    commitOfflineMove,
    commitOfflineSkillCast,
  ]);

  // Synchronized Online Clocks + 30s Opponent Disconnect Grace Countdown
  useEffect(() => {
    if (matchConfig.mode !== 'online' || !roomSnapshot) {
      setOpponentDisconnectSec(null);
      return;
    }

    const updateOnlineTimers = () => {
      const serverNow = roomClientRef.current?.getServerNow() ?? Date.now();
      const isUnlimited = roomSnapshot.timeControl.initialSeconds === 0;

      let wMs = roomSnapshot.clocks.whiteTimeMs;
      let bMs = roomSnapshot.clocks.blackTimeMs;
      if (!isUnlimited && roomSnapshot.status === 'playing' && roomSnapshot.clocks.turnStartedAt) {
        // clocks.whiteTimeMs/blackTimeMs in snapshot were evaluated at clocks.serverNow
        const deltaSinceSnap = Math.max(0, serverNow - roomSnapshot.clocks.serverNow);
        if (roomSnapshot.turn === 'w') wMs = Math.max(0, wMs - deltaSinceSnap);
        else bMs = Math.max(0, bMs - deltaSinceSnap);
      }
      const nextWhite = Math.ceil(wMs / 1000);
      const nextBlack = Math.ceil(bMs / 1000);
      setWhiteTimeSec((prev) => (Math.ceil(prev) === nextWhite ? prev : nextWhite));
      setBlackTimeSec((prev) => (Math.ceil(prev) === nextBlack ? prev : nextBlack));

      // Compute opponent 30s grace countdown if disconnected mid-match
      const oppSeat =
        roomIdentity?.seat === 'host' ? roomSnapshot.guest : roomSnapshot.host;
      if (
        roomSnapshot.status === 'playing' &&
        oppSeat &&
        !oppSeat.connected &&
        oppSeat.disconnectedAt !== null
      ) {
        const remainingMs = Math.max(
          0,
          roomSnapshot.disconnectGraceMs - (serverNow - oppSeat.disconnectedAt)
        );
        const nextSec = Math.ceil(remainingMs / 1000);
        setOpponentDisconnectSec((prev) => (prev === nextSec ? prev : nextSec));
      } else {
        setOpponentDisconnectSec((prev) => (prev === null ? prev : null));
      }
    };

    updateOnlineTimers();
    let subTicks = 0;
    const interval = window.setInterval(() => {
      updateOnlineTimers();
      subTicks += 1;
      if (roomSnapshot.status === 'playing' && subTicks % 4 === 0) {
        setElapsedMatchSec((s) => s + 1);
      }
    }, 250);

    return () => window.clearInterval(interval);
  }, [matchConfig.mode, roomSnapshot, roomIdentity]);

  // Offline Chess Clock tick (pauses on menu, settings modal, or game over)
  useEffect(() => {
    if (
      matchConfig.mode === 'online' ||
      screen !== 'playing' ||
      gameState.isGameOver ||
      settingsOpen ||
      fenEditorOpen
    ) {
      return;
    }

    const isUnlimited = matchConfig.timeControl.initialSeconds === 0;
    let lastTick = performance.now();
    let elapsedAcc = 0;

    const interval = window.setInterval(() => {
      if (document.hidden) {
        lastTick = performance.now();
        return;
      }
      const now = performance.now();
      const dt = (now - lastTick) / 1000;
      lastTick = now;
      elapsedAcc += dt;

      if (elapsedAcc >= 1) {
        const whole = Math.floor(elapsedAcc);
        elapsedAcc -= whole;
        setElapsedMatchSec((s) => s + whole);
      }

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
    }, 250);

    return () => window.clearInterval(interval);
  }, [
    matchConfig.mode,
    screen,
    gameState.isGameOver,
    gameState.turn,
    gameState.history.length,
    settingsOpen,
    fenEditorOpen,
    matchConfig.timeControl.initialSeconds,
  ]);

  const startOfflineMatch = useCallback((config: MatchConfig) => {
    aiClientRef.current?.cancelCurrent();
    setAiThinking(false);
    setHintLoading(false);
    setPendingPromotion(null);
    setInspectPly(null);
    setSelectedSquare(null);
    clearSkillTargeting();
    setGameOverDismissed(false);
    setRotateDismissed(false);
    setRoomSnapshot(null);
    setRoomIdentity(null);

    const startFen = config.initialFen ?? STANDARD_START_FEN;
    engineRef.current.reset(startFen, config.variant);
    const next = engineRef.current.getState();

    setMatchConfig(config);
    setGameState(next);
    setOrientation(config.mode === 'ai' ? config.playerColor : next.turn);
    setWhiteTimeSec(config.timeControl.initialSeconds);
    setBlackTimeSec(config.timeControl.initialSeconds);
    setElapsedMatchSec(0);
    setScreen('playing');

    sceneRef.current?.syncBoard(next.pieces, next.lastMove, next.checkedKingSquare);
    sceneRef.current?.syncSkillStatuses(next.skills.statuses);
    sceneRef.current?.setSelection(null, []);
    void tryLockLandscapeOrientation();
    setLiveAnnouncement('Match started.');
  }, [clearSkillTargeting]);

  const handleStartFromFen = useCallback(
    (fen: string) => {
      setFenEditorOpen(false);
      startOfflineMatch({
        ...matchConfig,
        mode: matchConfig.mode === 'online' ? 'local' : matchConfig.mode,
        initialFen: fen,
      });
    },
    [matchConfig, startOfflineMatch]
  );

  const handleCreateOnlineRoom = useCallback(
    (params: {
      displayName: string;
      timeControlId: string;
      hostColorChoice: PlayerColorChoice;
      variant: RuleVariant;
    }) => {
      setRoomError(null);
      const client = ensureRoomClient();
      client.createRoom(
        params.displayName,
        params.timeControlId,
        params.hostColorChoice,
        params.variant
      );
    },
    [ensureRoomClient]
  );

  const handleJoinOnlineRoom = useCallback(
    (params: { roomCode: string; displayName: string }) => {
      setRoomError(null);
      const client = ensureRoomClient();
      client.joinRoom(params.roomCode, params.displayName);
    },
    [ensureRoomClient]
  );

  const handleInspectPly = useCallback((ply: number | null) => {
    setInspectPly(ply);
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
    if (matchConfig.mode === 'online') return;
    aiClientRef.current?.cancelCurrent();
    setAiThinking(false);
    setPendingPromotion(null);
    setInspectPly(null);
    setSelectedSquare(null);
    clearSkillTargeting();

    const current = engineRef.current.getState();
    const steps =
      matchConfig.mode === 'ai' &&
      current.turn === matchConfig.playerColor &&
      !current.skills[current.turn].skillCastThisTurn &&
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
    sceneRef.current?.syncSkillStatuses(next.skills.statuses);
    sceneRef.current?.setSelection(null, []);
    setLiveAnnouncement('Action undone.');
  }, [matchConfig, clearSkillTargeting]);

  const handleHint = useCallback(async () => {
    if (matchConfig.mode === 'online') return;
    if (gameState.isGameOver || aiThinking || hintLoading || inspectPly !== null) return;
    setHintLoading(true);
    try {
      const client = await getAiClient();
      const suggestion = await client.requestMove(gameState.fen, 'master', true, gameState.skills);
      if (suggestion && suggestion.from && suggestion.to) {
        sceneRef.current?.setHintArrow({ from: suggestion.from, to: suggestion.to });
        setLiveAnnouncement(`Hint suggests ${suggestion.from} to ${suggestion.to}.`);
      }
    } finally {
      setHintLoading(false);
    }
  }, [matchConfig.mode, gameState.isGameOver, gameState.fen, gameState.skills, aiThinking, hintLoading, inspectPly, getAiClient]);

  const handleKeyboardMoveSubmit = useCallback(
    (input: string): string | null => {
      if (matchConfig.mode === 'online') {
        const room = roomSnapshotRef.current;
        const id = roomIdentityRef.current;
        const myColor = id && room ? (id.seat === 'host' ? room.host.color : room.guest?.color) : null;
        if (!room || !myColor || room.turn !== myColor) {
          return 'Wait for your opponent to move.';
        }
        // Validate on a scratch engine copy so local state stays authoritative to server
        const probe = new ChessGameEngine(room.fen, room.variant);
        probe.hydrateFromSnapshot(room.fen, room.initialFen, room.history, room.skills);
        const parsed = probe.tryMoveFromInput(input);
        if (parsed.error) return parsed.error;
        if (parsed.needsPromotion) {
          setPendingPromotion({
            from: parsed.needsPromotion.from,
            to: parsed.needsPromotion.to,
            color: room.turn,
          });
          return null;
        }
        if (parsed.move) {
          roomClientRef.current?.makeMove(
            parsed.move.from,
            parsed.move.to,
            room.history.length,
            parsed.move.promotion
          );
        }
        return null;
      }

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
        setInspectPly(null);

        const inc = matchConfig.timeControl.incrementSeconds;
        if (inc > 0 && matchConfig.timeControl.initialSeconds > 0) {
          if (result.move.color === 'w') setWhiteTimeSec((t) => t + inc);
          else setBlackTimeSec((t) => t + inc);
        }

        sceneRef.current?.animateMove(result.move, nextState.pieces, nextState.checkedKingSquare);
        sceneRef.current?.syncSkillStatuses(nextState.skills.statuses);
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
    if (matchConfig.mode === 'online') {
      roomClientRef.current?.resign();
      return;
    }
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
    if (matchConfig.mode === 'online') {
      roomClientRef.current?.offerDraw();
      setLiveAnnouncement('Draw offer sent to opponent.');
      return;
    }
    aiClientRef.current?.cancelCurrent();
    engineRef.current.agreeDraw();
    const next = engineRef.current.getState();
    setGameState(next);
    setGameOverDismissed(false);
    soundRef.current.playDraw();
    setLiveAnnouncement('Match ended in an agreed draw.');
  }, [matchConfig.mode]);

  const handleReturnToMenu = useCallback(() => {
    if (matchConfig.mode === 'online' || roomSnapshotRef.current) {
      roomClientRef.current?.leaveRoom();
      saveStoredRoomSession(null);
      setRoomSnapshot(null);
      setRoomIdentity(null);
      setRoomQueryParam(null);
      lastRoomMatchCountRef.current = 0;
    }
    aiClientRef.current?.cancelCurrent();
    setAiThinking(false);
    setInspectPly(null);
    setPendingPromotion(null);
    setSelectedSquare(null);
    clearSkillTargeting();
    setZenMode(false);
    setScreen('menu');
    engineRef.current.reset(STANDARD_START_FEN, 'classic');
    const fresh = engineRef.current.getState();
    setGameState(fresh);
    sceneRef.current?.syncBoard(fresh.pieces, null, null);
    sceneRef.current?.syncSkillStatuses([]);
  }, [matchConfig.mode, clearSkillTargeting]);

  const isOnlineRoom = matchConfig.mode === 'online' && roomSnapshot !== null;
  const onlineMyColor =
    roomIdentity && roomSnapshot
      ? roomIdentity.seat === 'host'
        ? roomSnapshot.host.color
        : (roomSnapshot.guest?.color ?? null)
      : null;

  const whiteLabel = isOnlineRoom
    ? roomSnapshot.host.color === 'w'
      ? `${roomSnapshot.host.name}${roomIdentity?.seat === 'host' ? ' (You)' : ''}`
      : `${roomSnapshot.guest?.name ?? 'Guest'}${roomIdentity?.seat === 'guest' ? ' (You)' : ''}`
    : matchConfig.mode === 'ai'
      ? matchConfig.playerColor === 'w'
        ? 'You'
        : `Engine (${DIFFICULTY_PRESETS[matchConfig.difficulty].label})`
      : 'White Player';

  const blackLabel = isOnlineRoom
    ? roomSnapshot.host.color === 'b'
      ? `${roomSnapshot.host.name}${roomIdentity?.seat === 'host' ? ' (You)' : ''}`
      : `${roomSnapshot.guest?.name ?? 'Guest'}${roomIdentity?.seat === 'guest' ? ' (You)' : ''}`
    : matchConfig.mode === 'ai'
      ? matchConfig.playerColor === 'b'
        ? 'You'
        : `Engine (${DIFFICULTY_PRESETS[matchConfig.difficulty].label})`
      : 'Black Player';

  const myRematchRequested = isOnlineRoom
    ? roomIdentity?.seat === 'host'
      ? roomSnapshot.rematchVotes.host
      : roomSnapshot.rematchVotes.guest
    : false;
  const opponentRematchRequested = isOnlineRoom
    ? roomIdentity?.seat === 'host'
      ? roomSnapshot.rematchVotes.guest
      : roomSnapshot.rematchVotes.host
    : false;
  const opponentConnected = isOnlineRoom
    ? roomIdentity?.seat === 'host'
      ? Boolean(roomSnapshot.guest?.connected)
      : roomSnapshot.host.connected
    : true;

  const showRotatePrompt =
    screen === 'playing' && isPortrait && isTouchDevice() && !rotateDismissed;

  return (
    <div
      className={`app-shell ${screen !== 'playing' ? 'app-shell--menu' : ''} ${zenMode ? 'app-shell--zen' : ''}`}
    >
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

      {/* Main Menu, Pre-Game Room Lobby, OR Landscape In-Game HUD */}
      {screen === 'menu' ? (
        <MainMenu
          autoFlipDefault={settings.autoFlipLocal}
          orbitPaused={orbitPaused}
          initialInviteCode={initialInviteCode}
          roomError={roomError}
          roomConnecting={connectionState === 'connecting'}
          onClearRoomError={() => setRoomError(null)}
          onToggleOrbit={() => setOrbitPaused((p) => !p)}
          onStartMatch={startOfflineMatch}
          onCreateOnlineRoom={handleCreateOnlineRoom}
          onJoinOnlineRoom={handleJoinOnlineRoom}
          onOpenFenEditor={() => setFenEditorOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      ) : screen === 'lobby' && roomSnapshot && roomIdentity ? (
        <RoomLobby
          room={roomSnapshot}
          identity={roomIdentity}
          connectionState={connectionState}
          errorMessage={roomError}
          onToggleReady={(ready) => roomClientRef.current?.setReady(ready)}
          onSwapColors={() => roomClientRef.current?.swapColors()}
          onSetVariant={(v) => roomClientRef.current?.setVariant(v)}
          onStartMatch={() => roomClientRef.current?.startMatch()}
          onLeaveRoom={handleReturnToMenu}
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
            isFullscreen={isFullscreen}
            zenMode={zenMode}
            showRotatePrompt={showRotatePrompt}
            isOnlineRoom={isOnlineRoom}
            onlineRoomCode={roomSnapshot?.roomCode ?? null}
            onlineMyColor={onlineMyColor}
            connectionState={connectionState}
            opponentDisconnectCountdownSec={opponentDisconnectSec}
            drawOfferFrom={roomSnapshot?.drawOfferFrom ?? null}
            canUndo={engineRef.current.canUndo()}
            onDismissRotatePrompt={() => setRotateDismissed(true)}
            onToggleFullscreen={() => void toggleFullscreen()}
            onToggleZen={() => setZenMode((z) => !z)}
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
            onRespondDraw={(accept) => roomClientRef.current?.respondDraw(accept)}
            onResign={handleResign}
            onMainMenu={handleReturnToMenu}
            onKeyboardMoveSubmit={handleKeyboardMoveSubmit}
            selectedSquare={selectedSquare}
            skillTargeting={skillTargeting}
            skillControlColor={
              isOnlineRoom
                ? (onlineMyColor ?? 'w')
                : matchConfig.mode === 'ai'
                  ? matchConfig.playerColor
                  : gameState.turn
            }
            canCastPieceSkill={(skillId, src) => engineRef.current.canCastSkill(skillId, src)}
            onArmSkill={handleArmSkill}
            onCastSelfSkill={(skillId, src) => {
              dispatchSkillCast(skillId, src, src);
            }}
            onCancelSkillTargeting={clearSkillTargeting}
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
            dispatchMove(from, to, piece);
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
        isOnlineRoom={isOnlineRoom}
        myRematchRequested={myRematchRequested}
        opponentRematchRequested={opponentRematchRequested}
        opponentConnected={opponentConnected}
        onRematch={() => {
          if (isOnlineRoom) {
            roomClientRef.current?.requestRematch();
          } else {
            startOfflineMatch({ ...matchConfig, initialFen: undefined });
          }
        }}
        onMainMenu={handleReturnToMenu}
        onReviewBoard={() => setGameOverDismissed(true)}
      />
    </div>
  );
}
