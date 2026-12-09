import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { TextureCache, getQualityTextureSpec } from './textureGenerator';
import { createSharedPieceGeometries } from './pieceGeometries';

describe('Procedural PBR Texture Pipeline and Piece UV/Felt Geometry', () => {
  it('scales texture size, maps, clearcoat, and clamped anisotropy by quality preset', () => {
    const low = getQualityTextureSpec('low', 16);
    expect(low.size).toBe(256);
    expect(low.useRoughnessMap).toBe(false);
    expect(low.useBumpMap).toBe(false);
    expect(low.useClearcoat).toBe(false);
    expect(low.anisotropy).toBe(1);

    const med = getQualityTextureSpec('medium', 16);
    expect(med.size).toBe(512);
    expect(med.useRoughnessMap).toBe(true);
    expect(med.useBumpMap).toBe(false);
    expect(med.useClearcoat).toBe(false);
    expect(med.anisotropy).toBe(4);

    const highClamped = getQualityTextureSpec('high', 4);
    expect(highClamped.size).toBe(1024);
    expect(highClamped.useRoughnessMap).toBe(true);
    expect(highClamped.useBumpMap).toBe(true);
    expect(highClamped.useClearcoat).toBe(true);
    expect(highClamped.anisotropy).toBe(4); // clamped to GPU maxAnisotropy

    const ultra = getQualityTextureSpec('ultra', 16);
    expect(ultra.size).toBe(1024);
    expect(ultra.anisotropy).toBe(8);
  });

  it('assigns SRGBColorSpace to albedo maps and linear space to roughness/bump maps', () => {
    const cache = new TextureCache(8);
    // Use low/medium/high cleanly; test high bundle (uses DataTexture, works in jsdom & WebGL)
    const bundle = cache.getBundle('nordic', 'high');

    expect(bundle.board.map.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(bundle.board.roughnessMap?.colorSpace).toBe(THREE.NoColorSpace);
    expect(bundle.board.bumpMap?.colorSpace).toBe(THREE.NoColorSpace);

    expect(bundle.frame.map.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(bundle.trim.map.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(bundle.trim.roughnessMap?.colorSpace).toBe(THREE.NoColorSpace);

    expect(bundle.whitePiece.map.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(bundle.blackPiece.map.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(bundle.felt.map.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(bundle.tabletop.map.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(bundle.tabletopAlpha.colorSpace).toBe(THREE.NoColorSpace);

    cache.disposeAll();
  });

  it('prevents board tile repetition by varying procedural grain across adjacent squares', () => {
    const cache = new TextureCache(4);
    const bundle = cache.getBundle('walnut', 'low');
    const data = bundle.board.map.image.data as Uint8Array;
    const size = bundle.board.map.image.width as number;
    const tilePx = size / 8;

    // Compare two light squares at (row 0, col 1) and (row 0, col 3)
    let diffs = 0;
    for (let dy = 4; dy < tilePx - 4; dy += 4) {
      for (let dx = 4; dx < tilePx - 4; dx += 4) {
        const idxA = (dy * size + (tilePx * 1 + dx)) * 4;
        const idxB = (dy * size + (tilePx * 3 + dx)) * 4;
        if (
          Math.abs(data[idxA] - data[idxB]) > 2 ||
          Math.abs(data[idxA + 1] - data[idxB + 1]) > 2
        ) {
          diffs++;
        }
      }
    }
    expect(diffs).toBeGreaterThan(20);

    // Verify piece textures carry clearly readable surface grain contrast (never flat plastic)
    for (const theme of ['obsidian', 'nordic', 'walnut', 'cyber'] as const) {
      const tb = cache.getBundle(theme, 'low');
      for (const tex of [tb.whitePiece.map, tb.blackPiece.map]) {
        const px = tex.image.data as Uint8Array;
        let minL = 255;
        let maxL = 0;
        for (let i = 0; i < px.length; i += 16) {
          const lum = px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11;
          if (lum < minL) minL = lum;
          if (lum > maxL) maxL = lum;
        }
        expect(maxL - minL).toBeGreaterThan(30);
      }
    }
    cache.disposeAll();
  });

  it('caches bundles per theme and disposes superseded textures when quality tier changes', () => {
    const cache = new TextureCache(8);
    const first = cache.getBundle('obsidian', 'low');
    const second = cache.getBundle('obsidian', 'low');
    expect(second).toBe(first);

    const disposeSpy = vi.spyOn(first.board.map, 'dispose');
    const med = cache.getBundle('obsidian', 'medium');
    expect(med).not.toBe(first);
    expect(disposeSpy).toHaveBeenCalledTimes(1);

    cache.disposeAll();
  });

  it('provides cylindrical UVs and a dedicated felt base material group on every sculpted piece', () => {
    const set = createSharedPieceGeometries();
    (['p', 'r', 'n', 'b', 'q', 'k'] as const).forEach((type) => {
      const geom = set.geometries[type];
      const pos = geom.getAttribute('position');
      const uv = geom.getAttribute('uv');
      expect(uv).toBeDefined();
      expect(uv.count).toBe(pos.count);
      expect(geom.groups).toHaveLength(2);
      expect(geom.groups[0].materialIndex).toBe(0); // sculpted body
      expect(geom.groups[1].materialIndex).toBe(1); // felt base pad
    });
    set.dispose();
  });
});
