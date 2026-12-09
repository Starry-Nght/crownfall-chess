import * as THREE from 'three';
import type { QualityPreset, ThemeId } from '../types';

export interface QualityTextureSpec {
  size: number;
  detailSize: number;
  anisotropy: number;
  useRoughnessMap: boolean;
  useBumpMap: boolean;
  useClearcoat: boolean;
}

export interface PbrTextureSet {
  map: THREE.DataTexture;
  roughnessMap: THREE.DataTexture | null;
  bumpMap: THREE.DataTexture | null;
}

export interface ThemeTextureBundle {
  theme: ThemeId;
  quality: QualityPreset;
  spec: QualityTextureSpec;
  board: PbrTextureSet;
  frame: PbrTextureSet;
  trim: PbrTextureSet;
  whitePiece: PbrTextureSet;
  blackPiece: PbrTextureSet;
  felt: PbrTextureSet;
  tabletop: PbrTextureSet;
  tabletopAlpha: THREE.DataTexture;
}

export function getQualityTextureSpec(
  quality: QualityPreset,
  maxAnisotropy: number
): QualityTextureSpec {
  const safeMax = Math.max(1, maxAnisotropy);
  switch (quality) {
    case 'low':
      return {
        size: 256,
        detailSize: 128,
        anisotropy: 1,
        useRoughnessMap: false,
        useBumpMap: false,
        useClearcoat: false,
      };
    case 'medium':
      return {
        size: 512,
        detailSize: 256,
        anisotropy: Math.min(4, safeMax),
        useRoughnessMap: true,
        useBumpMap: false,
        useClearcoat: false,
      };
    case 'high':
      return {
        size: 512,
        detailSize: 256,
        anisotropy: Math.min(8, safeMax),
        useRoughnessMap: true,
        useBumpMap: true,
        useClearcoat: true,
      };
    case 'ultra':
      return {
        size: 768,
        detailSize: 384,
        anisotropy: Math.min(8, safeMax),
        useRoughnessMap: true,
        useBumpMap: true,
        useClearcoat: true,
      };
  }
}

// ============================================================
// Deterministic Seeded Noise & FBM Primitives (Zero Allocations)
// ============================================================

function hash2i(ix: number, iy: number, seed: number): number {
  let n = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  n = n ^ (n >>> 16);
  return (n >>> 0) / 4294967295;
}

