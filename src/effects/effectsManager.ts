import * as THREE from 'three';
import { ObjectPool } from './objectPool';
import type { QualityPreset } from '../types';

interface ParticleSlot {
  index: number;
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  rotVel: THREE.Vector3;
  age: number;
  maxAge: number;
  baseScale: number;
  gravity: number;
  color: THREE.Color;
}

interface RingSlot {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  active: boolean;
  age: number;
  maxAge: number;
  startScale: number;
  endScale: number;
  maxOpacity: number;
}

const MAX_PARTICLES = 240;
const MAX_RINGS = 12;

const QUALITY_PARTICLE_SCALE: Record<QualityPreset, number> = {
  low: 0.25,
  medium: 0.5,
  high: 0.8,
  ultra: 1.0,
};

/**
 * Pooled Visual Effects Manager.
 * All particles share ONE InstancedMesh (240 pre-allocated shard instances) and
 * all dust/shockwave rings share ONE RingGeometry across 12 pooled meshes.
 * Zero Three.js geometry/material/mesh allocations occur during gameplay.
 */
export class EffectsManager {
  readonly group = new THREE.Group();

  private readonly particleGeom: THREE.OctahedronGeometry;
  private readonly particleMat: THREE.MeshStandardMaterial;
  private readonly particleMesh: THREE.InstancedMesh;
  private readonly particlePool: ObjectPool<ParticleSlot>;

  private readonly ringGeom: THREE.RingGeometry;
  private readonly ringPool: ObjectPool<RingSlot>;

  // Reusable special-move VFX meshes (hidden when inactive)
  private readonly castleBeam: THREE.Mesh;
  private readonly castleBeamMat: THREE.MeshBasicMaterial;
  private castleTimer = 0;
  private castleDuration = 0.55;

  private readonly promoPillar: THREE.Mesh;
  private readonly promoPillarMat: THREE.MeshBasicMaterial;
  private promoTimer = 0;
  private promoDuration = 0.85;

  private readonly enPassantSlash: THREE.Mesh;
  private readonly enPassantSlashMat: THREE.MeshBasicMaterial;
  private enPassantTimer = 0;
  private enPassantDelay = 0;
  private enPassantDuration = 0.42;
  private enPassantPos = new THREE.Vector3();
  private enPassantBurstFired = false;
  private enPassantBurstColor = 0xffffff;

  // Reusable Skill VFX beam (Phase Beam / Phantom Blink arc / Siege Swap tether)
  private readonly spellBeam: THREE.Mesh;
  private readonly spellBeamMat: THREE.MeshBasicMaterial;
  private spellBeamTimer = 0;
  private spellBeamDuration = 0.48;

  // Hit-stop micro-pause and camera micro-shake state
  private hitStopRemaining = 0;
  private shakeTime = 0;
  private shakeDuration = 0;
  private shakeMagnitude = 0;
  private shakeDirection = new THREE.Vector3(1, 0.3, 0);
  readonly shakeOffset = new THREE.Vector3();

  // Reusable scratch objects to prevent per-frame heap allocations
  private readonly dummyMatrix = new THREE.Matrix4();
  private readonly dummyQuat = new THREE.Quaternion();
  private readonly dummyScale = new THREE.Vector3();
  private readonly zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

  private quality: QualityPreset = 'high';
  private intensity = 0.85; // 0..1
  private reduceMotion = false;

