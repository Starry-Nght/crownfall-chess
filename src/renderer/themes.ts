import type { ThemeId } from '../types';

export interface SceneThemePalette {
  background: number;
  fogColor: number;
  boardFrame: number;
  boardTrim: number;
  lightSquare: number;
  darkSquare: number;
  whitePiece: number;
  whitePieceEmissive: number;
  blackPiece: number;
  blackPieceEmissive: number;
  feltColor: number;
  pieceRoughness: number;
  pieceMetalness: number;
  boardClearcoat: number;
  pieceClearcoat: number;
  envMapIntensity: number;
  accentGlow: number;
  dangerGlow: number;
  lastMoveTint: number;
  legalDotColor: number;
  captureRingColor: number;
  hintColor: number;
  ambientLightColor: number;
  ambientIntensity: number;
  keyLightColor: number;
  keyLightIntensity: number;
  rimLightColor: number;
  rimLightIntensity: number;
  coordTextColor: string;
  coordEngraveShadow: string;
  coordEngraveHighlight: string;
  bloomStrength: number;
  bloomThreshold: number;
}

export const SCENE_THEMES: Record<ThemeId, SceneThemePalette> = {
  obsidian: {
    background: 0x0d0f12,
    fogColor: 0x0d0f12,
    boardFrame: 0x1a1d24,
    boardTrim: 0xc99c47,
    lightSquare: 0xc9bca4,
    darkSquare: 0x262b35,
    whitePiece: 0xefe7d8,
    whitePieceEmissive: 0x120e09,
    blackPiece: 0x2d3340,
    blackPieceEmissive: 0x080a0f,
    feltColor: 0x5c1922, // deep burgundy velvet felt
    pieceRoughness: 0.36,
    pieceMetalness: 0.12,
    boardClearcoat: 0.38,
    pieceClearcoat: 0.34,
    envMapIntensity: 0.52,
    accentGlow: 0xf2c974,
    dangerGlow: 0xef4444,
    lastMoveTint: 0xd4a853,
    legalDotColor: 0xd4a853,
    captureRingColor: 0xf06a6a,
    hintColor: 0x38bdf8,
    ambientLightColor: 0x9aa6bd,
    ambientIntensity: 0.22,
    keyLightColor: 0xfff3de,
    keyLightIntensity: 1.35,
    rimLightColor: 0xe6be6e,
    rimLightIntensity: 0.72,
    coordTextColor: '#D9AE59',
    coordEngraveShadow: 'rgba(5, 6, 9, 0.92)',
    coordEngraveHighlight: 'rgba(255, 232, 178, 0.38)',
    bloomStrength: 0.26,
    bloomThreshold: 1.18,
  },
  nordic: {
    background: 0xdcd7cd,
    fogColor: 0xdcd7cd,
    boardFrame: 0xc9c1b2,
    boardTrim: 0x9c6e2c,
    lightSquare: 0xe6e0d4,
    darkSquare: 0x2d323a,
    whitePiece: 0xebe6dc,
    whitePieceEmissive: 0x000000,
    blackPiece: 0x2a313d,
    blackPieceEmissive: 0x000000,
    feltColor: 0x164a37, // classic tournament emerald felt
    pieceRoughness: 0.32,
    pieceMetalness: 0.06,
    boardClearcoat: 0.52,
    pieceClearcoat: 0.38,
    envMapIntensity: 0.55,
    accentGlow: 0x9c661c,
    dangerGlow: 0xdc2626,
    lastMoveTint: 0xb68132,
    legalDotColor: 0x8a5a19,
    captureRingColor: 0xc82828,
    hintColor: 0x1d4ed8,
    ambientLightColor: 0xffffff,
    ambientIntensity: 0.34,
    keyLightColor: 0xfffaf0,
    keyLightIntensity: 1.25,
    rimLightColor: 0xc7d7ea,
    rimLightIntensity: 0.55,
    coordTextColor: '#724C19',
    coordEngraveShadow: 'rgba(28, 22, 14, 0.5)',
    coordEngraveHighlight: 'rgba(255, 255, 255, 0.72)',
    bloomStrength: 0.16,
    bloomThreshold: 1.25,
  },
  walnut: {
    background: 0x120e0b,
    fogColor: 0x120e0b,
    boardFrame: 0x2d1d13,
    boardTrim: 0xc89942,
    lightSquare: 0xd6b98e,
    darkSquare: 0x5c3924,
    whitePiece: 0xe4cda6,
    whitePieceEmissive: 0x080402,
    blackPiece: 0x2b1d17,
    blackPieceEmissive: 0x040201,
    feltColor: 0x144b33, // traditional baize emerald green felt
    pieceRoughness: 0.38,
    pieceMetalness: 0.05,
    boardClearcoat: 0.42,
    pieceClearcoat: 0.32,
    envMapIntensity: 0.5,
    accentGlow: 0xe6b85c,
    dangerGlow: 0xf27474,
    lastMoveTint: 0xdba952,
    legalDotColor: 0xe6b85c,
    captureRingColor: 0xf27474,
    hintColor: 0x38bdf8,
    ambientLightColor: 0xc4ad94,
    ambientIntensity: 0.24,
    keyLightColor: 0xfff0d4,
    keyLightIntensity: 1.35,
    rimLightColor: 0xe2b164,
    rimLightIntensity: 0.68,
    coordTextColor: '#DFAF58',
    coordEngraveShadow: 'rgba(12, 7, 4, 0.9)',
    coordEngraveHighlight: 'rgba(255, 232, 184, 0.35)',
    bloomStrength: 0.24,
    bloomThreshold: 1.18,
  },
  cyber: {
    background: 0x090b10,
    fogColor: 0x090b10,
    boardFrame: 0x131926,
    boardTrim: 0x22d3ee,
    lightSquare: 0x35435d,
    darkSquare: 0x141a26,
    whitePiece: 0x8deef9,
    whitePieceEmissive: 0x04151c,
    blackPiece: 0xd98a18,
    blackPieceEmissive: 0x160a01,
    feltColor: 0x151e2b, // matte acoustic graphite felt
    pieceRoughness: 0.32,
    pieceMetalness: 0.42,
    boardClearcoat: 0.28,
    pieceClearcoat: 0.3,
    envMapIntensity: 0.58,
    accentGlow: 0x22d3ee,
    dangerGlow: 0xfb7185,
    lastMoveTint: 0x22d3ee,
    legalDotColor: 0x38bdf8,
    captureRingColor: 0xfb7185,
    hintColor: 0x34d399,
    ambientLightColor: 0x7c97b8,
    ambientIntensity: 0.24,
    keyLightColor: 0xe6f8ff,
    keyLightIntensity: 1.3,
    rimLightColor: 0x22d3ee,
    rimLightIntensity: 0.78,
    coordTextColor: '#38DDF5',
    coordEngraveShadow: 'rgba(2, 6, 14, 0.92)',
    coordEngraveHighlight: 'rgba(165, 243, 252, 0.42)',
    bloomStrength: 0.32,
    bloomThreshold: 1.08,
  },
};