function valueNoise2D(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const a = hash2i(ix, iy, seed);
  const b = hash2i(ix + 1, iy, seed);
  const c = hash2i(ix, iy + 1, seed);
  const d = hash2i(ix + 1, iy + 1, seed);

  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2D(x: number, y: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise2D(x * freq, y * freq, seed + i * 97) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.02;
  }
  return sum / norm;
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : v | 0;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function createDataTex(
  data: Uint8Array,
  width: number,
  height: number,
  isAlbedo: boolean,
  anisotropy: number,
  wrap: THREE.Wrapping = THREE.RepeatWrapping
): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  tex.colorSpace = isAlbedo ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = wrap;
  tex.wrapT = wrap;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

function writeGray(buf: Uint8Array | null, idx: number, value01: number): void {
  if (!buf) return;
  const b = clampByte(value01 * 255);
  buf[idx] = b;
  buf[idx + 1] = b;
  buf[idx + 2] = b;
  buf[idx + 3] = 255;
}

function writeRgb(
  buf: Uint8Array,
  idx: number,
  r: number,
  g: number,
  b: number
): void {
  buf[idx] = clampByte(r);
  buf[idx + 1] = clampByte(g);
  buf[idx + 2] = clampByte(b);
  buf[idx + 3] = 255;
}

// ============================================================
// 1. Non-Repeating 8x8 Chessboard Surface Atlas Generator
// ============================================================

function generateBoardAtlas(theme: ThemeId, spec: QualityTextureSpec): PbrTextureSet {
  const size = spec.size;
  const albedo = new Uint8Array(size * size * 4);
  const rough = spec.useRoughnessMap ? new Uint8Array(size * size * 4) : null;
  const bump = spec.useBumpMap ? new Uint8Array(size * size * 4) : null;

  for (let py = 0; py < size; py++) {
    const v = py / size;
    const row = Math.min(7, (v * 8) | 0);
    const tileV = v * 8 - row;

    for (let px = 0; px < size; px++) {
      const u = px / size;
      const col = Math.min(7, (u * 8) | 0);
      const tileU = u * 8 - col;
      const isLight = ((col + row) & 1) === 1;
      const idx = (py * size + px) * 4;

      // Unique deterministic seed & 90-degree orientation per square prevents tiling repetition
      const tileSeed = row * 41 + col * 17 + (isLight ? 311 : 733);
      const ox = hash2i(col, row, 19) * 37.3;
      const oy = hash2i(col, row, 53) * 41.7;
      const rot = (row * 3 + col * 5) & 3;
      const su = rot === 0 ? tileU : rot === 1 ? 1 - tileV : rot === 2 ? 1 - tileU : tileV;
      const sv = rot === 0 ? tileV : rot === 1 ? tileU : rot === 2 ? 1 - tileV : 1 - tileU;

      // Crisp micro-grouted bevel seam between adjacent squares
      const edgeDist = Math.min(tileU, 1 - tileU, tileV, 1 - tileV);
      const seamFactor = edgeDist < 0.022 ? edgeDist / 0.022 : 1.0;

      let r = 128;
      let g = 128;
      let b = 128;
      let roughVal = 0.4;
      let heightVal = 0.55;

      if (theme === 'nordic') {
        // Carrara white marble & Nero Marquina dark marble with organic calcite veins
        const warp = fbm2D(su * 3.4 + ox, sv * 3.4 + oy, tileSeed, 3) * 1.9;
        const veinRaw = Math.abs(Math.sin((su * 3.8 + sv * 2.1 + warp) * Math.PI));
        const vein = Math.pow(1 - veinRaw, 5.5);
        const fineVeinRaw = Math.abs(
          Math.sin((su * 8.2 - sv * 4.5 + warp * 1.3) * Math.PI)
        );
        const fineVein = Math.pow(1 - fineVeinRaw, 7.0);
        const cloud = fbm2D(su * 4.8 + ox, sv * 4.8 + oy, tileSeed + 7, 3);
        const fleck = hash2i(px, py, 911) > 0.988 ? 1 : 0;

        if (isLight) {
          // Carrara white marble with crisp cool silver-taupe veins
          r = lerp(206, 226, cloud) - vein * 66 - fineVein * 32 + fleck * 6;
          g = lerp(202, 222, cloud) - vein * 64 - fineVein * 30 + fleck * 6;
          b = lerp(196, 216, cloud) - vein * 56 - fineVein * 26 + fleck * 5;
          roughVal = 0.2 + cloud * 0.1 + vein * 0.16;
          heightVal = 0.62 - vein * 0.16 - fineVein * 0.08;
        } else {
          // Nero Marquina dark marble with crisp warm-white calcite veins
          r = lerp(26, 40, cloud) + vein * 126 + fineVein * 72 + fleck * 28;
          g = lerp(29, 44, cloud) + vein * 122 + fineVein * 68 + fleck * 26;
          b = lerp(35, 51, cloud) + vein * 116 + fineVein * 65 + fleck * 22;
          roughVal = 0.14 + cloud * 0.08 + vein * 0.16;
          heightVal = 0.64 - vein * 0.14 - fineVein * 0.07;
        }
      } else if (theme === 'walnut') {
        // Satin-lacquered Curly Maple & Dark American Walnut with directional wood fibers
        // Keep wood grain primarily along one axis with subtle per-square seed & angle variation
        const gx = tileU * 2.2 + ox;
        const gy = tileV * 14.5 + oy;
        const warp = fbm2D(gx * 0.8, gy * 0.16, tileSeed, 3) * 2.2;
        const ring = Math.sin((gy * 0.55 + warp * 2.6) * Math.PI) * 0.5 + 0.5;
        const fiber = fbm2D(tileU * 4.5 + ox, tileV * 36.0 + oy, tileSeed + 13, 3);
        const pore = valueNoise2D(tileU * 14 + ox, tileV * 52 + oy, tileSeed + 29);
        const poreDip = pore < 0.18 ? (0.18 - pore) * 3.5 : 0;

        if (isLight) {
          // Honey-satin curly maple with rich warm contrast
          const t = ring * 0.55 + fiber * 0.45;
          r = lerp(180, 214, t) - poreDip * 22;
          g = lerp(148, 184, t) - poreDip * 19;
          b = lerp(104, 138, t) - poreDip * 15;
          roughVal = 0.3 + (1 - ring) * 0.12 + poreDip * 0.22;
          heightVal = 0.58 + ring * 0.08 - poreDip * 0.24;
        } else {
          // Rich American black walnut
          const t = ring * 0.6 + fiber * 0.4;
          r = lerp(64, 108, t) - poreDip * 20;
          g = lerp(40, 72, t) - poreDip * 15;
          b = lerp(26, 48, t) - poreDip * 10;
          roughVal = 0.26 + (1 - ring) * 0.12 + poreDip * 0.26;
          heightVal = 0.58 + ring * 0.09 - poreDip * 0.26;
        }
      } else if (theme === 'cyber') {
        // Matte cross-woven carbon fiber (dark) & brushed gunmetal slate (light)
        const weaveX = Math.sin(tileU * Math.PI * 26);
        const weaveY = Math.sin(tileV * Math.PI * 26);
        const weave = (weaveX * weaveY) * 0.5 + 0.5;
        const brush = fbm2D(su * 2.8 + ox, sv * 26 + oy, tileSeed, 3);

        if (isLight) {
          r = lerp(42, 66, brush) + weave * 8;
          g = lerp(55, 84, brush) + weave * 10;
          b = lerp(76, 112, brush) + weave * 12;
          roughVal = 0.26 + brush * 0.16;
          heightVal = 0.56 + brush * 0.12;
        } else {
          r = lerp(15, 28, weave * 0.65 + brush * 0.35);
          g = lerp(21, 37, weave * 0.65 + brush * 0.35);
          b = lerp(32, 52, weave * 0.65 + brush * 0.35);
          roughVal = 0.34 + (1 - weave) * 0.2;
          heightVal = 0.5 + weave * 0.16;
        }
      } else {
        // Obsidian & Gold: honed smoky quartz (light) & brushed volcanic slate (dark)
        const grain = fbm2D(su * 7.5 + ox, sv * 7.5 + oy, tileSeed, 4);
        const streak = fbm2D(su * 2.5 + ox, sv * 18.0 + oy, tileSeed + 11, 3);
        const micro = valueNoise2D(su * 28 + ox, sv * 28 + oy, tileSeed + 41);
        const crystal = hash2i(px, py, 607) > 0.985 ? 1 : 0;

        if (isLight) {
          // Warm smoky travertine / quartz
          const t = grain * 0.65 + streak * 0.35;
          r = lerp(182, 214, t) + crystal * 14;
          g = lerp(168, 200, t) + crystal * 12;
          b = lerp(146, 176, t) + crystal * 10;
          roughVal = 0.25 + micro * 0.14 + (1 - grain) * 0.08;
          heightVal = 0.56 + grain * 0.14 - micro * 0.06;
        } else {
          // Brushed volcanic obsidian slate
          const t = grain * 0.5 + streak * 0.5;
          r = lerp(26, 46, t) + crystal * 18;
          g = lerp(30, 52, t) + crystal * 18;
          b = lerp(38, 64, t) + crystal * 22;
          roughVal = 0.24 + micro * 0.18 + (1 - streak) * 0.1;
          heightVal = 0.52 + streak * 0.16 - micro * 0.08;
        }
      }

      // Apply recessed tile groove seam along square perimeter
      if (seamFactor < 1.0) {
        const darkMul = lerp(0.55, 1.0, seamFactor);
        r *= darkMul;
        g *= darkMul;
        b *= darkMul;
        roughVal = lerp(0.78, roughVal, seamFactor);
        heightVal *= lerp(0.2, 1.0, seamFactor);
      }

      writeRgb(albedo, idx, r, g, b);
      writeGray(rough, idx, roughVal);
      writeGray(bump, idx, heightVal);
    }
  }

  return {
    map: createDataTex(albedo, size, size, true, spec.anisotropy, THREE.ClampToEdgeWrapping),
    roughnessMap: rough
      ? createDataTex(rough, size, size, false, spec.anisotropy, THREE.ClampToEdgeWrapping)
      : null,
    bumpMap: bump
      ? createDataTex(bump, size, size, false, spec.anisotropy, THREE.ClampToEdgeWrapping)
      : null,
  };
}

// ============================================================
// 2. Board Frame, Brushed Brass Trim, Pieces, Felt & Tabletop
// ============================================================

function generateFrameTextures(theme: ThemeId, spec: QualityTextureSpec): PbrTextureSet {
  const size = spec.detailSize;
  const albedo = new Uint8Array(size * size * 4);
  const rough = spec.useRoughnessMap ? new Uint8Array(size * size * 4) : null;
  const bump = spec.useBumpMap ? new Uint8Array(size * size * 4) : null;

  for (let py = 0; py < size; py++) {
    const v = py / size;
    for (let px = 0; px < size; px++) {
      const u = px / size;
      const idx = (py * size + px) * 4;
      const grain = fbm2D(u * 4.0, v * 20.0, 211, 3);
      const fine = valueNoise2D(u * 24, v * 24, 223);

      let r: number;
      let g: number;
      let b: number;
      let rv: number;
      let hv: number;

      if (theme === 'walnut') {
        r = lerp(38, 64, grain);
        g = lerp(24, 42, grain);
        b = lerp(16, 28, grain);
        rv = 0.36 + (1 - grain) * 0.16;
        hv = 0.5 + grain * 0.18;
      } else if (theme === 'nordic') {
        r = lerp(206, 224, grain * 0.7 + fine * 0.3);
        g = lerp(199, 218, grain * 0.7 + fine * 0.3);
        b = lerp(188, 206, grain * 0.7 + fine * 0.3);
        rv = 0.42 + fine * 0.15;
        hv = 0.5 + fine * 0.14;
      } else if (theme === 'cyber') {
        r = lerp(17, 29, grain);
        g = lerp(23, 39, grain);
        b = lerp(35, 57, grain);
        rv = 0.32 + fine * 0.14;
        hv = 0.5 + grain * 0.12;
      } else {
        // Volcanic obsidian stone bezel
        r = lerp(20, 34, grain * 0.6 + fine * 0.4);
        g = lerp(23, 39, grain * 0.6 + fine * 0.4);
        b = lerp(30, 48, grain * 0.6 + fine * 0.4);
        rv = 0.42 + fine * 0.18;
        hv = 0.48 + grain * 0.2;
      }

      writeRgb(albedo, idx, r, g, b);
      writeGray(rough, idx, rv);
      writeGray(bump, idx, hv);
    }
  }

  return {
    map: createDataTex(albedo, size, size, true, spec.anisotropy),
    roughnessMap: rough ? createDataTex(rough, size, size, false, spec.anisotropy) : null,
    bumpMap: bump ? createDataTex(bump, size, size, false, spec.anisotropy) : null,
  };
}

function generateBrushedTrimTextures(theme: ThemeId, spec: QualityTextureSpec): PbrTextureSet {
  const size = spec.detailSize;
  const albedo = new Uint8Array(size * size * 4);
  const rough = spec.useRoughnessMap ? new Uint8Array(size * size * 4) : null;
  const bump = spec.useBumpMap ? new Uint8Array(size * size * 4) : null;

  for (let py = 0; py < size; py++) {
    const v = py / size;
    for (let px = 0; px < size; px++) {
      const u = px / size;
      const idx = (py * size + px) * 4;
      // High-frequency directional brushed metal micro-scratches
      const scratch = fbm2D(u * 48.0, v * 3.5, 401, 3);
      const patina = fbm2D(u * 5.0, v * 5.0, 419, 3);
      const edgeWear = Math.abs(v - 0.5) * 2;

      let r: number;
      let g: number;
      let b: number;
      if (theme === 'cyber') {
        // Anodized brushed cyan-titanium
        r = lerp(26, 56, scratch * 0.6 + edgeWear * 0.4);
        g = lerp(192, 232, scratch * 0.6 + edgeWear * 0.4);
        b = lerp(224, 250, scratch * 0.6 + edgeWear * 0.4);
      } else if (theme === 'nordic') {
        // Aged satin bronze
        r = lerp(138, 174, scratch * 0.5 + patina * 0.35 + edgeWear * 0.15);
        g = lerp(96, 128, scratch * 0.5 + patina * 0.35 + edgeWear * 0.15);
        b = lerp(42, 62, scratch * 0.5 + patina * 0.35 + edgeWear * 0.15);
      } else {
        // Brushed antique brass
        r = lerp(188, 224, scratch * 0.55 + patina * 0.25 + edgeWear * 0.2);
        g = lerp(142, 178, scratch * 0.55 + patina * 0.25 + edgeWear * 0.2);
        b = lerp(62, 92, scratch * 0.55 + patina * 0.25 + edgeWear * 0.2);
      }

      const rv = 0.18 + scratch * 0.22 + (1 - patina) * 0.08;
      const hv = 0.5 + (scratch - 0.5) * 0.32;

      writeRgb(albedo, idx, r, g, b);
      writeGray(rough, idx, rv);
      writeGray(bump, idx, hv);
    }
  }

  return {
    map: createDataTex(albedo, size, size, true, spec.anisotropy),
    roughnessMap: rough ? createDataTex(rough, size, size, false, spec.anisotropy) : null,
    bumpMap: bump ? createDataTex(bump, size, size, false, spec.anisotropy) : null,
  };
}

function generatePieceTextures(
  theme: ThemeId,
  isWhite: boolean,
  spec: QualityTextureSpec
): PbrTextureSet {
  const size = spec.detailSize;
  const albedo = new Uint8Array(size * size * 4);
  const rough = spec.useRoughnessMap ? new Uint8Array(size * size * 4) : null;
  const bump = spec.useBumpMap ? new Uint8Array(size * size * 4) : null;
  const seed = isWhite ? 521 : 613;

  for (let py = 0; py < size; py++) {
    const v = py / size;
    for (let px = 0; px < size; px++) {
      const u = px / size;
      const idx = (py * size + px) * 4;

      // Seamless periodic cylindrical coordinates prevent any vertical seam around turned pieces
      const theta = u * Math.PI * 2;
      const cx = Math.cos(theta) * 1.35 + 3.1;
      const cz = Math.sin(theta) * 1.35 + 3.1;

      let r: number;
      let g: number;
      let b: number;
      let rv: number;
      let hv: number;

      if (theme === 'walnut') {
        // Tactile turned boxwood (White) & figured rosewood/ebony (Black) with visible wood rings
        const warp = fbm2D(cx * 2.2, v * 5.5 + cz * 0.9, seed, 4) * 2.4;
        const ring = Math.sin((cx * 4.2 + v * 9.5 + warp * 2.1) * Math.PI) * 0.5 + 0.5;
        const sharpRing = Math.pow(ring, 1.7);
        const fiber = fbm2D(cx * 8.5, v * 28.0 + cz * 2.0, seed + 17, 3);
        const pore = valueNoise2D(cx * 18.0, v * 46.0, seed + 31);
        const poreDip = pore < 0.2 ? (0.2 - pore) * 3.8 : 0;

        if (isWhite) {
          // Honey-caramel figured boxwood
          const t = sharpRing * 0.68 + fiber * 0.32;
          r = lerp(156, 232, t) - poreDip * 30;
          g = lerp(120, 204, t) - poreDip * 26;
          b = lerp(78, 158, t) - poreDip * 20;
          rv = 0.22 + (1 - sharpRing) * 0.34 + poreDip * 0.22;
          hv = 0.56 + sharpRing * 0.22 - poreDip * 0.32;
        } else {
          // Figured rosewood / dark ebony grain
          const t = sharpRing * 0.7 + fiber * 0.3;
          r = lerp(24, 86, t) - poreDip * 18;
          g = lerp(15, 56, t) - poreDip * 14;
          b = lerp(11, 38, t) - poreDip * 10;
          rv = 0.2 + (1 - sharpRing) * 0.36 + poreDip * 0.24;
          hv = 0.56 + sharpRing * 0.24 - poreDip * 0.34;
        }
      } else if (theme === 'cyber') {
        // Precision lathe-turned brushed titanium-cyan (White) & anodized bronze-gunmetal (Black)
        const latheGroove = Math.sin(v * Math.PI * 38) * 0.5 + 0.5;
        const brush = fbm2D(cx * 12, v * 14 + cz * 4, seed, 3);
        const band = Math.sin(v * Math.PI * 10) * 0.5 + 0.5;
        const mix = latheGroove * 0.45 + brush * 0.35 + band * 0.2;

        if (isWhite) {
          r = lerp(74, 182, mix);
          g = lerp(168, 246, mix);
          b = lerp(194, 255, mix);
          rv = 0.16 + (1 - latheGroove) * 0.36;
          hv = 0.4 + latheGroove * 0.45;
        } else {
          r = lerp(112, 232, mix);
          g = lerp(60, 152, mix);
          b = lerp(12, 46, mix);
          rv = 0.18 + (1 - latheGroove) * 0.38;
          hv = 0.4 + latheGroove * 0.45;
        }
      } else if (theme === 'nordic') {
        // Carved Carrara marble (White) & Nero Marquina veined marble (Black)
        const warp = fbm2D(cx * 2.4, v * 3.8 + cz * 1.4, seed, 4) * 2.2;
        const veinMain = Math.pow(
          1 - Math.abs(Math.sin((cx * 1.9 + v * 4.4 + warp) * Math.PI)),
          3.6
        );
        const veinFine = Math.pow(
          1 - Math.abs(Math.sin((cz * 3.2 - v * 7.2 + warp * 1.2) * Math.PI)),
          5.0
        );
        const cloud = fbm2D(cx * 4.5, v * 5.0 + cz * 2.0, seed + 13, 3);
        const fleck = hash2i(px, py, seed + 59) > 0.986 ? 1 : 0;

        if (isWhite) {
          r = lerp(194, 234, cloud) - veinMain * 86 - veinFine * 42 + fleck * 8;
          g = lerp(190, 230, cloud) - veinMain * 84 - veinFine * 40 + fleck * 8;
          b = lerp(184, 224, cloud) - veinMain * 76 - veinFine * 36 + fleck * 6;
          rv = 0.18 + cloud * 0.16 + veinMain * 0.34;
          hv = 0.62 - veinMain * 0.32 - veinFine * 0.16;
        } else {
          r = lerp(24, 48, cloud) + veinMain * 116 + veinFine * 62 + fleck * 24;
          g = lerp(28, 54, cloud) + veinMain * 112 + veinFine * 58 + fleck * 22;
          b = lerp(34, 64, cloud) + veinMain * 106 + veinFine * 54 + fleck * 20;
          rv = 0.18 + cloud * 0.14 + veinMain * 0.32;
          hv = 0.62 - veinMain * 0.28 - veinFine * 0.14;
        }
      } else {
        // Obsidian & Gold: carved veined ivory/travertine (White) & volcanic basalt/obsidian (Black)
        const warp = fbm2D(cx * 2.6, v * 4.4 + cz * 1.5, seed, 4) * 2.0;
        const strata = Math.sin((v * 8.5 + warp * 1.8) * Math.PI) * 0.5 + 0.5;
        const vein = Math.pow(
          1 - Math.abs(Math.sin((cx * 2.1 + v * 5.2 + warp * 1.3) * Math.PI)),
          3.8
        );
        const micro = valueNoise2D(cx * 16, v * 28 + cz * 8, seed + 23);
        const crystal = hash2i(px, py, seed + 71) > 0.985 ? 1 : 0;

        if (isWhite) {
          // Carved warm ivory & veined travertine stone
          r = lerp(176, 228, strata * 0.55 + micro * 0.45) - vein * 58 + crystal * 10;
          g = lerp(164, 218, strata * 0.55 + micro * 0.45) - vein * 54 + crystal * 9;
          b = lerp(144, 198, strata * 0.55 + micro * 0.45) - vein * 48 + crystal * 8;
          rv = 0.22 + (1 - strata) * 0.22 + vein * 0.28;
          hv = 0.58 - vein * 0.28 + (micro - 0.5) * 0.18;
        } else {
          // Carved volcanic obsidian & veined basalt
          r = lerp(26, 62, strata * 0.5 + micro * 0.5) + vein * 68 + crystal * 26;
          g = lerp(31, 70, strata * 0.5 + micro * 0.5) + vein * 66 + crystal * 26;
          b = lerp(40, 84, strata * 0.5 + micro * 0.5) + vein * 72 + crystal * 30;
          rv = 0.18 + micro * 0.3 + vein * 0.22;
          hv = 0.54 + (strata - 0.5) * 0.28 + (micro - 0.5) * 0.2;
        }
      }

      writeRgb(albedo, idx, r, g, b);
      writeGray(rough, idx, rv);
      writeGray(bump, idx, hv);
    }
  }

  return {
    map: createDataTex(albedo, size, size, true, spec.anisotropy),
    roughnessMap: rough ? createDataTex(rough, size, size, false, spec.anisotropy) : null,
    bumpMap: bump ? createDataTex(bump, size, size, false, spec.anisotropy) : null,
  };
}

function generateFeltTextures(theme: ThemeId, spec: QualityTextureSpec): PbrTextureSet {
  const size = Math.min(256, spec.detailSize);
  const albedo = new Uint8Array(size * size * 4);
  const rough = spec.useRoughnessMap ? new Uint8Array(size * size * 4) : null;
  const bump = spec.useBumpMap ? new Uint8Array(size * size * 4) : null;

  const base =
    theme === 'obsidian'
      ? [98, 24, 34] // burgundy baize
      : theme === 'cyber'
        ? [28, 38, 52] // charcoal felt
        : [22, 82, 58]; // classic emerald baize

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const idx = (py * size + px) * 4;
      const fuzz = hash2i(px, py, 827) * 0.65 + valueNoise2D(px * 0.25, py * 0.25, 829) * 0.35;
      const mul = 0.8 + fuzz * 0.4;
      writeRgb(albedo, idx, base[0] * mul, base[1] * mul, base[2] * mul);
      writeGray(rough, idx, 0.9 + fuzz * 0.09);
      writeGray(bump, idx, 0.35 + fuzz * 0.5);
    }
  }

  return {
    map: createDataTex(albedo, size, size, true, 1),
    roughnessMap: rough ? createDataTex(rough, size, size, false, 1) : null,
    bumpMap: bump ? createDataTex(bump, size, size, false, 1) : null,
  };
}

