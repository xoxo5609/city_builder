import * as THREE from 'three';
import { GRID_SIZE } from '../simulation/core';

export const MIN_CAMERA_DIST = 12;
export const MAX_CAMERA_DIST = 105;
export const MIN_PITCH_DEG = 25;
export const MAX_PITCH_DEG = 60;
export const TWIST_DEADZONE_DEG = 8;
export const PAN_DAMPING = 8.5;

export interface Point2D {
  x: number;
  y: number;
}

export function clamp01(v: number): number {
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  return v;
}

export function clampPivotCoord(v: number, margin = 4): number {
  return Math.max(margin, Math.min(GRID_SIZE - margin, v));
}

/**
 * Spec 05 §2: pitch = lerp(25°, 60°, pitchCurve(z))
 */
export function computePitchDeg(z: number): number {
  const cz = clamp01(z);
  const curve = Math.pow(cz, 0.85);
  return MIN_PITCH_DEG + (MAX_PITCH_DEG - MIN_PITCH_DEG) * curve;
}

/**
 * Spec 05 §2: dist = lerp(minDist, maxDist, z * z)
 */
export function computeCameraDist(
  z: number,
  minDist = MIN_CAMERA_DIST,
  maxDist = MAX_CAMERA_DIST,
): number {
  const cz = clamp01(z);
  return minDist + (maxDist - minDist) * (cz * cz);
}

/**
 * Inverse of computeCameraDist so external zoom presets/LOD stay synchronized.
 */
export function computeZoomZFromDist(
  dist: number,
  minDist = MIN_CAMERA_DIST,
  maxDist = MAX_CAMERA_DIST,
): number {
  if (maxDist <= minDist) return 0;
  return Math.sqrt(clamp01((dist - minDist) / (maxDist - minDist)));
}

/**
 * Spec 05 §2: Frame-rate independent exponential velocity decay.
 * velocity *= Math.exp(-damping * dt)
 */
export function dampVelocity(velocity: number, damping: number, dt: number): number {
  if (dt <= 0) return velocity;
  const next = velocity * Math.exp(-damping * dt);
  return Math.abs(next) < 1e-4 ? 0 : next;
}

/**
 * Computes 2-finger pinch zoom scale factor and twist angle delta (with 8° deadzone tracking).
 */
export function computePinchAndTwist(
  prevP1: Point2D,
  prevP2: Point2D,
  curP1: Point2D,
  curP2: Point2D,
): {
  distPrev: number;
  distCur: number;
  pinchRatio: number;
  angleDeltaRad: number;
  midPrev: Point2D;
  midCur: Point2D;
} {
  const dxPrev = prevP2.x - prevP1.x;
  const dyPrev = prevP2.y - prevP1.y;
  const dxCur = curP2.x - curP1.x;
  const dyCur = curP2.y - curP1.y;

  const distPrev = Math.max(1, Math.hypot(dxPrev, dyPrev));
  const distCur = Math.max(1, Math.hypot(dxCur, dyCur));
  const pinchRatio = distCur / distPrev;

  const aPrev = Math.atan2(dyPrev, dxPrev);
  const aCur = Math.atan2(dyCur, dxCur);
  let angleDeltaRad = aCur - aPrev;
  while (angleDeltaRad > Math.PI) angleDeltaRad -= Math.PI * 2;
  while (angleDeltaRad < -Math.PI) angleDeltaRad += Math.PI * 2;

  return {
    distPrev,
    distCur,
    pinchRatio,
    angleDeltaRad,
    midPrev: { x: (prevP1.x + prevP2.x) * 0.5, y: (prevP1.y + prevP2.y) * 0.5 },
    midCur: { x: (curP1.x + curP2.x) * 0.5, y: (curP1.y + curP2.y) * 0.5 },
  };
}

export class CityCameraController {
  pivotX = 64;
  pivotZ = 62;
  yawRad = Math.PI * 0.25; // 45° isometric-like default angle
  z = 0.42;
  targetZ: number | null = null;
  focusTargetX: number | null = null;
  focusTargetZ: number | null = null;

  velX = 0;
  velZ = 0;
  yawVel = 0;

  // 2-finger twist accumulator to enforce Spec 05 §1 (> 8° twist deadzone)
  cumTwistRad = 0;
  twistUnlocked = false;

  readonly minDist = MIN_CAMERA_DIST;
  readonly maxDist = MAX_CAMERA_DIST;

  reset(): void {
    this.pivotX = 64;
    this.pivotZ = 62;
    this.yawRad = Math.PI * 0.25;
    this.z = 0.42;
    this.targetZ = null;
    this.focusTargetX = null;
    this.focusTargetZ = null;
    this.velX = 0;
    this.velZ = 0;
    this.yawVel = 0;
    this.cumTwistRad = 0;
    this.twistUnlocked = false;
  }

