import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createSharedPieceGeometries, type PieceGeometrySet } from './pieceGeometries';
import { SCENE_THEMES } from './themes';
import { TextureCache } from './textureGenerator';
import { EffectsManager } from '../effects/effectsManager';
import type {
  BoardPiece,
  CameraMode,
  ChessMoveRecord,
  PieceColor,
  PieceStatusEffect,
  PieceType,
  QualityPreset,
  SkillCastRecord,
  ThemeId,
} from '../types';
import { SKILL_CATALOG } from '../engine/skills';
import type { LegalMoveOption } from '../engine/chessEngine';

export interface ChessSceneCallbacks {
  onSquareSelect: (square: string) => void;
  onMoveAttempt: (from: string, to: string) => void;
  onSkillTargetSelect?: (square: string) => void;
  onCancelSkillTarget?: () => void;
  onPiecePicked?: () => void;
}

interface PieceVisual {
  square: string;
  type: PieceType;
  color: PieceColor;
  mesh: THREE.Mesh;
}

interface ActivePieceAnim {
  mesh: THREE.Mesh;
  start: THREE.Vector3;
  end: THREE.Vector3;
  elapsed: number;
  duration: number;
  peakHeight: number;
  bounceBack?: boolean;
  onImpact?: () => void;
  impactFired: boolean;
}

const SQUARE_SIZE = 1.0;
const BOARD_OFFSET = 3.5;

const QUALITY_CONFIG: Record<
  QualityPreset,
  { maxDpr: number; shadowSize: number; shadows: boolean; bloom: boolean }
> = {
  low: { maxDpr: 1.0, shadowSize: 512, shadows: false, bloom: false },
  medium: { maxDpr: 1.25, shadowSize: 512, shadows: true, bloom: false },
  high: { maxDpr: 1.5, shadowSize: 1024, shadows: true, bloom: true },
  ultra: { maxDpr: 2.0, shadowSize: 2048, shadows: true, bloom: true },
};

export function squareToWorld(square: string, out = new THREE.Vector3()): THREE.Vector3 {
  const file = square.charCodeAt(0) - 97; // a=0..h=7
  const rank = parseInt(square[1], 10) - 1; // 1=0..8=7
  return out.set((file - BOARD_OFFSET) * SQUARE_SIZE, 0, (BOARD_OFFSET - rank) * SQUARE_SIZE);
}

export function worldToSquare(x: number, z: number): string | null {
  const file = Math.round(x / SQUARE_SIZE + BOARD_OFFSET);
  const rank = Math.round(BOARD_OFFSET - z / SQUARE_SIZE);
  if (file < 0 || file > 7 || rank < 0 || rank > 7) return null;
  return `${String.fromCharCode(97 + file)}${rank + 1}`;
}

/**
 * High-polish Three.js 3D Chess Renderer with Procedural PBR Materials.
 * Optimizations:
 * - Single draw-call non-repeating 8x8 procedural board atlas (albedo + roughness + bump).
 * - Shared Staunton BufferGeometries (with cylindrical UVs + felt base pad group) & materials.
 * - Procedural TextureCache with quality-scaled resolution/anisotropy and clean disposal.
 * - Lightweight PMREM RoomEnvironment for crisp studio reflections on marble, lacquer, and brass.
 * - Pre-allocated EffectsManager particle & ring pools (zero runtime allocations).
 * - Clamped DPR, quality-gated selective UnrealBloomPass, and visibilitychange loop pausing.
 */
export class ChessSceneRenderer {
  private readonly container: HTMLElement;
  private readonly callbacks: ChessSceneCallbacks;

  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;

  private readonly pieceGeoms: PieceGeometrySet;
  private readonly textureCache: TextureCache;
  private readonly effects: EffectsManager;

  // Shared PBR materials (updated in place from cached procedural texture bundles)
  private readonly whitePieceMat: THREE.MeshPhysicalMaterial;
  private readonly blackPieceMat: THREE.MeshPhysicalMaterial;
  private readonly feltMat: THREE.MeshStandardMaterial;
  private readonly boardSurfaceMat: THREE.MeshPhysicalMaterial;
  private readonly frameMat: THREE.MeshStandardMaterial;
  private readonly trimMat: THREE.MeshPhysicalMaterial;
  private readonly tabletopMat: THREE.MeshStandardMaterial;

  // Lights
  private readonly ambientLight: THREE.AmbientLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly boardGlowLight: THREE.PointLight;

  // Board groups & coordinate textures
  private readonly boardGroup = new THREE.Group();
  private readonly pieceGroup = new THREE.Group();
  private readonly overlayGroup = new THREE.Group();
  private readonly coordPlanes: THREE.Mesh[] = [];
  private readonly coordTextures: THREE.CanvasTexture[] = [];

  // Overlays (reused, never recreated during play)
  private readonly selectedHighlight: THREE.Mesh;
  private readonly lastMoveFromHighlight: THREE.Mesh;
  private readonly lastMoveToHighlight: THREE.Mesh;
  private readonly checkAuraMesh: THREE.Mesh;
  private readonly checkAuraMat: THREE.MeshBasicMaterial;
  private readonly legalDots: THREE.Mesh[] = [];
  private readonly captureRings: THREE.Mesh[] = [];
  private readonly legalDotGeom: THREE.CircleGeometry;
  private readonly legalDotMat: THREE.MeshBasicMaterial;
  private readonly captureRingGeom: THREE.RingGeometry;
  private readonly captureRingMat: THREE.MeshBasicMaterial;
  private readonly highlightGeom: THREE.PlaneGeometry;
  private readonly selectedMat: THREE.MeshBasicMaterial;
  private readonly lastMoveMat: THREE.MeshBasicMaterial;

  // Pooled Skill Targeting Runes & Status Auras (Shield/Aegis domes + Freeze/Disarm rings)
  private readonly skillTargetRings: THREE.Mesh[] = [];
  private readonly skillTargetMat: THREE.MeshBasicMaterial;
  private skillTargetSquares: string[] = [];

  private readonly shieldDomeGeom: THREE.IcosahedronGeometry;
  private readonly shieldDomeMat: THREE.MeshBasicMaterial;
  private readonly aegisDomeMat: THREE.MeshBasicMaterial;
  private readonly shieldDomes: THREE.Mesh[] = [];

  private readonly statusRingGeom: THREE.RingGeometry;
  private readonly freezeRingMat: THREE.MeshBasicMaterial;
  private readonly disarmRingMat: THREE.MeshBasicMaterial;
  private readonly statusRings: THREE.Mesh[] = [];
  private activeStatuses: PieceStatusEffect[] = [];

  // Hint 3D arrow (shaft + cone)
  private readonly hintGroup = new THREE.Group();
  private readonly hintShaft: THREE.Mesh;
  private readonly hintHead: THREE.Mesh;
  private readonly hintMat: THREE.MeshBasicMaterial;

  // Drag ghost preview
  private readonly ghostMesh: THREE.Mesh;
  private readonly ghostMat: THREE.MeshBasicMaterial;

  // Live pieces & animations
  private piecesBySquare = new Map<string, PieceVisual>();
  private activeAnims: ActivePieceAnim[] = [];
  private delayedRemoval: { mesh: THREE.Mesh; remaining: number } | null = null;

  // Pointer & drag interaction
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly boardPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly dragHitPoint = new THREE.Vector3();

  private interactionEnabled = true;
  private draggableColor: PieceColor | 'both' | null = 'w';
  private selectedSquare: string | null = null;
  private legalTargets: LegalMoveOption[] = [];
  private draggingVisual: PieceVisual | null = null;
  private dragStartClient = { x: 0, y: 0 };
  private isActivelyDragging = false;
  private hoveredLegalSquare: string | null = null;

  // Camera state
  private theme: ThemeId = 'obsidian';
  private quality: QualityPreset = 'medium';
  private cameraMode: CameraMode = '3d';
  private orientation: PieceColor = 'w';
  private idleOrbit = true;
  private idleOrbitPaused = false;
  private zenMode = false;
  private landscapeWings = false;
  private reduceMotion = false;
  private checkmateOrbit = false;
  private checkmateTarget = new THREE.Vector3();
  private orbitAngle = 0;
  private userYawOffset = 0;
  private isOrbitDragging = false;
  private orbitDragLastX = 0;

