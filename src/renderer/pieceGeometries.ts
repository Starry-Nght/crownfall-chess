import * as THREE from 'three';
import type { PieceType } from '../types';

export interface PieceGeometrySet {
  geometries: Record<PieceType, THREE.BufferGeometry>;
  dispose: () => void;
}

/**
 * Merges body parts (group 0) and a dedicated felt base pad (group 1) into one
 * shared BufferGeometry with seamless cylindrical UVs so procedural wood, ivory,
 * marble, or basalt textures wrap naturally around every sculpted piece.
 */
function buildGroupedPieceGeometry(
  bodyParts: THREE.BufferGeometry[],
  baseRadius: number
): THREE.BufferGeometry {
  const feltHeight = 0.028;
  const feltPad = new THREE.CylinderGeometry(baseRadius * 0.97, baseRadius * 0.99, feltHeight, 24);
  feltPad.translate(0, feltHeight * 0.5, 0);

  const normalize = (list: THREE.BufferGeometry[], yLift: number) =>
    list.map((g) => {
      const nonIndexed = g.index ? g.toNonIndexed() : g.clone();
      if (yLift !== 0) {
        nonIndexed.translate(0, yLift, 0);
      }
      if (!nonIndexed.getAttribute('normal')) {
        nonIndexed.computeVertexNormals();
      }
      return nonIndexed;
    });

  const normBody = normalize(bodyParts, feltHeight * 0.85);
  const normFelt = normalize([feltPad], 0);
  feltPad.dispose();

  let bodyVerts = 0;
  let maxY = 1.0;
  for (const g of normBody) {
    const pos = g.getAttribute('position');
    bodyVerts += pos.count;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y > maxY) maxY = y;
    }
  }

  let feltVerts = 0;
  for (const g of normFelt) {
    feltVerts += g.getAttribute('position').count;
  }

  const totalVerts = bodyVerts + feltVerts;
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  let offset = 0;
  const copyInto = (list: THREE.BufferGeometry[], isFelt: boolean) => {
    for (const g of list) {
      const pos = g.getAttribute('position');
      const norm = g.getAttribute('normal');
      const existingUv = g.getAttribute('uv');
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vy = pos.getY(i);
        const vz = pos.getZ(i);

        const idx3 = (offset + i) * 3;
        positions[idx3] = vx;
        positions[idx3 + 1] = vy;
        positions[idx3 + 2] = vz;

        normals[idx3] = norm.getX(i);
        normals[idx3 + 1] = norm.getY(i);
        normals[idx3 + 2] = norm.getZ(i);

        const idx2 = (offset + i) * 2;
        if (isFelt) {
          uvs[idx2] = vx * 1.6 + 0.5;
          uvs[idx2 + 1] = vz * 1.6 + 0.5;
        } else if (existingUv) {
          // Preserve seamless Lathe/Box/Sphere UVs while normalizing V to piece height
          uvs[idx2] = existingUv.getX(i);
          uvs[idx2 + 1] = Math.min(1, Math.max(0, vy / maxY));
        } else {
          const angle = Math.atan2(vx, vz);
          uvs[idx2] = angle / (Math.PI * 2) + 0.5;
          uvs[idx2 + 1] = Math.min(1, Math.max(0, vy / maxY));
        }
      }
      offset += pos.count;
      g.dispose();
    }
  };

  copyInto(normBody, false);
  copyInto(normFelt, true);

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  // Group 0: sculpted piece body; Group 1: tactile felt base pad
  merged.addGroup(0, bodyVerts, 0);
  merged.addGroup(bodyVerts, feltVerts, 1);
  merged.computeBoundingSphere();
  return merged;
}

function lathe(profile: Array<[number, number]>, segments = 24): THREE.BufferGeometry {
  const pts = profile.map(([r, y]) => new THREE.Vector2(r, y));
  return new THREE.LatheGeometry(pts, segments);
}

function createPawnGeometry(): THREE.BufferGeometry {
  const body = lathe([
    [0.0, 0.0],
    [0.32, 0.0],
    [0.33, 0.06],
    [0.27, 0.13],
    [0.24, 0.18],
    [0.16, 0.25],
    [0.12, 0.44],
    [0.17, 0.49],
    [0.12, 0.54],
    [0.18, 0.65],
    [0.16, 0.76],
    [0.08, 0.83],
    [0.0, 0.85],
  ]);
  const merged = buildGroupedPieceGeometry([body], 0.32);
  body.dispose();
  return merged;
}

function createRookGeometry(): THREE.BufferGeometry {
  const base = lathe([
    [0.0, 0.0],
    [0.35, 0.0],
    [0.36, 0.07],
    [0.3, 0.14],
    [0.25, 0.2],
    [0.21, 0.28],
    [0.19, 0.68],
    [0.27, 0.76],
    [0.27, 0.9],
    [0.18, 0.9],
    [0.18, 0.84],
    [0.0, 0.84],
  ]);

  const parts: THREE.BufferGeometry[] = [base];
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2;
    const merlon = new THREE.BoxGeometry(0.11, 0.13, 0.09);
    merlon.rotateY(-angle);
    merlon.translate(Math.cos(angle) * 0.21, 0.95, Math.sin(angle) * 0.21);
    parts.push(merlon);
  }
  const merged = buildGroupedPieceGeometry(parts, 0.35);
  parts.forEach((p) => p.dispose());
  return merged;
}