  focusOn(x: number, z: number, targetZoomZ = 0.28): void {
    this.focusTargetX = clampPivotCoord(x);
    this.focusTargetZ = clampPivotCoord(z);
    this.targetZ = clamp01(targetZoomZ);
    this.velX = 0;
    this.velZ = 0;
  }

  resetTwoFingerGesture(): void {
    this.cumTwistRad = 0;
    this.twistUnlocked = false;
  }

  applyGroundPan(prevHitX: number, prevHitZ: number, curHitX: number, curHitZ: number, dt: number): void {
    this.focusTargetX = null;
    this.focusTargetZ = null;
    const dx = prevHitX - curHitX;
    const dz = prevHitZ - curHitZ;
    this.pivotX = clampPivotCoord(this.pivotX + dx);
    this.pivotZ = clampPivotCoord(this.pivotZ + dz);
    const safeDt = Math.max(0.008, Math.min(0.05, dt));
    this.velX = dx / safeDt;
    this.velZ = dz / safeDt;
  }

  applyTwoFingerGesture(
    pinchRatio: number,
    angleDeltaRad: number,
    focusDeltaX = 0,
    focusDeltaZ = 0,
  ): void {
    this.targetZ = null;
    this.focusTargetX = null;
    this.focusTargetZ = null;
    if (Math.abs(pinchRatio - 1) > 0.001) {
      // Pinch out (ratio > 1) -> zoom in (smaller z)
      this.z = clamp01(this.z - (pinchRatio - 1) * 0.55);
    }

    // Pan slightly toward 2-finger midpoint ground drift so zoom/rotate feels anchored to midpoint
    this.pivotX = clampPivotCoord(this.pivotX + focusDeltaX);
    this.pivotZ = clampPivotCoord(this.pivotZ + focusDeltaZ);

    // 8-degree twist deadzone (Spec 05 §1)
    this.cumTwistRad += angleDeltaRad;
    if (!this.twistUnlocked) {
      const thresholdRad = (TWIST_DEADZONE_DEG * Math.PI) / 180;
      if (Math.abs(this.cumTwistRad) > thresholdRad) {
        this.twistUnlocked = true;
      }
    }
    if (this.twistUnlocked) {
      this.yawRad -= angleDeltaRad;
    }
  }

  applyWheelZoom(deltaY: number): void {
    this.targetZ = null;
    const step = Math.sign(deltaY) * Math.min(0.12, Math.abs(deltaY) * 0.00055);
    this.z = clamp01(this.z + step);
  }

  applyKeyboardPan(moveX: number, moveZ: number): void {
    this.focusTargetX = null;
    this.focusTargetZ = null;
    this.pivotX = clampPivotCoord(this.pivotX + moveX);
    this.pivotZ = clampPivotCoord(this.pivotZ + moveZ);
  }

  update(dt: number, isPointerPanning: boolean, camera: THREE.PerspectiveCamera): void {
    const factor = 1 - Math.exp(-8.5 * Math.max(0.001, dt));

    if (this.targetZ !== null) {
      const diff = this.targetZ - this.z;
      this.z = clamp01(this.z + diff * factor);
      if (Math.abs(diff) < 0.003) {
        this.z = this.targetZ;
        this.targetZ = null;
      }
    }

    if (this.focusTargetX !== null && this.focusTargetZ !== null) {
      const dx = this.focusTargetX - this.pivotX;
      const dz = this.focusTargetZ - this.pivotZ;
      this.pivotX = clampPivotCoord(this.pivotX + dx * factor);
      this.pivotZ = clampPivotCoord(this.pivotZ + dz * factor);
      if (Math.hypot(dx, dz) < 0.05) {
        this.pivotX = this.focusTargetX;
        this.pivotZ = this.focusTargetZ;
        this.focusTargetX = null;
        this.focusTargetZ = null;
      }
    }

    if (!isPointerPanning && (this.velX !== 0 || this.velZ !== 0)) {
      this.pivotX = clampPivotCoord(this.pivotX + this.velX * dt);
      this.pivotZ = clampPivotCoord(this.pivotZ + this.velZ * dt);
      this.velX = dampVelocity(this.velX, PAN_DAMPING, dt);
      this.velZ = dampVelocity(this.velZ, PAN_DAMPING, dt);
    }

    if (this.yawVel !== 0) {
      this.yawRad += this.yawVel * dt;
      this.yawVel = dampVelocity(this.yawVel, PAN_DAMPING, dt);
    }

    this.syncCamera(camera);
  }

  syncCamera(camera: THREE.PerspectiveCamera): void {
    const dist = computeCameraDist(this.z, this.minDist, this.maxDist);
    const pitchRad = (computePitchDeg(this.z) * Math.PI) / 180;
    const horizDist = Math.cos(pitchRad) * dist;
    const height = Math.sin(pitchRad) * dist;

    camera.position.set(
      this.pivotX + Math.sin(this.yawRad) * horizDist,
      height,
      this.pivotZ + Math.cos(this.yawRad) * horizDist,
    );
    camera.lookAt(this.pivotX, 1.0, this.pivotZ);
  }
}