  constructor() {
    this.particleGeom = new THREE.OctahedronGeometry(0.085, 0);
    this.particleMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.3,
      metalness: 0.35,
      emissive: 0x222222,
      emissiveIntensity: 0.45,
    });

    this.particleMesh = new THREE.InstancedMesh(
      this.particleGeom,
      this.particleMat,
      MAX_PARTICLES
    );
    this.particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.particleMesh.frustumCulled = false;

    const defaultColor = new THREE.Color(0xffffff);
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particleMesh.setMatrixAt(i, this.zeroMatrix);
      this.particleMesh.setColorAt(i, defaultColor);
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) {
      this.particleMesh.instanceColor.needsUpdate = true;
    }
    this.group.add(this.particleMesh);

    this.particlePool = new ObjectPool<ParticleSlot>(MAX_PARTICLES, (index) => ({
      index,
      active: false,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      rot: new THREE.Euler(),
      rotVel: new THREE.Vector3(),
      age: 0,
      maxAge: 1,
      baseScale: 1,
      gravity: 9.8,
      color: new THREE.Color(0xffffff),
    }));

    // Pooled landing dust / shockwave rings
    this.ringGeom = new THREE.RingGeometry(0.32, 0.46, 36);
    this.ringGeom.rotateX(-Math.PI / 2);

    this.ringPool = new ObjectPool<RingSlot>(MAX_RINGS, () => {
      const material = new THREE.MeshBasicMaterial({
        color: 0xf2c974,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.ringGeom, material);
      mesh.visible = false;
      mesh.position.y = 0.025;
      this.group.add(mesh);
      return {
        mesh,
        material,
        active: false,
        age: 0,
        maxAge: 0.5,
        startScale: 0.4,
        endScale: 1.5,
        maxOpacity: 0.7,
      };
    });

    // Castling golden energy trail
    const beamGeom = new THREE.BoxGeometry(1, 0.08, 0.14);
    this.castleBeamMat = new THREE.MeshBasicMaterial({
      color: 0xf5ca67,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.castleBeam = new THREE.Mesh(beamGeom, this.castleBeamMat);
    this.castleBeam.visible = false;
    this.group.add(this.castleBeam);

    // Promotion vertical light beam
    const pillarGeom = new THREE.CylinderGeometry(0.34, 0.44, 6.2, 24, 1, true);
    this.promoPillarMat = new THREE.MeshBasicMaterial({
      color: 0xffe49e,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.promoPillar = new THREE.Mesh(pillarGeom, this.promoPillarMat);
    this.promoPillar.visible = false;
    this.group.add(this.promoPillar);

    // En passant delayed ghostly slice
    const slashGeom = new THREE.RingGeometry(0.18, 0.55, 24, 1, 0, Math.PI * 1.15);
    this.enPassantSlashMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.enPassantSlash = new THREE.Mesh(slashGeom, this.enPassantSlashMat);
    this.enPassantSlash.visible = false;
    this.enPassantSlash.rotation.x = -Math.PI / 3;
    this.group.add(this.enPassantSlash);

    // Pre-allocated directional spell beam (reused for Phase Beam, Phantom Blink arc, Siege Swap)
    const spellBeamGeom = new THREE.BoxGeometry(0.14, 0.14, 1);
    this.spellBeamMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.spellBeam = new THREE.Mesh(spellBeamGeom, this.spellBeamMat);
    this.spellBeam.visible = false;
    this.group.add(this.spellBeam);
  }

  configure(quality: QualityPreset, effectsIntensityPercent: number, reduceMotion: boolean): void {
    this.quality = quality;
    this.intensity = Math.max(0, Math.min(1, effectsIntensityPercent / 100));
    this.reduceMotion = reduceMotion;
  }

  private effectiveFactor(): number {
    if (this.reduceMotion) return 0;
    return this.intensity;
  }

  private scaledCount(baseCount: number): number {
    const f = this.effectiveFactor();
    if (f <= 0.01) return 0;
    return Math.max(
      2,
      Math.round(baseCount * QUALITY_PARTICLE_SCALE[this.quality] * f)
    );
  }

  spawnRing(
    pos: THREE.Vector3,
    colorHex: number,
    startScale = 0.4,
    endScale = 1.6,
    duration = 0.42,
    maxOpacity = 0.72
  ): void {
    const f = this.effectiveFactor();
    if (f <= 0.01) return;
    const slot = this.ringPool.acquire();
    if (!slot) return;
    slot.active = true;
    slot.age = 0;
    slot.maxAge = duration;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.maxOpacity = maxOpacity * (0.45 + 0.55 * f);
    slot.material.color.setHex(colorHex);
    slot.material.opacity = slot.maxOpacity;
    slot.mesh.position.set(pos.x, 0.03, pos.z);
    slot.mesh.scale.setScalar(startScale);
    slot.mesh.visible = true;
  }

  spawnBurst(
    pos: THREE.Vector3,
    colorHex: number,
    baseCount: number,
    speed = 3.6,
    upward = 3.8,
    scale = 1.0,
    gravity = 10.5
  ): void {
    const count = this.scaledCount(baseCount);
    if (count === 0) return;

    for (let i = 0; i < count; i++) {
      const slot = this.particlePool.acquire();
      if (!slot) break;
      const angle = Math.random() * Math.PI * 2;
      const radial = (0.35 + Math.random() * 0.85) * speed;
      slot.active = true;
      slot.age = 0;
      slot.maxAge = 0.45 + Math.random() * 0.5;
      slot.pos.set(
        pos.x + (Math.random() - 0.5) * 0.25,
        pos.y + 0.2 + Math.random() * 0.55,
        pos.z + (Math.random() - 0.5) * 0.25
      );
      slot.vel.set(
        Math.cos(angle) * radial,
        upward * (0.55 + Math.random() * 0.75),
        Math.sin(angle) * radial
      );
      slot.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      slot.rotVel.set(
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14
      );
      slot.baseScale = scale * (0.6 + Math.random() * 0.9);
      slot.gravity = gravity;
      slot.color.setHex(colorHex);
      // Slight luminance jitter for natural stone/ember variety
      slot.color.offsetHSL(0, 0, (Math.random() - 0.5) * 0.14);
      this.particleMesh.setColorAt(slot.index, slot.color);
    }

    if (this.particleMesh.instanceColor) {
      this.particleMesh.instanceColor.needsUpdate = true;
    }
  }

  triggerLandingDust(pos: THREE.Vector3, accentColor: number): void {
    this.spawnRing(pos, accentColor, 0.35, 1.35, 0.36, 0.52);
    this.spawnBurst(pos, accentColor, 8, 1.6, 1.4, 0.45, 7.5);
  }

  triggerCaptureImpact(
    pos: THREE.Vector3,
    capturedColorHex: number,
    moveDirection: THREE.Vector3
  ): void {
    const f = this.effectiveFactor();
    if (f <= 0.01) return;

    // 48ms tactile hit-stop micro-pause on capture impact
    this.hitStopRemaining = 0.048 * Math.min(1, 0.5 + f * 0.5);

    // Directional camera micro-shake
    this.shakeTime = 0;
    this.shakeDuration = 0.2;
    this.shakeMagnitude = 0.16 * f;
    this.shakeDirection.copy(moveDirection).normalize();

    this.spawnRing(pos, capturedColorHex, 0.45, 2.15, 0.44, 0.85);
    this.spawnBurst(pos, capturedColorHex, 34, 4.1, 4.4, 1.15, 11.2);
  }

  triggerCastlingTrail(kingPos: THREE.Vector3, rookPos: THREE.Vector3, accentHex: number): void {
    const f = this.effectiveFactor();
    if (f <= 0.01) return;

    const mid = new THREE.Vector3().addVectors(kingPos, rookPos).multiplyScalar(0.5);
    const len = kingPos.distanceTo(rookPos);
    this.castleBeam.position.set(mid.x, 0.34, mid.z);
    this.castleBeam.scale.set(Math.max(0.5, len), 1, 1);
    this.castleBeamMat.color.setHex(accentHex);
    this.castleBeamMat.opacity = 0.85 * f;
    this.castleBeam.visible = true;
    this.castleTimer = this.castleDuration;

    this.spawnRing(kingPos, accentHex, 0.4, 1.8, 0.5, 0.7);
    this.spawnRing(rookPos, accentHex, 0.4, 1.8, 0.5, 0.7);
    this.spawnBurst(mid, accentHex, 18, 2.5, 2.4, 0.65, 6.5);
  }

  triggerPromotionBeam(pos: THREE.Vector3, accentHex: number): void {
    const f = this.effectiveFactor();
    if (f <= 0.01) return;

    this.promoPillar.position.set(pos.x, 3.1, pos.z);
    this.promoPillarMat.color.setHex(accentHex);
    this.promoPillarMat.opacity = 0.72 * f;
    this.promoPillar.scale.set(1, 1, 1);
    this.promoPillar.visible = true;
    this.promoTimer = this.promoDuration;

    this.spawnRing(pos, accentHex, 0.35, 2.6, 0.65, 0.9);
    this.spawnBurst(pos, accentHex, 36, 3.2, 6.2, 0.95, 7.2);
  }

  triggerEnPassantSlice(capturedPawnPos: THREE.Vector3, capturedColorHex: number): void {
    const f = this.effectiveFactor();
    if (f <= 0.01) return;

    this.enPassantPos.copy(capturedPawnPos);
    this.enPassantDelay = 0.14;
    this.enPassantTimer = this.enPassantDuration;
    this.enPassantBurstFired = false;
    this.enPassantBurstColor = capturedColorHex;
    this.enPassantSlash.position.set(capturedPawnPos.x, 0.55, capturedPawnPos.z);
    this.enPassantSlash.rotation.z = 0;
    this.enPassantSlash.scale.setScalar(0.5);
    this.enPassantSlash.visible = false;
  }

  triggerCheckmateFinale(
    defeatedKingPos: THREE.Vector3,
    defeatedColorHex: number,
    goldHex: number
  ): void {
    const f = this.effectiveFactor();
    if (f <= 0.01) return;

    this.shakeTime = 0;
    this.shakeDuration = 0.42;
    this.shakeMagnitude = 0.24 * f;
    this.shakeDirection.set(0.6, 0.8, 0.4).normalize();

    // Golden crown shockwave + slow-motion shatter of defeated King + victory fountain
    this.spawnRing(defeatedKingPos, goldHex, 0.4, 4.4, 1.0, 0.95);
    this.spawnRing(defeatedKingPos, defeatedColorHex, 0.3, 3.1, 0.8, 0.85);
    // Slow-motion king shards (lower gravity + longer hover)
    this.spawnBurst(defeatedKingPos, defeatedColorHex, 64, 3.2, 4.8, 1.35, 4.2);
    this.spawnBurst(defeatedKingPos, goldHex, 48, 2.6, 6.4, 0.9, 5.2);
  }

  triggerSpellBeam(from: THREE.Vector3, to: THREE.Vector3, colorHex: number): void {
    const f = this.effectiveFactor();
    if (f <= 0.01) return;
    const diff = new THREE.Vector3().subVectors(to, from);
    const len = Math.max(0.4, diff.length());
    const mid = new THREE.Vector3().addVectors(from, to).multiplyScalar(0.5);
    this.spellBeam.position.set(mid.x, 0.56, mid.z);
    this.spellBeam.rotation.set(0, Math.atan2(diff.x, diff.z), 0);
    this.spellBeam.scale.set(1, 1, len);
    this.spellBeamMat.color.setHex(colorHex);
    this.spellBeamMat.opacity = 0.92 * f;
    this.spellBeam.visible = true;
    this.spellBeamTimer = this.spellBeamDuration;
  }

  triggerShieldBounce(targetPos: THREE.Vector3, moveDir: THREE.Vector3): void {
    const f = this.effectiveFactor();
    if (f <= 0.01) return;
    this.hitStopRemaining = 0.042 * Math.min(1, 0.5 + f * 0.5);
    this.shakeTime = 0;
    this.shakeDuration = 0.18;
    this.shakeMagnitude = 0.12 * f;
    this.shakeDirection.copy(moveDir).normalize();
    this.spawnRing(targetPos, 0x38bdf8, 0.38, 2.2, 0.45, 0.9);
    this.spawnBurst(targetPos, 0x7dd3fc, 28, 3.8, 3.8, 0.9, 9.5);
  }

  triggerSkillCastEffect(params: {
    skillId: string;
    sourcePos: THREE.Vector3;
    targetPos: THREE.Vector3;
    accentHex: number;
    frozenPos?: THREE.Vector3;
  }): void {
    const f = this.effectiveFactor();
    if (f <= 0.01) return;
    const { skillId, sourcePos, targetPos, accentHex, frozenPos } = params;

    if (skillId === 'iron-phalanx' || skillId === 'sovereign-aegis') {
      this.spawnRing(sourcePos, accentHex, 0.35, 2.0, 0.5, 0.85);
      this.spawnBurst(sourcePos, accentHex, 18, 2.1, 3.4, 0.65, 6.5);
      return;
    }

    if (skillId === 'phantom-blink') {
      this.hitStopRemaining = 0.036 * f;
      this.shakeTime = 0;
      this.shakeDuration = 0.18;
      this.shakeMagnitude = 0.11 * f;
      this.shakeDirection.subVectors(targetPos, sourcePos).normalize();
      this.triggerSpellBeam(sourcePos, targetPos, accentHex);
      this.spawnRing(sourcePos, accentHex, 0.35, 1.7, 0.4, 0.72);
      this.spawnRing(targetPos, accentHex, 0.4, 2.6, 0.55, 0.9);
      this.spawnBurst(targetPos, accentHex, 28, 3.4, 3.6, 0.85, 8.8);
      if (frozenPos) {
        this.spawnRing(frozenPos, 0x7dd3fc, 0.32, 1.9, 0.5, 0.85);
        this.spawnBurst(frozenPos, 0x7dd3fc, 16, 2.4, 2.8, 0.7, 8.0);
      }
      return;
    }

    if (skillId === 'phase-beam') {
      this.triggerSpellBeam(sourcePos, targetPos, accentHex);
      this.spawnRing(targetPos, accentHex, 0.35, 2.2, 0.5, 0.88);
      this.spawnBurst(targetPos, accentHex, 24, 3.0, 3.4, 0.8, 8.2);
      return;
    }

    if (skillId === 'siege-swap') {
      this.shakeTime = 0;
      this.shakeDuration = 0.2;
      this.shakeMagnitude = 0.13 * f;
      this.shakeDirection.set(0, 1, 0);
      this.triggerSpellBeam(sourcePos, targetPos, accentHex);
      this.spawnRing(sourcePos, accentHex, 0.4, 2.3, 0.5, 0.86);
      this.spawnRing(targetPos, accentHex, 0.4, 2.3, 0.5, 0.86);
      this.spawnBurst(sourcePos, accentHex, 16, 2.6, 2.4, 0.75, 9.5);
      this.spawnBurst(targetPos, accentHex, 16, 2.6, 2.4, 0.75, 9.5);
      return;
    }

    if (skillId === 'royal-nova') {
      this.hitStopRemaining = 0.036 * f;
      this.shakeTime = 0;
      this.shakeDuration = 0.22;
      this.shakeMagnitude = 0.14 * f;
      this.shakeDirection.set(0.5, 0.8, 0.3).normalize();
      this.spawnRing(sourcePos, accentHex, 0.4, 3.8, 0.65, 0.92);
      this.spawnRing(sourcePos, 0xf2c974, 0.3, 2.8, 0.5, 0.78);
      this.spawnBurst(sourcePos, accentHex, 36, 4.4, 3.6, 0.9, 7.6);
    }
  }

  clearAll(): void {
    this.hitStopRemaining = 0;
    this.shakeTime = 0;
    this.shakeDuration = 0;
    this.shakeOffset.set(0, 0, 0);
    this.castleTimer = 0;
    this.castleBeam.visible = false;
    this.promoTimer = 0;
    this.promoPillar.visible = false;
    this.enPassantTimer = 0;
    this.enPassantDelay = 0;
    this.enPassantSlash.visible = false;
    this.spellBeamTimer = 0;
    this.spellBeam.visible = false;

    this.particlePool.releaseAll((slot) => {
      slot.active = false;
      this.particleMesh.setMatrixAt(slot.index, this.zeroMatrix);
    });
    this.particleMesh.instanceMatrix.needsUpdate = true;

    this.ringPool.releaseAll((slot) => {
      slot.active = false;
      slot.mesh.visible = false;
    });
  }

  hasActiveEffects(): boolean {
    return (
      this.particlePool.activeCount > 0 ||
      this.ringPool.activeCount > 0 ||
      this.castleTimer > 0 ||
      this.promoTimer > 0 ||
      this.enPassantDelay > 0 ||
      this.enPassantTimer > 0 ||
      this.spellBeamTimer > 0 ||
      this.hitStopRemaining > 0 ||
      (this.shakeDuration > 0 && this.shakeTime < this.shakeDuration)
    );
  }

  /**
   * Advances pooled effects and returns whether gameplay animations are currently
   * in a hit-stop micro-pause.
   */
  update(dt: number): { inHitStop: boolean } {
    // Camera micro-shake runs smoothly even during hit-stop for punchy impact feel
    if (this.shakeDuration > 0 && this.shakeTime < this.shakeDuration) {
      this.shakeTime += dt;
      const progress = Math.min(1, this.shakeTime / this.shakeDuration);
      const damping = (1 - progress) * (1 - progress);
      const oscillation = Math.sin(progress * Math.PI * 6);
      const amp = this.shakeMagnitude * damping * oscillation;
      this.shakeOffset.set(
        this.shakeDirection.x * amp,
        Math.abs(amp) * 0.45,
        this.shakeDirection.z * amp
      );
    } else {
      this.shakeOffset.set(0, 0, 0);
    }

    if (this.hitStopRemaining > 0) {
      this.hitStopRemaining = Math.max(0, this.hitStopRemaining - dt);
      return { inHitStop: true };
    }

    // Update pooled shard/ember particles in one InstancedMesh buffer upload
    let particleMatrixDirty = false;
    this.particlePool.forEachActive((slot) => {
      slot.age += dt;
      if (slot.age >= slot.maxAge) {
        slot.active = false;
        this.particleMesh.setMatrixAt(slot.index, this.zeroMatrix);
        this.particlePool.release(slot);
        particleMatrixDirty = true;
        return;
      }

      slot.vel.y -= slot.gravity * dt;
      slot.pos.addScaledVector(slot.vel, dt);
      if (slot.pos.y < 0.05) {
        slot.pos.y = 0.05;
        slot.vel.y *= -0.38;
        slot.vel.x *= 0.72;
        slot.vel.z *= 0.72;
      }

      slot.rot.x += slot.rotVel.x * dt;
      slot.rot.y += slot.rotVel.y * dt;
      slot.rot.z += slot.rotVel.z * dt;

      const t = slot.age / slot.maxAge;
      const scale = slot.baseScale * Math.max(0.01, 1 - t * t);
      this.dummyQuat.setFromEuler(slot.rot);
      this.dummyScale.setScalar(scale);
      this.dummyMatrix.compose(slot.pos, this.dummyQuat, this.dummyScale);
      this.particleMesh.setMatrixAt(slot.index, this.dummyMatrix);
      particleMatrixDirty = true;
    });

    if (particleMatrixDirty) {
      this.particleMesh.instanceMatrix.needsUpdate = true;
    }

    // Update pooled shockwave / dust rings
    this.ringPool.forEachActive((slot) => {
      slot.age += dt;
      if (slot.age >= slot.maxAge) {
        slot.active = false;
        slot.mesh.visible = false;
        this.ringPool.release(slot);
        return;
      }
      const t = slot.age / slot.maxAge;
      const easeOut = 1 - Math.pow(1 - t, 3);
      const scale = slot.startScale + (slot.endScale - slot.startScale) * easeOut;
      slot.mesh.scale.setScalar(scale);
      slot.material.opacity = slot.maxOpacity * (1 - t);
    });

    // Update castling energy beam
    if (this.castleTimer > 0) {
      this.castleTimer = Math.max(0, this.castleTimer - dt);
      const t = this.castleTimer / this.castleDuration;
      this.castleBeamMat.opacity = 0.85 * t * this.effectiveFactor();
      if (this.castleTimer === 0) this.castleBeam.visible = false;
    }

    // Update promotion vertical light pillar
    if (this.promoTimer > 0) {
      this.promoTimer = Math.max(0, this.promoTimer - dt);
      const t = this.promoTimer / this.promoDuration;
      this.promoPillarMat.opacity = 0.72 * t * this.effectiveFactor();
      const s = 0.65 + (1 - t) * 0.75;
      this.promoPillar.scale.set(s, 1, s);
      if (this.promoTimer === 0) this.promoPillar.visible = false;
    }

    // Update delayed ghostly en passant slash
    if (this.enPassantDelay > 0) {
      this.enPassantDelay = Math.max(0, this.enPassantDelay - dt);
      if (this.enPassantDelay === 0) {
        this.enPassantSlash.visible = true;
        if (!this.enPassantBurstFired) {
          this.enPassantBurstFired = true;
          this.spawnRing(this.enPassantPos, 0x7dd3fc, 0.3, 1.9, 0.45, 0.8);
          this.spawnBurst(this.enPassantPos, this.enPassantBurstColor, 20, 2.8, 3.2, 0.85, 8.5);
        }
      }
    } else if (this.enPassantTimer > 0) {
      this.enPassantTimer = Math.max(0, this.enPassantTimer - dt);
      const t = 1 - this.enPassantTimer / this.enPassantDuration;
      this.enPassantSlash.rotation.z = t * Math.PI * 1.4;
      this.enPassantSlash.scale.setScalar(0.6 + t * 1.3);
      this.enPassantSlashMat.opacity = (1 - t) * 0.9 * this.effectiveFactor();
      if (this.enPassantTimer === 0) this.enPassantSlash.visible = false;
    }

    if (this.spellBeamTimer > 0) {
      this.spellBeamTimer = Math.max(0, this.spellBeamTimer - dt);
      const t = this.spellBeamTimer / this.spellBeamDuration;
      this.spellBeamMat.opacity = 0.92 * t * this.effectiveFactor();
      if (this.spellBeamTimer === 0) this.spellBeam.visible = false;
    }

    return { inHitStop: false };
  }

  dispose(): void {
    this.particleGeom.dispose();
    this.particleMat.dispose();
    this.ringGeom.dispose();
    for (const slot of this.ringPool.getAll()) {
      slot.material.dispose();
    }
    this.castleBeam.geometry.dispose();
    this.castleBeamMat.dispose();
    this.promoPillar.geometry.dispose();
    this.promoPillarMat.dispose();
    this.enPassantSlash.geometry.dispose();
    this.enPassantSlashMat.dispose();
    this.spellBeam.geometry.dispose();
    this.spellBeamMat.dispose();
  }
}