  private readonly currentCamPos = new THREE.Vector3(0, 9.2, 9.4);
  private readonly targetCamPos = new THREE.Vector3(0, 9.2, 9.4);
  private readonly currentCamLook = new THREE.Vector3(0, 0, 0);
  private readonly targetCamLook = new THREE.Vector3(0, 0, 0);

  // Lifecycle & throttling
  private rafId: number | null = null;
  private lastFrameTime = 0;
  private elapsedClock = 0;
  private isTabHidden = false;
  private isModalCovered = false;
  private sceneDirty = true;
  private disposed = false;
  private resizeTimer: number | null = null;
  private resizeObserver: ResizeObserver | null = null;

  constructor(container: HTMLElement, callbacks: ChessSceneCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    this.scene = new THREE.Scene();
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 80);
    this.camera.position.copy(this.currentCamPos);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.94;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // Update shadow map only when pieces move or board syncs (0 shadow GPU cost while thinking)
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.container.appendChild(this.renderer.domElement);

    // Lightweight procedural studio environment map for marble, lacquer, and brass speculars
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const roomEnv = new RoomEnvironment();
      this.envRenderTarget = pmrem.fromScene(roomEnv, 0.04);
      this.scene.environment = this.envRenderTarget.texture;
      roomEnv.dispose();
      pmrem.dispose();
    } catch {
      // Fallback cleanly to directional studio lights if PMREM is unavailable
    }

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.textureCache = new TextureCache(maxAniso);
    this.pieceGeoms = createSharedPieceGeometries();
    this.effects = new EffectsManager();
    this.scene.add(this.boardGroup, this.pieceGroup, this.overlayGroup, this.effects.group);

    // Shared PBR materials driven by procedural textures (base color white so albedo map carries true color)
    const palette = SCENE_THEMES[this.theme];
    this.whitePieceMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      emissive: palette.whitePieceEmissive,
      roughness: 1.0,
      metalness: palette.pieceMetalness,
      clearcoat: palette.pieceClearcoat,
      clearcoatRoughness: 0.24,
      bumpScale: 0.036,
      envMapIntensity: palette.envMapIntensity,
    });
    this.blackPieceMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      emissive: palette.blackPieceEmissive,
      roughness: 1.0,
      metalness: palette.pieceMetalness + 0.06,
      clearcoat: palette.pieceClearcoat,
      clearcoatRoughness: 0.22,
      bumpScale: 0.04,
      envMapIntensity: palette.envMapIntensity,
    });
    this.feltMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.96,
      metalness: 0.0,
      bumpScale: 0.016,
      envMapIntensity: 0.25,
    });
    this.boardSurfaceMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 1.0,
      metalness: 0.08,
      clearcoat: palette.boardClearcoat,
      clearcoatRoughness: 0.16,
      bumpScale: 0.018,
      envMapIntensity: palette.envMapIntensity,
    });
    this.frameMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 1.0,
      metalness: 0.16,
      bumpScale: 0.02,
      envMapIntensity: palette.envMapIntensity * 0.75,
    });
    this.trimMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 1.0,
      metalness: 0.88,
      clearcoat: 0.25,
      clearcoatRoughness: 0.22,
      bumpScale: 0.012,
      envMapIntensity: palette.envMapIntensity * 1.35,
    });
    this.tabletopMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 1.0,
      metalness: 0.04,
      bumpScale: 0.024,
      transparent: true,
      depthWrite: false,
      envMapIntensity: palette.envMapIntensity * 0.45,
    });

    // Studio three-point lighting
    this.ambientLight = new THREE.AmbientLight(palette.ambientLightColor, palette.ambientIntensity);
    this.scene.add(this.ambientLight);

    this.keyLight = new THREE.DirectionalLight(palette.keyLightColor, palette.keyLightIntensity);
    this.keyLight.position.set(6.5, 13.5, 7.5);
    this.keyLight.shadow.camera.left = -6.2;
    this.keyLight.shadow.camera.right = 6.2;
    this.keyLight.shadow.camera.top = 6.2;
    this.keyLight.shadow.camera.bottom = -6.2;
    this.keyLight.shadow.camera.near = 2;
    this.keyLight.shadow.camera.far = 28;
    this.keyLight.shadow.bias = -0.0005;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(palette.rimLightColor, palette.rimLightIntensity);
    this.rimLight.position.set(-8, 7.5, -7.5);
    this.scene.add(this.rimLight);

    this.boardGlowLight = new THREE.PointLight(palette.accentGlow, 0.22, 16, 1.8);
    this.boardGlowLight.position.set(0, 3.6, 0);
    this.scene.add(this.boardGlowLight);

    this.buildBoardGeometry();

    // Shared overlay geometries & materials
    this.highlightGeom = new THREE.PlaneGeometry(0.96, 0.96);
    this.highlightGeom.rotateX(-Math.PI / 2);

    this.selectedMat = new THREE.MeshBasicMaterial({
      color: palette.accentGlow,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
    });
    this.lastMoveMat = new THREE.MeshBasicMaterial({
      color: palette.lastMoveTint,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
    });

    this.selectedHighlight = new THREE.Mesh(this.highlightGeom, this.selectedMat);
    this.selectedHighlight.position.y = 0.012;
    this.selectedHighlight.visible = false;

    this.lastMoveFromHighlight = new THREE.Mesh(this.highlightGeom, this.lastMoveMat);
    this.lastMoveFromHighlight.position.y = 0.01;
    this.lastMoveFromHighlight.visible = false;

    this.lastMoveToHighlight = new THREE.Mesh(this.highlightGeom, this.lastMoveMat);
    this.lastMoveToHighlight.position.y = 0.01;
    this.lastMoveToHighlight.visible = false;

    // Crimson check danger aura beneath threatened King
    const checkGeom = new THREE.RingGeometry(0.32, 0.56, 36);
    checkGeom.rotateX(-Math.PI / 2);
    this.checkAuraMat = new THREE.MeshBasicMaterial({
      color: palette.dangerGlow,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.checkAuraMesh = new THREE.Mesh(checkGeom, this.checkAuraMat);
    this.checkAuraMesh.position.y = 0.022;
    this.checkAuraMesh.visible = false;

    this.overlayGroup.add(
      this.selectedHighlight,
      this.lastMoveFromHighlight,
      this.lastMoveToHighlight,
      this.checkAuraMesh
    );

    // Pre-allocate 28 legal move dots and 12 capture rings
    this.legalDotGeom = new THREE.CircleGeometry(0.145, 22);
    this.legalDotGeom.rotateX(-Math.PI / 2);
    this.legalDotMat = new THREE.MeshBasicMaterial({
      color: palette.legalDotColor,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    for (let i = 0; i < 28; i++) {
      const dot = new THREE.Mesh(this.legalDotGeom, this.legalDotMat);
      dot.position.y = 0.024;
      dot.visible = false;
      this.legalDots.push(dot);
      this.overlayGroup.add(dot);
    }

    this.captureRingGeom = new THREE.RingGeometry(0.37, 0.48, 28);
    this.captureRingGeom.rotateX(-Math.PI / 2);
    this.captureRingMat = new THREE.MeshBasicMaterial({
      color: palette.captureRingColor,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    for (let i = 0; i < 12; i++) {
      const ring = new THREE.Mesh(this.captureRingGeom, this.captureRingMat);
      ring.position.y = 0.024;
      ring.visible = false;
      this.captureRings.push(ring);
      this.overlayGroup.add(ring);
    }

    // Pre-allocate 20 Skill Targeting Rune Rings
    this.skillTargetMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    for (let i = 0; i < 20; i++) {
      const rune = new THREE.Mesh(this.captureRingGeom, this.skillTargetMat);
      rune.position.y = 0.03;
      rune.visible = false;
      this.skillTargetRings.push(rune);
      this.overlayGroup.add(rune);
    }

    // Pre-allocate 8 Translucent Barrier Domes (Shield & Sovereign Aegis)
    this.shieldDomeGeom = new THREE.IcosahedronGeometry(0.48, 1);
    this.shieldDomeMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.3,
      wireframe: true,
      depthWrite: false,
    });
    this.aegisDomeMat = new THREE.MeshBasicMaterial({
      color: 0xf2c974,
      transparent: true,
      opacity: 0.36,
      wireframe: true,
      depthWrite: false,
    });
    for (let i = 0; i < 8; i++) {
      const dome = new THREE.Mesh(this.shieldDomeGeom, this.shieldDomeMat);
      dome.visible = false;
      this.shieldDomes.push(dome);
      this.overlayGroup.add(dome);
    }

    // Pre-allocate 8 Status Base Rings (Freeze crystalline ring / Disarm ring / Low-quality barrier fallback)
    this.statusRingGeom = new THREE.RingGeometry(0.32, 0.49, 6);
    this.statusRingGeom.rotateX(-Math.PI / 2);
    this.freezeRingMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.disarmRingMat = new THREE.MeshBasicMaterial({
      color: 0xf472b6,
      transparent: true,
      opacity: 0.84,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    for (let i = 0; i < 8; i++) {
      const sr = new THREE.Mesh(this.statusRingGeom, this.freezeRingMat);
      sr.position.y = 0.026;
      sr.visible = false;
      this.statusRings.push(sr);
      this.overlayGroup.add(sr);
    }

    // Hint 3D arrow
    this.hintMat = new THREE.MeshBasicMaterial({
      color: palette.hintColor,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    this.hintShaft = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.05, 1), this.hintMat);
    this.hintHead = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.36, 4), this.hintMat);
    this.hintHead.rotation.x = Math.PI / 2;
    this.hintGroup.add(this.hintShaft, this.hintHead);
    this.hintGroup.visible = false;
    this.overlayGroup.add(this.hintGroup);

    // Translucent drag-and-drop ghost preview
    this.ghostMat = new THREE.MeshBasicMaterial({
      color: palette.accentGlow,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
    });
    this.ghostMesh = new THREE.Mesh(this.pieceGeoms.geometries.p, this.ghostMat);
    this.ghostMesh.visible = false;
    this.overlayGroup.add(this.ghostMesh);

    this.applyTheme(this.theme);
    this.applyQuality(this.quality);
    this.handleResizeNow();
    this.bindEvents();
    this.startLoop();
  }

  private buildBoardGeometry(): void {
    // Single draw-call 8x8 playing surface driven by non-repeating procedural PBR atlas
    const boardTop = new THREE.Mesh(
      new THREE.BoxGeometry(8.0, 0.16, 8.0),
      [
        this.frameMat,
        this.frameMat,
        this.boardSurfaceMat, // +Y playing surface
        this.frameMat,
        this.frameMat,
        this.frameMat,
      ]
    );
    boardTop.position.y = -0.08;
    boardTop.receiveShadow = true;
    this.boardGroup.add(boardTop);

    // Architectural outer bezel frame with wood/stone procedural PBR texture
    const outerFrame = new THREE.Mesh(new THREE.BoxGeometry(9.2, 0.36, 9.2), this.frameMat);
    outerFrame.position.y = -0.26;
    outerFrame.receiveShadow = true;
    this.boardGroup.add(outerFrame);

    // Recessed brushed brass / aged bronze inner inlay rim surrounding the 8x8 tiles
    const trimBars: Array<[number, number, number, number, number, number]> = [
      [8.22, 0.045, 0.095, 0, 0.0, 4.065],
      [8.22, 0.045, 0.095, 0, 0.0, -4.065],
      [0.095, 0.045, 8.22, 4.065, 0.0, 0],
      [0.095, 0.045, 8.22, -4.065, 0.0, 0],
    ];
    for (const [w, h, d, x, y, z] of trimBars) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this.trimMat);
      bar.position.set(x, y, z);
      bar.receiveShadow = true;
      this.boardGroup.add(bar);
    }

    // Outer subtle brass hairline bevel around frame edge
    const outerTrimBars: Array<[number, number, number, number, number, number]> = [
      [9.24, 0.03, 0.045, 0, -0.075, 4.6],
      [9.24, 0.03, 0.045, 0, -0.075, -4.6],
      [0.045, 0.03, 9.24, 4.6, -0.075, 0],
      [0.045, 0.03, 9.24, -4.6, -0.075, 0],
    ];
    for (const [w, h, d, x, y, z] of outerTrimBars) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this.trimMat);
      bar.position.set(x, y, z);
      this.boardGroup.add(bar);
    }

    // Textured oak / slate / leather tabletop with radial alpha fade into background void
    const tabletop = new THREE.Mesh(new THREE.PlaneGeometry(34, 34), this.tabletopMat);
    tabletop.rotation.x = -Math.PI / 2;
    tabletop.position.y = -0.445;
    tabletop.receiveShadow = true;
    this.boardGroup.add(tabletop);

    this.buildCoordinateLabels();
  }

  private buildCoordinateLabels(): void {
    const files = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
    const ranks = ['1', '2', '3', '4', '5', '6', '7', '8'];
    const stripGeom = new THREE.PlaneGeometry(8.0, 0.36);
    stripGeom.rotateX(-Math.PI / 2);

    const makeStrip = (labels: string[], x: number, z: number, rotY: number) => {
      const canvas = document.createElement('canvas');
      canvas.width = 1024;
      canvas.height = 96;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
      this.coordTextures.push(tex);

      const redraw = (palette: (typeof SCENE_THEMES)[ThemeId]) => {
        ctx.clearRect(0, 0, 1024, 96);
        ctx.font = '600 42px Georgia, "Palatino Linotype", serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        for (let i = 0; i < 8; i++) {
          const cx = i * 128 + 64;
          const cy = 48;
          // Recessed engraved shadow + top specular highlight bevel illusion
          ctx.fillStyle = palette.coordEngraveShadow;
          ctx.fillText(labels[i], cx, cy - 2);
          ctx.fillStyle = palette.coordEngraveHighlight;
          ctx.fillText(labels[i], cx, cy + 2);
          ctx.fillStyle = palette.coordTextColor;
          ctx.fillText(labels[i], cx, cy);
        }
        tex.needsUpdate = true;
      };

      redraw(SCENE_THEMES[this.theme]);

      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(stripGeom.clone(), mat);
      mesh.position.set(x, -0.072, z);
      mesh.rotation.y = rotY;
      mesh.userData.redraw = redraw;
      this.boardGroup.add(mesh);
      this.coordPlanes.push(mesh);
    };

    // South edge: A-H; West edge: 1 (bottom-left by White) to 8 (top-left by Black)
    makeStrip(files, 0, 4.35, 0);
    makeStrip(ranks, -4.35, 0, Math.PI / 2);
  }

  private redrawCoordinateTextures(): void {
    const palette = SCENE_THEMES[this.theme];
    for (const plane of this.coordPlanes) {
      if (typeof plane.userData.redraw === 'function') {
        plane.userData.redraw(palette);
      }
    }
  }

  private applyProceduralPbrTextures(): void {
    const p = SCENE_THEMES[this.theme];
    const bundle = this.textureCache.getBundle(this.theme, this.quality);
    const { spec } = bundle;
    const envScale = this.quality === 'low' ? 0.45 : this.quality === 'medium' ? 0.75 : 1.0;

    // 1. 8x8 Non-Repeating Board Surface
    this.boardSurfaceMat.map = bundle.board.map;
    this.boardSurfaceMat.roughnessMap = bundle.board.roughnessMap;
    this.boardSurfaceMat.roughness = bundle.board.roughnessMap ? 1.0 : 0.36;
    this.boardSurfaceMat.bumpMap = bundle.board.bumpMap;
    this.boardSurfaceMat.clearcoat = spec.useClearcoat ? p.boardClearcoat : 0;
    this.boardSurfaceMat.envMapIntensity = p.envMapIntensity * envScale;
    this.boardSurfaceMat.needsUpdate = true;

    // 2. Outer Board Frame
    this.frameMat.map = bundle.frame.map;
    this.frameMat.roughnessMap = bundle.frame.roughnessMap;
    this.frameMat.roughness = bundle.frame.roughnessMap ? 1.0 : 0.5;
    this.frameMat.bumpMap = bundle.frame.bumpMap;
    this.frameMat.envMapIntensity = p.envMapIntensity * 0.72 * envScale;
    this.frameMat.needsUpdate = true;

    // 3. Brushed Brass / Bronze Trim
    this.trimMat.map = bundle.trim.map;
    this.trimMat.roughnessMap = bundle.trim.roughnessMap;
    this.trimMat.roughness = bundle.trim.roughnessMap ? 1.0 : 0.3;
    this.trimMat.bumpMap = bundle.trim.bumpMap;
    this.trimMat.clearcoat = spec.useClearcoat ? 0.25 : 0;
    this.trimMat.envMapIntensity = p.envMapIntensity * 1.35 * envScale;
    this.trimMat.needsUpdate = true;

    // 4. Sculpted Pieces (White & Black) + Felt Base Pad
    this.whitePieceMat.map = bundle.whitePiece.map;
    this.whitePieceMat.roughnessMap = bundle.whitePiece.roughnessMap;
    this.whitePieceMat.roughness = bundle.whitePiece.roughnessMap ? 1.0 : p.pieceRoughness;
    this.whitePieceMat.bumpMap = bundle.whitePiece.bumpMap;
    this.whitePieceMat.emissive.setHex(p.whitePieceEmissive);
    this.whitePieceMat.metalness = p.pieceMetalness;
    this.whitePieceMat.clearcoat = spec.useClearcoat ? p.pieceClearcoat : 0;
    this.whitePieceMat.envMapIntensity = p.envMapIntensity * envScale;
    this.whitePieceMat.needsUpdate = true;

    this.blackPieceMat.map = bundle.blackPiece.map;
    this.blackPieceMat.roughnessMap = bundle.blackPiece.roughnessMap;
    this.blackPieceMat.roughness = bundle.blackPiece.roughnessMap ? 1.0 : p.pieceRoughness;
    this.blackPieceMat.bumpMap = bundle.blackPiece.bumpMap;
    this.blackPieceMat.emissive.setHex(p.blackPieceEmissive);
    this.blackPieceMat.metalness = p.pieceMetalness + 0.06;
    this.blackPieceMat.clearcoat = spec.useClearcoat ? p.pieceClearcoat : 0;
    this.blackPieceMat.envMapIntensity = p.envMapIntensity * envScale;
    this.blackPieceMat.needsUpdate = true;

    this.feltMat.map = bundle.felt.map;
    this.feltMat.roughnessMap = bundle.felt.roughnessMap;
    this.feltMat.bumpMap = bundle.felt.bumpMap;
    this.feltMat.needsUpdate = true;

    // 5. Radial-Faded Textured Tabletop
    this.tabletopMat.map = bundle.tabletop.map;
    this.tabletopMat.roughnessMap = bundle.tabletop.roughnessMap;
    this.tabletopMat.roughness = bundle.tabletop.roughnessMap ? 1.0 : 0.78;
    this.tabletopMat.bumpMap = bundle.tabletop.bumpMap;
    this.tabletopMat.alphaMap = bundle.tabletopAlpha;
    this.tabletopMat.envMapIntensity = p.envMapIntensity * 0.42 * envScale;
    this.tabletopMat.needsUpdate = true;

    for (const tex of this.coordTextures) {
      tex.anisotropy = spec.anisotropy;
      tex.needsUpdate = true;
    }
  }

  applyTheme(theme: ThemeId): void {
    this.theme = theme;
    const p = SCENE_THEMES[theme];
    this.scene.background = new THREE.Color(p.background);
    this.scene.fog = new THREE.FogExp2(p.fogColor, theme === 'nordic' ? 0.014 : 0.022);

    this.ambientLight.color.setHex(p.ambientLightColor);
    this.ambientLight.intensity = p.ambientIntensity;
    this.keyLight.color.setHex(p.keyLightColor);
    this.keyLight.intensity = p.keyLightIntensity;
    this.rimLight.color.setHex(p.rimLightColor);
    this.rimLight.intensity = p.rimLightIntensity;
    this.boardGlowLight.color.setHex(p.accentGlow);

    this.selectedMat.color.setHex(p.accentGlow);
    this.lastMoveMat.color.setHex(p.lastMoveTint);
    this.legalDotMat.color.setHex(p.legalDotColor);
    this.captureRingMat.color.setHex(p.captureRingColor);
    this.checkAuraMat.color.setHex(p.dangerGlow);
    this.hintMat.color.setHex(p.hintColor);
    this.ghostMat.color.setHex(p.accentGlow);

    if (this.bloomPass) {
      this.bloomPass.strength = p.bloomStrength;
      this.bloomPass.threshold = p.bloomThreshold;
    }

    this.applyProceduralPbrTextures();
    this.redrawCoordinateTextures();
    this.renderer.shadowMap.needsUpdate = true;
    this.sceneDirty = true;
  }

  applyQuality(quality: QualityPreset): void {
    this.quality = quality;
    const cfg = QUALITY_CONFIG[quality];

    const clampedDpr = Math.min(window.devicePixelRatio || 1, cfg.maxDpr);
    this.renderer.setPixelRatio(clampedDpr);

    this.renderer.shadowMap.enabled = cfg.shadows;
    this.keyLight.castShadow = cfg.shadows;
    if (cfg.shadows) {
      this.keyLight.shadow.mapSize.set(cfg.shadowSize, cfg.shadowSize);
      if (this.keyLight.shadow.map) {
        this.keyLight.shadow.map.dispose();
        this.keyLight.shadow.map = null;
      }
    }

    // Enable half-resolution selective UnrealBloomPass ONLY on High/Ultra presets (4x fewer bloom pixels)
    if (cfg.bloom) {
      const width = Math.max(1, this.container.clientWidth);
      const height = Math.max(1, this.container.clientHeight);
      if (!this.composer) {
        this.composer = new EffectComposer(this.renderer);
        const renderPass = new RenderPass(this.scene, this.camera);
        const p = SCENE_THEMES[this.theme];
        this.bloomPass = new UnrealBloomPass(
          new THREE.Vector2(Math.max(1, width >> 1), Math.max(1, height >> 1)),
          p.bloomStrength,
          0.38,
          p.bloomThreshold
        );
        this.composer.addPass(renderPass);
        this.composer.addPass(this.bloomPass);
        this.composer.addPass(new OutputPass());
      } else {
        this.composer.setSize(width, height);
        this.composer.setPixelRatio(clampedDpr);
        this.bloomPass?.resolution.set(Math.max(1, width >> 1), Math.max(1, height >> 1));
      }
    } else if (this.composer) {
      this.composer.dispose();
      this.composer = null;
      this.bloomPass = null;
    }

    this.applyProceduralPbrTextures();
    this.syncSkillStatuses(this.activeStatuses);
    this.renderer.shadowMap.needsUpdate = true;
    this.sceneDirty = true;
  }

  configureEffects(quality: QualityPreset, effectsIntensity: number, reduceMotion: boolean): void {
    this.reduceMotion = reduceMotion;
    this.effects.configure(quality, effectsIntensity, reduceMotion);
  }

  setCameraOptions(options: {
    mode?: CameraMode;
    orientation?: PieceColor;
    idleOrbit?: boolean;
    idleOrbitPaused?: boolean;
    modalCovered?: boolean;
    zenMode?: boolean;
    landscapeWings?: boolean;
  }): void {
    if (options.mode !== undefined) {
      this.cameraMode = options.mode;
      if (options.mode === 'topdown') {
        this.userYawOffset = 0;
      }
    }
    if (options.orientation !== undefined) {
      this.orientation = options.orientation;
    }
    if (options.idleOrbit !== undefined) {
      this.idleOrbit = options.idleOrbit;
      if (!options.idleOrbit) {
        this.checkmateOrbit = false;
      }
    }
    if (options.idleOrbitPaused !== undefined) {
      this.idleOrbitPaused = options.idleOrbitPaused;
    }
    if (options.modalCovered !== undefined) {
      this.isModalCovered = options.modalCovered;
    }
    if (options.zenMode !== undefined) {
      this.zenMode = options.zenMode;
    }
    if (options.landscapeWings !== undefined) {
      this.landscapeWings = options.landscapeWings;
    }
    this.updateCameraTargets();
  }

  setInteraction(enabled: boolean, draggableColor: PieceColor | 'both' | null): void {
    this.interactionEnabled = enabled;
    this.draggableColor = draggableColor;
    if (!enabled) {
      this.cancelDrag();
      this.setSelection(null, []);
    }
  }

  /** Synchronizes all piece meshes with a snapshot without animation (used on reset / history inspect). */
  syncBoard(
    pieces: BoardPiece[],
    lastMove: { from: string; to: string } | null,
    checkedKingSquare: string | null
  ): void {
    this.activeAnims = [];
    this.delayedRemoval = null;
    this.cancelDrag();
    this.checkmateOrbit = false;

    for (const v of this.piecesBySquare.values()) {
      this.pieceGroup.remove(v.mesh);
    }
    this.piecesBySquare.clear();

    for (const p of pieces) {
      const visual = this.createPieceVisual(p);
      this.piecesBySquare.set(p.square, visual);
      this.pieceGroup.add(visual.mesh);
    }

    this.updateLastMoveHighlight(lastMove);
    this.updateCheckAura(checkedKingSquare);
    this.setHintArrow(null);
    this.renderer.shadowMap.needsUpdate = true;
    this.sceneDirty = true;
  }

  /**
   * Animates a move with lifted arc, hit-stop, particle shatter, castling beam,
   * promotion light pillar, en passant slice, or checkmate finale.
   */
  animateMove(
    move: ChessMoveRecord,
    nextPieces: BoardPiece[],
    checkedKingSquare: string | null
  ): void {
    this.cancelDrag();
    this.setHintArrow(null);
    this.setSelection(null, []);

    const palette = SCENE_THEMES[this.theme];
    const movingVisual = this.piecesBySquare.get(move.from);

    if (!movingVisual) {
      this.syncBoard(nextPieces, { from: move.from, to: move.to }, checkedKingSquare);
      return;
    }

    const startPos = squareToWorld(move.from);
    const endPos = squareToWorld(move.to);
    const moveDir = new THREE.Vector3().subVectors(endPos, startPos);

    // Shield Bounce: attacker lunges halfway toward shielded piece, hits barrier, and springs back!
    if (move.kind === 'shield-bounce') {
      const bounceMid = new THREE.Vector3().lerpVectors(startPos, endPos, 0.58);
      this.activeAnims.push({
        mesh: movingVisual.mesh,
        start: startPos,
        end: bounceMid,
        elapsed: 0,
        duration: this.reduceMotion ? 0.06 : 0.34,
        peakHeight: this.reduceMotion ? 0.06 : 0.45,
        bounceBack: true,
        onImpact: () => {
          this.effects.triggerShieldBounce(endPos, moveDir);
        },
        impactFired: false,
      });
      this.updateLastMoveHighlight({ from: move.from, to: move.to });
      this.updateCheckAura(checkedKingSquare);
      this.renderer.shadowMap.needsUpdate = true;
      this.sceneDirty = true;
      return;
    }

    let capturedVisual: PieceVisual | undefined;
    if (move.capturedSquare) {
      capturedVisual = this.piecesBySquare.get(move.capturedSquare);
      if (capturedVisual) {
        this.piecesBySquare.delete(move.capturedSquare);
      }
    }

    this.piecesBySquare.delete(move.from);
    movingVisual.square = move.to;
    this.piecesBySquare.set(move.to, movingVisual);

    if (move.promotion) {
      movingVisual.type = move.promotion;
      movingVisual.mesh.geometry = this.pieceGeoms.geometries[move.promotion];
    }

    const duration = this.reduceMotion ? 0.04 : move.captured ? 0.28 : 0.24;
    const peakHeight = this.reduceMotion
      ? 0.08
      : movingVisual.type === 'n'
        ? 1.15
        : move.captured
          ? 0.78
          : 0.52;

    const capturedColorHex =
      capturedVisual?.color === 'w' ? palette.whitePiece : palette.blackPiece;

    if (move.kind === 'en-passant' && capturedVisual) {
      this.delayedRemoval = { mesh: capturedVisual.mesh, remaining: 0.17 };
      this.effects.triggerEnPassantSlice(squareToWorld(move.capturedSquare!), capturedColorHex);
    }

    const onImpact = () => {
      if (capturedVisual && move.kind !== 'en-passant') {
        this.pieceGroup.remove(capturedVisual.mesh);
        this.effects.triggerCaptureImpact(endPos, capturedColorHex, moveDir);
      } else {
        this.effects.triggerLandingDust(endPos, palette.accentGlow);
      }

      if (move.kind === 'promotion') {
        this.effects.triggerPromotionBeam(endPos, palette.accentGlow);
      }

      if (move.isCheckmate) {
        const defeatedColor: PieceColor = move.color === 'w' ? 'b' : 'w';
        const kingEntry = Array.from(this.piecesBySquare.values()).find(
          (v) => v.type === 'k' && v.color === defeatedColor
        );
        if (kingEntry) {
          const kingPos = squareToWorld(kingEntry.square);
          this.pieceGroup.remove(kingEntry.mesh);
          this.piecesBySquare.delete(kingEntry.square);
          const kingHex = defeatedColor === 'w' ? palette.whitePiece : palette.blackPiece;
          this.effects.triggerCheckmateFinale(kingPos, kingHex, palette.accentGlow);
          this.checkmateOrbit = !this.reduceMotion;
          this.checkmateTarget.copy(kingPos);
        }
      }
    };

    this.activeAnims.push({
      mesh: movingVisual.mesh,
      start: startPos,
      end: endPos,
      elapsed: 0,
      duration,
      peakHeight,
      onImpact,
      impactFired: false,
    });

    if (move.rookMove) {
      const rookVisual = this.piecesBySquare.get(move.rookMove.from);
      if (rookVisual) {
        this.piecesBySquare.delete(move.rookMove.from);
        rookVisual.square = move.rookMove.to;
        this.piecesBySquare.set(move.rookMove.to, rookVisual);

        const rookStart = squareToWorld(move.rookMove.from);
        const rookEnd = squareToWorld(move.rookMove.to);
        this.effects.triggerCastlingTrail(endPos, rookEnd, palette.accentGlow);

        this.activeAnims.push({
          mesh: rookVisual.mesh,
          start: rookStart,
          end: rookEnd,
          elapsed: 0,
          duration: duration * 1.15,
          peakHeight: this.reduceMotion ? 0.08 : 0.45,
          impactFired: false,
        });
      }
    }

    this.updateLastMoveHighlight({ from: move.from, to: move.to });
    this.updateCheckAura(checkedKingSquare);
    this.renderer.shadowMap.needsUpdate = true;
    this.sceneDirty = true;
  }

  setSkillTargeting(squares: string[], accentHex = 0x38bdf8): void {
    this.skillTargetSquares = squares;
    this.skillTargetMat.color.setHex(accentHex);
    for (let i = 0; i < this.skillTargetRings.length; i++) {
      const ring = this.skillTargetRings[i];
      if (i < squares.length) {
        const pos = squareToWorld(squares[i]);
        ring.position.set(pos.x, 0.032, pos.z);
        ring.visible = true;
      } else {
        ring.visible = false;
      }
    }
    this.sceneDirty = true;
  }

  syncSkillStatuses(statuses: PieceStatusEffect[]): void {
    this.activeStatuses = statuses;
    let domeIdx = 0;
    let ringIdx = 0;
    const allowDomes = this.quality !== 'low';

    for (const st of statuses) {
      const pos = squareToWorld(st.square);
      if (st.kind === 'shielded' || st.kind === 'aegis') {
        if (allowDomes && domeIdx < this.shieldDomes.length) {
          const dome = this.shieldDomes[domeIdx++];
          dome.material = st.kind === 'aegis' ? this.aegisDomeMat : this.shieldDomeMat;
          dome.position.set(pos.x, st.kind === 'aegis' ? 0.78 : 0.48, pos.z);
          dome.scale.setScalar(st.kind === 'aegis' ? 1.35 : 0.92);
          dome.visible = true;
        }
        if (ringIdx < this.statusRings.length) {
          const sr = this.statusRings[ringIdx++];
          sr.material = st.kind === 'aegis' ? this.aegisDomeMat : this.shieldDomeMat;
          sr.position.set(pos.x, 0.026, pos.z);
          sr.visible = true;
        }
      } else if (ringIdx < this.statusRings.length) {
        const sr = this.statusRings[ringIdx++];
        sr.material = st.kind === 'frozen' ? this.freezeRingMat : this.disarmRingMat;
        sr.position.set(pos.x, 0.026, pos.z);
        sr.visible = true;
      }
    }

    for (let i = domeIdx; i < this.shieldDomes.length; i++) {
      this.shieldDomes[i].visible = false;
    }
    for (let i = ringIdx; i < this.statusRings.length; i++) {
      this.statusRings[i].visible = false;
    }
    this.sceneDirty = true;
  }

  animateSkillCast(
    cast: SkillCastRecord,
    nextPieces: BoardPiece[],
    statuses: PieceStatusEffect[],
    checkedKingSquare: string | null
  ): void {
    this.cancelDrag();
    this.setSkillTargeting([]);
    this.setSelection(null, []);

    const def = SKILL_CATALOG[cast.skillId];
    const sourcePos = squareToWorld(cast.sourceSquare);
    const targetPos = squareToWorld(cast.targetSquare);
    const frozenPos = cast.frozenSquare ? squareToWorld(cast.frozenSquare) : undefined;

    this.effects.triggerSkillCastEffect({
      skillId: cast.skillId,
      sourcePos,
      targetPos,
      accentHex: def.accentColor,
      frozenPos,
    });

    if (cast.skillId === 'siege-swap') {
      const rookVis = this.piecesBySquare.get(cast.sourceSquare);
      const allyVis = this.piecesBySquare.get(cast.targetSquare);
      if (rookVis && allyVis) {
        this.piecesBySquare.set(cast.targetSquare, rookVis);
        this.piecesBySquare.set(cast.sourceSquare, allyVis);
        rookVis.square = cast.targetSquare;
        allyVis.square = cast.sourceSquare;
        const dur = this.reduceMotion ? 0.05 : 0.3;
        this.activeAnims.push(
          {
            mesh: rookVis.mesh,
            start: sourcePos,
            end: targetPos,
            elapsed: 0,
            duration: dur,
            peakHeight: this.reduceMotion ? 0.08 : 0.65,
            impactFired: false,
          },
          {
            mesh: allyVis.mesh,
            start: targetPos,
            end: sourcePos,
            elapsed: 0,
            duration: dur,
            peakHeight: this.reduceMotion ? 0.08 : 0.9,
            impactFired: false,
          }
        );
      } else {
        this.syncBoard(nextPieces, { from: cast.sourceSquare, to: cast.targetSquare }, checkedKingSquare);
      }
    } else if (
      cast.skillId === 'phantom-blink' ||
      (cast.skillId === 'phase-beam' && !cast.frozenSquare)
    ) {
      const mover = this.piecesBySquare.get(cast.sourceSquare);
      const captured = this.piecesBySquare.get(cast.targetSquare);
      if (mover) {
        if (captured) {
          this.pieceGroup.remove(captured.mesh);
          this.piecesBySquare.delete(cast.targetSquare);
        }
        this.piecesBySquare.delete(cast.sourceSquare);
        mover.square = cast.targetSquare;
        this.piecesBySquare.set(cast.targetSquare, mover);
        this.activeAnims.push({
          mesh: mover.mesh,
          start: sourcePos,
          end: targetPos,
          elapsed: 0,
          duration: this.reduceMotion ? 0.05 : 0.28,
          peakHeight: this.reduceMotion ? 0.08 : 1.35,
          impactFired: false,
        });
      } else {
        this.syncBoard(nextPieces, { from: cast.sourceSquare, to: cast.targetSquare }, checkedKingSquare);
      }
    }

    if (cast.actionType === 'turn') {
      this.updateLastMoveHighlight({ from: cast.sourceSquare, to: cast.targetSquare });
    }
    this.updateCheckAura(checkedKingSquare);
    this.syncSkillStatuses(statuses);
    this.renderer.shadowMap.needsUpdate = true;
    this.sceneDirty = true;
  }

  setSelection(square: string | null, legalMoves: LegalMoveOption[]): void {
    this.selectedSquare = square;
    this.legalTargets = legalMoves;

    if (square) {
      const p = squareToWorld(square);
      this.selectedHighlight.position.set(p.x, 0.014, p.z);
      this.selectedHighlight.visible = true;
    } else {
      this.selectedHighlight.visible = false;
    }

    let dotIdx = 0;
    let ringIdx = 0;
    for (const move of legalMoves) {
      const targetPos = squareToWorld(move.to);
      if (move.isCapture && ringIdx < this.captureRings.length) {
        const ring = this.captureRings[ringIdx++];
        ring.position.set(targetPos.x, 0.024, targetPos.z);
        ring.visible = true;
      } else if (!move.isCapture && dotIdx < this.legalDots.length) {
        const dot = this.legalDots[dotIdx++];
        dot.position.set(targetPos.x, 0.024, targetPos.z);
        dot.visible = true;
      }
    }

    for (let i = dotIdx; i < this.legalDots.length; i++) {
      this.legalDots[i].visible = false;
    }
    for (let i = ringIdx; i < this.captureRings.length; i++) {
      this.captureRings[i].visible = false;
    }
    this.sceneDirty = true;
  }

  setHintArrow(hint: { from: string; to: string } | null): void {
    if (!hint) {
      if (this.hintGroup.visible) {
        this.hintGroup.visible = false;
        this.sceneDirty = true;
      }
      return;
    }
    const start = squareToWorld(hint.from);
    const end = squareToWorld(hint.to);
    const diff = new THREE.Vector3().subVectors(end, start);
    const length = diff.length();
    if (length < 0.2) {
      this.hintGroup.visible = false;
      return;
    }

    const mid = new THREE.Vector3().addVectors(start, end).multiplyScalar(0.5);
    const angle = Math.atan2(diff.x, diff.z);

    this.hintGroup.position.set(mid.x, 0.09, mid.z);
    this.hintGroup.rotation.y = angle;

    const shaftLen = Math.max(0.2, length - 0.34);
    this.hintShaft.scale.set(1, 1, shaftLen);
    this.hintShaft.position.set(0, 0, -0.15);
    this.hintHead.position.set(0, 0, length * 0.5 - 0.16);
    this.hintGroup.visible = true;
    this.sceneDirty = true;
  }

  private updateLastMoveHighlight(lastMove: { from: string; to: string } | null): void {
    if (!lastMove) {
      this.lastMoveFromHighlight.visible = false;
      this.lastMoveToHighlight.visible = false;
      return;
    }
    const a = squareToWorld(lastMove.from);
    const b = squareToWorld(lastMove.to);
    this.lastMoveFromHighlight.position.set(a.x, 0.011, a.z);
    this.lastMoveToHighlight.position.set(b.x, 0.011, b.z);
    this.lastMoveFromHighlight.visible = true;
    this.lastMoveToHighlight.visible = true;
  }

  private updateCheckAura(checkedKingSquare: string | null): void {
    if (!checkedKingSquare) {
      this.checkAuraMesh.visible = false;
      return;
    }
    const pos = squareToWorld(checkedKingSquare);
    this.checkAuraMesh.position.set(pos.x, 0.022, pos.z);
    this.checkAuraMesh.visible = true;
  }

  private createPieceVisual(p: BoardPiece): PieceVisual {
    const geom = this.pieceGeoms.geometries[p.type];
    const bodyMat = p.color === 'w' ? this.whitePieceMat : this.blackPieceMat;
    // Group 0 = sculpted body PBR material; Group 1 = tactile felt base pad
    const mesh = new THREE.Mesh(geom, [bodyMat, this.feltMat]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const world = squareToWorld(p.square);
    mesh.position.copy(world);
    if (p.type === 'n') {
      mesh.rotation.y = p.color === 'w' ? 0 : Math.PI;
    }
    return { square: p.square, type: p.type, color: p.color, mesh };
  }

  private updateCameraTargets(): void {
    const aspect = this.camera.aspect || 1;
    const narrowScale = aspect < 1.05 ? Math.min(1.52, 1.05 / Math.max(0.68, aspect)) : 1;
    // In landscape mode with flanking side wings, pull back slightly so the board stays cleanly inside the center ~65% window;
    // in Zen mode, glide gently closer for an immersive full-bleed tabletop view.
    const wingScale =
      this.idleOrbit || aspect < 1.15
        ? 1.0
        : this.zenMode
          ? 0.92
          : this.landscapeWings
            ? aspect < 1.48
              ? 1.26
              : 1.16
            : 1.0;
    const scale = narrowScale * wingScale;

    if (this.cameraMode === 'topdown') {
      const zTiny = this.orientation === 'w' ? 0.02 : -0.02;
      this.targetCamPos.set(0, 13.8 * scale, zTiny);
      this.targetCamLook.set(0, 0, 0);
      return;
    }

    if (this.idleOrbit) {
      const r = 10.6 * scale;
      const angle = this.orbitAngle;
      this.targetCamPos.set(Math.sin(angle) * r, 7.2 * scale, Math.cos(angle) * r);
      this.targetCamLook.set(-1.3, 0.1, 0);
      return;
    }

    if (this.checkmateOrbit) {
      const r = 6.4 * scale;
      const angle = this.orbitAngle;
      this.targetCamPos.set(
        this.checkmateTarget.x + Math.sin(angle) * r,
        4.9 * scale,
        this.checkmateTarget.z + Math.cos(angle) * r
      );
      this.targetCamLook.copy(this.checkmateTarget);
      return;
    }

    const baseYaw = (this.orientation === 'w' ? 0 : Math.PI) + this.userYawOffset;
    const radius = 9.6 * scale;
    this.targetCamPos.set(Math.sin(baseYaw) * radius, 8.9 * scale, Math.cos(baseYaw) * radius);
    this.targetCamLook.set(0, 0, 0);
    this.sceneDirty = true;
  }

  private bindEvents(): void {
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    dom.addEventListener('contextmenu', this.onContextMenu);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    document.addEventListener('fullscreenchange', this.onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', this.onFullscreenChange);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.resizeTimer !== null) window.clearTimeout(this.resizeTimer);
        this.resizeTimer = window.setTimeout(() => this.handleResizeNow(), 80);
      });
      this.resizeObserver.observe(this.container);
    } else {
      window.addEventListener('resize', this.onWindowResize);
    }
  }

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private onWindowResize = (): void => {
    if (this.resizeTimer !== null) window.clearTimeout(this.resizeTimer);
    this.resizeTimer = window.setTimeout(() => this.handleResizeNow(), 80);
  };

  private onFullscreenChange = (): void => {
    this.handleResizeNow();
    window.setTimeout(() => this.handleResizeNow(), 120);
  };

  private handleResizeNow(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.camera.aspect = width / height;
    this.camera.fov = width / height < 0.9 ? 46 : 40;
    this.camera.updateProjectionMatrix();
    this.updateCameraTargets();
    this.renderer.setSize(width, height, false);
    if (this.composer) {
      this.composer.setSize(width, height);
      this.bloomPass?.resolution.set(Math.max(1, width >> 1), Math.max(1, height >> 1));
    }
    this.sceneDirty = true;
  }

  private onVisibilityChange = (): void => {
    this.isTabHidden = document.hidden;
    if (this.isTabHidden) {
      this.stopLoop();
    } else if (!this.disposed) {
      this.lastFrameTime = performance.now();
      this.startLoop();
    }
  };

  private getBoardHitSquare(clientX: number, clientY: number): {
    square: string | null;
    point: THREE.Vector3;
  } {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hit = this.raycaster.ray.intersectPlane(this.boardPlane, this.dragHitPoint);
    if (!hit) return { square: null, point: this.dragHitPoint };
    return { square: worldToSquare(hit.x, hit.z), point: hit };
  }

  private canControlPiece(piece: PieceVisual): boolean {
    if (!this.interactionEnabled || !this.draggableColor) return false;
    return this.draggableColor === 'both' || this.draggableColor === piece.color;
  }

  private onPointerDown = (e: PointerEvent): void => {
    // Right-click cancels active skill targeting cleanly before falling back to camera orbit
    if (e.button === 2) {
      if (this.skillTargetSquares.length > 0) {
        this.callbacks.onCancelSkillTarget?.();
        return;
      }
      if (this.cameraMode === '3d' && !this.idleOrbit) {
        this.isOrbitDragging = true;
        this.orbitDragLastX = e.clientX;
      }
      return;
    }

    if (e.button !== 0 || !this.interactionEnabled) return;
    const { square } = this.getBoardHitSquare(e.clientX, e.clientY);
    if (!square) return;

    // If skill targeting is active, clicking a highlighted target square casts the skill
    if (this.skillTargetSquares.length > 0) {
      if (this.skillTargetSquares.includes(square)) {
        this.callbacks.onSkillTargetSelect?.(square);
      } else {
        this.callbacks.onCancelSkillTarget?.();
      }
      return;
    }

    if (this.selectedSquare && this.legalTargets.some((m) => m.to === square)) {
      this.callbacks.onMoveAttempt(this.selectedSquare, square);
      return;
    }

    const piece = this.piecesBySquare.get(square);
    if (piece && this.canControlPiece(piece)) {
      this.draggingVisual = piece;
      this.dragStartClient = { x: e.clientX, y: e.clientY };
      this.isActivelyDragging = false;
      this.callbacks.onSquareSelect(square);
      this.callbacks.onPiecePicked?.();
    } else {
      this.callbacks.onSquareSelect(square);
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.isOrbitDragging) {
      const dx = e.clientX - this.orbitDragLastX;
      this.orbitDragLastX = e.clientX;
      this.userYawOffset = Math.max(-0.9, Math.min(0.9, this.userYawOffset - dx * 0.005));
      this.updateCameraTargets();
      return;
    }

    if (!this.draggingVisual) return;
    const dist = Math.hypot(
      e.clientX - this.dragStartClient.x,
      e.clientY - this.dragStartClient.y
    );
    if (!this.isActivelyDragging && dist > 6) {
      this.isActivelyDragging = true;
    }
    if (!this.isActivelyDragging) return;

    const { square, point } = this.getBoardHitSquare(e.clientX, e.clientY);
    this.draggingVisual.mesh.position.set(
      THREE.MathUtils.clamp(point.x, -4.2, 4.2),
      0.55,
      THREE.MathUtils.clamp(point.z, -4.2, 4.2)
    );

    if (square && this.legalTargets.some((m) => m.to === square)) {
      this.hoveredLegalSquare = square;
      const snap = squareToWorld(square);
      this.ghostMesh.geometry = this.pieceGeoms.geometries[this.draggingVisual.type];
      this.ghostMesh.rotation.y = this.draggingVisual.mesh.rotation.y;
      this.ghostMesh.position.set(snap.x, 0.02, snap.z);
      this.ghostMesh.visible = true;
    } else {
      this.hoveredLegalSquare = null;
      this.ghostMesh.visible = false;
    }
  };

  private onPointerUp = (): void => {
    if (this.isOrbitDragging) {
      this.isOrbitDragging = false;
      return;
    }

    if (!this.draggingVisual) return;
    const dragged = this.draggingVisual;
    const wasDragging = this.isActivelyDragging;
    const target = this.hoveredLegalSquare;

    this.cancelDrag();

    if (wasDragging && target && target !== dragged.square) {
      this.callbacks.onMoveAttempt(dragged.square, target);
    }
  };

  private cancelDrag(): void {
    if (this.draggingVisual) {
      const home = squareToWorld(this.draggingVisual.square);
      this.draggingVisual.mesh.position.copy(home);
      this.draggingVisual = null;
      this.renderer.shadowMap.needsUpdate = true;
      this.sceneDirty = true;
    }
    this.isActivelyDragging = false;
    this.hoveredLegalSquare = null;
    this.ghostMesh.visible = false;
  }

  private startLoop(): void {
    if (this.rafId !== null || this.disposed) return;
    this.lastFrameTime = performance.now();
    this.rafId = window.requestAnimationFrame(this.tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private tick = (now: number): void => {
    if (this.disposed || this.isTabHidden) {
      this.rafId = null;
      return;
    }

    this.rafId = window.requestAnimationFrame(this.tick);

    const rawDt = (now - this.lastFrameTime) / 1000;
    if (this.isModalCovered && rawDt < 0.08) {
      return;
    }
    this.lastFrameTime = now;
    const dt = Math.min(rawDt, 0.05);
    this.elapsedClock += dt;

    const isOrbiting =
      (this.idleOrbit && !this.idleOrbitPaused && !this.reduceMotion) || this.checkmateOrbit;
    const isCameraMoving =
      this.currentCamPos.distanceToSquared(this.targetCamPos) > 1e-4 ||
      this.currentCamLook.distanceToSquared(this.targetCamLook) > 1e-4;
    const hasPieceMotion =
      this.activeAnims.length > 0 || this.delayedRemoval !== null || this.isActivelyDragging;
    const hasVfx = this.effects.hasActiveEffects();
    const hasCheckPulse = this.checkAuraMesh.visible && !this.reduceMotion;
    const hasSkillPulse =
      (this.skillTargetSquares.length > 0 || this.activeStatuses.length > 0) && !this.reduceMotion;

    // Skip redundant WebGL render passes when the board is completely stationary (0% idle GPU cost)
    if (
      !this.sceneDirty &&
      !isOrbiting &&
      !isCameraMoving &&
      !hasPieceMotion &&
      !hasVfx &&
      !hasCheckPulse &&
      !hasSkillPulse
    ) {
      return;
    }

    const { inHitStop } = this.effects.update(dt);

    if (!inHitStop) {
      for (let i = this.activeAnims.length - 1; i >= 0; i--) {
        const anim = this.activeAnims[i];
        anim.elapsed += dt;
        const t = Math.min(1, anim.elapsed / anim.duration);

        if (anim.bounceBack) {
          // Lunge to shield at t=0.5, trigger impact shatter, then spring cleanly back to start
          const phase = t < 0.5 ? t * 2 : (1 - t) * 2;
          const ease = phase * (2 - phase);
          anim.mesh.position.lerpVectors(anim.start, anim.end, ease);
          anim.mesh.position.y = Math.sin(t * Math.PI) * anim.peakHeight;
          if (t >= 0.5 && !anim.impactFired) {
            anim.impactFired = true;
            anim.onImpact?.();
          }
          if (t >= 1) {
            anim.mesh.position.copy(anim.start);
            this.activeAnims.splice(i, 1);
          }
        } else {
          const easePos = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
          const lift = Math.sin(t * Math.PI) * anim.peakHeight;
          anim.mesh.position.lerpVectors(anim.start, anim.end, easePos);
          anim.mesh.position.y = lift;
          if (t >= 1) {
            anim.mesh.position.copy(anim.end);
            if (!anim.impactFired) {
              anim.impactFired = true;
              anim.onImpact?.();
            }
            this.activeAnims.splice(i, 1);
          }
        }
      }

      if (this.delayedRemoval) {
        this.delayedRemoval.remaining -= dt;
        if (this.delayedRemoval.remaining <= 0) {
          this.pieceGroup.remove(this.delayedRemoval.mesh);
          this.delayedRemoval = null;
          this.renderer.shadowMap.needsUpdate = true;
        }
      }
    }

    // Only refresh shadow map while pieces are actively moving or dragged
    if (hasPieceMotion) {
      this.renderer.shadowMap.needsUpdate = true;
    }

    if (this.checkAuraMesh.visible) {
      const pulse = this.reduceMotion ? 0.5 : 0.5 + 0.5 * Math.sin(this.elapsedClock * 5.2);
      this.checkAuraMesh.scale.setScalar(0.95 + pulse * 0.16);
      this.checkAuraMat.opacity = 0.58 + pulse * 0.34;
    }

    if (this.skillTargetSquares.length > 0 && !this.reduceMotion) {
      const p = 0.5 + 0.5 * Math.sin(this.elapsedClock * 6.0);
      this.skillTargetMat.opacity = 0.55 + p * 0.4;
      for (let i = 0; i < this.skillTargetSquares.length; i++) {
        this.skillTargetRings[i].scale.setScalar(0.92 + p * 0.14);
      }
    }

    if (this.activeStatuses.length > 0 && !this.reduceMotion) {
      for (const dome of this.shieldDomes) {
        if (dome.visible) dome.rotation.y += dt * 0.9;
      }
    }

    if (isOrbiting) {
      this.orbitAngle += dt * (this.checkmateOrbit ? 0.42 : 0.14);
      this.updateCameraTargets();
    }

    const lerpRate = this.reduceMotion ? 1 : 1 - Math.exp(-dt * 6.5);
    this.currentCamPos.lerp(this.targetCamPos, lerpRate);
    this.currentCamLook.lerp(this.targetCamLook, lerpRate);

    this.camera.position.copy(this.currentCamPos).add(this.effects.shakeOffset);
    this.camera.lookAt(this.currentCamLook);

    this.sceneDirty = false;
    if (this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  };

  dispose(): void {
    this.disposed = true;
    this.stopLoop();
    if (this.resizeTimer !== null) window.clearTimeout(this.resizeTimer);

    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    dom.removeEventListener('contextmenu', this.onContextMenu);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    document.removeEventListener('fullscreenchange', this.onFullscreenChange);
    document.removeEventListener('webkitfullscreenchange', this.onFullscreenChange);
    window.removeEventListener('resize', this.onWindowResize);
    this.resizeObserver?.disconnect();

    this.effects.dispose();
    this.pieceGeoms.dispose();
    this.textureCache.disposeAll();
    this.envRenderTarget?.dispose();
    this.envRenderTarget = null;

    this.whitePieceMat.dispose();
    this.blackPieceMat.dispose();
    this.feltMat.dispose();
    this.boardSurfaceMat.dispose();
    this.frameMat.dispose();
    this.trimMat.dispose();
    this.tabletopMat.dispose();

    this.highlightGeom.dispose();
    this.selectedMat.dispose();
    this.lastMoveMat.dispose();
    this.checkAuraMesh.geometry.dispose();
    this.checkAuraMat.dispose();
    this.legalDotGeom.dispose();
    this.legalDotMat.dispose();
    this.captureRingGeom.dispose();
    this.captureRingMat.dispose();
    this.skillTargetMat.dispose();
    this.shieldDomeGeom.dispose();
    this.shieldDomeMat.dispose();
    this.aegisDomeMat.dispose();
    this.statusRingGeom.dispose();
    this.freezeRingMat.dispose();
    this.disarmRingMat.dispose();
    this.hintShaft.geometry.dispose();
    this.hintHead.geometry.dispose();
    this.hintMat.dispose();
    this.ghostMat.dispose();
    this.coordTextures.forEach((t) => t.dispose());

    this.boardGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });

    this.composer?.dispose();
    this.renderer.dispose();
    if (dom.parentNode === this.container) {
      this.container.removeChild(dom);
    }
  }
}