function generateTabletopTextures(theme: ThemeId, spec: QualityTextureSpec): {
  pbr: PbrTextureSet;
  alpha: THREE.DataTexture;
} {
  const size = spec.detailSize;
  const albedo = new Uint8Array(size * size * 4);
  const rough = spec.useRoughnessMap ? new Uint8Array(size * size * 4) : null;
  const bump = spec.useBumpMap ? new Uint8Array(size * size * 4) : null;

  for (let py = 0; py < size; py++) {
    const v = py / size;
    for (let px = 0; px < size; px++) {
      const u = px / size;
      const idx = (py * size + px) * 4;

      let r: number;
      let g: number;
      let b: number;
      let rv: number;
      let hv: number;

      if (theme === 'nordic') {
        // Honed warm travertine stone slab
        const n = fbm2D(u * 7, v * 7, 941, 4);
        const micro = valueNoise2D(u * 26, v * 26, 947);
        r = lerp(218, 236, n);
        g = lerp(213, 232, n);
        b = lerp(203, 223, n);
        rv = 0.62 + micro * 0.16;
        hv = 0.5 + (micro - 0.5) * 0.18;
      } else if (theme === 'cyber') {
        // Pebbled dark charcoal leather with subtle stitch seam grid
        const pebble = fbm2D(u * 24, v * 24, 953, 3);
        const cell = valueNoise2D(u * 42, v * 42, 967);
        const seam =
          Math.abs(((u * 2) % 1) - 0.5) < 0.008 || Math.abs(((v * 2) % 1) - 0.5) < 0.008
            ? 0.72
            : 1.0;
        r = lerp(14, 24, pebble * 0.5 + cell * 0.5) * seam;
        g = lerp(18, 30, pebble * 0.5 + cell * 0.5) * seam;
        b = lerp(26, 42, pebble * 0.5 + cell * 0.5) * seam;
        rv = 0.58 + (1 - cell) * 0.24;
        hv = (0.45 + cell * 0.25) * seam;
      } else {
        // Dark matte oiled oak / smoked slate tabletop
        const plank = Math.floor(v * 6);
        const plankV = v * 6 - plank;
        const plankGroove = plankV < 0.025 || plankV > 0.975 ? 0.62 : 1.0;
        const grain = fbm2D(u * 3.5 + plank * 7.1, v * 32, 977 + plank * 13, 3);
        const warmShift = theme === 'walnut' ? 1.18 : 0.85;
        r = lerp(22, 38, grain) * warmShift * plankGroove;
        g = lerp(19, 32, grain) * (theme === 'walnut' ? 0.96 : 0.9) * plankGroove;
        b = lerp(18, 30, grain) * (theme === 'walnut' ? 0.76 : 1.05) * plankGroove;
        rv = 0.64 + (1 - grain) * 0.2;
        hv = (0.48 + grain * 0.22) * plankGroove;
      }

      writeRgb(albedo, idx, r, g, b);
      writeGray(rough, idx, rv);
      writeGray(bump, idx, hv);
    }
  }

  // Smooth radial edge fade mask (256px) so the tabletop melts seamlessly into background void
  const alphaSize = 256;
  const alphaData = new Uint8Array(alphaSize * alphaSize * 4);
  for (let py = 0; py < alphaSize; py++) {
    const dy = (py / (alphaSize - 1)) * 2 - 1;
    for (let px = 0; px < alphaSize; px++) {
      const dx = (px / (alphaSize - 1)) * 2 - 1;
      const dist = Math.hypot(dx, dy);
      // Solid under the board (r < 0.42), smooth cubic fade to 0 by r = 0.98
      const t = Math.max(0, Math.min(1, (0.98 - dist) / 0.56));
      const smooth = t * t * (3 - 2 * t);
      writeGray(alphaData, (py * alphaSize + px) * 4, smooth);
    }
  }

  const pbr: PbrTextureSet = {
    map: createDataTex(albedo, size, size, true, spec.anisotropy),
    roughnessMap: rough ? createDataTex(rough, size, size, false, spec.anisotropy) : null,
    bumpMap: bump ? createDataTex(bump, size, size, false, spec.anisotropy) : null,
  };
  pbr.map.repeat.set(4, 4);
  pbr.roughnessMap?.repeat.set(4, 4);
  pbr.bumpMap?.repeat.set(4, 4);

  const alpha = createDataTex(
    alphaData,
    alphaSize,
    alphaSize,
    false,
    1,
    THREE.ClampToEdgeWrapping
  );

  return { pbr, alpha };
}