function createKnightGeometry(): THREE.BufferGeometry {
  const pedestal = lathe([
    [0.0, 0.0],
    [0.35, 0.0],
    [0.36, 0.07],
    [0.3, 0.15],
    [0.25, 0.24],
    [0.19, 0.3],
    [0.0, 0.3],
  ]);

  const shape = new THREE.Shape();
  shape.moveTo(-0.14, 0.26);
  shape.lineTo(0.16, 0.26);
  shape.quadraticCurveTo(0.24, 0.42, 0.18, 0.62);
  shape.quadraticCurveTo(0.14, 0.78, 0.26, 0.82);
  shape.lineTo(0.29, 0.91);
  shape.lineTo(0.1, 1.05);
  shape.lineTo(0.05, 1.15);
  shape.lineTo(-0.04, 1.04);
  shape.quadraticCurveTo(-0.24, 0.92, -0.22, 0.62);
  shape.quadraticCurveTo(-0.22, 0.42, -0.14, 0.26);

  const head = new THREE.ExtrudeGeometry(shape, {
    depth: 0.18,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.035,
    bevelSegments: 2,
    curveSegments: 10,
  });
  head.translate(0, 0, -0.09);
  head.rotateY(Math.PI / 2);

  const merged = buildGroupedPieceGeometry([pedestal, head], 0.35);
  pedestal.dispose();
  head.dispose();
  return merged;
}

function createBishopGeometry(): THREE.BufferGeometry {
  const body = lathe([
    [0.0, 0.0],
    [0.35, 0.0],
    [0.36, 0.07],
    [0.29, 0.15],
    [0.24, 0.22],
    [0.16, 0.3],
    [0.13, 0.66],
    [0.2, 0.72],
    [0.14, 0.78],
    [0.21, 0.94],
    [0.18, 1.08],
    [0.08, 1.18],
    [0.0, 1.21],
  ]);

  const finial = new THREE.SphereGeometry(0.065, 14, 12);
  finial.translate(0, 1.25, 0);

  const merged = buildGroupedPieceGeometry([body, finial], 0.35);
  body.dispose();
  finial.dispose();
  return merged;
}

function createQueenGeometry(): THREE.BufferGeometry {
  const body = lathe([
    [0.0, 0.0],
    [0.38, 0.0],
    [0.39, 0.08],
    [0.32, 0.16],
    [0.26, 0.24],
    [0.18, 0.34],
    [0.14, 0.78],
    [0.23, 0.86],
    [0.16, 0.94],
    [0.25, 1.12],
    [0.28, 1.24],
    [0.2, 1.22],
    [0.14, 1.32],
    [0.0, 1.35],
  ]);

  const parts: THREE.BufferGeometry[] = [body];
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    const pearl = new THREE.SphereGeometry(0.042, 10, 8);
    pearl.translate(Math.cos(angle) * 0.24, 1.27, Math.sin(angle) * 0.24);
    parts.push(pearl);
  }
  const topOrb = new THREE.SphereGeometry(0.072, 14, 12);
  topOrb.translate(0, 1.39, 0);
  parts.push(topOrb);

  const merged = buildGroupedPieceGeometry(parts, 0.38);
  parts.forEach((p) => p.dispose());
  return merged;
}

function createKingGeometry(): THREE.BufferGeometry {
  const body = lathe([
    [0.0, 0.0],
    [0.4, 0.0],
    [0.41, 0.08],
    [0.33, 0.17],
    [0.27, 0.26],
    [0.19, 0.36],
    [0.15, 0.86],
    [0.25, 0.94],
    [0.18, 1.02],
    [0.28, 1.22],
    [0.26, 1.34],
    [0.15, 1.38],
    [0.0, 1.4],
  ]);

  const vBar = new THREE.BoxGeometry(0.075, 0.28, 0.075);
  vBar.translate(0, 1.52, 0);
  const hBar = new THREE.BoxGeometry(0.22, 0.072, 0.075);
  hBar.translate(0, 1.56, 0);

  const merged = buildGroupedPieceGeometry([body, vBar, hBar], 0.4);
  body.dispose();
  vBar.dispose();
  hBar.dispose();
  return merged;
}

/**
 * Builds the complete Staunton geometry set ONCE and shares the buffers across
 * every piece on the board.
 */
export function createSharedPieceGeometries(): PieceGeometrySet {
  const geometries: Record<PieceType, THREE.BufferGeometry> = {
    p: createPawnGeometry(),
    r: createRookGeometry(),
    n: createKnightGeometry(),
    b: createBishopGeometry(),
    q: createQueenGeometry(),
    k: createKingGeometry(),
  };

  return {
    geometries,
    dispose: () => {
      Object.values(geometries).forEach((g) => g.dispose());
    },
  };
}