function disposePbrSet(set: PbrTextureSet): void {
  set.map.dispose();
  set.roughnessMap?.dispose();
  set.bumpMap?.dispose();
}

function disposeBundle(bundle: ThemeTextureBundle): void {
  disposePbrSet(bundle.board);
  disposePbrSet(bundle.frame);
  disposePbrSet(bundle.trim);
  disposePbrSet(bundle.whitePiece);
  disposePbrSet(bundle.blackPiece);
  disposePbrSet(bundle.felt);
  disposePbrSet(bundle.tabletop);
  bundle.tabletopAlpha.dispose();
}

/**
 * Caches procedural PBR texture bundles for the active quality tier so theme
 * toggles are instant, and disposes superseded quality tiers to keep GPU RAM bounded.
 */
export class TextureCache {
  private readonly cache = new Map<string, ThemeTextureBundle>();
  private activeQuality: QualityPreset | null = null;

  constructor(private readonly maxAnisotropy: number) {}

  getBundle(theme: ThemeId, quality: QualityPreset): ThemeTextureBundle {
    // When quality tier changes, dispose superseded textures so GPU memory never balloons
    if (this.activeQuality !== null && this.activeQuality !== quality) {
      this.disposeAll();
    }
    this.activeQuality = quality;

    const key = `${theme}:${quality}`;
    const existing = this.cache.get(key);
    if (existing) return existing;

    const spec = getQualityTextureSpec(quality, this.maxAnisotropy);
    const tabletop = generateTabletopTextures(theme, spec);

    const bundle: ThemeTextureBundle = {
      theme,
      quality,
      spec,
      board: generateBoardAtlas(theme, spec),
      frame: generateFrameTextures(theme, spec),
      trim: generateBrushedTrimTextures(theme, spec),
      whitePiece: generatePieceTextures(theme, true, spec),
      blackPiece: generatePieceTextures(theme, false, spec),
      felt: generateFeltTextures(theme, spec),
      tabletop: tabletop.pbr,
      tabletopAlpha: tabletop.alpha,
    };

    this.cache.set(key, bundle);
    return bundle;
  }

  disposeAll(): void {
    for (const bundle of this.cache.values()) {
      disposeBundle(bundle);
    }
    this.cache.clear();
  }
}
